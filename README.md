# Light Wars AR — Chrome WebAR Multiplayer Laser-Tag System Architecture

> **Deliverable Scope**: System Architecture, Design Decisions (ADRs), Subsystem Specifications, Protocol Contracts, and Declarative JSON Schemas (Draft 2020-12).
> **Integrity Mode**: Pure architecture & specification — **zero implementation code**, **zero proprietary/paid WebAR or multiplayer SaaS**, and **zero cloud-vendor lock-in**.

---

## 1. Executive System Overview

**Light Wars AR** is an open-web, multiplayer augmented-reality laser-tag game playable directly in **Android Chrome** and **cross-platform Chrome browsers** (Desktop Chrome, ChromeOS, and fallback browser environments) over standard internet connections (**Wi-Fi** and **cellular 4G/5G mobile data**), without requiring native app store installation or proprietary tracking/networking clouds.

### Core Design Goals (Mapped to R1–R3)

1. **Real-World Rear-Camera AR Overlay & Tactical Combat HUD (`R1`)**:
   - Live rear-camera feed rendered behind a real-time Three.js WebGL2 scene featuring a 3D animated blaster viewmodel (hip-fire and ADS/AIM interpolation, recoil kick, barrel thermal glow, muzzle flash, and 3D laser tracers).
   - Interactive DOM HUD (`C-HUD`) hosting dynamic crosshair, ADS/AIM and FIRE controls, dual **energy-ammo (`ammo_charge`) and thermal-heat (`heat_pct`)** mechanics, projected floating damage numbers, hit-markers (`HIT_BODY`, `HIT_CRIT_HEAD`, `HIT_SHIELD`, `HIT_ELIMINATION`), **Tag Cards**, live **Leaderboard**, **Top 3 Podium**, and cross-mode **Supply Drops**.
2. **Three Distinct Game Modes (`GameMode`) (`R1`)**:
   - `SOLO_PVE`: Single-player wave survival against 3D AR drones (`drone_scout`, `drone_shield`, `drone_bomber`) and multi-phase bosses (`boss_dreadnought`) anchored in the player's physical room.
   - `FFA_PVP`: Free For All for **2–4 players** sharing a physical arena.
   - `TEAMS_PVP`: Team tactical laser tag for **2–6 players (up to 3v3)** (`TEAM_ALPHA` vs `TEAM_BRAVO`).
3. **Zero-Friction Squad Joining & Nearby Discovery (`R1`, `R3`)**:
   - Instant **4-letter squad codes** (`^[A-Z]{4}$`) and shareable QR/deep-link URLs.
   - Privacy-preserving **multi-signal nearby discovery** working across both shared Wi-Fi NATs and mobile carrier data (combining server-observed masked IP prefixes and opt-in coarse geohash buckets).
4. **Gunsmith Customization, Gadgets & Host Authority (`R1`, `R2`)**:
   - Four distinct blasters (`blaster_pulse_rifle`, `blaster_scatter_shotgun`, `blaster_precision_rail`, `blaster_rapid_smg`), 5 Gunsmith attachment slots (`OPTIC`, `BARREL`, `CORE_BATTERY`, `COOLING_SHROUD`, `GRIP`), and bounded stat upgrades (`damage`, `fireRate`, `heatCapacity`, `coolingRate`, `adsStability`).
   - Host-enforced **Armory Rules** (`ArmoryRules` presets & toggles) validated server-side.
   - Explosives (`frag_grenade`, `micro_rocket`) and tactical gadgets (`flash_bang`, `cooldown_device`) engineered to resolve cleanly even across mixed 6DoF WebXR and 3DoF sensor-only devices.
5. **Open-Web, Self-Hostable & Cloud-Vendor-Neutral (`R2`, `R3`)**:
   - Built exclusively on W3C/WHATWG web standards (`WebXR Device API`, `getUserMedia`, `DeviceOrientationEvent` / Generic Sensor API, `WebGL2`, `WebAssembly`, `Web Workers`, `WebSockets`, `WebRTC RTCDataChannel`, `Geolocation API`, `Web Audio API`), open-source client libraries (`Three.js`, `MediaPipe Tasks Vision` WASM/TFLite models), and standard OCI-containerized server components (`Node.js` with `ws`/`uWebSockets.js` + `node-datachannel`/`werift`, self-hosted `coturn` STUN/TURN, reverse proxy, and optional Redis).

---

## 2. Explicit Non-Goals & Integrity Guardrails

| Guardrail Category | Explicit Constraint | Rationale |
| :--- | :--- | :--- |
| **No Implementation Code** | Zero `.js`, `.ts`, `.html`, `.css`, `.py`, or runnable app scaffolds; fenced blocks restricted to `mermaid`, `json`, `text`/`ascii`. | Guarantees pure pre-implementation system architecture reviewable on design merits. |
| **No Proprietary WebAR SaaS** | **Explicitly Excluded**: `8th Wall`, `Niantic Lightship / ARDK`, `Zappar`, `Blippar`, `Google ARCore Cloud Anchors`. | Prevents per-MAU licensing lock-in and proprietary tracking black boxes. |
| **No Proprietary Multiplayer SaaS** | **Explicitly Excluded**: `Photon`, `Agora`, `PubNub`, `Ably`, `LiveKit Cloud`, `PlayFab`, `Firebase`. | Keeps authoritative game state, room signaling, and NAT traversal 100% self-hostable. |
| **No Cloud-Vendor Lock-In** | No mandatory `AWS`, `GCP`, `Azure`, `Vercel`, or `Cloudflare` proprietary services (e.g., no Durable Objects or vendor API Gateways). | Runs identically on bare-metal Linux, Kubernetes, Docker Compose, or any OCI-compliant host. |
| **No Raw Camera Frame Transmission** | Video/image pixels are processed 100% on-device inside `VisionWorker` (`C-CV`); zero camera frames leave the player's browser. | Protects player privacy and avoids prohibitive cellular uplink bandwidth. |
| **No Required Physical Fiducial Bibs** | Players do not have to print AprilTag/ArUco markers to play PvP (optional colored team markers/jerseys enhance disambiguation). | Preserves instant drop-in laser-tag accessibility while supporting multi-signal CV + bearing corroboration. |

---

## 3. High-Level System Context & Container Architecture

The architecture uses an **Authoritative Star Topology** centered on a self-hosted Node.js game server, paired with on-device WebAR/CV execution on each Chrome client and a self-hosted `coturn` STUN/TURN relay for optional low-latency UDP `RTCDataChannel` telemetry.

```mermaid
C4Context
    title Light Wars AR — System Context & Container Architecture

    Person(p_webxr, "Player Chrome Client (Mode A: AR_MODE_WEBXR)", "Android Chrome w/ ARCore: 6DoF local-floor, dom-overlay, camera-access GPU->Worker readback")
    Person(p_gyro, "Player Chrome Client (Mode B: AR_MODE_CAMERA_GYRO)", "Android/Cross-Platform Chrome: getUserMedia rear cam + 3DoF orientation sensors")
    Person(p_desk, "Desktop / Fallback Client (AR_MODE_DESKTOP_FALLBACK)", "Desktop Chrome webcam + mouse-look testing & sensorless fallback")

    System_Boundary(edge_tier, "Vendor-Neutral Static & TLS Edge (OCI Containers)") {
        Container(static_edge, "Static Asset Edge (Nginx / Caddy)", "HTTPS / HTTP2", "Serves SPA shell, Three.js bundle, and MediaPipe WASM/TFLite models with immutable caching")
        Container(proxy_gate, "TLS Reverse Proxy (S-GATE Edge: Nginx / Envoy)", "HTTPS / WSS (443)", "Terminates TLS, enforces rate limits, routes sticky room_code WSS connections")
    }

    System_Boundary(app_tier, "Authoritative Game & Signaling Cluster (Node.js OCI Containers)") {
        Container(game_node, "Node.js Game & Signaling Server", "ws / uWebSockets.js + node-datachannel / werift", "Hosts S-GATE, S-DISC, S-ROOM, S-COMB, S-PVE, S-DROP; terminates WSS & Server-side RTCDataChannel")
        Container(redis_bus, "Optional Room Registry & Pub/Sub (Redis)", "TCP 6379 (Self-Hosted)", "Optional multi-instance room_code directory & coarse nearby-discovery index")
    }

    System_Boundary(nat_tier, "Self-Hosted NAT Traversal Tier (OCI Container)") {
        Container(coturn_srv, "coturn STUN/TURN Server (S-RELAY)", "UDP/TCP 3478, TLS 5349, UDP 49152-65535", "Ephemeral HMAC-authenticated ICE STUN/TURN relay for Client<->Server RTCDataChannel over CGNAT")
    }

    Rel(p_webxr, static_edge, "Fetches Three.js + MediaPipe WASM/TFLite", "HTTPS")
    Rel(p_gyro, static_edge, "Fetches Three.js + MediaPipe WASM/TFLite", "HTTPS")
    Rel(p_desk, static_edge, "Fetches static client assets", "HTTPS")

    Rel(p_webxr, proxy_gate, "Control, Lobby, Combat Claims & Signaling", "WSS (Reliable)")
    Rel(p_gyro, proxy_gate, "Control, Lobby, Combat Claims & Signaling", "WSS (Reliable)")
    Rel(p_desk, proxy_gate, "Control, Lobby, Combat Claims & Signaling", "WSS (Reliable)")

    Rel(proxy_gate, game_node, "Proxies WSS streams (sticky room routing)", "WS / HTTP")
    Rel(p_webxr, game_node, "High-rate PLAYER_POSE_TELEMETRY (optional, WSS fallback)", "RTCDataChannel (UDP via ICE/coturn)")
    Rel(p_gyro, game_node, "High-rate PLAYER_POSE_TELEMETRY (optional, WSS fallback)", "RTCDataChannel (UDP via ICE/coturn)")
    Rel(p_webxr, coturn_srv, "STUN binding / TURN relay if behind symmetric CGNAT", "STUN/TURN")
    Rel(p_gyro, coturn_srv, "STUN binding / TURN relay if behind symmetric CGNAT", "STUN/TURN")
    Rel(game_node, coturn_srv, "Generates time-limited HMAC TURN credentials", "Shared Secret")
    Rel(game_node, redis_bus, "Optional multi-pod room_code lookup & discovery sync", "RESP")
```

### Key Runtime Data Flows

1. **Client-Side AR & Vision Loop (On-Device)**:
   - `C-AR` probes capabilities and locks into `AR_MODE_WEBXR`, `AR_MODE_CAMERA_GYRO`, or `AR_MODE_DESKTOP_FALLBACK`.
   - `C-REN` renders the rear-camera backdrop, 3D blaster viewmodel, laser tracers, explosives, Supply Drop beacons, and PvE drones/bosses at **30–60 FPS**.
   - `C-CV` (`VisionWorker`) samples camera frames at a throttled **10–15 Hz** cadence (via `XRWebGLBinding.getCameraImage(xrView.camera)` FBO/PBO readback in `AR_MODE_WEBXR`, or `VideoFrame`/`ImageBitmap` transfer in `AR_MODE_CAMERA_GYRO`), running MediaPipe Pose/Person Detection + team color ROI matching + pinhole distance estimation.
2. **Client <-> Server Network Split**:
   - **Reliable Control & Combat Channel (`WSS`)**: Room creation/joining (`ROOM_CREATE_REQ`, `ROOM_JOIN_REQ`), nearby discovery (`DISCOVER_NEARBY_REQ`), calibration (`PLAYER_CALIBRATE_REQ`), Gunsmith & Armory Rules (`LOADOUT_UPDATE_REQ`, `ARMORY_RULES_UPDATE_REQ`), WebRTC signaling (`RTC_ICE_CONFIG`, `RTC_OFFER`, `RTC_ANSWER`, `RTC_ICE_CANDIDATE`), authoritative combat events (`WEAPON_FIRE_REQ`, `HIT_CLAIM_REQ`, `HIT_CONFIRMED_EVENT`, `TAG_CARD_EVENT`, `GADGET_DEPLOY_REQ`, `SUPPLY_DROP_*`, `PVE_*`), and session resume (`SESSION_RESUME_REQ`).
   - **High-Rate Telemetry Channel (`RTCDataChannel` with automatic `WSS` fallback)**: Unreliable, unordered Client <-> Authoritative Server `RTCDataChannel` carrying 15–20 Hz `PLAYER_POSE_TELEMETRY` packets (and optional `CLOCK_PING`/`CLOCK_PONG`), routed through `S-RELAY` (`coturn`) when mobile CGNAT blocks direct UDP.

---

## 4. Subsystem Responsibility Matrix

All documents and schemas reference these exact canonical subsystem identifiers:

### 4.1 Client Subsystems

| Subsystem ID | Canonical Name | Core Responsibilities | Primary Inputs / Outputs | Primary Specification |
| :--- | :--- | :--- | :--- | :--- |
| `C-AR` | `ARSessionManager` | WebXR `immersive-ar` (`dom-overlay`, `camera-access`) probing, `getUserMedia` rear-camera lifecycle, `AbsoluteOrientationSensor` / `DeviceOrientationEvent` fusion, fallback transitions, Wake Lock. | Camera/XR/Sensor APIs -> Pose matrix, `ARMode`, CV pixel source | [02-client-webar-and-rendering.md](./02-client-webar-and-rendering.md) |
| `C-REN` | `RenderPipeline` | Three.js WebGL2 scene graph, rear-camera backdrop, 3D blaster viewmodel (ADS lerp, recoil, barrel heat shader), 3D drones/bosses, Supply Drop beacons, projectiles & laser VFX, GPU->Worker FBO readback in Mode A. | Pose state, `C-GAME` VFX queue -> WebGL2 Canvas | [02-client-webar-and-rendering.md](./02-client-webar-and-rendering.md) |
| `C-HUD` | `HudOverlay` | Reactive DOM HUD (hosted in WebXR `dom-overlay` or viewport): dynamic crosshair, ADS/AIM & FIRE touch zones, `ammo_charge` / `heat_pct` bars, floating damage numbers, hit-markers, Tag Cards, Leaderboard, Top 3 Podium, Flash Bang whiteout/safe overlay, Gunsmith & Lobby UI. | `C-GAME` / `C-NET` UI state -> DOM Events (`WEAPON_FIRE_REQ`, `GADGET_DEPLOY_REQ`) | [02-client-webar-and-rendering.md](./02-client-webar-and-rendering.md) |
| `C-CV` | `VisionWorker` | Dedicated Web Worker running MediaPipe Pose Landmarker (with thermal Person/Object detector fallback), HSV/Lab team marker ROI classifier, pinhole range estimator, and crosshair intersection scoring at 10–15 Hz. | Downsampled frame buffer -> CV candidate targets, bounding boxes, pinhole range | [03-hit-detection-and-gameplay-systems.md](./03-hit-detection-and-gameplay-systems.md) |
| `C-GAME` | `ClientGameplayController` | Local weapon firing cadence, dual `ammo_charge` / `heat_pct` prediction, ADS & recoil state, PvE Three.js raycasting, PvP CV claim assembly (`HIT_CLAIM_REQ`), gadget trajectory/deploy predictions, audio cues. | HUD inputs, `C-CV` detections, Server events -> `C-NET` requests & `C-REN`/`C-HUD` updates | [03-hit-detection-and-gameplay-systems.md](./03-hit-detection-and-gameplay-systems.md) |
| `C-NET` | `NetworkClient` | `WSS` connection management, `SESSION_RESUME_REQ` reconnect logic, Client<->Server `RTCDataChannel` ICE negotiation & `WSS` fallback, NTP-style `CLOCK_PING`/`CLOCK_PONG` offset tracking, remote pose jitter buffer. | `C-GAME` payloads, `S-GATE` frames -> Authoritative snapshots & remote entity interpolation | [04-multiplayer-protocol-and-networking.md](./04-multiplayer-protocol-and-networking.md) |

### 4.2 Server Subsystems

| Subsystem ID | Canonical Name | Core Responsibilities | Primary Inputs / Outputs | Primary Specification |
| :--- | :--- | :--- | :--- | :--- |
| `S-GATE` | `GatewayServer` | TLS termination edge + Node.js `ws`/`uWebSockets.js` & `node-datachannel`/`werift` transport termination, JSON Schema envelope validation, rate limiting, `SESSION_RESUME_REQ` token validation, `RTC_OFFER`/`RTC_ANSWER` signaling. | Raw `WSS` / `RTCDataChannel` frames -> Validated envelopes dispatched to room/discovery | [04-multiplayer-protocol-and-networking.md](./04-multiplayer-protocol-and-networking.md), [06-deployment-security-and-constraints.md](./06-deployment-security-and-constraints.md) |
| `S-DISC` | `DiscoveryService` | Collision-free 4-letter squad code (`^[A-Z]{4}$`) allocator, TTL expiration, brute-force throttling, and multi-signal nearby room matching (masked IP `/24`/`/48` hash + opt-in coarse geohash bucket). | `ROOM_CREATE_REQ`, `DISCOVER_NEARBY_REQ` -> `ROOM_CREATE_RES`, `DISCOVER_NEARBY_RES` | [04-multiplayer-protocol-and-networking.md](./04-multiplayer-protocol-and-networking.md) |
| `S-ROOM` | `RoomManager` | Room lifecycle (`LOBBY`, `CALIBRATING`, `COUNTDOWN`, `ACTIVE`, `POST_MATCH`, `CLOSED`), player capacity enforcement (`SOLO_PVE`: 1, `FFA_PVP`: 2–4, `TEAMS_PVP`: 2–6), team assignment, calibration barrier, Gunsmith clamping, Host `ArmoryRules` enforcement. | `ROOM_JOIN_REQ`, `TEAM_SELECT_REQ`, `PLAYER_CALIBRATE_REQ`, `LOADOUT_UPDATE_REQ`, `ARMORY_RULES_UPDATE_REQ` | [03-hit-detection-and-gameplay-systems.md](./03-hit-detection-and-gameplay-systems.md), [04-multiplayer-protocol-and-networking.md](./04-multiplayer-protocol-and-networking.md) |
| `S-COMB` | `CombatAuthority` | Single source of truth for player HP/shield, `ammo_charge`, `heat_pct`, `OVERHEATED` lockouts, lag-rewound `HIT_CLAIM_REQ` corroboration (`PVP_PLAYER` & `PVE_ENTITY`), explosives (`frag_grenade`, `micro_rocket`), `flash_bang`, `cooldown_device`, `TAG_CARD_EVENT`, `LEADERBOARD_DELTA`, `MATCH_END_SUMMARY`. | `WEAPON_FIRE_REQ`, `HIT_CLAIM_REQ`, `GADGET_DEPLOY_REQ`, `PLAYER_POSE_TELEMETRY` -> Authoritative combat events | [03-hit-detection-and-gameplay-systems.md](./03-hit-detection-and-gameplay-systems.md), [04-multiplayer-protocol-and-networking.md](./04-multiplayer-protocol-and-networking.md) |
| `S-PVE` | `PveWaveDirector` | `SOLO_PVE`-only wave progression, spawn choreography, and AI state machines for `drone_scout`, `drone_shield`, `drone_bomber`, and `boss_dreadnought` (flanking, shield arcs, boss phases, weakpoints). | Match tick, player pose/hits -> `PVE_WAVE_EVENT`, `PVE_ENTITY_SNAPSHOT`, `PVE_ENTITY_ACTION` | [03-hit-detection-and-gameplay-systems.md](./03-hit-detection-and-gameplay-systems.md) |
| `S-DROP` | `SupplyDropDirector` | Cross-mode Supply Drop scheduler and claim authority serving `SOLO_PVE`, `FFA_PVP`, and `TEAMS_PVP`; spawns `DROP_AMMO_COOLING`, `DROP_SHIELD_REPAIR`, `DROP_ORDNANCE_PACK`, and `DROP_OVERCHARGE`; validates proximity/bearing claims. | Match clock, `SUPPLY_DROP_CLAIM_REQ` -> `SUPPLY_DROP_SPAWN`, `SUPPLY_DROP_CLAIMED` | [03-hit-detection-and-gameplay-systems.md](./03-hit-detection-and-gameplay-systems.md) |
| `S-RELAY` | `NatRelayInfra` | Self-hosted `coturn` STUN/TURN deployment and short-lived HMAC REST credential generator (`RTC_ICE_CONFIG`) enabling Client<->Authoritative Server `RTCDataChannel` across carrier CGNAT and firewalls. | Session auth -> Ephemeral ICE server list + time-limited TURN credentials | [04-multiplayer-protocol-and-networking.md](./04-multiplayer-protocol-and-networking.md), [06-deployment-security-and-constraints.md](./06-deployment-security-and-constraints.md) |

---

## 5. Canonical Domain & Protocol Conventions

- **AR Session Modes**: `AR_MODE_WEBXR`, `AR_MODE_CAMERA_GYRO`, `AR_MODE_DESKTOP_FALLBACK`.
- **Game Modes (`GameMode`)**: `SOLO_PVE` (1 player), `FFA_PVP` (2–4 players), `TEAMS_PVP` (2–6 players, up to 3v3: `TEAM_ALPHA` `#00E5FF` vs `TEAM_BRAVO` `#FF3D00`).
- **Weapons (`WeaponId`)**: `blaster_pulse_rifle`, `blaster_scatter_shotgun`, `blaster_precision_rail`, `blaster_rapid_smg`.
- **Gunsmith Slots (`AttachmentSlot`)**: `OPTIC`, `BARREL`, `CORE_BATTERY`, `COOLING_SHROUD`, `GRIP`.
- **Upgrade Stats (`UpgradeStatKey`)**: `damage`, `fireRate`, `heatCapacity`, `coolingRate`, `adsStability` (tiers `0..maxUpgradeTier`, max `3`).
- **Gadgets (`GadgetId`)**: `frag_grenade`, `micro_rocket`, `flash_bang`, `cooldown_device`.
- **Supply Drops (`SupplyDropType`)**: `DROP_AMMO_COOLING`, `DROP_SHIELD_REPAIR`, `DROP_ORDNANCE_PACK`, `DROP_OVERCHARGE`.
- **Units & Wire Conventions**: SI meters (`_m`), milliseconds (`_ms`), radians (`_rad`) or explicit degrees (`_deg`), percentages (`_pct`), UTC epoch ms for timestamps, and strict `additionalProperties: false` on JSON Schema Draft 2020-12 protocol envelopes.

---

## 6. Document & Schema Navigation Index

### Architecture Documents

| Document | Title | Scope |
| :--- | :--- | :--- |
| [01-architecture-decisions.md](./01-architecture-decisions.md) | **Architecture Decision Records (ADRs)** | `ADR-001` through `ADR-007`: Chrome WebAR stack vs open-web alternatives, trade-off matrices, SaaS exclusions, and fallback triggers. |
| [02-client-webar-and-rendering.md](./02-client-webar-and-rendering.md) | **Client WebAR & Rendering Pipeline** | `C-AR`, `C-REN`, `C-HUD`: Dual-mode AR state machine, Mode A `camera-access` GPU->Worker readback, coordinate frames, Three.js blaster/VFX & DOM HUD. |
| [03-hit-detection-and-gameplay-systems.md](./03-hit-detection-and-gameplay-systems.md) | **Hit Detection & Gameplay Systems** | `C-CV`, `C-GAME`, `S-COMB`, `S-PVE`, `S-DROP`: MediaPipe Pose/marker PvP pipeline, mixed Mode A/B spatial model, weapons, Gunsmith, Armory Rules, gadgets, PvE waves, Supply Drops. |
| [04-multiplayer-protocol-and-networking.md](./04-multiplayer-protocol-and-networking.md) | **Multiplayer Protocol & Networking** | `C-NET`, `S-GATE`, `S-DISC`, `S-ROOM`, `S-RELAY`: Star topology, 4-letter codes, nearby discovery, `coturn` ICE signaling, `WSS` fallback, clock sync, full message catalog. |
| [05-data-schemas.md](./05-data-schemas.md) | **Data Models & Schema Specifications** | JSON Schema Draft 2020-12 design rationale, entity-relationship model, invariants, and illustrative payloads. |
| [06-deployment-security-and-constraints.md](./06-deployment-security-and-constraints.md) | **Deployment, Security & Mobile Constraints** | Cloud-neutral OCI deployment, permissions, Chrome Android FPS/thermal budgets, anti-cheat, privacy, observability, and recovery. |
| [07-traceability-matrix.md](./07-traceability-matrix.md) | **End-to-End Traceability Matrix** | Point-by-point mapping of `R1`–`R3` and acceptance criteria to documents, sections, ADRs, messages, and schemas. |

### Declarative JSON Schemas (Draft 2020-12)

| Schema File | Scope |
| :--- | :--- |
| [schemas/entities.schema.json](./schemas/entities.schema.json) | `PlayerProfile`, `PlayerMatchState`, `PoseTelemetry`, `PveEnemyEntity`, `SupplyDropEntity`, `ProjectileOrDeployableEntity` |
| [schemas/loadout-armory.schema.json](./schemas/loadout-armory.schema.json) | `WeaponDefinition`, `AttachmentDefinition`, `StatUpgradeDefinition`, `PlayerLoadout`, `ArmoryRules`, `GadgetDefinition`, `ComputedWeaponStats` |
| [schemas/match-room.schema.json](./schemas/match-room.schema.json) | `RoomState`, `NearbyRoomSummary`, `MatchConfig`, `CalibrationState`, `LeaderboardEntry`, `Top3Podium`, `TagCard` |
| [schemas/protocol-messages.schema.json](./schemas/protocol-messages.schema.json) | `ProtocolEnvelope` and discriminated union of all canonical `MessageType` payloads |
| [schemas/telemetry-events.schema.json](./schemas/telemetry-events.schema.json) | Privacy-preserving diagnostic, CV performance, ICE fallback, and anti-cheat audit events |
