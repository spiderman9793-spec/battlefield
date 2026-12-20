# 01 — Architecture Decision Records (ADRs)

This document formalizes the seven foundational architectural decisions (`ADR-001` through `ADR-007`) for **Light Wars AR**. Every decision evaluates the proposed open-web Chrome WebAR stack against concrete open-web alternatives, documents explicit trade-offs across latency, thermal/battery budget, cross-platform compatibility, self-hosting complexity, and anti-cheat reliability, and defines deterministic fallback triggers.

> **Policy Compliance Note**: Paid or proprietary WebAR and multiplayer SaaS platforms (`8th Wall`, `Niantic Lightship / ARDK`, `Zappar`, `Blippar`, `Google ARCore Cloud Anchors`, `Photon`, `Agora`, `PubNub`, `Ably`, `LiveKit Cloud`, `PlayFab`, `Firebase`) are **explicitly excluded** per system constraints and appear only as rejected non-compliant baselines.

---

## ADR Index

| ADR ID | Decision Topic | Selected Architecture | Primary Subsystems |
| :--- | :--- | :--- | :--- |
| [ADR-001](#adr-001-ar-session--camera-tracking-abstraction) | AR Session & Camera Tracking Abstraction | Dual-Mode Engine (`AR_MODE_WEBXR` w/ `dom-overlay` + `camera-access` GPU->Worker readback vs `AR_MODE_CAMERA_GYRO` + `AR_MODE_DESKTOP_FALLBACK`) | `C-AR`, `C-REN`, `C-CV` |
| [ADR-002](#adr-002-3d-rendering--interactive-hud-pipeline) | 3D Rendering & Interactive HUD Pipeline | Three.js WebGL2 Renderer + Reactive HTML/CSS DOM HUD (`dom-overlay` / viewport) | `C-REN`, `C-HUD` |
| [ADR-003](#adr-003-pvppve-hit-detection--multi-device-physical-space-sync) | PvP/PvE Hit Detection & Multi-Device Physical-Space Sync | On-device MediaPipe Pose/Person Worker + HSV/Lab marker ROI + calibrated heading/pinhole range + mixed 6DoF/3DoF spatial resolution + server corroboration | `C-CV`, `C-GAME`, `S-COMB`, `S-PVE`, `S-DROP` |
| [ADR-004](#adr-004-multiplayer-transport--server-authority-topology) | Multiplayer Transport & Server Authority Topology | Authoritative Node.js Star (`WSS` reliable + Client<->Server `RTCDataChannel` via `node-datachannel`/`werift` + `coturn` + `WSS` fallback) | `C-NET`, `S-GATE`, `S-RELAY` |
| [ADR-005](#adr-005-squad-joining--nearby-discovery-over-wi-fi--mobile-data) | Squad Joining & Nearby Discovery Over Wi-Fi / Mobile Data | 4-letter squad codes (`^[A-Z]{4}$`) + QR/deep-link + Multi-signal server-matched IP prefix (`/24`/`/48`) & opt-in coarse geohash | `S-DISC`, `S-ROOM`, `C-NET` |
| [ADR-006](#adr-006-hit-validation-latency-compensation--anti-cheat-authority) | Hit Validation, Latency Compensation & Anti-Cheat Authority | Server-authoritative state + lag-rewound bounded client-assisted `HIT_CLAIM_REQ` (`PVP_PLAYER` vs `PVE_ENTITY`) | `C-GAME`, `S-COMB`, `S-PVE` |
| [ADR-007](#adr-007-weapon-balance-gunsmith-upgrades--host-armory-rules) | Weapon Balance, Gunsmith Upgrades & Host Armory Rules | Server-owned declarative catalog + bounded stat clamping + Host `ArmoryRules` enforcement | `C-GAME`, `S-ROOM`, `S-COMB` |

---

## ADR-001: AR Session & Camera Tracking Abstraction

- **Status**: Accepted
- **Drivers**: Instant browser-based AR on Android Chrome and cross-platform Chrome; hardware camera access for PvP computer vision (`C-CV`); 6DoF spatial anchoring in `SOLO_PVE` when available; graceful degradation on devices lacking ARCore/WebXR.
- **Affected Subsystems**: `C-AR` (`ARSessionManager`), `C-REN` (`RenderPipeline`), `C-CV` (`VisionWorker`).

### Context

Light Wars AR must overlay a 3D blaster, drones, Supply Drops, and projectiles onto a live rear-camera feed. On Android Chrome with Google Play Services for AR (ARCore), the **WebXR Device API** (`immersive-ar`) provides 6DoF (`local-floor` / `local`) tracking. However, two critical platform realities constrain WebXR:
1. **Camera Exclusivity**: When an `immersive-ar` WebXR session is active on Android Chrome, ARCore acquires exclusive hardware ownership of the rear camera. Calling `navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })` concurrently fails (`NotReadableError`) or stalls the video stream, starving `C-CV` of frames needed for PvP player detection. Access to raw camera imagery during `immersive-ar` requires the WebXR Raw Camera Access module (`camera-access` optional feature + `XRWebGLBinding.getCameraImage(xrView.camera)`, accepting an `XRCamera`), which yields a GPU `WebGLTexture` rather than a CPU frame.
2. **Cross-Platform Fragmentation**: Desktop Chrome, ChromeOS, many mid/low-tier Android phones without ARCore certification, and iOS browsers (WebKit) do not support WebXR `immersive-ar` (`navigator.xr.isSessionSupported('immersive-ar') === false`).

### Options Evaluated

- **Proposed Option — Dual-Mode AR Engine (`AR_MODE_WEBXR` + `AR_MODE_CAMERA_GYRO` + `AR_MODE_DESKTOP_FALLBACK`)**:
  - **Mode A (`AR_MODE_WEBXR`)**: Used when `immersive-ar` is supported. Requests `local-floor` (fallback `local`), `dom-overlay`, and in PvP modes (`FFA_PVP`, `TEAMS_PVP`) requires `camera-access` so `C-REN` can copy `XRWebGLBinding.getCameraImage(xrView.camera)` into a downsampled offscreen FBO and perform throttled (10–15 Hz) async PBO / `gl.readPixels` transfer to `VisionWorker` (`C-CV`). In `SOLO_PVE`, `C-CV` is unnecessary for drone hit detection, so Mode A runs even if `camera-access` is absent.
  - **Mode B (`AR_MODE_CAMERA_GYRO`)**: Used automatically whenever WebXR `immersive-ar` is unsupported, denied, or lacks `camera-access` during a PvP match. Uses `getUserMedia({ video: { facingMode: 'environment' } })` rendered onto a Three.js background video plane, paired with `AbsoluteOrientationSensor` (Generic Sensor API) or `DeviceOrientationEvent` (`alpha`/`beta`/`gamma`) 3DoF camera rig and virtual floor plane (`y = -1.55 m`).
  - **Desktop Fallback (`AR_MODE_DESKTOP_FALLBACK`)**: Webcam (or synthetic grid backdrop if no camera) + mouse-look pointer drag for cross-platform desktop Chrome playtesting/spectating.
- **Alternative 1 — Pure `getUserMedia` + 3DoF Orientation Sensors Only (No WebXR)**:
  - Always use `getUserMedia` + `AbsoluteOrientationSensor` / `DeviceOrientationEvent` across all devices. Simpler single code path, avoids GPU readback, but loses 6DoF metric translation (`local-floor`) in `SOLO_PVE` and spatial stability when dodging behind physical cover.
- **Alternative 2 — Pure WebXR `immersive-ar` Only (No Sensor Fallback)**:
  - Require WebXR `immersive-ar` everywhere. Breaks completely on Desktop Chrome, iOS browsers, and non-ARCore Android devices, failing R1/R3 cross-platform playability.
- **Alternative 3 — Open-Source WASM Visual SLAM / Marker Tracking (e.g., MindAR / AR.js)**:
  - Run CPU/WASM optical-flow SLAM or marker tracking in-browser on `getUserMedia` frames alongside MediaPipe Pose. Running both WASM visual SLAM and MediaPipe Pose simultaneously at 30–60 FPS on mid-range Android phones saturates CPU/thermal headroom within 2–3 minutes.
- **Rejected Proprietary SaaS**: `8th Wall`, `Niantic Lightship / ARDK`, `Zappar`, `Blippar` (all excluded per zero-SaaS guardrail).

### Trade-Off Comparison Matrix

| Criterion | Proposed: Dual-Mode (`AR_MODE_WEBXR` + `AR_MODE_CAMERA_GYRO` + `AR_MODE_DESKTOP_FALLBACK`) | Alt 1: Pure `getUserMedia` + 3DoF Sensors | Alt 2: Pure WebXR `immersive-ar` | Alt 3: WASM SLAM (MindAR/AR.js) + MediaPipe |
| :--- | :--- | :--- | :--- | :--- |
| **Latency** | Low: Mode A native ARCore pose (<10 ms); Mode B sensor latency ~10–16 ms; GPU->Worker readback adds ~4–8 ms on 10–15 Hz CV path only | Low sensor latency (~10–16 ms); zero GPU->CPU readback overhead | Lowest pose latency (<10 ms), no sensor fusion code | High: dual CV/SLAM pipelines contend for main/worker threads (35–70 ms+) |
| **Thermal / Battery** | Moderate-High in Mode A w/ `camera-access`, mitigated by throttling FBO readback to 10–15 Hz at 480x360->240x180; Moderate in Mode B | Lowest thermal draw among AR modes (hardware video decode + 10–15 Hz CV) | High (ARCore continuous VIO) | Very High (continuous CPU/WASM feature extraction + MediaPipe causes rapid throttling) |
| **Chrome Android & Cross-Platform Compatibility** | **Highest**: 6DoF on ARCore Android Chrome, 3DoF on non-ARCore Android & iOS WebKit, mouse-look on Desktop Chrome | High across mobile & desktop, but never unlocks 6DoF on capable Android phones | Poor: fails on non-ARCore Android, iOS, and Desktop Chrome | Moderate: fragile under fast motion blur; poor indoor featureless-wall tracking |
| **Self-Hosting Complexity** | Zero external infra beyond static SPA/WASM assets | Zero external infra | Zero external infra | Zero external infra (larger WASM bundle) |
| **Anti-Cheat / Reliability** | High: deterministic capability probe prevents silent black-screen camera lockouts | High reliability, lower spatial fidelity (no `local_pos_m`) | Fails completely when `camera-access` or ARCore is unavailable | Low tracking stability under rapid laser-tag turns |

### Final Decision

Adopt the **Dual-Mode AR Engine** (`AR_MODE_WEBXR` primary on capable Android Chrome, `AR_MODE_CAMERA_GYRO` seamless fallback, `AR_MODE_DESKTOP_FALLBACK` for sensorless desktop browsers). Enforce the **PvP `camera-access` Gate**: Mode A is permitted in `FFA_PVP` and `TEAMS_PVP` **only** if WebXR `camera-access` initializes cleanly and supplies readable frames to `C-CV`; otherwise `C-AR` automatically enters `AR_MODE_CAMERA_GYRO`.

### Consequences

- **Positive**: Delivers native 6DoF `local-floor` immersion in `SOLO_PVE` and supported PvP Android devices while guaranteeing 100% reach across non-ARCore Android, iOS, and Desktop Chrome.
- **Negative / Mitigations**: Increases client pipeline complexity across two camera-frame ingestion paths (`WebGLTexture` FBO/PBO readback vs `VideoFrame`/`ImageBitmap`). Mitigated by isolating camera acquisition behind `C-AR` and normalizing outputs to a single calibrated `PoseTelemetry` + downsampled `ImageData` worker contract.

### Verification & Failure Fallback Triggers

- **Trigger 1 (`immersive-ar` unsupported or user denies XR)**: Transition immediately to `AR_MODE_CAMERA_GYRO`.
- **Trigger 2 (PvP mode active and `camera-access` missing or `XRWebGLBinding.getCameraImage(xrView.camera)` yields 3 consecutive null/black frames or > 500 ms readback stall)**: Tear down XR session cleanly and switch to `AR_MODE_CAMERA_GYRO` so `getUserMedia` + `C-CV` remain operational.
- **Trigger 3 (Orientation sensors missing or denied on desktop/iOS)**: Transition to `AR_MODE_DESKTOP_FALLBACK` (touch/mouse drag look) and emit `AR_CAPABILITY_REPORT` telemetry.

---

## ADR-002: 3D Rendering & Interactive HUD Pipeline

- **Status**: Accepted
- **Drivers**: Crisp responsive UI controls (`ADS/AIM`, `FIRE`, Gunsmith, Leaderboard, Tag Cards, Top 3 Podium) over 60 FPS WebGL2 3D blaster/VFX; compatibility with WebXR `dom-overlay`.
- **Affected Subsystems**: `C-REN` (`RenderPipeline`), `C-HUD` (`HudOverlay`).

### Context

Light Wars AR combines complex 3D world-space visuals (animated 3D blaster with heat-glow shaders, laser beam tracers, drones/bosses, Supply Drop beacons, explosion VFX) with dense, interactive 2D tactical HUD elements (dynamic crosshair, ergonomic thumb zones for `ADS/AIM` and `FIRE`, dual `ammo_charge`/`heat_pct` bars, floating damage numbers, hit-markers, Tag Cards, Leaderboard, Top 3 Podium, Gunsmith modal, and Flash Bang optical overlay).

### Options Evaluated

- **Proposed Option — Three.js WebGL2 Renderer (`C-REN`) + Reactive HTML/CSS DOM HUD (`C-HUD`)**:
  - Three.js renders all 3D geometry and camera passthrough onto a full-viewport WebGL2 canvas. HTML/CSS renders all 2D UI, projected floating damage numbers (`CSS transform: translate3d(...)`), Tag Cards, and Gunsmith panels inside the WebXR `dom-overlay` root in `AR_MODE_WEBXR` or a standard z-indexed overlay container in `AR_MODE_CAMERA_GYRO` / `AR_MODE_DESKTOP_FALLBACK`.
- **Alternative 1 — Pure WebGL / Three.js Canvas-Rendered UI (MSDF Text & Plane Sprites)**:
  - Render buttons, menus, leaderboards, and damage numbers inside WebGL planes/sprites. Eliminates DOM overlay differences, but Gunsmith loadouts, scrollable leaderboards, accessible touch targets, and crisp HiDPI fonts require heavy custom UI layout code and lack native CSS `prefers-reduced-motion` / accessibility semantics.
- **Alternative 2 — Raw WebGL2 Without a 3D Engine**:
  - Custom GLSL shader/matrix/glTF loader pipeline without Three.js. Saves ~150 KB gzipped bundle size, but incurs extreme engineering risk for glTF skeletal animation, raycasting, and WebXR camera synchronization.
- **Alternative 3 — Babylon.js or A-Frame**:
  - Babylon.js offers strong WebXR helpers but carries a larger runtime footprint (~2x Three.js core when modularized); A-Frame adds DOM-ECS overhead and abstracts WebGL2 context internals needed for `XRWebGLBinding.getCameraImage(xrView.camera)` FBO/PBO readback.
- **Rejected Proprietary SaaS**: None directly (UI/rendering uses pure open-source Three.js + browser DOM).

### Trade-Off Comparison Matrix

| Criterion | Proposed: Three.js WebGL2 + DOM HUD (`dom-overlay`) | Alt 1: Pure WebGL Canvas UI | Alt 2: Raw WebGL2 | Alt 3: Babylon.js / A-Frame |
| :--- | :--- | :--- | :--- | :--- |
| **Latency** | High performance: WebGL2 3D pass + GPU-composited CSS `transform` HUD layers | Single compositor surface, zero DOM layout jitter, but complex UI text batching | Fast runtime, slow dev/validation | Slightly higher JS parse/GC overhead (Babylon/A-Frame ECS) |
| **Thermal / Battery** | Efficient when DOM updates are batched (`requestAnimationFrame` + `transform`/`opacity` only, avoiding layout thrash) | Slightly lower compositor cost on static HUDs, higher texture memory for UI atlases | Lowest overhead if hand-tuned | Higher bundle parse & memory footprint on low-RAM Android |
| **Chrome Android & Cross-Platform Compatibility** | Native WebXR `dom-overlay` in Android Chrome; identical CSS layout in Mode B & Desktop | Works everywhere, but soft-keyboard / modal / accessibility support is poor | Works everywhere, high maintenance | Works on Chrome; A-Frame `camera-access` texture hooks require workarounds |
| **Self-Hosting Complexity** | Single static Three.js ESM bundle served from edge cache | Same static hosting | Same static hosting | Larger static asset payload |
| **Anti-Cheat / Reliability** | Decoupled `C-HUD` emits intent events to `C-GAME`/`S-COMB`; `C-HUD` cannot alter authoritative stats | Same authority boundary | Same authority boundary | Same authority boundary |

### Final Decision

Use **Three.js (WebGL2)** for `C-REN` paired with a **Reactive HTML/CSS DOM HUD (`C-HUD`)** mounted in WebXR `dom-overlay` (`AR_MODE_WEBXR`) or viewport overlay (`AR_MODE_CAMERA_GYRO` / `AR_MODE_DESKTOP_FALLBACK`). Restrict per-frame HUD mutations to GPU-composited properties (`transform`, `opacity`) to eliminate DOM layout reflows during 60 FPS combat.

### Consequences

- **Positive**: Native multi-touch responsiveness (`pointerdown`/`pointerup` for simultaneous `ADS/AIM` + `FIRE`), crisp dynamic text for Tag Cards / Podium / Gunsmith, native `prefers-reduced-motion` compliance for `flash_bang`, and clean access to Three.js `WebGLRenderer.getContext()` for Mode A `camera-access` FBO readback.
- **Negative / Mitigations**: WebXR `dom-overlay` disables browser pinch-zoom and intercepts pointer events globally; mitigated by explicit CSS `touch-action: none` on combat controls and `pointer-events: none` on non-interactive HUD elements (floating damage numbers, hit-markers, Tag Cards).

### Verification & Failure Fallback Triggers

- **Trigger 1 (WebXR `dom-overlay` rejected by runtime)**: Fall back to `AR_MODE_CAMERA_GYRO` for PvP/HUD-critical flows so interactive `ADS/AIM` and `FIRE` remain accessible.
- **Trigger 2 (WebGL frame time exceeds 33 ms over rolling window)**: `C-REN` steps down DPR cap (1.5 -> 1.0) and disables bloom/particle trails per the thermal budget ladder in `06-deployment-security-and-constraints.md`.

---

## ADR-003: PvP/PvE Hit Detection & Multi-Device Physical-Space Sync

- **Status**: Accepted
- **Drivers**: Accurate real-world PvP tagging without Cloud Anchors or mandatory fiducial markers; support mixed Mode A (6DoF) + Mode B (3DoF) players in the same physical room; robust PvE 3D drone/boss raycasting.
- **Affected Subsystems**: `C-CV` (`VisionWorker`), `C-GAME` (`ClientGameplayController`), `S-COMB` (`CombatAuthority`), `S-PVE` (`PveWaveDirector`), `S-DROP` (`SupplyDropDirector`).

### Context

In `FFA_PVP` and `TEAMS_PVP`, 2–6 players move freely in the same physical room/yard using Android phones or cross-platform Chrome browsers—without Google ARCore Cloud Anchors, VPS, or UWB hardware. Some players run `AR_MODE_WEBXR` (reporting `local_pos_m` `[x, y, z]` relative to their calibrated start point), while others run `AR_MODE_CAMERA_GYRO` (reporting 3DoF orientation only, `local_pos_m: null`). When a player fires a blaster, throws a `frag_grenade` / `micro_rocket`, triggers a `flash_bang`, or claims a `SupplyDropEntity`, the system must accurately determine *who* was hit or affected without trusting unverified client claims.

### Options Evaluated

- **Proposed Option — Hybrid On-Device CV (`MediaPipe` Pose/Person + Color Marker ROI + Pinhole Range) + Calibrated Heading/Bearing Spatial Model + Server Corroboration**:
  - **PvP Direct Blaster Hits (`target_kind: PVP_PLAYER`)**: `VisionWorker` (`C-CV`) runs MediaPipe Pose Landmarker (falling back to MediaPipe Person/Object Detector under thermal pressure) at 10–15 Hz. When firing, `C-GAME` matches the crosshair ray / ADS cone against detected human bounding boxes and skeleton landmarks (separating `HIT_CRIT_HEAD` vs `HIT_BODY`), estimates physical distance via pinhole camera model (`distance_m ≈ (assumed_torso_or_full_height_m * focal_px) / box_height_px`), samples an optional upper-torso HSV/Lab color ROI to disambiguate `TEAM_ALPHA` (`#00E5FF`) vs `TEAM_BRAVO` (`#FF3D00`) or player accent markers, and cross-checks candidate targets' calibrated heading relative to the shooter. `HIT_CLAIM_REQ` is verified by `S-COMB`.
  - **PvE Hits (`target_kind: PVE_ENTITY`)**: In `SOLO_PVE`, drones and `boss_dreadnought` exist in the client's Three.js `local-floor` / virtual-floor coordinate frame synced with `S-PVE`; `C-GAME` executes 3D raycast / swept-sphere intersection against armored hull, front shield arc, and core weakpoint hitboxes, corroborated by `S-PVE`/`S-COMB`.
  - **Mixed Mode A (6DoF) + Mode B (3DoF) Spatial Resolution for Explosives, `flash_bang` & Supply Drops**: At match start (`PLAYER_CALIBRATE_REQ`), all players align toward a shared physical reference direction (`yawOffsetRad` = Match North) and optionally report standing distance/zone. Because Mode B lacks `local_pos_m`, `S-COMB` and `S-DROP` resolve non-line-of-sight PvP events using a **Calibrated Bearing-Ring & FOV Corroboration Model**:
    - `frag_grenade` / `micro_rocket`: Targeted using shooter's aim bearing + CV pinhole range (or default throw arc range `4–10 m` if no target lock) to place a blast zone `(bearing_rad, range_m, radius_m)` in Match North space; `S-COMB` evaluates splash damage against Mode A clients' `local_pos_m` and Mode B clients' estimated sector/heading proximity + visible target-client CV/line-of-sight state.
    - `flash_bang`: `S-COMB` checks whether each opponent's calibrated camera heading (`yaw`/`pitch`) falls within the detonation's forward optical cone (looking toward the flash source) within effective range, scaling flash duration/intensity accordingly—turning away physically mitigates the flash on both Mode A and Mode B devices.
    - `SupplyDropEntity`: In `SOLO_PVE`, placed in 3D `local-floor` coordinates (`local_pos_m`); in `FFA_PVP`/`TEAMS_PVP`, `S-DROP` spawns Supply Drops at calibrated **bearing-ring sectors** around the shared arena origin (`bearing_rad`, `range_ring_m`) so both Mode A and Mode B players see the beacon along the same real-world compass/calibrated direction and claim it by aiming/approaching within the sector and sending `SUPPLY_DROP_CLAIM_REQ`.
- **Alternative 1 — Pure Orientation + GPS Dead-Reckoning Without Computer Vision**:
  - Estimate line-of-sight hits purely from phone compass yaw/pitch and Web Geolocation coordinates. Standard GPS has 3–15 m indoor drift and compass interference near steel structures, and 3DoF Mode B devices have zero positional tracking—resulting in unplayable false hits and misses at 5–20 m laser-tag distances.
- **Alternative 2 — Mandatory Physical Fiducial Markers (AprilTag / ArUco Bibs) on Every Player**:
  - Require every player to wear printed high-contrast QR/AprilTag markers front and back. Improves ID disambiguation, but destroys spontaneous drop-in playability and fails whenever a player's back or side profile occludes the marker.
- **Alternative 3 — Pure Client-Trusted Hit Claims Without Server Validation**:
  - Allow the shooter's client to declare damage directly. Vulnerable to trivial client tampering and fails to coordinate `RESPAWN_INVULN`, friendly fire, or simultaneous trade eliminations.
- **Rejected Proprietary SaaS**: `Google ARCore Cloud Anchors`, `Niantic Lightship VPS`, `8th Wall Shared AR`.

### Trade-Off Comparison Matrix

| Criterion | Proposed: MediaPipe CV + Marker ROI + Calibrated Bearing/Pinhole + Server Corroboration | Alt 1: Pure GPS / Orientation Dead-Reckoning | Alt 2: Mandatory AprilTag / ArUco Markers | Alt 3: Pure Client-Trusted Hit Claims |
| :--- | :--- | :--- | :--- | :--- |
| **Latency** | CV inference 25–55 ms off-thread (10–15 Hz) + server RTT corroboration (~20–60 ms) | Low compute latency (~10 ms), but spatial error invalidates hits | Moderate CV latency (~20–35 ms), fails on oblique angles | Lowest perceived latency, zero integrity |
| **Thermal / Battery** | High during CV, bounded by 10–15 Hz worker throttle & 4-tier thermal resolution scaling (480x360 -> 240x180) | Low | Moderate | Depends on detection method |
| **Chrome Android & Cross-Platform Compatibility** | High: MediaPipe Tasks Vision runs via WASM + XNNPACK/WebGL2 across Android & Desktop Chrome | Fails indoors (GPS blocked) | Works across Chrome, but requires physical printed gear | N/A |
| **Self-Hosting Complexity** | Low: static MediaPipe `.wasm`/`.tflite` files cached at edge | Low | Low | Low |
| **Anti-Cheat / Reliability** | High: server checks `ALIVE`, `ammo_charge`, `heat_pct`, fire rate, lag-rewound heading cone, and range plausibility | Very low accuracy indoors | High ID accuracy when visible, zero detection when occluded | Zero anti-cheat protection |

### Final Decision

Adopt **MediaPipe Pose/Person Detection (`C-CV`) + optional HSV/Lab color marker ROI + pinhole range + calibrated Match North bearing corroboration (`S-COMB`)**, paired with Three.js 3D raycasting for `SOLO_PVE` and the **Calibrated Bearing-Ring & FOV Corroboration Model** for mixed Mode A/B PvP explosives, `flash_bang`, and Supply Drops.

### Consequences

- **Positive**: Enables instant PvP laser tag anywhere (indoors or outdoors) with zero Cloud Anchors and zero mandatory printed markers, while supporting mixed 6DoF WebXR and 3DoF sensor devices in the same lobby.
- **Negative / Mitigations**: Without a persistent 3D shared room mesh, Mode B players' exact lateral displacement (`x, z`) is unknown when resolving splash damage or Supply Drops; explicitly bounded by calibrated bearing-ring sectors and CV pinhole distance checks, with Mode A `local_pos_m` used whenever available to refine positional accuracy. Color marker disambiguation can degrade under dim/tinted lighting; mitigated by fusing calibrated relative heading (`yaw` sector) with HSV/Lab confidence weighting rather than relying on color alone.

### Verification & Failure Fallback Triggers

- **Trigger 1 (Pose Landmarker inference > 75 ms over 5 consecutive frames)**: Automatically step down CV input resolution (480x360 -> 320x240 -> 240x180) and switch from Pose Landmarker to lighter Person/Object Detector (using geometric top-20% bbox heuristic for `HIT_CRIT_HEAD`).
- **Trigger 2 (Color marker confidence < threshold in poor lighting)**: Rely on calibrated heading-cone + pinhole range matching in `S-COMB`; if multiple opponents overlap in the same cone, select nearest calibrated heading match.

---

## ADR-004: Multiplayer Transport & Server Authority Topology

- **Status**: Accepted
- **Drivers**: Low-latency real-time pose/combat sync over unpredictable Wi-Fi and cellular 4G/5G CGNAT; authoritative anti-cheat state; zero proprietary networking SaaS; cloud-agnostic OCI deployment.
- **Affected Subsystems**: `C-NET` (`NetworkClient`), `S-GATE` (`GatewayServer`), `S-RELAY` (`NatRelayInfra`), `S-COMB` (`CombatAuthority`).

### Context

Players connect over heterogeneous networks—home Wi-Fi, public/campus Wi-Fi (often blocking non-443 UDP), and cellular 4G/5G carriers behind symmetric CGNAT. Reliable ordered delivery is mandatory for lobby state, Armory Rules, `HIT_CLAIM_REQ`/`HIT_CONFIRMED_EVENT`, `TAG_CARD_EVENT`, `GADGET_DEPLOY_REQ`, and `SUPPLY_DROP_CLAIMED`. Meanwhile, continuous 15–20 Hz `PLAYER_POSE_TELEMETRY` benefits from unreliable/unordered delivery to avoid TCP head-of-line blocking when cellular packets drop.

### Options Evaluated

- **Proposed Option — Authoritative Node.js Star (`WSS` Reliable + Optional Client <-> Authoritative Server `RTCDataChannel` via `node-datachannel`/`werift` + Self-Hosted `coturn` + Automatic `WSS` Fallback)**:
  - Every client establishes a persistent TLS `WSS` connection (`ws` or `uWebSockets.js` behind `S-GATE`) for all reliable control, signaling, and combat events.
  - Simultaneously, the server pushes ephemeral HMAC `coturn` credentials (`RTC_ICE_CONFIG`) and negotiates a **Client <-> Authoritative Server** WebRTC peer connection (`RTC_OFFER` / `RTC_ANSWER` / `RTC_ICE_CANDIDATE`) terminating on Node.js (`node-datachannel` or `werift`), opening an **unreliable, unordered** `RTCDataChannel` (`ordered: false`, `maxRetransmits: 0`) for high-rate `PLAYER_POSE_TELEMETRY` and `CLOCK_PING`/`CLOCK_PONG`.
  - If ICE negotiation fails (e.g., strict enterprise firewall blocking UDP and port 5349 TURN-TLS) or drops mid-match, `C-NET` transparently routes `PLAYER_POSE_TELEMETRY` over the already-open `WSS` socket with zero gameplay interruption.
- **Alternative 1 — Pure WebSocket (`WSS`) Over TCP for All Traffic**:
  - Eliminate WebRTC, `node-datachannel`/`werift`, and `coturn` entirely; carry everything on `WSS`. Dramatically simpler infrastructure, but under 3–8% cellular packet loss, TCP head-of-line blocking stalls fresh pose frames behind retransmitted stale poses (introducing 150–400 ms jitter spikes).
- **Alternative 2 — Peer-to-Peer Client <-> Client WebRTC Mesh Without Authoritative Server**:
  - Clients connect directly to each other in a full mesh (`N*(N-1)/2` connections), electing one phone as host. Violates anti-cheat authority (host phone can cheat or disconnect mid-match), leaks every player's public/local IP address to all opponents via ICE candidates, multiplies mobile battery/uplink cost by `N-1`, and still requires TURN relays across cellular CGNAT.
- **Rejected Proprietary SaaS**: `Photon`, `Agora`, `PubNub`, `Ably`, `LiveKit Cloud`, `PlayFab`, `Firebase`.

### Trade-Off Comparison Matrix

| Criterion | Proposed: Authoritative Star (`WSS` + Client<->Server `RTCDataChannel` + `coturn` + `WSS` Fallback) | Alt 1: Pure `WSS` Only | Alt 2: P2P Client<->Client WebRTC Mesh |
| :--- | :--- | :--- | :--- |
| **Latency** | Best on cellular loss: UDP `RTCDataChannel` drops stale pose frames without stalling; falls back cleanly to `WSS` | Vulnerable to TCP head-of-line blocking stalls (150–400 ms spikes on lossy 4G/5G) | Good if direct P2P succeeds, terrible on host migration or mobile uplink saturation |
| **Thermal / Battery** | Constant `O(1)` single uplink peer connection per client | Lowest radio/CPU overhead | Poor: `O(N-1)` ICE/DTLS encryption & packet fan-out on mobile CPU/modem |
| **Chrome Android & Cross-Platform Compatibility** | 100%: WebRTC `RTCDataChannel` + `WSS` supported natively on all Chrome/WebKit targets; `WSS` fallback handles restricted networks | 100% (HTTPS/WSS port 443 passes virtually all firewalls) | Fails frequently on symmetric CGNAT without TURN; unstable under mobile backgrounding |
| **Self-Hosting Complexity** | Moderate: Node.js (`ws` + `node-datachannel`/`werift`) + `coturn` container (UDP/TLS ports) | Lowest: single HTTPS/WSS edge | Moderate-High (still requires `coturn` + signaling server) |
| **Anti-Cheat / Reliability** | **Highest**: single server authority, zero peer IP leakage, no host-advantage cheating | High (same server authority) | Low: host-player cheating & abrupt match collapse on host disconnect |

### Final Decision

Adopt the **Authoritative Node.js Server-Relay Star** combining **`WSS` for reliable control/combat messages** and **optional Client <-> Authoritative Server `RTCDataChannel` (`ordered: false`, `maxRetransmits: 0`)** backed by self-hosted **`coturn`** (`S-RELAY`), with automatic **`WSS` fallback** for pose telemetry.

### Consequences

- **Positive**: Delivers low-jitter UDP telemetry on standard mobile/Wi-Fi networks while guaranteeing 100% connectivity behind restrictive firewalls via `WSS` fallback, preserving strict server authority and player IP privacy.
- **Negative / Mitigations**: Requires running a `coturn` container and native/JS WebRTC bindings (`node-datachannel` or `werift`) on the Node.js game server. Mitigated by containerized `coturn` deployment with ephemeral HMAC credentials and automatic `WSS` fallback if `S-RELAY` is unreachable.

### Verification & Failure Fallback Triggers

- **Trigger 1 (`RTCDataChannel` ICE negotiation does not reach `connected` within `3,000 ms`)**: `C-NET` marks telemetry transport as `WSS_FALLBACK` and streams `PLAYER_POSE_TELEMETRY` over `WSS` at a throttled 15 Hz rate while continuing match play uninterrupted.
- **Trigger 2 (`iceConnectionState === 'disconnected'` on Wi-Fi-to-5G handoff)**: Immediately fall back telemetry to `WSS`, issue one ICE restart (`RTC_OFFER` with `iceRestart: true`), and upgrade back to `RTCDataChannel` only once healthy.

---

## ADR-005: Squad Joining & Nearby Discovery Over Wi-Fi / Mobile Data

- **Status**: Accepted
- **Drivers**: Instant lobby joining across both shared Wi-Fi and cellular mobile data; zero native Bluetooth/mDNS browser friction; strict location privacy.
- **Affected Subsystems**: `S-DISC` (`DiscoveryService`), `S-ROOM` (`RoomManager`), `C-NET` (`NetworkClient`).

### Context

Friends meeting in a living room, park, or parking lot may be on the same Wi-Fi router, on guest-isolated public Wi-Fi (AP isolation), or on entirely different mobile data carriers (e.g., T-Mobile 5G vs Verizon 5G). They need two seamless ways to squad up in Chrome:
1. A fast human-enterable **4-letter squad code** (plus QR/URL deep-link).
2. An automatic **"Nearby Rooms" discovery list** that works over both Wi-Fi and mobile data without leaking precise user GPS coordinates.

### Options Evaluated

- **Proposed Option — 4-Letter Squad Codes (`^[A-Z]{4}$`) + Multi-Signal Open-Web Discovery (`S-DISC`)**:
  - **Squad Codes**: `S-DISC` allocates collision-free uppercase 4-letter codes (`^[A-Z]{4}$`, 456,976 combinations—ample for active concurrent ephemeral rooms, with blocklist filtering for offensive combinations and TTL cleanup). Hosts can also share a QR code / URL containing `?room=ABCD`.
  - **Multi-Signal Nearby Discovery (`DISCOVER_NEARBY_REQ` / `DISCOVER_NEARBY_RES`)**:
    1. *Network Locality Signal*: `S-GATE` extracts the client's server-observed public IP and computes a one-way salted hash of the `/24` IPv4 prefix (or `/48` IPv6 prefix). Players behind the same Wi-Fi NAT share the exact prefix hash with **zero browser permissions required**.
    2. *Opt-In Coarse Geohash Signal*: For players on separate mobile data carriers, the client optionally requests coarse `navigator.geolocation.getCurrentPosition` (`enableHighAccuracy: false`) and transmits a truncated **geohash bucket (`<= 6` chars, coarse ~0.6–1.2 km neighborhood cell)** to `S-DISC`. `S-DISC` matches rooms in the same or adjacent 8 geohash cells. Raw coordinates and IP addresses are **never** stored persistently or returned to other clients (`NearbyRoomSummary` exposes only room code, host alias, mode, player count, `matchSignals`, and `distanceBucketLabel`).
- **Alternative 1 — Web Bluetooth / mDNS Local Network Discovery**:
  - Use Web Bluetooth or mDNS to broadcast room beacons locally. Chrome on Android and iOS does not expose a stable, permission-free Web Bluetooth GATT peripheral/advertising API for web pages, browser sandboxes block raw mDNS UDP multicast (`224.0.0.251`), and neither works when players are on separate 4G/5G mobile data connections.
- **Alternative 2 — Mandatory High-Precision GPS Broadcast to All Peers**:
  - Require `enableHighAccuracy: true` GPS on every client and broadcast raw `(lat, lng)` to nearby players. Fails indoors, increases battery drain, triggers invasive OS prompts, and leaks exact physical coordinates to strangers.
- **Rejected Proprietary SaaS**: `Google Nearby Connections` (native Android only, not open web), `Firebase GeoFire` / `PlayFab Matchmaking`.

### Trade-Off Comparison Matrix

| Criterion | Proposed: 4-Letter Code + Multi-Signal IP Prefix & Coarse Geohash | Alt 1: Web Bluetooth / mDNS | Alt 2: Mandatory High-Precision GPS |
| :--- | :--- | :--- | :--- |
| **Latency** | Single HTTPS/WSS round-trip (<80 ms) | Fails or stalls on permission/scan windows | 2–10 s cold GPS fix indoors |
| **Thermal / Battery** | Negligible (one-shot coarse fix or zero-sensor IP match) | High BLE scanning radio duty cycle | High (continuous high-accuracy GNSS lock) |
| **Chrome Android & Cross-Platform Compatibility** | 100% across Wi-Fi, mobile data, Android, Desktop, and iOS | Fails across mobile data, guest-isolated Wi-Fi, and browser sandboxes | Poor indoor availability; fails on permission denial |
| **Self-Hosting Complexity** | Low: in-memory or Redis spatial bucket index in `S-DISC` | Zero server, but non-functional on open web | Low |
| **Anti-Cheat / Reliability** | High: rate-limited code lookup prevents brute-force room enumeration; zero raw PII exposed | Fragile; vulnerable to local spoofing | Leaks exact user location PII |

### Final Decision

Adopt **4-letter squad codes (`^[A-Z]{4}$`) + QR/deep-link** paired with **Multi-Signal Open-Web Nearby Discovery (`S-DISC`)** combining server-side masked IP prefix matching (`/24` or `/48` hash) and opt-in coarse geohash bucketing.

### Consequences

- **Positive**: Works instantaneously on shared Wi-Fi without any location prompt, seamlessly extends to cross-carrier 4G/5G mobile data via coarse geohash, and always offers an infallible 4-letter manual code fallback.
- **Negative / Mitigations**: Carrier CGNAT gateways sometimes span a city-wide `/24` IPv4 or `/48` IPv6 pool—and dual-stack clients may originate over IPv4 on one player and IPv6 on another—causing either false-positive regional matches or missed IP-prefix matches; mitigated by offering an explicit host **`code-only` (`discoverableNearby: false`)** join option for private squads and combining IP-prefix matching with opt-in coarse geohash confirmation (`<= 6` chars) when geolocation is granted.

### Verification & Failure Fallback Triggers

- **Trigger 1 (`geolocation` permission denied or timeout > 3,000 ms)**: `C-NET` still sends `DISCOVER_NEARBY_REQ` without geohash (falling back silently to server-side IP-prefix matching) and prompts the user with the 4-letter squad code input / QR scanner.
- **Trigger 2 (>5 invalid `ROOM_JOIN_REQ` code attempts in 60 s)**: `S-GATE` / `S-DISC` throttles the session with `COMMAND_ERROR` (`ERR_RATE_LIMITED`) to prevent 4-letter code scraping.

---

## ADR-006: Hit Validation, Latency Compensation & Anti-Cheat Authority

- **Status**: Accepted
- **Drivers**: Prevent client-side damage/cooldown/invulnerability cheating; handle 50–150 ms mobile internet RTT fairly; discriminate PvP CV hits from PvE 3D raycasts.
- **Affected Subsystems**: `C-GAME` (`ClientGameplayController`), `C-NET` (`NetworkClient`), `S-COMB` (`CombatAuthority`), `S-PVE` (`PveWaveDirector`).

### Context

Because mobile browsers run on user-controlled hardware (where DevTools or modified clients can forge WebSocket payloads), the client cannot be trusted to apply damage, mutate HP, bypass `OVERHEATED` lockouts, or ignore `RESPAWN_INVULN`. At the same time, the server does not receive raw camera pixels (`C-CV` stays on-device) and cannot independently run computer vision over a room it cannot see.

### Options Evaluated

- **Proposed Option — Server-Authoritative State & Lag-Rewound Bounded Client-Assisted Hit Claims (`HIT_CLAIM_REQ`)**:
  - **Discriminated Claim Payloads**:
    - `target_kind: "PVP_PLAYER"`: Client submits `shotSeq`, `weaponId`, `claimedTargetPlayerId`, `bboxNorm`, `hitZone` (`HEAD | TORSO | LIMB`), `markerColorConfidence`, `pinholeRangeM`, `aimOriginLocalM`, `aimDirectionWorld` (calibrated yaw/pitch unit vector), and `cvFrameTsMs`.
    - `target_kind: "PVE_ENTITY"`: Client submits `shotSeq`, `weaponId`, `entityId`, `hitboxZone` (`CORE_WEAKPOINT | HULL | SHIELD`), `impactPointM`, `rayOriginM`, `rayDirection`, and `clientImpactTsMs`.
  - **Server-Side Verification (`S-COMB`)**:
    1. *State, Deduplication & Resource Gates*: Attacker must be `ALIVE` (or `FLASHED` hip-fire allowed; never `ELIMINATED`, `RESPAWNING`, or `OVERHEATED`), have `ammo_charge >= shotCost`, satisfy weapon `fireRate` interval (with bounded network jitter slack), and pass **`(playerId, shotSeq)` single-claim deduplication** so duplicate/replayed `HIT_CLAIM_REQ`s cannot multiply hits per trigger pull.
    2. *Clock Sync & Bounded Rewind (`<= 250 ms`)*: Using NTP-style `CLOCK_PING`/`CLOCK_PONG` offset, `S-COMB` converts `cvFrameTsMs` / `clientImpactTsMs` to server timeline (clamped to max 250 ms rewind) and checks target `PlayerCombatState` at that timestamp (rejecting with `HIT_REJECTED_INVULN` or `HIT_REJECTED_STALE` if >250 ms old or target was already `RESPAWNING`/`ELIMINATED`).
    3. *Plausibility & Friendly-Fire Checks*: Verifies `TEAM_ALPHA` vs `TEAM_BRAVO` friendly-fire rules (`HIT_FRIENDLY_IGNORED`), validates `bboxNorm` & `markerColorConfidence >= minThreshold` (when team markers are active), checks that `pinholeRangeM` is within weapon effective range, and performs **Mode A-only spatial bearing corroboration** when both shooter and target have `local_pos_m` (while Mode B `local_pos_m: null` clients are corroborated via angular aim-cone, cadence, and CV plausibility checks).
    4. *Authoritative Output*: Only `S-COMB` computes final damage (from server-owned `ComputedWeaponStats`), decrements HP/shield, and broadcasts `HIT_CONFIRMED_EVENT` (floating damage number + hit-marker), `TAG_CARD_EVENT`, and `LEADERBOARD_DELTA`.
- **Alternative 1 — Pure Client-Authoritative Hit Registration**:
  - Client sends `"I dealt 100 damage to Player B"` and server relays it. Trivial to exploit via forged packets (one-shot kills, zero cooldowns, firing while `OVERHEATED` or `ELIMINATED`).
- **Alternative 2 — Pure Server-Side Raycasting Without Client CV Claims**:
  - Server ignores `C-CV` and raycasts solely using `PLAYER_POSE_TELEMETRY`. Impossible for Mode B (`AR_MODE_CAMERA_GYRO`) clients where `local_pos_m` is `null` and players stand at arbitrary unmapped positions in a real-world room.
- **Rejected Proprietary SaaS**: `PlayFab` server scripts / `Photon Fusion` hosted cloud logic.

### Trade-Off Comparison Matrix

| Criterion | Proposed: Server-Authoritative w/ Bounded Lag-Rewound Client-Assisted Claims | Alt 1: Pure Client-Authoritative | Alt 2: Pure Server Raycast (No CV) |
| :--- | :--- | :--- | :--- |
| **Latency** | Responsive local muzzle/laser prediction (`C-GAME`) + 1 RTT authoritative hit-marker confirmation | Instant local hit-marker, high desync disputes | N/A (unworkable for 3DoF Mode B) |
| **Thermal / Battery** | Minimal server-side math; client CV already bounded by `C-CV` budget | Minimal | Minimal |
| **Chrome Android & Cross-Platform Compatibility** | Works identically across `AR_MODE_WEBXR`, `AR_MODE_CAMERA_GYRO`, and `AR_MODE_DESKTOP_FALLBACK` | Works everywhere | Fails completely on `AR_MODE_CAMERA_GYRO` |
| **Self-Hosting Complexity** | Low: lightweight ring buffer (250 ms = ~5 pose frames/player) in Node.js memory | Lowest | Low |
| **Anti-Cheat / Reliability** | **High**: rate limits, heat/ammo locks, invulnerability, range, and heading-cone anomalies caught server-side | **Zero**: trivially exploitable | High if 6DoF positions existed, unusable without them |

### Final Decision

Enforce **Server-Authoritative Combat (`S-COMB`) with Lag-Rewound (`<= 250 ms`) Bounded Client-Assisted `HIT_CLAIM_REQ` Validation**, discriminating `PVP_PLAYER` (CV + bearing corroborated) and `PVE_ENTITY` (3D entity hitbox corroborated).

### Consequences

- **Positive**: Eliminates stat/fire-rate/godmode hacks and resolves simultaneous close-range laser trades fairly over mobile networks without transmitting camera pixels.
- **Negative / Mitigations**: A compromised client could still fabricate a plausible `HIT_CLAIM_REQ` within the allowed heading cone and fire rate. Mitigated by server-side anomaly telemetry (`telemetry-events.schema.json` logging rejection ratios, improbable headshot streaks, and impossible CV confidence patterns) plus heading-sector corroboration.

### Verification & Failure Fallback Triggers

- **Trigger 1 (`cvFrameTsMs` / `clientImpactTsMs` skew > 250 ms behind server time)**: `S-COMB` rejects claim with `HIT_REJECTED_STALE` and triggers a `CLOCK_PING` resync on `C-NET`.
- **Trigger 2 (Attacker attempts `WEAPON_FIRE_REQ` while `OVERHEATED` or `ammo_charge <= 0`)**: `S-COMB` rejects with `COMMAND_ERROR` and pushes authoritative `ammo_charge`/`heat_pct` reconciliation.

---

## ADR-007: Weapon Balance, Gunsmith Upgrades & Host Armory Rules

- **Status**: Accepted
- **Drivers**: Deep Gunsmith customization (4 blasters, 5 attachment slots, 5 stat upgrade categories) balanced by Host `ArmoryRules` toggles; zero client stat tampering.
- **Affected Subsystems**: `C-GAME` (`ClientGameplayController`), `C-HUD` (`HudOverlay`), `S-ROOM` (`RoomManager`), `S-COMB` (`CombatAuthority`).

### Context

R1 requires rich progression and loadout customization—four distinct blasters, Gunsmith attachments (`OPTIC`, `BARREL`, `CORE_BATTERY`, `COOLING_SHROUD`, `GRIP`), stat upgrades (`damage`, `fireRate`, `heatCapacity`, `coolingRate`, `adsStability`), explosives (`frag_grenade`, `micro_rocket`), and tactical gadgets (`flash_bang`, `cooldown_device`)—paired with **Host Armory Rules** so a host can run either open upgraded lobbies or fair tournament/stock matches.

### Options Evaluated

- **Proposed Option — Server-Owned Declarative Catalog + Bounded Stat Clamping + Host `ArmoryRules` Enforcement**:
  - The server holds the canonical declarative definitions (`WeaponDefinition`, `AttachmentDefinition`, `StatUpgradeDefinition`, `GadgetDefinition` aligned with `schemas/loadout-armory.schema.json`).
  - Clients transmit only **IDs and requested integer upgrade tiers** (`LOADOUT_UPDATE_REQ`: `weaponId`, `attachments` map, `upgradeTiers` map, `equippedExplosive`, `equippedTactical`), never raw damage or fire-rate numbers.
  - When the host updates `ArmoryRules` (`rulePreset`: `STANDARD_OPEN` | `STOCK_ONLY` | `BALANCED_TIER_CAP` | `NO_UPGRADES`, `allowCustomAttachments`, `allowStatUpgrades`, `maxUpgradeTier` `0..3`, `allowExplosives`, `allowTacticalGadgets`), `S-ROOM` broadcasts `ARMORY_RULES_UPDATED` and deterministically clamps/strips every player's active `ComputedWeaponStats` before `MATCH_START_REQ`, rejecting disallowed `GADGET_DEPLOY_REQ` calls with `COMMAND_ERROR`.
- **Alternative 1 — Client-Supplied Computed Weapon Stats in Fire Payloads**:
  - Client calculates final damage/cooling locally and includes stats inside `WEAPON_FIRE_REQ`. Allows any browser user to edit damage or cooling to infinite values.
- **Alternative 2 — Static Uncustomizable Weapons Only**:
  - Remove Gunsmith attachments and stat upgrades to simplify balance. Directly violates R1 Gunsmith and Host Armory Rules requirements.
- **Rejected Proprietary SaaS**: `PlayFab Economy/Catalog`, `Firebase Remote Config`.

### Trade-Off Comparison Matrix

| Criterion | Proposed: Server Declarative Catalog + Clamping + Host `ArmoryRules` | Alt 1: Client-Supplied Weapon Stats | Alt 2: Static Uncustomizable Weapons |
| :--- | :--- | :--- | :--- |
| **Latency** | Zero runtime latency: `ComputedWeaponStats` computed once at `LOADOUT_UPDATE_REQ` / `MATCH_START_REQ` | Zero | Zero |
| **Thermal / Battery** | Negligible | Negligible | Negligible |
| **Chrome Android & Cross-Platform Compatibility** | 100% consistent across all devices | Diverges if client versions drift | 100% consistent |
| **Self-Hosting Complexity** | Low: static JSON catalog bundled with server & client | Low | Lowest |
| **Anti-Cheat / Reliability** | **Highest**: server computes and clamps every stat modifier (`0..maxUpgradeTier`) and blocks disabled gadgets | **Zero**: trivial stat injection | High, but missing R1 features |

### Final Decision

Adopt a **Server-Owned Declarative Weapon/Gunsmith Catalog (`loadout-armory.schema.json`) with Deterministic Stat Clamping and Host `ArmoryRules` Enforcement** across `S-ROOM` and `S-COMB`.

### Consequences

- **Positive**: Guarantees competitive parity when a host selects `STOCK_ONLY`, `NO_UPGRADES`, or `BALANCED_TIER_CAP`, while supporting full Gunsmith experimentation in `STANDARD_OPEN` rooms—without any client-side stat trust.
- **Negative / Mitigations**: Host changing `ArmoryRules` mid-lobby invalidates players' previously equipped attachments/explosives. Mitigated by automatic server-side fallback clamping (`LOADOUT_UPDATE_ACK` / `ROOM_STATE_SNAPSHOT`) plus clear UI badges in `C-HUD` showing which slots are locked by `ArmoryRules`.

### Verification & Failure Fallback Triggers

- **Trigger 1 (Player sends `LOADOUT_UPDATE_REQ` exceeding `ArmoryRules.maxUpgradeTier` or disabling `allowCustomAttachments`)**: `S-ROOM` clamps tiers to `maxUpgradeTier`, strips disallowed attachments to stock defaults, and returns authoritative `LOADOUT_UPDATE_ACK` (or `COMMAND_ERROR` if weapon ID is unknown).
- **Trigger 2 (Player sends `GADGET_DEPLOY_REQ` for an explosive when `allowExplosives === false`)**: `S-COMB` rejects with `COMMAND_ERROR` (`ERR_ARMORY_RULE_VIOLATION`).
