# 06 — Deployment, Security & Chrome Mobile Constraints

This document specifies the vendor-neutral containerized deployment topology, Secure Context and browser permission matrix, Chrome Android thermal/FPS/network budgets, anti-cheat and privacy controls, and observability/recovery mechanisms for **Light Wars AR**.

---

## 1. Vendor-Neutral Containerized Deployment Topology

All server-side components are packaged as standard **OCI (Docker) containers** with zero dependency on proprietary cloud-provider runtimes (no mandatory AWS, GCP, Azure, Vercel, or Cloudflare managed services). The stack runs identically on bare-metal Linux, Docker Compose, Nomad, or any standard Kubernetes distribution.

```mermaid
flowchart TB
    subgraph Clients["Player Browsers (Wi-Fi & 4G/5G Mobile Data)"]
        C1["Android Chrome<br/>(AR_MODE_WEBXR / AR_MODE_CAMERA_GYRO)"]
        C2["Cross-Platform Chrome / iOS WebKit<br/>(AR_MODE_CAMERA_GYRO / AR_MODE_DESKTOP_FALLBACK)"]
    end

    subgraph Edge["TLS & Static Edge Tier (OCI Containers)"]
        LB["TLS Edge & Reverse Proxy (S-GATE Front)<br/>Nginx / Caddy / Envoy<br/>HTTPS 443 + WSS 443"]
        STATIC["Static Asset Server (Nginx / Caddy)<br/>SPA + Three.js + MediaPipe WASM/TFLite<br/>Immutable Cache-Control + COOP/COEP"]
    end

    subgraph Compute["Authoritative Game & Signaling Tier (OCI Containers)"]
        NODE1["Node.js Game Pod 1<br/>ws/uWebSockets.js + node-datachannel/werift<br/>(S-GATE, S-DISC, S-ROOM, S-COMB, S-PVE, S-DROP)"]
        NODE2["Node.js Game Pod N<br/>(Sticky routing by room_code hash)"]
        REDIS["Optional Self-Hosted Redis<br/>(Multi-Pod room_code directory & discovery index)"]
    end

    subgraph Relay["Self-Hosted NAT Traversal Tier (OCI Container / Host-Net)"]
        COTURN["coturn STUN/TURN Server (S-RELAY)<br/>UDP/TCP 3478, TLS 5349, Relay UDP 49152-65535<br/>Ephemeral HMAC Shared-Secret Auth"]
    end

    C1 -->|"HTTPS GET (WASM/TFLite/SPA)"| LB
    C2 -->|"HTTPS GET (WASM/TFLite/SPA)"| LB
    LB -->|"Static Path Proxy"| STATIC

    C1 <-->|"WSS 443 (Control, Combat, ICE Signaling)"| LB
    C2 <-->|"WSS 443 (Control, Combat, ICE Signaling)"| LB
    LB <-->|"Sticky room_code / session WS"| NODE1
    LB <-->|"Sticky room_code / session WS"| NODE2

    C1 <-.->|"Optional RTCDataChannel (UDP Telemetry)"| NODE1
    C2 <-.->|"Optional RTCDataChannel (UDP Telemetry)"| NODE1
    C1 <-.->|"STUN / TURN Relay (CGNAT fallback)"| COTURN
    C2 <-.->|"STUN / TURN Relay (CGNAT fallback)"| COTURN
    COTURN <-.->|"Relayed UDP to Server WebRTC Port"| NODE1

    NODE1 <-->|"Optional Room Lookup / PubSub"| REDIS
    NODE2 <-->|"Optional Room Lookup / PubSub"| REDIS
    NODE1 -.->|"HMAC Credential Generation (Shared Secret)"| COTURN
```

### 1.1 Container, Port & Protocol Specification

| Component / Container | Subsystems Hosted | Network Ports & Protocols | Scaling & Routing Model |
| :--- | :--- | :--- | :--- |
| **Static Asset Edge** (`nginx:alpine` or `caddy`) | Static SPA, Three.js, MediaPipe `.wasm` / `.tflite` | Internal HTTP `8080` (fronted by TLS Edge `443`) | **Stateless horizontal**: Serve versioned assets with `Cache-Control: public, max-age=31536000, immutable` and `application/wasm` MIME type so mobile browsers cache ~8–15 MB of MediaPipe WASM/TFLite models across matches. |
| **TLS Edge Reverse Proxy** (`nginx` / `envoy` / `caddy`) | `S-GATE` TLS Edge | External `HTTPS/WSS 443` (TLS 1.3 / ALPN `h2`, `http/1.1`), HTTP `80` -> `301 HTTPS` | Terminates TLS; enforces connection/request rate limits; routes `WSS` upgrades using consistent hashing on query/header `room_code` (or session cookie) so all players in a room land on the same Node.js pod. |
| **Node.js Game & Signaling Server** (`node:22-slim`) | `S-GATE`, `S-DISC`, `S-ROOM`, `S-COMB`, `S-PVE`, `S-DROP` | Internal WS/HTTP `3000`; WebRTC UDP media/data range (e.g., `40000-40999/udp`) | **Single-instance or Sticky Multi-Pod**: Active match state (`S-ROOM`, `S-COMB`, `S-PVE`, `S-DROP`, `reconnectToken`) lives **strictly in-memory on a single pinned pod** for sub-millisecond tick access and is not checkpointed across pods. For multi-pod deployments, optional Redis stores `{ room_code -> pod_id }` and coarse discovery indexes (`S-DISC`) so new joins route to the pinned pod; an uncheckpointed pod crash cannot silently migrate active matches across pods (clients receive `ERR_ROOM_NOT_FOUND`). |
| **Self-Hosted `coturn` STUN/TURN** (`coturn/coturn`) | `S-RELAY` | `3478/udp`, `3478/tcp` (STUN/TURN), `5349/tcp` (TURNS over TLS for restrictive Wi-Fi), `49152-65535/udp` (relayed media/data) | **Stateless HMAC-REST**: Shares a rotated secret key (`TURN_STATIC_AUTH_SECRET`) with Node.js pods; requires zero database sync. Deployed with host networking or direct public IP mapping to avoid double-NAT inside container bridges. |
| **Optional Self-Hosted Redis** (`redis:7-alpine`) | `S-DISC` shared index (optional) | Internal `6379/tcp` (TLS/AUTH inside private network) | **Omitted in single-node deployments** (in-memory `Map` suffices for hundreds of concurrent rooms on 1 pod). Enabled only when horizontally scaling across >=2 Node.js pods. |

### 1.2 MediaPipe Cross-Origin & Caching Considerations

- **Immutable Model Caching**: MediaPipe Tasks Vision `.wasm` and `.tflite` model binaries are content-hashed and served with long-lived `immutable` cache headers plus Service Worker / Cache API pre-warming on lobby entry so players on metered 4G/5G connections never re-download CV models between matches.
- **WASM SIMD & Threads**: If multi-threaded WASM (`SharedArrayBuffer`) is enabled for `C-CV`, the Static Asset Edge serves `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers. If an embedded browser environment disables COOP/COEP, `C-CV` gracefully selects the single-threaded SIMD MediaPipe WASM binary (`VisionWorker` already isolates inference off the UI thread).

---

## 2. Secure Context & Browser Permission Matrix

WebXR, `getUserMedia`, Generic Sensor APIs, WebRTC, and Geolocation **strictly require a Secure Context** (`https://` and `wss://`, with `http://localhost` permitted solely for local development).

### 2.1 Cross-Browser Permission Matrix

| Capability / API | Chrome Android (Primary) | Desktop Chrome | iOS Safari / Chrome-on-iOS (WebKit) | Required For |
| :--- | :--- | :--- | :--- | :--- |
| **Camera (`getUserMedia` rear)** | Explicit user prompt (`facingMode: 'environment'`); blocked while WebXR `immersive-ar` holds exclusive camera | Explicit prompt (`webcam` fallback) | Explicit prompt (`facingMode: 'environment'`) | `AR_MODE_CAMERA_GYRO`, `AR_MODE_DESKTOP_FALLBACK`, PvP CV |
| **WebXR (`immersive-ar`)** | Prompted on `navigator.xr.requestSession('immersive-ar', { optionalFeatures: ['local-floor', 'dom-overlay', 'camera-access'] })`; governed by `Permissions-Policy: xr-spatial-tracking=(self)` | Typically `isSessionSupported === false` -> auto-fallback | Unsupported -> auto-fallback to Mode B | `AR_MODE_WEBXR` (Mode A) |
| **Motion / Orientation Sensors** | `AbsoluteOrientationSensor` / `RelativeOrientationSensor` (permissions `accelerometer`, `gyroscope`, `magnetometer` usually granted automatically in Chrome or via Permissions API) | Unavailable on most desktops -> `AR_MODE_DESKTOP_FALLBACK` | Requires **explicit user-gesture invocation** of `DeviceOrientationEvent.requestPermission()` -> `"granted"` | `AR_MODE_CAMERA_GYRO` 3DoF camera rig |
| **Coarse Geolocation** | Optional prompt (`enableHighAccuracy: false`, `maximumAge: 60000`) | Optional prompt | Optional prompt | Optional cross-carrier nearby room discovery (`DISCOVER_NEARBY_REQ`) |
| **Screen Wake Lock** | `navigator.wakeLock.request('screen')` (no prompt; requires active visible tab) | Supported (no prompt) | Supported on iOS 16.4+ | Prevents screen dimming during `CALIBRATING` / `ACTIVE` phases |

### 2.2 Permission Denial, Revocation & Recovery Flows

```text
User Taps "Enter AR Match" (Synchronous Gesture Handler Required for iOS WebKit)
  |--[0. iOS WebKit Activation Guard]-- Call DeviceOrientationEvent.requestPermission()
  |     SYNCHRONOUSLY FIRST inside tap handler BEFORE any `await` (isSessionSupported / getUserMedia)
  |     to preserve iOS WKWebView transient user activation!
  |--[1. Check Secure Context]--(!isSecureContext)--> Block w/ HTTPS Required Diagnostic
  |--[2. Probe WebXR immersive-ar]
  |     |--(Supported & Granted)
  |     |     |--[Mode == SOLO_PVE]------------------> Enter AR_MODE_WEBXR (6DoF)
  |     |     |--[Mode == PvP & camera-access OK]----> Enter AR_MODE_WEBXR (6DoF + GPU->CV Readback)
  |     |     |--[Mode == PvP & camera-access NULL]--> Cleanly end XR -> Fall back to AR_MODE_CAMERA_GYRO
  |     |--(Unsupported / Denied / ARCore Missing)--> Fall back to AR_MODE_CAMERA_GYRO
  |
  |--[3. In AR_MODE_CAMERA_GYRO: Acquire Camera + Sensors]
  |     |--(Camera Denied / Revoked mid-match)------> Pause combat UI, show non-fatal "Camera Access Required"
  |     |                                             re-request/settings guide + optional Spectate/Desktop toggle
  |     |--(Orientation Sensor Denied / Missing)----> Transition to AR_MODE_DESKTOP_FALLBACK (touch-drag aim)
  |
  |--[4. Optional Geolocation in Lobby]
        |--(Denied / Timed Out > 3s)---------------> Silent fallback to IP-prefix matching + 4-letter squad code
```

- **iOS WebKit Gesture Expiry Rule**: In iOS Safari and Chrome-on-iOS (`WKWebView`), awaiting `navigator.xr?.isSessionSupported(...)` or `navigator.mediaDevices.getUserMedia(...)` before requesting motion permissions consumes transient user activation and causes `DeviceOrientationEvent.requestPermission()` to throw `NotAllowedError`. `C-AR` MUST invoke `DeviceOrientationEvent.requestPermission()` synchronously as the first action inside the tap handler, and only then `await` WebXR / camera initialization.
- **Mid-Match Revocation Handling**: If Android OS revokes camera access or a user backgrounds Chrome (`visibilitychange -> hidden`), `C-AR` pauses camera capture, releases `WakeLock`, emits a `PLAYER_POSE_TELEMETRY` heartbeat pause notice, and re-acquires streams on `visibilitychange -> visible` within the `SESSION_RESUME_REQ` grace window.

---

## 3. Chrome Android & Mobile-Network Constraints and Budgets

### 3.1 Dual-Loop Frame Rate & CV Cadence Budgets

| Loop / Subsystem | Target Cadence | Hard Budget | Rationale |
| :--- | :--- | :--- | :--- |
| **Render & Input Loop (`C-REN`, `C-HUD`)** | **30–60 FPS** (display vsync / WebXR `xrSession.requestAnimationFrame`) | `<= 16.6 ms` (60 FPS) / `<= 33.3 ms` (30 FPS) | Keeps 3D blaster sway, laser tracers, ADS zoom, and touch firing responsive without motion sickness. |
| **Vision Worker Loop (`C-CV`)** | **10–15 Hz** (66–100 ms interval) | `<= 65 ms` per inference tick; **max 1 in-flight frame** | Prevents thermal runaway on mobile SoCs and prevents frame queuing latency when inference spikes. |
| **Pose Telemetry Uplink (`C-NET`)** | **15–20 Hz** (50–66 ms interval, delta-suppressed when stationary) | `< 40 kbps` total steady-state per client (uplink + downlink) | Fits comfortably within congested 4G/3G cellular uplinks without bufferbloat. |

### 3.2 Adaptive Thermal Degradation Ladder

Sustained WebGL2 rendering + rear-camera decoding + MediaPipe CV inference heats mobile SoCs rapidly. `C-AR` and `C-CV` monitor a rolling 10-frame Exponential Moving Average (EMA) of `cv_inference_ms` and render `frame_time_ms` as the **primary cross-platform thermal signals** (`navigator.getBattery()` is Chrome-Android-only and absent on iOS WebKit, so battery level acts strictly as an optional secondary hint where supported) and step smoothly down a **4-Tier Thermal Degradation Ladder** (with hysteresis—requiring 15 seconds of headroom before stepping back up):

| Thermal Tier | Trigger Condition | CV Input Resolution | CV Cadence | CV Model Mode | `C-REN` DPR & VFX Cap | Target Render FPS |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Tier 0 (Nominal)** | `cv_ms <= 45 ms`, `render_ms <= 18 ms` | `480 x 360` | `15 Hz` | MediaPipe Pose Landmarker (Lite/Full) + HSV/Lab Marker ROI | DPR cap `1.5`, full blaster barrel heat shader, laser trails, hit sparks | `60 FPS` |
| **Tier 1 (Warm)** | `cv_ms > 55 ms` OR `render_ms > 24 ms` for 5 s | `320 x 240` | `12 Hz` | MediaPipe Pose Landmarker (Lite) + Marker ROI | DPR cap `1.25`, halve particle count, disable secondary glow passes | `45–60 FPS` |
| **Tier 2 (Hot)** | `cv_ms > 75 ms` OR `render_ms > 33 ms` for 5 s | `240 x 180` | `10 Hz` | **Fallback to MediaPipe Person/Object Detector** (bounding-box + top-20% geometric head zone; drops full skeleton) | DPR cap `1.0`, minimal 2-triangle laser beams, disable shadows | `30 FPS` |
| **Tier 3 (Critical Thermal / Low Battery)** | `cv_ms > 110 ms` OR battery `< 15%` | `240 x 180` | `6–8 Hz` (bursts to `12 Hz` only while `ADS` or `FIRE` held) | Person/Object Detector only | DPR cap `1.0`, static emissive materials, keep HUD & network heartbeat intact | `30 FPS` |

### 3.3 Battery, Wake Lock & Cellular Network Mitigations

- **Screen Wake Lock**: Acquired upon entering `CALIBRATING` and released immediately on `POST_MATCH` / `CLOSED`, room exit, or `document.visibilityState === 'hidden'`.
- **Cellular CGNAT & UDP Throttling**: Mobile carriers routinely employ symmetric CGNAT that blocks direct STUN hole-punching and occasionally rate-limits UDP. `C-NET` runs ICE negotiation in parallel with an active `WSS` socket:
  - If `RTCDataChannel` fails to connect within **`3,000 ms`** (`fallbackTimeoutMs`), `C-NET` seamlessly stays on `WSS` (`WSS_FALLBACK`) for `PLAYER_POSE_TELEMETRY` without blocking match start.
  - On **Wi-Fi-to-5G handoff** (`iceConnectionState === 'disconnected'` or `WSS` socket drop), `C-NET` falls back to `WSS` immediately upon reconnect (`SESSION_RESUME_REQ`), triggers a single `iceRestart` (`RTC_OFFER`), and promotes back to `RTCDataChannel` only if the new path passes ICE connectivity checks.
- **Bandwidth Budget (< 40 kbps per client)**: `PLAYER_POSE_TELEMETRY` payloads omit redundant unchanged fields, use compact radians/meters rounded to 3 decimals, and suppress transmission below a 1 Hz keepalive when the player is stationary.

### 3.4 Photosensitivity & Accessibility Safeguards (`flash_bang` & Touch Ergonomics)

- **Flash Bang Optical Cap & `FLASHED` Combat Rules**: `flash_bang` detonations must not trigger photosensitive seizures or blind users dangerously in real-world movement spaces:
  - By default, `flash_bang` applies a **smooth 120 ms ramp-in** (never a 0 ms strobe flash), caps peak whiteout opacity at **`0.85`** with a soft warm-amber/desaturated blur vignette rather than harsh 100% `#FFFFFF` full-screen strobing, and decays smoothly over `1.5–3.0 s`.
  - When the OS/browser reports `prefers-reduced-motion: reduce` OR the player enables **"Photosensitivity Safe Mode"** in `C-HUD`, `flash_bang` switches to a **darkened tactical amber-static HUD interference overlay** (`0%` bright white flash) while preserving identical authoritative `FLASHED` gameplay status.
  - **Authoritative `FLASHED` Semantics**: While `FLASHED`, optical/audio impairment is applied and **ADS/AIM is disabled**, while **hip-fire remains allowed** (`ERR_PLAYER_FLASHED_OR_DOWN` applies to `RESPAWNING`, `ELIMINATED`, `SPECTATING`, or disallowed tactical states such as gadget deploy while down/impaired).
- **Ergonomic Touch & Color Accessibility**:
  - `ADS/AIM` (left thumb) and `FIRE` (right thumb) touch zones enforce a minimum `56 x 56 CSS px` (`>= 48dp`) hit area with `touch-action: none` and `user-select: none`.
  - Team indicators pair `#00E5FF` (`TEAM_ALPHA`) and `#FF3D00` (`TEAM_BRAVO`) with distinct geometric shapes (Cyan Diamond vs Crimson Chevron) so color-vision-deficient players distinguish targets cleanly.

---

## 4. Security, Anti-Cheat & Privacy Architecture

### 4.1 Ephemeral `coturn` Credentials (`S-RELAY`)

`coturn` is configured with `--use-auth-secret` (RFC-standard time-limited TURN REST authentication). Long-lived static TURN passwords are never shipped to browsers:
1. When a client joins or creates a room, `S-RELAY` constructs `username = "<expiry_unix_sec>:<session_id>"` (where `expiry_unix_sec = now + 600` s, a **600 s ephemeral credential TTL**).
2. `S-RELAY` computes `credential = base64(HMAC-SHA1(TURN_STATIC_AUTH_SECRET, username))`.
3. `S-GATE` delivers the `stun:` / `turn:` / `turns:` URIs and ephemeral credentials inside `RTC_ICE_CONFIG` over TLS `WSS`. Expired credentials are automatically rejected by `coturn`.

### 4.2 Transport Rate Limiting & Squad-Code Brute-Force Protection

| Attack Surface | Mitigation Control | Enforcement Point |
| :--- | :--- | :--- |
| **4-Letter Squad Code Enumeration** (`^[A-Z]{4}$`) | Max **5 failed `ROOM_JOIN_REQ` attempts per 60 s** per IP/session, followed by exponential cooldown (`30 s -> 120 s`) returning `COMMAND_ERROR` (`ERR_RATE_LIMITED`). Active rooms have a hard max TTL of **`2400 s` (`40 min`)**. | `S-GATE` + `S-DISC` |
| **Session Resume Hijack / Token Guessing** | `SESSION_RESUME_REQ` is rate-limited to **5 req/min/IP**; enforces an active-session hijack guard (`isConnected === false`, or explicit old-socket eviction only upon valid cryptographic `reconnectToken`); uses a **5 s dual-token overlap** (`T1` + `rotatedReconnectToken`) before invalidating `T1`. | `S-GATE` + `S-ROOM` |
| **WSS Flood / Oversized Payloads & Hit Replay** | Hard max frame size **16 KB** on `WSS`, **2 KB** on `RTCDataChannel`. Token-bucket limits: `WEAPON_FIRE_REQ` capped at weapon max RoF + 20% burst; `PLAYER_POSE_TELEMETRY` capped at `30 msg/s`; `HIT_CLAIM_REQ` capped at `25 msg/s` with **`(playerId, shotSeq)` single-claim deduplication**. | `S-GATE` + `S-COMB` |
| **Schema Injection / Prototype Pollution** | Every inbound envelope is validated against `schemas/protocol-messages.schema.json` (`additionalProperties: false`); unknown fields are rejected immediately with `COMMAND_ERROR` (`ERR_INVALID_SCHEMA`). | `S-GATE` |
| **Host Impersonation** | `ARMORY_RULES_UPDATE_REQ`, `MATCH_START_REQ`, and room-kick actions verify `sender_id === room.host_id`. Non-hosts receive `COMMAND_ERROR` (`ERR_NOT_HOST`). | `S-ROOM` |

### 4.3 Strict Server Authority Matrix

| Domain Mechanic | Client (`C-GAME` / `C-CV`) Role | Authoritative Server (`S-ROOM` / `S-COMB` / `S-PVE` / `S-DROP`) Role |
| :--- | :--- | :--- |
| **Weapon Stats & `ArmoryRules`** | Displays clamped stats in Gunsmith; submits IDs & upgrade tier integers (`0..3`). | Computes `ComputedWeaponStats` from server catalog; enforces `ArmoryRules` presets/toggles; rejects disallowed gadgets. |
| **Energy Ammo (`ammo_charge`) & Heat (`heat_pct`)** | Predicts local HUD bars and barrel glow immediately on fire/reload/vent. | Tracks canonical `ammo_charge`, `heat_pct`, and `OVERHEATED` lockout timer; rejects fire claims when empty or overheated. |
| **PvP / PvE Hit Damage & Eliminations** | Runs on-device CV (`PVP_PLAYER`) or 3D raycast (`PVE_ENTITY`); submits timestamped `HIT_CLAIM_REQ`. | Enforces `(playerId, shotSeq)` single-claim deduplication, rewinds history (`<= 250 ms`), verifies `ALIVE` / `RESPAWN_INVULN`, friendly fire, Mode A spatial bearing / Mode B angular plausibility, calculates damage, emits `HIT_CONFIRMED_EVENT` & `TAG_CARD_EVENT`. |
| **Explosives, `flash_bang` & `cooldown_device`** | Renders local throw arc/explosion VFX upon `GADGET_EVENT_BROADCAST`. | Validates gadget charge & cooldown, schedules server detonation timer, computes radial/cone splash & `STATUS_EFFECT_EVENT` (`FLASHED`, `COOLDOWN_BOOST`). |
| **Supply Drops (`S-DROP`)** | Renders beacon and sends `SUPPLY_DROP_CLAIM_REQ` when entering sector/range. | Spawns drops on authoritative schedule, grants claim atomically to **first valid claimant only**, applies `DROP_*` buffs. |
| **Leaderboard & `Top3Podium`** | Renders `LEADERBOARD_DELTA` and `MATCH_END_SUMMARY`. | Computes all scores, streaks, assists, and final `Top3Podium` rankings. |

### 4.4 Privacy & Data Minimization Guarantees

1. **100% On-Device Camera Processing**: Raw camera video streams (`MediaStream`, `XRWebGLBinding` textures, `ImageData`) never leave the player's browser. No screenshots, bounding-box crops, or embeddings are uploaded to the server or peers.
2. **Privacy-Safe Nearby Discovery (`S-DISC`)**:
   - Browser geolocation (if opted in) is truncated client-side to a **coarse geohash (`<= 6` chars, ~1.2 km x 0.6 km cell)** before leaving the device.
   - Server-observed client IP addresses are converted in memory into a **salted one-way hash of the `/24` IPv4 (or `/48` IPv6) prefix**; raw IPs and geohashes are **never** included in `DISCOVER_NEARBY_RES` or `ROOM_STATE_SNAPSHOT`.
   - **CGNAT & Dual-Stack Caveats**: Carrier CGNAT gateways may span city-wide `/24` or `/48` pools (producing regional false positives), and dual-stack IPv4/IPv6 peers may hash into separate families; hosts can set `discoverableNearby: false` (`code-only`) and rely on geohash (`<= 6` chars) or QR/4-letter code joins.
3. **Ephemeral Session Identity**: Players authenticate with ephemeral session IDs and display callsigns (`PlayerProfile`); zero email, phone number, or persistent account PII is required.

---

## 5. Observability, Health Probes & Failure Recovery

### 5.1 Session Resume & Disconnect Grace Window

Mobile players frequently experience 2–10 second connectivity blips when switching between Wi-Fi and cellular data or briefly backgrounding Chrome:
- Upon `ROOM_CREATE_RES` / `ROOM_JOIN_RES`, `S-ROOM` issues an opaque, high-entropy `reconnect_token` (scoped to `room_code` + `player_id`).
- If a player's `WSS` connection drops during `LOBBY`, `CALIBRATING`, or `ACTIVE`, `S-ROOM` places the player in a **Disconnect Grace Window** (**60 s** in lobby, **30 s** in active match) rather than immediately purging their score and loadout.
- On reconnect, `C-NET` sends `SESSION_RESUME_REQ` (`room_code`, `player_id`, `reconnect_token`, `last_seen_seq`). `S-GATE` / `S-ROOM` validates the token, rebinds the new `WSS` socket, pushes `SESSION_RESUME_RES` with a fresh `ROOM_STATE_SNAPSHOT`, re-issues `RTC_ICE_CONFIG` for WebRTC re-negotiation, and resumes combat seamlessly.
- If the grace window expires without resume, `S-ROOM` removes the player cleanly (and promotes a new host deterministically if the host departed).

### 5.2 Privacy-Preserving Telemetry (`telemetry-events.schema.json`)

The server and consenting clients emit structured diagnostic events conforming strictly to `schemas/telemetry-events.schema.json` (zero PII, zero camera pixels):

| Telemetry Event Category (`eventType`) | Canonical Schema Fields & Enums (`schemas/telemetry-events.schema.json`) | Operational Purpose |
| :--- | :--- | :--- |
| **`AR_CAPABILITY_REPORT`** (`ArCapabilityReportEvent`) | `arMode` (`AR_MODE_WEBXR` \| `AR_MODE_CAMERA_GYRO` \| `AR_MODE_DESKTOP_FALLBACK`), `webxrSupported`, `cameraAccessSupported`, `orientationSensorType` (`RELATIVE_ORIENTATION_SENSOR` \| `ABSOLUTE_ORIENTATION_SENSOR` \| `DEVICE_ORIENTATION_EVENT` \| `MOUSE_LOOK`), `deviceTier` (`HIGH` \| `MID` \| `LOW`), `fallbackReasonCode`, `clientPlatform` | Tracks real-world WebXR `camera-access` support vs Mode B fallback rates across Android Chrome, iOS WebKit, and Desktop Chrome. |
| **`CV_FRAME_BUDGET`** (`CvFrameBudgetEvent`) | `arMode`, `renderFps`, `cvHz`, `cvInferenceMsP50`, `cvInferenceMsP95`, `cvResolutionWidth`, `cvResolutionHeight`, `dprScale`, `thermalState` (`NOMINAL` \| `FAIR` \| `SERIOUS` \| `CRITICAL`) | Validates thermal ladder thresholds and CV worker latency on mid-tier Android devices. |
| **`NETWORK_TRANSPORT_HEALTH`** (`NetworkTransportHealthEvent`) | `activeTelemetryChannel` (`RTC_DATA_CHANNEL` \| `WSS_FALLBACK`), `iceCandidateType` (`HOST` \| `SRFLX` \| `PRFLX` \| `RELAY` \| `NONE`), `iceSetupMs`, `turnRelayed`, `rttMsP50`, `rttMsP95`, `packetLossPct`, `clockOffsetMs`, `iceRestartCount`, `fallbackReason` (`NONE` \| `ICE_TIMEOUT` \| `CELLULAR_HANDOFF_FAILED` \| `DATACHANNEL_CLOSED`) | Monitors `coturn` relay ratio across cellular CGNAT networks and detects carrier UDP blocking. |
| **`ANTICHEAT_AUDIT`** (`AntiCheatAuditEvent`) | `playerIdHash`, `rejectedMessageType`, `rejectionCode` (`STALE_HIT_CLAIM` \| `FIRE_RATE_VIOLATION` \| `OVERHEATED_WEAPON` \| `INSUFFICIENT_AMMO` \| `RANGE_OR_CONE_OUT_OF_BOUNDS` \| `TARGET_INVULNERABLE` \| `ARMORY_RULE_VIOLATION` \| `RATE_LIMIT_EXCEEDED`), `deltaLagMs`, `severity` (`LOW` \| `MEDIUM` \| `HIGH`) | Flags anomalous client behavior and tunes lag-rewind windows (`<= 250 ms`). |

### 5.3 Container Health, Readiness & Graceful Drain

- **Liveness Probe (`/healthz`)**: Returns HTTP `200` when the Node.js event loop lag is `< 200 ms` and process memory is within container limits.
- **Readiness Probe (`/readyz`)**: Returns HTTP `200` only after `schemas/*.schema.json` validators are compiled, `S-RELAY` HMAC secret is loaded, and (when enabled) Redis connectivity is healthy; returns HTTP `503` during graceful shutdown so the TLS Reverse Proxy stops routing new `ROOM_CREATE_REQ` traffic to a draining pod.
- **Graceful Shutdown (`SIGTERM`)**: Because active match state (`S-ROOM`, `S-COMB`, `reconnectToken`) resides in memory on a single pinned pod, a draining Node.js pod **never abruptly kills active matches**: on `SIGTERM`, it marks `/readyz -> 503` immediately to refuse new `ROOM_CREATE_REQ` traffic, allows in-flight matches to finish up to the graceful drain window (matching the `2400 s` active-match max TTL), and sends WebSocket close code `1012` (`Service Restart`) / drain notice **only after active matches conclude** (or when the drain window expires). Conversely, an uncheckpointed hard pod crash cannot silently resume across pods—clients reconnecting to a different pod receive `ERR_ROOM_NOT_FOUND` cleanly.
- **`coturn` Health Check**: Periodic UDP/TCP STUN Binding Request probe on port `3478` from container orchestrator; if `S-RELAY` is degraded, Node.js pods continue operating seamlessly with automatic client `WSS_FALLBACK`.
