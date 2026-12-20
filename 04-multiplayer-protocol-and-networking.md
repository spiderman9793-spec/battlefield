# 04 — Multiplayer Protocol & Networking Architecture

**Status**: Canonical Architecture Specification (`M3`)  
**Subsystem Scope**: `C-NET` (`NetworkClient`), `S-GATE` (`GatewayServer`), `S-DISC` (`DiscoveryService`), `S-ROOM` (`RoomManager`), `S-COMB` (`CombatAuthority`), `S-PVE` (`PveWaveDirector`), `S-DROP` (`SupplyDropDirector`), `S-RELAY` (`NatRelayInfra`)  
**Related ADRs**: `ADR-004`, `ADR-005`, `ADR-006` (`01-architecture-decisions.md`)  
**Schema Contract**: `schemas/protocol-messages.schema.json` (`protocol_version: "1.0.0"`)

---

## 1. Network Topology & Authority Architecture

The multiplayer system uses an **Authoritative Node.js Server-Relay Star** topology over standard internet connections (home/public Wi-Fi and 4G/5G cellular mobile data). Every Chrome client (`C-NET`) maintains two complementary transport paths to the authoritative room process (`S-GATE` -> `S-ROOM`/`S-COMB`):

1. **Primary Control & Reliable Combat Channel (`WSS`)**: A persistent TLS WebSocket (`wss://`, served by Node.js `ws` or `uWebSockets.js` behind a standard TLS reverse proxy) carrying all room lifecycle, lobby, Armory Rules, calibration, WebRTC signaling, weapon fire, hit claims, hit confirmations, Tag Cards, Supply Drops, status effects, and PvE snapshots.
2. **Optional High-Rate Unreliable Telemetry Channel (`RTCDataChannel` via `node-datachannel` / `werift`)**: A single Client <-> Authoritative Server WebRTC `PeerConnection` negotiating one `RTCDataChannel` configured with `ordered: false` and `maxRetransmits: 0` (UDP/SCTP unreliable-unordered semantics) for `PLAYER_POSE_TELEMETRY`, `CLOCK_PING`, and `CLOCK_PONG`.
3. **Automatic `WSS` Fallback**: If STUN/TURN (`coturn` in `S-RELAY`) negotiation exceeds `fallbackTimeoutMs` (`3000 ms`) or a cellular handoff drops the data channel, `C-NET` seamlessly routes `PLAYER_POSE_TELEMETRY` and `CLOCK_PING`/`CLOCK_PONG` over the already-open `WSS` socket with zero gameplay interruption.

```mermaid
flowchart TB
    subgraph Clients["Player Chrome Devices (Wi-Fi / 4G / 5G CGNAT)"]
        C1["Client 1 (Host)<br/>AR_MODE_WEBXR<br/>C-NET"]
        C2["Client 2<br/>AR_MODE_CAMERA_GYRO<br/>C-NET"]
        C3["Client 3..6<br/>AR_MODE_DESKTOP_FALLBACK / Mobile<br/>C-NET"]
    end

    subgraph Edge["Vendor-Neutral Container Edge"]
        RP["TLS Reverse Proxy<br/>(https:// & wss:// Termination)"]
        TURN["Self-Hosted coturn (S-RELAY)<br/>STUN/TURN (UDP/TCP 3478, TLS 5349)<br/>Ephemeral HMAC Credentials"]
    end

    subgraph Server["Authoritative Node.js Star Server"]
        GATE["S-GATE: GatewayServer<br/>ws / uWebSockets.js +<br/>node-datachannel / werift"]
        DISC["S-DISC: DiscoveryService<br/>4-Letter Code + Geohash/IP Prefix"]
        ROOM["S-ROOM: RoomManager<br/>Lobby, Calibration, ArmoryRules"]
        COMB["S-COMB: CombatAuthority<br/>Hit Corroboration, Ammo/Heat, Gadgets"]
        PVE["S-PVE: PveWaveDirector<br/>SOLO_PVE Drones & Boss AI"]
        DROP["S-DROP: SupplyDropDirector<br/>SOLO_PVE / FFA_PVP / TEAMS_PVP"]
    end

    C1 -- "WSS (Reliable) + RTCDataChannel (Unreliable)" --> RP
    C2 -- "WSS (Reliable) + RTCDataChannel (Unreliable)" --> RP
    C3 -- "WSS (Reliable + Telemetry Fallback)" --> RP

    C1 -. "STUN/TURN ICE" .-> TURN
    C2 -. "STUN/TURN ICE" .-> TURN
    TURN -. "UDP/TLS Relay" .-> GATE

    RP --> GATE
    GATE --> DISC
    GATE --> ROOM
    GATE --> COMB
    COMB --> PVE
    COMB --> DROP
    ROOM --> COMB
```

### 1.1 Why Client <-> Server Star Beats Client <-> Client P2P Mesh

Per `ADR-004`, a Client <-> Client peer-to-peer WebRTC mesh is explicitly rejected in favor of the Client <-> Authoritative Server Star for four concrete mobile and security reasons:

| Dimension | Client <-> Server Star (`WSS` + Server `RTCDataChannel`) | Client <-> Client P2P Mesh (Rejected) |
| :--- | :--- | :--- |
| **Mobile CGNAT & Symmetric NAT** | Each client establishes **1** `PeerConnection` to a public/TURN-backed server endpoint; symmetric carrier NATs succeed via single `coturn` relay hop. | A 6-player `TEAMS_PVP` room requires $N(N-1)/2 = 15$ pairwise ICE negotiations; two symmetric CGNAT phones frequently fail direct hole-punching and burn excessive relay bandwidth. |
| **Chrome Mobile Battery & CPU** | 1 DTLS/SCTP context and 1 outbound telemetry stream per phone. | $N-1$ concurrent DTLS/SCTP contexts, duplicated pose serialization, and higher radio wakeups accelerate thermal throttling. |
| **Anti-Cheat & Authority** | Server owns `ArmoryRules`, `ammo_charge`, `heat_pct`, `cooldowns`, `SupplyDropEntity` claims, and `HIT_CLAIM_REQ` corroboration; clients cannot spoof weapon stats or self-heal. | Any peer acting as "host" or equal mesh member can tamper with damage, infinite ammo, or match scores, and exposes raw peer IP addresses in ICE candidates. |
| **Privacy & IP Protection** | Clients never receive other players' IP addresses; `S-GATE` and `S-RELAY` terminate all transport paths. | Peer ICE candidates leak player home/mobile IP addresses to every participant in the lobby. |

---

## 2. Room Lifecycle, 4-Letter Squad Codes & Multi-Signal Nearby Discovery

### 2.1 Room Lifecycle State Machine

`S-ROOM` (`RoomManager`) owns the authoritative `RoomPhase` state machine (`schemas/match-room.schema.json#/$defs/RoomPhase`). Only valid transitions triggered by the host, timer expirations, or match win/loss conditions are accepted.

```mermaid
stateDiagram-v2
    [*] --> LOBBY: ROOM_CREATE_REQ (S-ROOM allocates SquadCode)
    LOBBY --> CALIBRATING: MATCH_START_REQ (Host, all players ready & teams valid)
    LOBBY --> CLOSED: Host leaves & no successor / Idle TTL (15m)
    CALIBRATING --> COUNTDOWN: All active players send PLAYER_CALIBRATE_REQ (allReady=true)
    CALIBRATING --> LOBBY: Host cancels / Player un-readies
    COUNTDOWN --> ACTIVE: 3-second countdown completes
    ACTIVE --> POST_MATCH: Score limit / Time expired / Boss cleared / Player defeated / Host ended
    POST_MATCH --> LOBBY: Rematch reset (clears match stats, preserves squad & ArmoryRules)
    POST_MATCH --> CLOSED: Post-match TTL (5m) or all players leave
    CLOSED --> [*]
```

**Mode Capacity & Team Constraints**:
- `SOLO_PVE`: `maxPlayers = 1`, `TeamId = NONE`. Calibration uses `originMode = "LOCAL_FLOOR_SOLO"`.
- `FFA_PVP`: `maxPlayers` in `2..4`, `TeamId = NONE`. Calibration uses `originMode = "HOST_FORWARD_AXIS"`.
- `TEAMS_PVP`: `maxPlayers` in `2..6` (up to `3v3`), `TeamId` must be `TEAM_ALPHA` (`#00E5FF`) or `TEAM_BRAVO` (`#FF3D00`). `MATCH_START_REQ` is rejected with `ERR_TEAM_NOT_ALLOWED_IN_MODE` or `ERR_PLAYERS_NOT_READY` if teams are empty or players are unready.

### 2.2 4-Letter Squad Code (`^[A-Z]{4}$`) Allocation & Security

- **Format**: Exactly 4 uppercase ASCII letters matching `^[A-Z]{4}$` (456,976 combinations).
- **Collision Avoidance**: `S-DISC` generates codes via `crypto.randomInt` and checks an active in-memory/Redis registry set before binding; newly freed codes enter a 5-minute cooldown quarantine to prevent late-reconnecting clients from landing in a different squad's room.
- **Room TTL**:
  - **Lobby Idle TTL**: `900 s` (15 minutes) without lobby activity or connected players.
  - **Active Match Max TTL**: `matchDurationSec + 600 s` hard ceiling (nominal max `2400 s` / 40 minutes, with an absolute idle/session safety cap of `7200 s` / 2 hours across multi-rematch lobbies).
  - **Post-Match TTL**: `300 s` (5 minutes) before closing or returning to `LOBBY`.
- **Brute-Force Rate Limiting**: `ROOM_JOIN_REQ` is limited per source IP prefix and WebSocket session to **5 failed attempts per 60 seconds** with exponential backoff (`retryAfterMs`, `30 s -> 120 s`). Exceeding the budget returns `COMMAND_ERROR` with `errorCode: "ERR_RATE_LIMITED"`.

### 2.3 Multi-Signal Nearby Discovery Over Wi-Fi & Mobile Data

Because players frequently play in parks, campuses, or mixed Wi-Fi/5G environments, mDNS (`.local` multicast blocked on cellular and guest-isolated Wi-Fi) and Web Bluetooth (unsupported in iOS WebKit and incapable of cross-carrier discovery) are **not** used (`ADR-005`). Instead, `S-DISC` implements three privacy-preserving open-web discovery signals, plus a host `requireSquadCodeOnly` / `allowNearbyDiscovery: false` toggle in `MatchConfig` to opt out of discovery completely:

1. **Opt-In Coarse Geohash Bucket (`GEOHASH_BUCKET`)**:
   - When the user grants browser Geolocation permission and toggles `discoverableNearby: true`, the client computes a **precision 4–6 geohash string** (`^[0-9b-hjkmnp-z]{4,6}$`, `<= 6` chars, ~1.2 km x 0.6 km cell at precision-6) locally in the browser and sends only that bucket string in `DISCOVER_NEARBY_REQ` / `ROOM_CREATE_REQ`.
   - **Zero raw latitude/longitude coordinates** ever leave the device or enter server logs.
   - `S-DISC` queries the target cell and its 8 adjacent neighbor cells (preventing cell-boundary misses) and maps matches to `distanceBucketLabel` / `proximityTier` (`"WITHIN_500M"` for exact precision-6 cell match, `"WITHIN_1200M"` for neighbor precision-6 or precision-4/5 match).
2. **Server-Observed Public IP Prefix Match (`IP_PREFIX_MATCH`)**:
   - `S-GATE` extracts the client's connecting IP (via trusted reverse-proxy `X-Forwarded-For` or socket remote address), truncates it to `/24` (IPv4) or `/48` (IPv6), and computes `HMAC-SHA256(ephemeralDailySalt, prefix)`.
   - Rooms sharing the hashed prefix token surface with `distanceBucketLabel: "SAME_NETWORK_OR_CARRIER_POOL"` (`proximityTier: "SAME_NETWORK_OR_CARRIER_POOL"`). Note that mobile carrier CGNAT pools frequently share `/24` IPv4 or `/48` IPv6 prefixes across a metro area (false positives), and dual-stack Happy Eyeballs clients may connect over IPv6 while a peer uses IPv4; the label explicitly warns users of carrier-pool grouping, and hosts can set `requireSquadCodeOnly: true` (with `allowNearbyDiscovery: false`) to prevent unsolicited nearby visibility. The raw IP or hash is never returned in `NearbyRoomSummary`.
3. **QR Code & URL Deep-Link (`https://<host>/?join=ABCD`)**:
   - Always available without location permissions; encodes the 4-letter `roomCode` so nearby players on completely different mobile carriers without GPS permission (or dual-stack Happy Eyeballs mismatches) can join deterministically in one camera scan.

### 2.4 Graceful Disconnect & Session Resume (`SESSION_RESUME_REQ` / `SESSION_RESUME_RES`)

Mobile browsers routinely experience brief WebSocket drops during elevator rides, screen lock/unlock, or Wi-Fi <-> 5G switching.
- Upon `ROOM_CREATE_RES` or `ROOM_JOIN_RES`, `S-ROOM` issues a high-entropy cryptographic `reconnectToken` (min 24 chars) and `reconnectGraceSec` (**`30 s`** during `ACTIVE`/`CALIBRATING`/`COUNTDOWN` matches; **`60 s`** during `LOBBY`/`POST_MATCH`).
- If the client's `WSS` connection drops, `S-ROOM` marks `isConnected: false` and broadcasts `PLAYER_LOBBY_UPDATED` (`eventKind: "DISCONNECTED"`) while preserving the player's slot, score, loadout, cooldowns, and team for `reconnectGraceSec`.
- When `C-NET` reconnects, it sends `SESSION_RESUME_REQ` with `{ roomCode, playerId, reconnectToken, lastSeenServerSeq }`.
- **Security & Race-Safe Token Rotation**:
  - `S-DISC` / `S-GATE` rate-limits `SESSION_RESUME_REQ` to **5 attempts per minute per IP**.
  - `S-ROOM` only accepts `SESSION_RESUME_REQ` when `player.isConnected === false` OR after verifying the presented `reconnectToken` matches the active session (allowing deterministic eviction of a half-open zombie `WSS` socket during cellular handoff without allowing third-party hijacking).
  - On success, `S-ROOM` mints `rotatedReconnectToken` (`T2`) in `SESSION_RESUME_RES`, retains a **`5 s` dual-token overlap window** accepting either `T1` or `T2` until the client sends its next authenticated frame or acknowledges `T2` (preventing lockout if `SESSION_RESUME_RES` is dropped on a flaky cellular link), and sends full catch-up state (`roomState`, `computedStats`, `activeDrops`, `activePveEntities`). Expired or invalid tokens return `COMMAND_ERROR` (`ERR_RESUME_TOKEN_EXPIRED`).

---

## 3. NAT Traversal, WebRTC Signaling & Cellular Handoff Sequence

### 3.1 Ephemeral `coturn` Credentials & Signaling Flow

`S-RELAY` (`coturn`) shares a time-limited HMAC-SHA1 secret with `S-GATE` (RFC 8489 / 5766 `use-auth-secret`). When a player joins a room (`SOLO_PVE` may skip WebRTC and use `WSS` directly, whereas `FFA_PVP` and `TEAMS_PVP` negotiate `RTCDataChannel`), `S-GATE` pushes `RTC_ICE_CONFIG` containing:
- `iceServers`: STUN URI (`stun:<turn-host>:3478`) + TURN UDP/TCP/TLS URIs (`turn:<turn-host>:3478?transport=udp`, `turns:<turn-host>:5349?transport=tcp`) with ephemeral `username` (`"<expiryEpoch>:<playerId>"`) and HMAC `credential`.
- `credentialExpiresAtServerMs`: Short TTL (**`600 s`** / 10 minutes, matching `S-RELAY` HMAC window).
- `fallbackTimeoutMs`: `3000 ms`.

The Node.js server hosts the answering peer using `node-datachannel` (native C++ libdatachannel bindings) or `werift` (pure TypeScript/Node ICE/DTLS/SCTP stack), keeping zero dependency on external SaaS SFUs.

```mermaid
sequenceDiagram
    autonumber
    participant C as Client C-NET (Chrome Mobile)
    participant G as Server S-GATE (WSS + node-datachannel/werift)
    participant T as Self-Hosted coturn (S-RELAY)

    C->>G: WSS: ROOM_JOIN_REQ (roomCode, profile, loadout)
    G-->>C: WSS: ROOM_JOIN_RES (roomState, assignedPlayerId, reconnectToken)
    G-->>C: WSS: RTC_ICE_CONFIG (STUN/TURN URLs, ephemeral HMAC creds, fallbackTimeoutMs=3000)

    Note over C: Start 3000ms ICE Fallback Timer.<br/>Create RTCPeerConnection + DataChannel("pose-unreliable", ordered=false, maxRetransmits=0)
    C->>G: WSS: RTC_OFFER (sdpType="offer", iceRestart=false)
    G-->>C: WSS: RTC_ANSWER (sdpType="answer", iceRestart=false)

    par Trickle ICE & Connectivity Checks
        C->>T: STUN Binding / TURN Allocate (UDP 3478 or TLS 5349)
        T-->>C: Server-Reflexive / Relay Candidate
        C->>G: WSS: RTC_ICE_CANDIDATE
        G-->>C: WSS: RTC_ICE_CANDIDATE
    end

    alt ICE Connected within 3000ms
        C<-->G: RTCDataChannel OPEN (pose-unreliable)
        C->>G: RTCDataChannel: CLOCK_PING / PLAYER_POSE_TELEMETRY (15-20 Hz)
    else ICE Timeout (> 3000ms) or Symmetric Firewall Blocks UDP/TLS
        Note over C: Cancel wait; remain on WSS seamlessly
        C->>G: WSS: PLAYER_POSE_TELEMETRY (15 Hz fallback)
    end

    Note over C,G: Later: Player walks out of building (Wi-Fi -> 5G Handoff)
    C-->>G: ICE state -> disconnected; immediate WSS pose failover
    C->>G: WSS: RTC_OFFER (sdpType="offer", iceRestart=true)
    G-->>C: WSS: RTC_ANSWER (sdpType="answer", iceRestart=true)
    C<-->G: New 5G ICE path established; telemetry resumes on RTCDataChannel
```

### 3.2 Wi-Fi <-> 5G Cellular Handoff & Zombie `WSS` Socket Resilience

1. **Immediate Failover**: As soon as `RTCPeerConnection.iceConnectionState` transitions to `"disconnected"` or `"failed"` (or `navigator.connection` fires a `change` event), `C-NET` switches `PLAYER_POSE_TELEMETRY` transmission to `WSS` on the next tick (`0 ms` stall).
2. **Half-Open ("Zombie") `WSS` TCP Socket Detection**: During a Wi-Fi -> 5G handoff, the OS often abandons the old Wi-Fi IP without sending a TCP `FIN`/`RST`, leaving the browser's `WSS` socket silently stalled until OS keepalive timeout. To eliminate multi-second blackouts:
   - `C-NET` sends a lightweight `CLOCK_PING` heartbeat over **`WSS` every `5000 ms` even while `RTCDataChannel` is open**.
   - If a `WSS` `CLOCK_PONG` does not return within **`3000 ms`** (or immediately when `navigator.connection` `change` signals an interface switch), `C-NET` proactively closes the stalled `WSS` socket, opens a fresh `WSS` connection on the active 5G interface, and emits `SESSION_RESUME_REQ` (evicting the server's stale socket cleanly via `reconnectToken` verification).
3. **ICE Restart**: Once `WSS` is verified healthy (or immediately after `SESSION_RESUME_RES` completes on the new 5G interface), `C-NET` triggers `pc.restartIce()` and sends `RTC_OFFER` (`iceRestart: true`). If `RTC_ICE_CONFIG` credentials are within 2 minutes of their `600 s` expiry, `S-GATE` pushes fresh `RTC_ICE_CONFIG` first.
4. **Zero Duplicate Processing**: Every `PLAYER_POSE_TELEMETRY` carries a monotonically increasing `seq` and `client_ts_ms`; `S-ROOM`/`S-COMB` drops out-of-order or stale sequence numbers regardless of whether the packet arrived via `RTCDataChannel` or `WSS`.

---

## 4. Clock Synchronization, Latency Compensation & Bandwidth Budgets

### 4.1 NTP-Style Clock Synchronization (`CLOCK_PING` / `CLOCK_PONG`)

Clients and the authoritative server maintain a synchronized match clock so hit claims, cooldowns, and status effect timers align across devices without trusting client wall clocks:
- **Cadence**:
  - **Primary Clock Sync**: Burst of 5 samples on room join (spaced 200 ms apart) to initialize baseline offset, followed by 1 sample every `2000 ms` on the active telemetry channel (`RTCDataChannel` if open, else `WSS`).
  - **Mandatory `WSS` Liveness Keepalive**: `C-NET` **always** sends a `CLOCK_PING` over `WSS` every `5000 ms` even when `RTCDataChannel` is open (paired with a `3000 ms` `CLOCK_PONG` timeout) so half-open cellular TCP sockets are detected and recycled via `SESSION_RESUME_REQ` within 3–8 seconds.
- **Four-Timestamp Calculation**:
  - `t0 = clientSendTsMs` (client monotonic clock `performance.timeOrigin + performance.now()`)
  - `t1 = serverRxTsMs` (server epoch ms)
  - `t2 = serverTxTsMs` (server epoch ms)
  - `t3 = clientRxTsMs` (client monotonic clock on `CLOCK_PONG` receipt)
  - `RTT = (t3 - t0) - (t2 - t1)`
  - `clockOffsetMs = ((t1 - t0) + (t2 - t3)) / 2`
- **Outlier Rejection**: Samples with `RTT > 2.0 * medianRecentRtt` (e.g., transient cellular bufferbloat spikes) are discarded; accepted samples update `clockOffsetMs` via an Exponentially Weighted Moving Average (`alpha = 0.2`).

### 4.2 Pose Jitter Buffer & Interpolation

Because `PLAYER_POSE_TELEMETRY` arrives at 15–20 Hz (50–66 ms intervals) over unreliable `RTCDataChannel` while `C-REN` renders at 30–60 FPS:
- `C-NET` maintains a per-remote-player **adaptive jitter buffer** (`renderDelayMs = clamp(rttMs * 0.5 + 35, 50, 120)`).
- Remote player orientations (`calibratedYawRad`, `pitchRad`, `rollRad`) and optional `local_pos_m` (when `arMode === "AR_MODE_WEBXR"`) are interpolated (`SLERP` / linear lerp) between the two snapshots bracketing `estimatedServerNowMs - renderDelayMs`.
- If a packet is lost, `C-NET` extrapolates up to `100 ms` max before clamping motion to avoid rubber-banding.

### 4.3 Server Rewind & Lag Compensation Window (`<= 250 ms`)

Per `ADR-006`, PvP hit detection is **client-assisted via on-device CV (`C-CV`)** and **server-corroborated (`S-COMB`)**:
1. `S-COMB` retains a **500 ms ring buffer** of every player's `PlayerCombatState`, `PoseTelemetry`, and `ActiveStatusEffect` snapshots indexed by `serverRxTsMs`.
2. When `HIT_CLAIM_REQ` arrives, `S-COMB` computes the reconstructed shot time:
   - For `PVP_PLAYER`: `reconstructedTs = clampClientTsToServer(payload.cvFrameTsMs, playerClockOffsetMs)`
   - For `PVE_ENTITY`: `reconstructedTs = clampClientTsToServer(payload.clientImpactTsMs, playerClockOffsetMs)`
3. **Bounded Lag Window (`<= 250 ms`) & Single-Claim Deduplication**:
   - Let `lagMs = serverNowMs - reconstructedTs`.
   - If `lagMs < -50` (future-dated clock tampering) or `lagMs > 250`: `S-COMB` rejects the claim with `HIT_REJECTED_STALE` (or `COMMAND_ERROR` `ERR_HIT_STALE_OR_OUT_OF_BOUNDS`) and emits an `AntiCheatAuditEvent` (`STALE_HIT_CLAIM`).
   - **Per-Shot Deduplication**: `S-COMB` enforces `(playerId, shotSeq)` single-claim deduplication on `HIT_CLAIM_REQ` (`10 s` sliding shot-sequence set). Multi-pellet weapons (`blaster_scatter_shotgun`) MUST aggregate all pellets from one trigger pull into a single `HIT_CLAIM_REQ` using `pelletHitsByZone` (`HEAD`, `TORSO`, `LIMB` or `CORE_WEAKPOINT`, `HULL`, `SHIELD`); duplicate claims for an already-processed `(playerId, shotSeq)` are rejected.
4. **Server Corroboration Checks** (all must pass):
   - **Attacker Eligibility**: Attacker is `ALIVE`, `OVERHEATED`, or `FLASHED` (`FLASHED` obscures HUD/reticle and disables ADS, while **still allowing hip-fire**; `RESPAWNING`, `ELIMINATED`, and `SPECTATING` states are rejected with `ERR_PLAYER_FLASHED_OR_DOWN`), `!isOverheated`, `ammo_charge >= ammoCostPerShot`, and `serverNowMs - lastFireServerMs >= computedStats.fireIntervalMs * 0.90` (10% jitter margin).
   - **Target Eligibility at `reconstructedTs`**: Target is `ALIVE` / `FLASHED` / `OVERHEATED` (NOT `RESPAWNING`, `ELIMINATED`, `SPECTATING`, and has no active `RESPAWN_INVULN` status effect).
   - **Team / Friendly Fire Check**: If `gameMode === "TEAMS_PVP"` and `!config.friendlyFire` and `attacker.teamId === target.teamId`, return `HIT_FRIENDLY_IGNORED` (0 damage).
   - **Plausibility & Geometry**:
     - For `PVP_PLAYER`: `pinholeRangeM <= computedStats.effectiveRangeM * 1.15`; crosshair-to-bbox center falls within ADS/hip-fire spread tolerance; `markerColorConfidence >= 0.45` (when team markers are active). **Spatial bearing corroboration (`<= 55 deg` half-angle)** runs **only when both attacker and target have Mode A `local_pos_m` in a shared calibration zone**; when either player is in Mode B 3DoF (`local_pos_m: null`) or unanchored across rooms, `S-COMB` skips absolute relative-position bearing checks (preventing false rejections from close-range parallax) and corroborates via angular velocity/cadence plausibility + CV `bboxNorm` / `markerColorConfidence` / `cvFrameTsMs`.
     - For `PVE_ENTITY`: `S-PVE` verifies `entityId` (and optional `subPartId`: `MAIN`, `LEFT_SHIELD_GEN`, `RIGHT_SHIELD_GEN` for `boss_dreadnought`) is alive in the current wave and `impactPointM` lies within `entity.position_m` bounding sphere (`+0.35 m` lag tolerance). Both `sourceType: "WEAPON"` and `sourceType: "GADGET"` (`frag_grenade`, `micro_rocket`) claims are supported.

### 4.4 Packet Cadence & Bandwidth Budgets

Target ceiling per client on 4G/5G mobile data: **< 40 kbps average downstream and < 20 kbps average upstream** during a 6-player `TEAMS_PVP` match.

| Stream / Message Class | Cadence | Approx. Payload Size | Uplink / Client | Downlink / Client (6p Room) | Transport |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PLAYER_POSE_TELEMETRY` | 15 Hz nominal (20 Hz max WebXR) | ~180 B | ~2.7 KB/s (~21.6 kbps) | ~13.5 KB/s (~108 kbps raw JSON; **~3.4 KB/s / ~27 kbps** when delta-batched or gzip/permessage-deflate on WSS / compact keys) | `RTCDataChannel` (`WSS` fallback) |
| `CLOCK_PING` / `CLOCK_PONG` | 0.5 Hz (every 2 s) | ~110 B | ~0.06 KB/s | ~0.06 KB/s | `RTCDataChannel` (`WSS` fallback) |
| `WEAPON_FIRE_REQ` / `VFX_BROADCAST` | Event-driven (<= 12 Hz burst) | ~240 B | ~0.8 KB/s avg | ~2.4 KB/s avg | `WSS` |
| `HIT_CLAIM_REQ` / `HIT_CONFIRMED_EVENT` | Event-driven (on hit only) | ~310 B | ~0.4 KB/s avg | ~0.9 KB/s avg | `WSS` |
| `PVE_ENTITY_SNAPSHOT` (`SOLO_PVE` only) | 10 Hz | ~450 B (4–8 drones) | 0 | ~4.5 KB/s (~36 kbps) | `WSS` |
| `LEADERBOARD_DELTA` / `SUPPLY_DROP_*` / `TAG_CARD` | Event-driven (< 1 Hz) | ~350 B | ~0.05 KB/s | ~0.35 KB/s | `WSS` |

> **Compression Note**: On `WSS`, `permessage-deflate` (context-takeover disabled or sliding window capped at 11 bits to bound Node.js memory) reduces repetitive JSON field names by ~65–72%, keeping typical 6-player `TEAMS_PVP` downlink comfortably under **40 kbps** (`~5 KB/s`).

---

## 5. Complete Protocol Message Catalog

Every message exchanged between client (`C-NET`) and server (`S-GATE`) conforms to `ProtocolEnvelope` (`schemas/protocol-messages.schema.json`):
`{ protocol_version: "1.0.0", msg_id, type, seq, client_ts_ms, server_ts_ms, room_code, sender_id, payload }`.

### 5.1 Control, Lobby & Discovery Messages (`WSS` Reliable)

| `MessageType` | Direction | Reliability / Channel | Schema `$ref` (`protocol-messages.schema.json#/$defs/...`) | Authority Rules & Validation | Possible `COMMAND_ERROR` Codes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `DISCOVER_NEARBY_REQ` | `C -> S` | Reliable / `WSS` | `DiscoverNearbyReqPayload` | Validates optional `coarseGeohash` regex; extracts server-observed `/24` or `/48` hashed prefix if `includeIpPrefixMatch=true`. | `ERR_INVALID_SCHEMA`, `ERR_RATE_LIMITED` |
| `DISCOVER_NEARBY_RES` | `S -> C` | Reliable / `WSS` | `DiscoverNearbyResPayload` | Returns up to 20 `NearbyRoomSummary` items (`discoverableNearby=true`, non-closed). Never exposes raw IP or geohash. | — |
| `ROOM_CREATE_REQ` | `C -> S` | Reliable / `WSS` | `RoomCreateReqPayload` | Validates `matchConfig` bounds (`SOLO_PVE` maxPlayers=1, `FFA_PVP` 2..4, `TEAMS_PVP` 2..6), `armoryRules`, and clamps `initialLoadout`. | `ERR_INVALID_SCHEMA`, `ERR_RATE_LIMITED` |
| `ROOM_CREATE_RES` | `S -> C` | Reliable / `WSS` | `RoomCreateResPayload` | Allocates unique `^[A-Z]{4}$` `roomCode`, assigns `hostPlayerId`, issues `reconnectToken` + `computedStats`. | — |
| `ROOM_JOIN_REQ` | `C -> S` | Reliable / `WSS` | `RoomJoinReqPayload` | Rate-limited (5 fails / 60s). Checks `roomCode` exists, room not full, phase in `[LOBBY, CALIBRATING, ACTIVE]`, clamps `initialLoadout`. | `ERR_ROOM_NOT_FOUND`, `ERR_ROOM_FULL`, `ERR_ROOM_LOCKED`, `ERR_RATE_LIMITED`, `ERR_TEAM_FULL` |
| `ROOM_JOIN_RES` | `S -> C` | Reliable / `WSS` | `RoomJoinResPayload` | Returns full `RoomState`, `assignedPlayerId`, `reconnectToken`, and server-computed `computedStats`. | — |
| `SESSION_RESUME_REQ` | `C -> S` | Reliable / `WSS` | `SessionResumeReqPayload` | Rate-limited (`5 req/min/IP`). Requires `isConnected === false` (or verified `reconnectToken` owner eviction of stale zombie socket) inside `reconnectGraceSec` (`30 s` active / `60 s` lobby) with `5 s` dual-token overlap. | `ERR_ROOM_NOT_FOUND`, `ERR_RESUME_TOKEN_EXPIRED`, `ERR_RATE_LIMITED` |
| `SESSION_RESUME_RES` | `S -> C` | Reliable / `WSS` | `SessionResumeResPayload` | Rotates `reconnectToken` and pushes full `roomState`, `activeDrops`, and `activePveEntities`. | — |
| `TEAM_SELECT_REQ` | `C -> S` | Reliable / `WSS` | `TeamSelectReqPayload` | Allowed in `LOBBY` (or `POST_MATCH`). Rejects `TEAM_ALPHA`/`TEAM_BRAVO` in `SOLO_PVE`/`FFA_PVP`; enforces max 3 per team in `TEAMS_PVP`. | `ERR_INVALID_PHASE`, `ERR_TEAM_FULL`, `ERR_TEAM_NOT_ALLOWED_IN_MODE` |
| `PLAYER_READY_REQ` | `C -> S` | Reliable / `WSS` | `PlayerReadyReqPayload` | Toggles `isReady` in `LOBBY` / `POST_MATCH`. | `ERR_INVALID_PHASE` |
| `PLAYER_LOBBY_UPDATED` | `S -> Room` | Reliable / `WSS` | `PlayerLobbyUpdatedPayload` | Authoritative delta broadcast on join, team swap, ready toggle, disconnect, reconnect, or leave. | — |
| `ROOM_LEAVE_REQ` | `C -> S` | Reliable / `WSS` | `RoomLeaveReqPayload` | Cleanly removes player; if host leaves with remaining players, `S-ROOM` promotes next connected player (`HOST_MIGRATED`). | `ERR_ROOM_NOT_FOUND` |
| `ROOM_STATE_SNAPSHOT` | `S -> Room` | Reliable / `WSS` | `RoomStateSnapshotPayload` | Authoritative full `RoomState` sync on host migration, phase transition, or periodic consistency check. | — |
| `PLAYER_CALIBRATE_REQ` | `C -> S` | Reliable / `WSS` | `PlayerCalibrateReqPayload` | Submitted during `CALIBRATING` (or mid-match recalibration). Records `arMode`, `yawOffsetRad`, `eyeHeightM`. Only host may set `setAsRoomOrigin=true`. | `ERR_NOT_HOST`, `ERR_INVALID_PHASE`, `ERR_INVALID_SCHEMA` |
| `PLAYER_CALIBRATE_ACK` | `S -> Room` | Reliable / `WSS` | `PlayerCalibrateAckPayload` | Confirms `yawOffsetRad` and updated `CalibrationState`; triggers `COUNTDOWN` when `allReady=true`. | — |
| `LOADOUT_UPDATE_REQ` | `C -> S` | Reliable / `WSS` | `LoadoutUpdateReqPayload` | Allowed in `LOBBY` / `POST_MATCH` (or while `RESPAWNING`). `S-ROOM` clamps attachments, `upgradeTiers`, and gadgets against `ArmoryRules`; swaps during `RESPAWNING` preserve active gadget cooldowns, gadget charges, and `heat_pct`. | `ERR_INVALID_PHASE`, `ERR_ARMORY_RULE_VIOLATION` |
| `LOADOUT_UPDATE_ACK` | `S -> C` | Reliable / `WSS` | `LoadoutUpdateAckPayload` | Returns `acceptedLoadout`, `wasClamped` flag, and authoritative `ComputedWeaponStats`. | — |
| `ARMORY_RULES_UPDATE_REQ` | `C -> S` | Reliable / `WSS` | `ArmoryRulesUpdateReqPayload` | **Host-only** (`sender_id === hostPlayerId`) in `LOBBY` / `POST_MATCH`. | `ERR_NOT_HOST`, `ERR_INVALID_PHASE`, `ERR_INVALID_SCHEMA` |
| `ARMORY_RULES_UPDATED` | `S -> Room` | Reliable / `WSS` | `ArmoryRulesUpdatedPayload` | Broadcasts new `ArmoryRules` + all server-reclamped `updatedPlayerLoadouts` so no client retains disallowed tiers/gadgets. | — |
| `MATCH_START_REQ` | `C -> S` | Reliable / `WSS` | `MatchStartReqPayload` | **Host-only** in `LOBBY`. Checks min player count (`>= 2` for PvP), all players `isReady`, and balanced team occupancy. | `ERR_NOT_HOST`, `ERR_INVALID_PHASE`, `ERR_PLAYERS_NOT_READY` |
| `MATCH_PHASE_CHANGED` | `S -> Room` | Reliable / `WSS` | `MatchPhaseChangedPayload` | Broadcasts `previousPhase` -> `newPhase`, `countdownSec`, `startedAtServerMs`, `endsAtServerMs`. | — |
| `MATCH_END_SUMMARY` | `S -> Room` | Reliable / `WSS` | `MatchEndSummaryPayload` | Emitted on transition to `POST_MATCH`; contains full `leaderboard`, `top3Podium`, `teamScores`, and `endReason`. | — |
| `COMMAND_ERROR` | `S -> C` | Reliable / `WSS` | `CommandErrorPayload` | Sent unicast to offending client whenever a command fails schema, authority, phase, cooldown, or rate-limit validation. | — |

### 5.2 WebRTC Signaling Messages (`WSS` Reliable — Client <-> Authoritative Server Star)

| `MessageType` | Direction | Reliability / Channel | Schema `$ref` (`protocol-messages.schema.json#/$defs/...`) | Authority Rules & Validation | Possible `COMMAND_ERROR` Codes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `RTC_ICE_CONFIG` | `S -> C` | Reliable / `WSS` | `RtcIceConfigPayload` | Pushes STUN + ephemeral HMAC-signed `coturn` TURN credentials (`600 s` TTL) + `fallbackTimeoutMs` (`3000 ms`). | — |
| `RTC_OFFER` | `C -> S` | Reliable / `WSS` | `RtcSdpPayload` | Client SDP offer (`iceRestart: false` initially, `true` on Wi-Fi<->5G handoff) processed by `node-datachannel`/`werift`. | `ERR_INVALID_SCHEMA`, `ERR_RATE_LIMITED` |
| `RTC_ANSWER` | `S -> C` | Reliable / `WSS` | `RtcSdpPayload` | Server SDP answer for the single Client <-> Server `RTCDataChannel` (`pose-unreliable`). | — |
| `RTC_ICE_CANDIDATE` | `C <-> S` | Reliable / `WSS` | `RtcIceCandidatePayload` | Trickle ICE candidate exchange between `C-NET` and `S-GATE` `PeerConnection`. | `ERR_INVALID_SCHEMA` |

### 5.3 Real-Time Combat, Telemetry & World State Messages

| `MessageType` | Direction | Reliability / Channel | Schema `$ref` (`protocol-messages.schema.json#/$defs/...`) | Authority Rules & Validation | Possible `COMMAND_ERROR` Codes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CLOCK_PING` | `C -> S` | Unreliable / `RTCDataChannel` (`WSS` always-on `5000 ms` keepalive) | `ClockPingPayload` | Sends `{ pingSeq, clientSendTsMs }` for NTP-style RTT & clock offset estimation; `WSS` keepalive detects half-open cellular sockets within `3000 ms`. | — |
| `CLOCK_PONG` | `S -> C` | Unreliable / `RTCDataChannel` (`WSS` fallback) | `ClockPongPayload` | Echoes `{ pingSeq, clientSendTsMs, serverRxTsMs, serverTxTsMs }`. | — |
| `PLAYER_POSE_TELEMETRY` | `C <-> S` (relayed `S -> Room`) | Unreliable / `RTCDataChannel` (`WSS` fallback) | `PlayerPoseTelemetryPayload` | Carries `PoseTelemetry` (`arMode`, `calibratedYawRad`, `pitchRad`, `rollRad`, `local_pos_m` `[x,y,z] \| null`, `isAds`, `cvTargetVisibleCount`). Server stamps `serverRxTsMs`, stores in 500 ms rewind buffer, and relays to other room clients. | — |
| `WEAPON_FIRE_REQ` | `C -> S` | Reliable / `WSS` | `WeaponFireReqPayload` | Supports `action: "FIRE" | "RELOAD_START" | "VENT_HEAT"`. Server validates `ALIVE`/`FLASHED` (hip-fire allowed while `FLASHED`, ADS forced off; `RESPAWNING`/`ELIMINATED`/`SPECTATING` rejected), `!isOverheated`, `ammo_charge >= cost`, fire-rate interval; deducts `ammo_charge` and increments `heat_pct` (`100%` -> `OVERHEATED`). | `ERR_INVALID_PHASE`, `ERR_INSUFFICIENT_AMMO`, `ERR_WEAPON_OVERHEATED`, `ERR_PLAYER_FLASHED_OR_DOWN` |
| `WEAPON_FIRE_VFX_BROADCAST` | `S -> Room` | Reliable / `WSS` | `WeaponFireVfxBroadcastPayload` | Broadcasts muzzle origin, aim direction, and authoritative `ammo_charge` / `heat_pct` / `isOverheated` for 3D tracer VFX & HUD sync. | — |
| `HIT_CLAIM_REQ` | `C -> S` | Reliable / `WSS` | `HitClaimReqPayload` (`oneOf`: `HitClaimPvpPayload` \| `HitClaimPvePayload`) | Discriminated by `target_kind`: `PVP_PLAYER` (CV bbox, `hitZone`, optional `pelletHitsByZone`, `markerColorConfidence`, `pinholeRangeM`, `aimDirectionWorld`, `cvFrameTsMs`) vs `PVE_ENTITY` (`sourceType`, `entityId`, `subPartId`, `hitboxZone`, optional `pelletHitsByZone`, `impactPointM`, raycast). Server enforces `(playerId, shotSeq)` deduplication and `<= 250 ms` rewind. | `ERR_HIT_STALE_OR_OUT_OF_BOUNDS`, `ERR_WEAPON_OVERHEATED`, `ERR_INSUFFICIENT_AMMO` |
| `HIT_CONFIRMED_EVENT` | `S -> Room` | Reliable / `WSS` | `HitConfirmedEventPayload` | Authoritative damage result (`shotSeq` nullable for gadget splash), `sourceType`, `HitOutcome`, `damageApplied`, `isCrit`, `targetHpAfter`, `targetShieldAfter`, and `floatingNumberAnchorNorm` `[x,y]` for HUD floating damage numbers & hit-markers. | — |
| `TAG_CARD_EVENT` | `S -> Room` | Reliable / `WSS` | `TagCardEventPayload` | Emitted on player elimination; delivers `TagCard` (`attacker`, `victim`, `weaponOrGadgetId`, `distanceEstM`, `streak`, `isHeadshot`). | — |
| `GADGET_DEPLOY_REQ` | `C -> S` | Reliable / `WSS` | `GadgetDeployReqPayload` | Validates `ArmoryRules` (`allowExplosives` / `allowTacticalGadgets`), `explosiveCharges`/`tacticalCharges > 0`, and gadget cooldown; accepts optional `lockedTargetId` / `lockedTargetKind` & nullable `estimatedTargetRangeM`. `cooldown_device` vents `heat_pct -> 0` and applies `COOLDOWN_BOOST`. | `ERR_ARMORY_RULE_VIOLATION`, `ERR_GADGET_NO_CHARGES`, `ERR_GADGET_ON_COOLDOWN`, `ERR_PLAYER_FLASHED_OR_DOWN` |
| `GADGET_EVENT_BROADCAST` | `S -> Room` | Reliable / `WSS` | `GadgetEventBroadcastPayload` | Broadcasts `DEPLOYED`, `DETONATED`, `PULSE_APPLIED`, or `EXPIRED` for `frag_grenade`, `micro_rocket`, `flash_bang`, and `cooldown_device`, listing `affectedPlayerIds` / `affectedEntityIds`. | — |
| `STATUS_EFFECT_EVENT` | `S -> Room` | Reliable / `WSS` | `StatusEffectEventPayload` | Broadcasts `APPLIED`, `REFRESHED`, or `EXPIRED` for `FLASHED`, `OVERHEATED`, `COOLDOWN_BOOST`, `SHIELD_OVERCHARGE`, `RESPAWN_INVULN`, and `OVERCHARGE`, plus updated `combatState`, `heat_pct`, `ammo_charge`. | — |
| `SUPPLY_DROP_SPAWN` | `S -> Room` | Reliable / `WSS` | `SupplyDropSpawnPayload` | `S-DROP` spawns `SupplyDropEntity` (`DROP_AMMO_COOLING`, `DROP_SHIELD_REPAIR`, `DROP_ORDNANCE_PACK`, `DROP_OVERCHARGE`) across `SOLO_PVE`, `FFA_PVP`, and `TEAMS_PVP`. | — |
| `SUPPLY_DROP_CLAIM_REQ` | `C -> S` | Reliable / `WSS` | `SupplyDropClaimReqPayload` | Supports `claimPhase: "START" | "COMPLETE"` so `S-DROP` enforces server-timed `>= 1000 ms` Mode B claim channels and spatial proximity (Mode A `claimerPosM`) or bearing-ring alignment + `cvBeaconVisible` (Mode B). First valid `COMPLETE` wins atomically. | `ERR_SUPPLY_DROP_UNAVAILABLE`, `ERR_PLAYER_FLASHED_OR_DOWN` |
| `SUPPLY_DROP_CLAIMED` | `S -> Room` | Reliable / `WSS` | `SupplyDropClaimedPayload` | Broadcasts atomic winner and exact granted `ammo_charge`, `heat_pct`, `hp`, `shield`, gadget charges, and optional `grantedBuff` (`StatusEffectType` + `durationMs`). | — |
| `PVE_WAVE_EVENT` | `S -> Room` | Reliable / `WSS` | `PveWaveEventPayload` | `S-PVE` wave lifecycle (`WAVE_INCOMING`, `WAVE_ACTIVE`, `BOSS_WARNING`, `WAVE_CLEARED`) in `SOLO_PVE`. | — |
| `PVE_ENTITY_SNAPSHOT` | `S -> Room` | Reliable / `WSS` | `PveEntitySnapshotPayload` | 10 Hz authoritative state of active `drone_scout`, `drone_shield`, `drone_bomber`, and `boss_dreadnought` entities. | — |
| `PVE_ENTITY_ACTION` | `S -> Room` | Reliable / `WSS` | `PveEntityActionPayload` | Telegraphs and executes PvE enemy attacks (`TELEGRAPH_LASER`, `FIRE_BOLT`, `SHIELD_PULSE`, `BOMBER_CHARGE`, `BOSS_BARRAGE`). | — |
| `LEADERBOARD_DELTA` | `S -> Room` | Reliable / `WSS` | `LeaderboardDeltaPayload` | Emitted after kills, assists, or PvE wave clears to update live HUD scoreboard and `teamScores`. | — |

### 5.4 Discriminated `HIT_CLAIM_REQ` & Authoritative `COMMAND_ERROR` Semantics

1. **Discriminated `HIT_CLAIM_REQ` (`target_kind`)**:
   - Because PvP uses camera-space CV (`C-CV` MediaPipe Pose + optional team color ROI + pinhole range) while `SOLO_PVE` uses 3D Three.js scene raycasting (`C-REN` / `C-GAME`), `HIT_CLAIM_REQ` strictly discriminates its payload via `target_kind`:
     - `target_kind: "PVP_PLAYER"` requires `bboxNorm`, `hitZone` (`HEAD` | `TORSO` | `LIMB`), `markerColorConfidence`, `pinholeRangeM`, `aimDirectionWorld`, and `cvFrameTsMs` (with `aimOriginLocalM` present in `AR_MODE_WEBXR` and `null` in `AR_MODE_CAMERA_GYRO`, plus optional `pelletHitsByZone` for `blaster_scatter_shotgun`).
     - `target_kind: "PVE_ENTITY"` supports both `sourceType: "WEAPON"` (with `weaponId` and optional `pelletHitsByZone`) and `sourceType: "GADGET"` (with `gadgetId` + `gadgetInstanceId` and nullable `weaponId`), plus `entityId`, `subPartId` (`MAIN` | `LEFT_SHIELD_GEN` | `RIGHT_SHIELD_GEN`), `hitboxZone` (`CORE_WEAKPOINT` | `HULL` | `SHIELD`), `impactPointM`, `rayOriginM`, `rayDirection`, and `clientImpactTsMs`.
2. **Authoritative `COMMAND_ERROR` Handling**:
   - Clients may optimistically animate local blaster recoil, muzzle flash, and hit-marker anticipation, but **never** commit kills, damage, score, or Supply Drop rewards locally.
   - Whenever a client request violates phase, host-only permissions, `ArmoryRules`, `ammo_charge`, `heat_pct`, cooldowns, or lag bounds, `S-GATE` sends a unicast `COMMAND_ERROR` referencing `failedMsgId`, `failedMessageType`, a canonical `CommandErrorCode`, human-readable diagnostics, and optional `retryAfterMs`.
   - `C-GAME` rolls back any optimistic local ammo/heat/charge UI to the latest authoritative snapshot on receipt of `COMMAND_ERROR` or `WEAPON_FIRE_VFX_BROADCAST`.
