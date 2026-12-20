# 02 — Client WebAR, Rendering & Interactive HUD Architecture

**Deliverable**: `02-client-webar-and-rendering.md`  
**Related Specifications**: [01-architecture-decisions.md](./01-architecture-decisions.md) (`ADR-001`, `ADR-002`, `ADR-003`), [03-hit-detection-and-gameplay-systems.md](./03-hit-detection-and-gameplay-systems.md), [04-multiplayer-protocol-and-networking.md](./04-multiplayer-protocol-and-networking.md), [06-deployment-security-and-constraints.md](./06-deployment-security-and-constraints.md)  
**Target Runtime**: Android Chrome (primary), iOS WebKit & Desktop Chrome (secondary cross-platform support) — 100% open web standards (`WebXR`, `getUserMedia`, `DeviceOrientation` / Generic Sensor API, `WebGL2`, `Web Workers`, `Web Audio`, `Three.js`, `MediaPipe Tasks Vision` WASM).

---

## 1. Client Subsystem Architecture & Thread Boundaries

To achieve smooth 30–60 FPS AR rendering on mid-tier Android smartphones while simultaneously executing neural pose/person inference for PvP hit detection, the client is decomposed into **six strictly bounded subsystems** across **three execution contexts**:

1. **Main UI / XR Event Thread**: Hosts `C-AR` (`ARSessionManager`), `C-GAME` (`ClientGameplayController`), `C-HUD` (`HudOverlay`), `C-NET` (`NetworkClient`), and `C-REN` (`RenderPipeline`) WebGL2 command submission. Only lightweight structured control events and pooled typed buffers cross thread boundaries; the DOM never triggers synchronous layout thrashing inside the render tick.
2. **Off-Thread Vision Worker (`VisionWorker`)**: Hosts `C-CV` in a dedicated Web Worker (`OffscreenCanvas` / WASM + WebGL2 delegate where supported, or CPU XNNPACK WASM fallback). It receives downscaled camera frames via `Transferable` `ArrayBuffer` ownership transfer and emits compact `CVDetectionFrame` metadata at 10–15 Hz. Zero DOM APIs or network sockets exist inside `C-CV`, and **no raw camera pixels ever leave the client device**.
3. **Web Audio Graph Thread**: Hardware-mixed `AudioContext` triggered by `C-GAME` / `C-HUD` for blaster discharge, thermal hiss, hit chimes, and `FLASHED` low-pass audio muffling.

```mermaid
flowchart TB
    subgraph MAIN["Main UI & XR Render Thread (Chrome Browser Tab)"]
        direction TB
        CAR["C-AR: ARSessionManager<br/>(WebXR / getUserMedia / 3DoF Sensors / Calibration)"]
        CREN["C-REN: RenderPipeline<br/>(Three.js WebGL2, Backdrop, 3D Blaster, Entities, FBO Tap)"]
        CHUD["C-HUD: HudOverlay<br/>(DOM Overlay: Crosshair, ADS/FIRE, Gauges, Damage, Tag Cards, Podium)"]
        CGAME["C-GAME: ClientGameplayController<br/>(Input, Ammo/Heat Prediction, Local Projectiles, Hit Claim Builder)"]
        CNET["C-NET: NetworkClient<br/>(WSS Reliable + Client-Server RTCDataChannel + Clock Sync)"]
    end

    subgraph WORKER["Dedicated Web Worker Thread (Zero DOM / Zero Network)"]
        CCV["C-CV: VisionWorker<br/>(MediaPipe Pose/Person WASM + Marker ROI + Pinhole Range)"]
    end

    subgraph AUDIO["Web Audio Thread"]
        WA["AudioContext<br/>(Spatial SFX + FLASHED Low-Pass Muffle)"]
    end

    CAR -->|"Camera Pose (6DoF or 3DoF), FOV, Frame Source"| CREN
    CAR -->|"Raw Video Frame or XRWebGLBinding Camera Texture"| CREN
    CREN -->|"Downsampled RGBA Frame (Transferable ArrayBuffer @ 10-15 Hz)"| CCV
    CCV -->|"CVDetectionFrame (BBoxes, Keypoints, Color ROI, Range Est)"| CGAME
    CHUD -->|"Touch Events (ADS, FIRE, Reload, Gadget, Recenter)"| CGAME
    CGAME -->|"Viewmodel Recoil/Heat, Muzzle/Beam VFX, Projected Hit Coords"| CREN
    CGAME -->|"Ammo/Heat/HP/Status/Projected Damage/Tag Card/Leaderboard"| CHUD
    CGAME -->|"SFX & FLASHED Filter Triggers"| WA
    CGAME <-->|"Telemetry, Fire/Gadget/Hit Claims <-> Authoritative Events"| CNET
```

### 1.1 Client Subsystem Responsibility & Boundary Matrix

| Subsystem ID | Module Name | Execution Context | Inputs Consumed | Outputs Produced | Strict Architectural Boundary |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`C-AR`** | `ARSessionManager` | Main / XR Thread | Browser capabilities, permissions, `XRFrame` poses, `RelativeOrientationSensor` / `AbsoluteOrientationSensor` / `DeviceOrientationEvent`, `getUserMedia` stream | Normalized `CameraRigPose` (`6DoF` or `3DoF`), `yawOffsetRad`, active `ARSessionMode`, camera media/texture handle | Never runs CV inference or builds Three.js meshes; owns session lifecycle and automatic Mode A -> Mode B fallback |
| **`C-REN`** | `RenderPipeline` | Main / XR Thread (WebGL2) | `CameraRigPose`, `XRWebGLBinding.getCameraImage(xrView.camera)` or `HTMLVideoElement`, `CGAME` entity/viewmodel states | Composited WebGL2 AR frame, 3D-to-2D screen projections, offscreen downsampled RGBA `ArrayBuffer` tap for `C-CV` | Owns all GPU resources (textures, FBOs, PBOs, shaders); never mutates authoritative gameplay state |
| **`C-HUD`** | `HudOverlay` | Main Thread (DOM / WebXR `dom-overlay`) | `CGAME` HUD view-model (`ammo_charge`, `heat_pct`, `HitOutcome`, `TagCard`, `Leaderboard`, `Top3Podium`, `FLASHED` severity) | Ergonomic touch/pointer intents (`ADS`, `FIRE`, `RELOAD`, `GADGET`, `RECENTER`, `CLAIM_DROP`) | Purely reactive DOM presentation; pooled floating damage nodes; zero direct WebSocket/WebRTC access |
| **`C-CV`** | `VisionWorker` | Dedicated Web Worker | Pooled downsampled `ArrayBuffer` (`480x360` -> `240x180`), active roster marker colors, thermal budget level | `CVDetectionFrame` (normalized bboxes, anatomical zones, `marker_confidence`, `range_est_m`, inference ms) | Runs only in `FFA_PVP` / `TEAMS_PVP` (and optional calibration); zero pixels ever transmitted over network |
| **`C-GAME`** | `ClientGameplayController` | Main Thread | `C-HUD` inputs, `C-CV` detections, `C-AR` pose, `C-NET` snapshots & `HIT_CONFIRMED_EVENT` | Local prediction (`ammo_charge`, `heat_pct`, recoil), Three.js raycasts (PvE), `HIT_CLAIM_REQ`, `WEAPON_FIRE_REQ` | Client predictions are strictly visual/UX; server (`S-COMB`) remains sole authority on damage, rules, and scoring |
| **`C-NET`** | `NetworkClient` | Main Thread (Async I/O) | Outbound protocol envelopes (`CGAME`), `RTC_ICE_CONFIG`, `CLOCK_PONG` | Reliable `WSS` + unreliable `RTCDataChannel` transport, NTP clock offset, interpolated remote entity states | Enforces `WSS` fallback if `RTCDataChannel` ICE fails; rate-caps `PLAYER_POSE_TELEMETRY` to 15–20 Hz |

---

## 2. Dual-Mode AR Session State Machine (`C-AR`)

Per `ADR-001`, Chrome WebAR operates across heterogeneous Android, iOS, and desktop hardware without proprietary SDKs. `C-AR` probes capabilities at room-entry / pre-match and selects the highest-fidelity valid mode: **`AR_MODE_WEBXR`** (Mode A), **`AR_MODE_CAMERA_GYRO`** (Mode B), or **`AR_MODE_DESKTOP_FALLBACK`** (Mode C).

### 2.1 Session Lifecycle & Automatic Fallback State Machine

```mermaid
stateDiagram-v2
    [*] --> BOOT_CAPABILITY_PROBE

    BOOT_CAPABILITY_PROBE: Probe Secure Context (HTTPS),<br/>WebXR immersive-ar, camera-access,<br/>getUserMedia, Orientation Sensors
    BOOT_CAPABILITY_PROBE --> PERMISSION_GATE: Capabilities Classified

    PERMISSION_GATE: Await User Gesture & Grant<br/>Camera + Motion/Orientation (+ iOS requestPermission)
    PERMISSION_GATE --> PERMISSION_DENIED_RECOVERY: Camera or Essential Sensor Denied
    PERMISSION_DENIED_RECOVERY --> PERMISSION_GATE: User Retries Permission

    PERMISSION_GATE --> MODE_A_INIT: WebXR immersive-ar Supported<br/>AND (GameMode == SOLO_PVE OR camera-access Supported)
    PERMISSION_GATE --> MODE_B_INIT: WebXR Unsupported OR<br/>(PvP Mode AND camera-access Unsupported)
    PERMISSION_GATE --> MODE_C_INIT: No Rear Camera & No Orientation Sensors<br/>(Desktop Browser)

    state "AR_MODE_WEBXR (Mode A)" as MODE_A_ACTIVE {
        [*] --> MODE_A_INIT
        MODE_A_INIT: Request immersive-ar<br/>required local-floor (or local)<br/>optional dom-overlay, camera-access
        MODE_A_INIT --> MODE_A_RUNNING: XRSession Started
        MODE_A_RUNNING: XRFrame Loop + dom-overlay<br/>+ Optional GPU->Worker CV Tap
    }

    state "AR_MODE_CAMERA_GYRO (Mode B)" as MODE_B_ACTIVE {
        [*] --> MODE_B_INIT
        MODE_B_INIT: Acquire getUserMedia environment<br/>+ Bind RelativeOrientation / Fallback Sensors
        MODE_B_INIT --> MODE_B_RUNNING: Stream & Sensor Active
        MODE_B_RUNNING: VideoTexture Backdrop + 3DoF Rig<br/>+ Video Frame Tap to C-CV
    }

    state "AR_MODE_DESKTOP_FALLBACK (Mode C)" as MODE_C_ACTIVE {
        [*] --> MODE_C_INIT
        MODE_C_INIT: Webcam VideoTexture or Synthetic Grid<br/>+ Pointer-Lock Mouse-Look
        MODE_C_INIT --> MODE_C_RUNNING: Desktop Rig Ready
    }

    MODE_A_RUNNING --> MODE_B_INIT: PvP Match Starts Without camera-access<br/>OR PBO Unsupported / Stalls > 500ms / 3x Black/Null Frames<br/>OR XR Session Interrupted/Lost
    MODE_A_INIT --> MODE_B_INIT: requestSession Rejected / ARCore Unavailable

    MODE_B_RUNNING --> PAUSED_RECOVERABLE: Tab Backgrounded / Camera Track Ended
    MODE_A_RUNNING --> PAUSED_RECOVERABLE: XR Visibility = hidden
    MODE_C_RUNNING --> PAUSED_RECOVERABLE: Pointer Lock / Tab Hidden

    PAUSED_RECOVERABLE --> PERMISSION_GATE: Foreground Resumed -> Re-acquire
    MODE_A_RUNNING --> [*]: Match Ended / Leave Room
    MODE_B_RUNNING --> [*]: Match Ended / Leave Room
    MODE_C_RUNNING --> [*]: Match Ended / Leave Room
```

### 2.2 Critical Rule: Automatic `AR_MODE_WEBXR` -> `AR_MODE_CAMERA_GYRO` Transition in PvP

On many Android Chrome builds, `navigator.xr.isSessionSupported('immersive-ar')` returns `true` while the `camera-access` raw-camera-texture module is unavailable, disabled by device OEM policy, or withheld during session creation. Because ARCore holds an exclusive OS lock on the physical camera sensor during an active WebXR session:

- **In `SOLO_PVE`**: Virtual drones and bosses live purely in 3D scene space; no live camera pixel analysis is needed. `AR_MODE_WEBXR` without `camera-access` **remains active**, giving the solo player full 6DoF room-scale movement (`local-floor`).
- **In `FFA_PVP` or `TEAMS_PVP`**: `C-CV` requires live rear-camera frames to run MediaPipe Pose/Person detection against real-world opponents. If `XRSession.enabledFeatures` does not contain `'camera-access'`, if `xrView.camera` is absent, or if `XRWebGLBinding.getCameraImage(xrView.camera)` fails (`null`, all-zero black OEM privacy-shutter frames for `3` consecutive CV ticks, unsupported async PBO, or GPU fence stall `> 500 ms`), `C-AR` **must automatically end the WebXR session and transition to `AR_MODE_CAMERA_GYRO`**, freeing ARCore's camera lock so `getUserMedia({ video: { facingMode: 'environment' } })` can feed both `C-REN`'s `VideoTexture` backdrop and `C-CV`'s `VisionWorker` frame tap. A non-blocking HUD toast informs the player (`"Switching to 3DoF AR Camera Mode for PvP Target Tracking"`).

### 2.3 Browser & Platform Capability Matrix

| Platform / Browser | WebXR `immersive-ar` | WebXR `camera-access` | `getUserMedia` Rear Cam | Orientation Sensors | Selected Default Mode |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Android Chrome (ARCore + Camera Access)** | Yes (`local-floor`, `dom-overlay`) | Yes (`XRWebGLBinding`) | Locked during XR | Built into XR 6DoF | **`AR_MODE_WEBXR`** (PvE & PvP) |
| **Android Chrome (ARCore, No Camera Access)** | Yes (`local-floor`, `dom-overlay`) | No | Available outside XR | `RelativeOrientationSensor` (fallback `AbsoluteOrientationSensor` / `DeviceOrientationEvent`) | **`AR_MODE_WEBXR`** (PvE) / **`AR_MODE_CAMERA_GYRO`** (PvP) |
| **Android Chrome (No ARCore / Budget Device)** | No | No | Yes (`environment`) | `DeviceOrientationEvent` | **`AR_MODE_CAMERA_GYRO`** (PvE & PvP) |
| **iOS Safari / Chrome (WebKit)** | No (native WebXR absent) | No | Yes (`environment`) | `DeviceOrientationEvent` (explicit user gesture `requestPermission()`) | **`AR_MODE_CAMERA_GYRO`** (PvE & PvP) |
| **Desktop Chrome (Windows/macOS/Linux)** | Emulated or No | No | Optional Webcam | None (Mouse-look + WASD) | **`AR_MODE_DESKTOP_FALLBACK`** |

---

## 3. Mode A (`AR_MODE_WEBXR`) `camera-access` GPU-to-Worker Readback Pipeline

In `AR_MODE_CAMERA_GYRO`, acquiring a CV frame is straightforward (`createImageBitmap(videoEl)` or drawing the `<video>` element into an `OffscreenCanvas` / 2D canvas). In **`AR_MODE_WEBXR`**, however, `getUserMedia` is locked out by ARCore, and `XRWebGLBinding.getCameraImage(xrView.camera)` (which accepts an `XRCamera` instance, not the `XRView` directly) returns an **opaque GPU-resident `WebGLTexture`** bound exclusively to the XR WebGL2 context. That texture cannot be passed directly to a Web Worker or read directly via CPU JavaScript without non-blocking GPU-to-CPU readback.

```mermaid
sequenceDiagram
    autonumber
    participant XR as WebXR Runtime (ARCore)
    participant CREN as C-REN (Main WebGL2 Thread)
    participant GPU as WebGL2 GPU (FBO + Dual PBO Ring)
    participant CCV as C-CV (VisionWorker Thread)

    XR->>CREN: XRFrame callback (30-60 Hz)
    CREN->>CREN: Check CV Cadence Gate (66-100ms elapsed AND worker idle)
    alt Gate Closed (Non-CV Render Frame)
        CREN->>GPU: Render 3D Blaster + VFX + HUD Sync Only
    else Gate Open (10-15 Hz CV Tap Tick)
        CREN->>XR: XRWebGLBinding.getCameraImage(xrView.camera)
        XR-->>CREN: Opaque Camera WebGLTexture (Native XRCamera Dimensions)
        CREN->>GPU: Bind Offscreen Downsampled FBO (480x360 or 320x240)
        CREN->>GPU: Draw Fullscreen Quad Shader (Projection/Viewport Aspect-Crop UV + Downscale)
        CREN->>GPU: gl.readPixels(..., 0) into PBO_Write (Async GPU DMA, Zero CPU Stall)
        CREN->>GPU: gl.fenceSync(SYNC_GPU_COMMANDS_COMPLETE) + gl.flush()
        Note over CREN,GPU: Next XRFrame polls PBO_Read fence (clientWaitSync timeout 0)
        GPU-->>CREN: Fence Signaled (Or >500ms Stall / 3x Black Frame -> Mode B Fallback)
        CREN->>GPU: gl.getBufferSubData(PIXEL_PACK_BUFFER) -> Pooled Uint8ClampedArray
        CREN->>CCV: postMessage({ frameId, tsMs, width, height, buffer }, [buffer])
        Note over CCV: VisionWorker runs MediaPipe Pose/Person (~25-45ms)
        CCV-->>CREN: Return Pooled Buffer + Emit CVDetectionFrame
    end
```

### 3.1 Readback Pipeline Stages & Thermal Budget Safeguards

1. **Cadence Throttling (`10–15 Hz`)**: `C-REN` maintains a monotonic `lastCvTapMs` timestamp and a `workerBusy` boolean flag. Even when XR runs at 60 Hz, a readback is initiated **only** if `now - lastCvTapMs >= cvIntervalMs` (default `80 ms` = `12.5 Hz`) **and** `workerBusy == false` (strict backpressure—no frame queuing).
2. **Downsampled Offscreen FBO Blit & Aspect-Crop UV Alignment**: Reading back a full `1920x1080` camera texture (~8.3 MB/frame) would saturate mobile memory bandwidth and stall WebGL. Instead, `C-REN` renders the `XRWebGLBinding.getCameraImage(xrView.camera)` `WebGLTexture` onto a small RGBA8 `WebGLFramebuffer` sized to the current thermal tier (`480x360` nominal -> `320x240` warm -> `240x180` throttled; ~345 KB at `320x240`).
   - **Viewport / Projection UV Alignment**: Mobile displays commonly run at `20:9` or `19.5:9` aspect ratios while the underlying `XRCamera` sensor frame is `4:3` or `16:9`. Using `xrView.projectionMatrix` focal lengths (`P[0], P[5]`) and the active `XRViewport` aspect ratio (`canvasWidth / canvasHeight`) vs `xrView.camera.width / xrView.camera.height`, the blit shader computes the exact centered sub-crop UV rect matching what is displayed behind the `C-HUD` crosshair—ensuring normalized CV bounding boxes (`bboxNorm`) align 1:1 with the DOM reticle across all mobile aspect ratios.
3. **Strict Async Dual-PBO Ring Readback (Zero Synchronous `gl.readPixels` in XR Loop)**:
   - Frame $N$ binds `PBO[N % 2]` to `PIXEL_PACK_BUFFER`, issues asynchronous DMA `gl.readPixels(..., 0)` (writing into GPU PBO offset `0`, never CPU RAM), inserts `gl.fenceSync(SYNC_GPU_COMMANDS_COMPLETE, 0)`, and **must call `gl.flush()`** immediately afterward so ANGLE/Vulkan command buffers submit to the GPU without sitting buffered and stalling `clientWaitSync`.
   - Frame $N+1$ (one XR frame later, ~16–33 ms) polls `gl.clientWaitSync(fence, 0, 0)` (zero-timeout non-blocking poll). Once `ALREADY_SIGNALED` or `CONDITION_SATISFIED`, `gl.getBufferSubData` copies the small downscaled buffer into a pre-allocated `ArrayBuffer` from a 2-slot buffer pool.
   - **No Synchronous Fallback / Automatic Mode B Degrade**: Synchronous CPU `gl.readPixels` is **prohibited** inside the XR render loop to avoid 15–40 ms pipeline flushes and VR/AR motion judder. If WebGL2 PBO async readback is unsupported, if a fence stalls `> 500 ms`, or if `3` consecutive readbacks yield `null` or all-zero black frames (caused by OEM camera privacy shutters or driver blocks), `C-AR` automatically exits `AR_MODE_WEBXR` and falls back to `AR_MODE_CAMERA_GYRO`.
4. **Zero-Copy Transfer & Ownership Recycling**: `ArrayBuffer` ownership is transferred (`Transferable`) to `VisionWorker`. When `VisionWorker` finishes inference, it transfers the same `ArrayBuffer` back in its result message so `C-REN` experiences near-zero garbage collection pauses.
5. **Mode B / Mode C Contrast**: In `AR_MODE_CAMERA_GYRO` and `AR_MODE_DESKTOP_FALLBACK`, the `getUserMedia` `<video>` stream is sampled directly into a small `OffscreenCanvas` / 2D canvas of the same thermal-capped resolution (`480x360` -> `240x180`) via `createImageBitmap` or `drawImage` (using the same aspect-cover crop rect as Layer 0) + `getImageData`, skipping GPU texture readback entirely.

---

## 4. Coordinate Spaces, Camera Rig & Match-Forward Calibration

Because the architecture excludes proprietary cloud spatial anchors (`ADR-003`), Mode A (6DoF) and Mode B (3DoF) clients operate in compatible, calibrated **right-handed Y-up metric coordinate frames** synchronized by a shared horizontal compass/match-forward reference.

```text
Mode A (AR_MODE_WEBXR) — 6DoF Metric Room Space       Mode B (AR_MODE_CAMERA_GYRO) — 3DoF Eye-Anchored Rig
=================================================       =======================================================
          +Y (Up)                                                 +Y (Up)
           |                                                       |
           |    [Player Camera]                                    |    [Camera Fixed at Eye Origin]
           |    pos: local_pos_m [x, y, z]                         |    pos: (0, +1.55m, 0) | local_pos_m: null
           |    rot: 6DoF XRView quaternion                        |    rot: 3DoF Sensor Quaternion * yawOffsetRad
           |                                                       |
-----------+--------------------> +X / -Z (Match Fwd)   -----------+--------------------> +X / -Z (Match Fwd)
  y = 0.0m Physical Floor (local-floor)                   y = 0.0m Virtual Floor (i.e. 1.55m below eye)
```

### 4.1 Coordinate Frame Definitions

| Property | `AR_MODE_WEBXR` (Mode A) | `AR_MODE_CAMERA_GYRO` (Mode B) | `AR_MODE_DESKTOP_FALLBACK` (Mode C) |
| :--- | :--- | :--- | :--- |
| **Reference Space** | WebXR `'local-floor'` (`y = 0` at real floor; fallback `'local'` with `-1.55 m` floor offset) | Virtual 3DoF rig with eye at `(0, 1.55, 0)` and virtual floor plane at `y = 0` | Virtual eye at `(0, 1.55, 0)` with optional keyboard XZ offset in `SOLO_PVE` |
| **Camera Translation (`local_pos_m`)** | `[x, y, z]` meters relative to calibrated match origin | `null` (transmitted as `null` in `PLAYER_POSE_TELEMETRY`) | `[x, y, z]` in `SOLO_PVE` or `null` in PvP test |
| **Orientation Source** | `XRViewerPose.views[0].transform.orientation` | `RelativeOrientationSensor` (preferred, gyro + accel) -> fallback `AbsoluteOrientationSensor` / `DeviceOrientationEvent` (rotation-matrix / quaternion converted) | Mouse delta yaw/pitch (`pitch` clamped to `[-80°, +80°]`) |
| **Match-Forward Alignment** | Horizontal yaw rotation `yawOffsetRad` applied around world `+Y` | Horizontal yaw offset `yawOffsetRad` applied around world `+Y` | `yawOffsetRad = 0` (or test offset) |
| **Scale & Units** | `1.0 Three.js unit = 1.0 meter` | `1.0 Three.js unit = 1.0 meter` | `1.0 Three.js unit = 1.0 meter` |

### 4.2 Sensor Fusion & Screen Orientation Compensation (Mode B)

Because Match-Forward (`yawOffsetRad`) is explicitly calibrated by every player at match start (`§4.3`), indoor magnetic anomalies (rebar, speakers, metal walls) should not be allowed to warp heading continuously:

- **Primary Path (`RelativeOrientationSensor`, 60 Hz)**: Fuses gyroscope + accelerometer into an Earth-gravity-leveled unit quaternion `(x, y, z, w)` **without magnetometer interference**, eliminating indoor compass jumps while preserving rock-solid vertical horizon alignment. `C-AR` applies a fixed `-90°` X-axis basis rotation (converting Z-up sensor frame to Y-up Three.js camera frame) followed by `ScreenOrientation` roll compensation (`-screen.orientation.angle`).
- **Secondary / Fallback Path (`AbsoluteOrientationSensor` / `DeviceOrientationEvent`)**: Used on browsers or iOS WebKit (after explicit `DeviceOrientationEvent.requestPermission()` gesture) where `RelativeOrientationSensor` is unavailable. To eliminate Euler `beta ≈ ±90°` gimbal-lock flips when aiming straight up or down, `DeviceOrientationEvent` `(alpha, beta, gamma)` angles are converted immediately into a `3x3` rotation matrix (`Z-X'-Y''` intrinsic product) and extracted as a **unit quaternion** multiplied by the `-90°` X basis rotation and `-screenAngleRad` Z-axis `ScreenOrientation` quaternion, with light exponential slerp smoothing (`tau ~ 25 ms`) to suppress MEMS gyro jitter.

### 4.3 Shared-Space Match-Forward Calibration & Drift Recenter Protocol

In `FFA_PVP` and `TEAMS_PVP`, players share a physical arena (backyard, park, gymnasium, or large room) without proprietary spatial anchors (`ADR-003`). During `RoomPhase == "CALIBRATING"`, players execute a **Shared-Space Calibration Protocol**:
1. **Physical Gathering & Alignment**: All players gather at an agreed **shared starting zone / landmark** (`~1.5 m` radius) and face the identical **Match-Forward** direction (e.g., north wall, tree, or host's orientation). Standing within the shared `1.5 m` calibration zone ensures Mode A (`AR_MODE_WEBXR`) players start with physically aligned `local_pos_m` origins (`[0, y, 0]`); if players calibrate far apart across a large field, a bounded static origin offset (`deltaOriginM`) remains between their `local_pos_m` vectors, which `S-COMB` mitigates via the angular-sector fallback (`03-hit-detection-and-gameplay-systems.md` §2.1).
2. Each player taps **"Calibrate Forward"** in `C-HUD`. `C-AR` captures the player's current raw horizontal yaw (`rawYawRad`) and computes:
   - `yawOffsetRad = wrapToPi(-rawYawRad)`
   - Subsequent calibrated yaw emitted in `PLAYER_POSE_TELEMETRY` is `calibratedYawRad = wrapToPi(rawYawRad + yawOffsetRad)` so `0 rad` (`-Z` in Three.js) represents Match Forward for **every player in the room**.
   - In `AR_MODE_WEBXR` (Mode A), the player's current XZ position at calibration time is stored as a client-local `originLocalOffset` so `local_pos_m` reports displacement relative to their calibrated starting point (`originLocalOffset` remains client-local on Mode A devices and is not sent over the wire).
3. Client sends `PLAYER_CALIBRATE_REQ` carrying canonical `PlayerCalibrateReqPayload` fields (`arMode`, `rawHeadingRad`, `eyeHeightM`, `setAsRoomOrigin`) to `S-ROOM`, receiving `PLAYER_CALIBRATE_ACK`—which returns `yawOffsetRad` and `calibrationState` (`CalibrationState`) from the server to synchronize `C-AR` and `C-HUD`.
4. **Mid-Match Gyro Drift & Recenter**: Relative MEMS gyroscopes (`RelativeOrientationSensor` / `DeviceOrientationEvent`) can drift `2°–6°/min` over long rounds. `C-HUD` provides a quick **"Recenter"** action (accessible via pause drawer or respawn screen): the player faces the known Match-Forward landmark and taps Recenter, updating `yawOffsetRad` locally and emitting a fresh `PLAYER_CALIBRATE_REQ` without leaving the match.

---

## 5. Three.js Rendering (`C-REN`) & Interactive DOM HUD (`C-HUD`) Pipeline

Per `ADR-002`, `C-REN` renders all 3D geometry and camera passthrough into a WebGL2 canvas, while `C-HUD` renders crisp, accessible, high-DPI UI controls in HTML/CSS mounted inside the WebXR `dom-overlay` element (Mode A) or standard viewport overlay (Mode B/C).

### 5.1 Compositing Layer Stack

```text
+-----------------------------------------------------------------------------+
| LAYER 3: C-HUD (HTML/CSS DOM Overlay — WebXR dom-overlay / Viewport Div)    |
|  - Dynamic Crosshair & HitOutcome Hit-Markers (center)                      |
|  - Ergonomic Thumb Controls (Left: ADS/AIM, Gadgets, Reload | Right: FIRE)  |
|  - Dual Energy-Ammo & Thermal Heat Gauge + Buff Pills                       |
|  - Object-Pooled Projected Floating Damage Numbers                          |
|  - Slide-In Tag Cards, Toggleable Live Leaderboard, Top 3 Podium Modal      |
|  - Flash Bang Radial Whiteout / Reduced-Flash Vignette (Accessibility Cap)  |
+-----------------------------------------------------------------------------+
| LAYER 2: C-REN Viewmodel Pass (Camera-Local Sub-Scene, Depth Cleared)       |
|  - 3D Blaster Mesh (WeaponId) + 5 Gunsmith Attachment Sub-Meshes            |
|  - Hip-Fire <-> ADS Exponential Lerp, Recoil Spring, Emissive Heat Ramp     |
|  - Muzzle Flash Billboard & Barrel Overheat Vent Particles                  |
+-----------------------------------------------------------------------------+
| LAYER 1: C-REN World-Space 3D Pass (Calibrated AR World Scene)              |
|  - PvE Drones (scout, shield, bomber) & Boss Dreadnought                    |
|  - Frag Grenades (parabolic arc), Micro Rockets, Flash Bang, Cooldown Pulse |
|  - Supply Drop Beacons (light pillar + rotating crate + bearing ring)        |
|  - 3D Laser Beam Tracers & Impact Sparks (Instanced / Pooled)               |
+-----------------------------------------------------------------------------+
| LAYER 0: Camera Backdrop                                                    |
|  - Mode A (AR_MODE_WEBXR): Transparent WebGL alpha over ARCore passthrough  |
|  - Mode B/C: Fullscreen Aspect-Cover VideoTexture Quad (getUserMedia feed)  |
+-----------------------------------------------------------------------------+
```

### 5.2 Rear-Camera Backdrop & Lighting

- **Mode A (`AR_MODE_WEBXR`)**: WebGL2 renderer initializes with `alpha: true`. Clearing color buffer to `(0, 0, 0, 0)` exposes the hardware-composited ARCore camera feed beneath Layer 1 with zero shader overhead.
- **Mode B (`AR_MODE_CAMERA_GYRO`)**: `C-REN` binds the `<video>` `MediaStream` to a `THREE.VideoTexture` (`SRGBColorSpace`, linear filtering, mipmaps disabled) mapped onto a background orthographically projected quad rendered with `depthWrite: false`. A custom vertex/fragment UV transform computes `object-fit: cover` crop ratios so the camera feed is never stretched across varying portrait/landscape viewport aspect ratios.
- **AR Lighting**: A lightweight hemisphere light (`sky #DCEEFF`, `ground #4A4F58`, intensity `0.9`) plus a soft overhead directional light (`intensity 1.1`, no expensive shadow maps on mobile by default) ensures 3D blasters, drones, and crates feel grounded without blowing GPU fill-rate budgets.

### 5.3 3D Blaster Viewmodel (`WeaponId` & Gunsmith Visuals)

The active blaster is mounted as a child of a **Viewmodel Sub-Scene** rendered after `renderer.clearDepth()` on Layer 2, guaranteeing the weapon never clips into physical walls or close-range `drone_bomber` meshes:
- **Dynamic Mesh & Gunsmith Assembly**: Swaps base chassis per `WeaponId` (`blaster_pulse_rifle`, `blaster_scatter_shotgun`, `blaster_precision_rail`, `blaster_rapid_smg`) and toggles modular sub-meshes for each equipped `AttachmentSlot` (`OPTIC` sight housing, `BARREL` shroud/choke, `CORE_BATTERY` glowing cell, `COOLING_SHROUD` heatsink fins, `GRIP` foregrip).
- **Hip-Fire vs ADS Lerp**: Holding/toggling **ADS/AIM** smoothly interpolates the viewmodel from lower-right hip offset `(0.18, -0.16, -0.42)` to centered optic alignment `(0.0, -0.095, -0.32)` while narrowing camera FOV from baseline (`~65°`) to `ComputedWeaponStats.adsFovDeg` (modified by any equipped `OPTIC` `AttachmentDefinition.adsZoomFactor`, e.g., `adsFovDeg: 36°` / `adsZoomFactor: 1.8x` for `blaster_precision_rail`) and damping idle sway.
- **Procedural Recoil Kick**: Each `WEAPON_FIRE_REQ` injects an impulse into a critically damped spring (`recoilZ`, `recoilPitch`, `muzzleRise`), visually kicking the barrel back and snapping smoothly to rest.
- **Thermal Heat Emissive Ramp**: Barrel heatsink materials bind `heat_pct` (`0..100%`) to an emissive color ramp (`#00E5FF` cool cyan -> `#FFB300` warm amber at 60% -> `#FF2A00` incandescent crimson at 90–100%). Entering `OVERHEATED` triggers an automatic steam/vent particle burst around the `COOLING_SHROUD`.
- **Muzzle Flash**: Additive billboard sprite + brief `PointLight` pulse (`45 ms`) tinted to team/weapon energy color.

### 5.4 World-Space 3D AR Entities & VFX

- **PvE Entities (`SOLO_PVE`)**: Instanced/pooled articulated 3D meshes for `drone_scout`, `drone_shield` (with curved translucent hex-energy frontal shield arc), `drone_bomber` (pulsing hazard core), and `boss_dreadnought` (multi-part hull with targetable left/right shield generators and central core).
- **Explosives & Gadgets**:
  - `frag_grenade`: Smooth parabolic trajectory rendered from `GADGET_EVENT_BROADCAST` launch vector with blinking red fuse LED (`1600 ms` -> shockwave sphere + scorch ring).
  - `micro_rocket`: Fast linear rocket mesh with smoke/plasma ribbon trail (`28 m/s`) -> directional blast flash.
  - `flash_bang`: Spinning canister -> high-contrast optical burst sphere.
  - `cooldown_device`: Deployed cryo-beacon emitting expanding cyan cooling rings around the user/floor (`COOLDOWN_BOOST`).
- **Supply Drop Beacons (`SupplyDropEntity`)**: Vertical translucent light beam (`height 3.5 m`) + floating rotating crate coded by `SupplyDropType` color (`Cyan` for `DROP_AMMO_COOLING`, `Emerald` for `DROP_SHIELD_REPAIR`, `Amber` for `DROP_ORDNANCE_PACK`, `Magenta` for `DROP_OVERCHARGE`). In PvP Mode B, beacons sit on the calibrated bearing ring (`ring_radius_m = 5.0 m`) with an on-screen edge arrow indicator if outside the camera's horizontal FOV.
- **3D Laser Beam Tracers**: Pooled cylinder/ribbon segments connecting blaster muzzle (or remote shooter's calibrated origin) to impact point, fading out over `80–150 ms`.

### 5.5 DOM HUD Layer (`C-HUD`) Specification

`C-HUD` renders crisp vector/DOM elements inside `#hud-overlay-root` (registered as `domOverlay.root` in Mode A). All layout containers set `pointer-events: none` except explicit interactive buttons (`pointer-events: auto`) so touch gestures outside buttons never stall XR/camera interaction.

| HUD Component | Trigger / Data Source | Behavior & Visual Feedback |
| :--- | :--- | :--- |
| **Dynamic Crosshair** | Weapon spread, movement, ADS state | 4-tick reticle expanding with bloom (`hipSpreadDeg`) and tightening cleanly during ADS (`adsSpreadDeg`); shows optic reticle ring when zoomed. |
| **Hit-Marker States** | `HIT_CONFIRMED_EVENT` (`HitOutcome`) | `180 ms` X-marker flash around crosshair: `HIT_BODY` (crisp white), `HIT_CRIT_HEAD` (crimson double-chevron + crit chime), `HIT_SHIELD` (cyan hex-arc), `HIT_ELIMINATION` (gold/crimson starburst), `HIT_FRIENDLY_IGNORED` (muted blue X), `HIT_REJECTED_STALE` / `HIT_REJECTED_INVULN` (dim gray dashed ticks). |
| **Ergonomic Touch Zones** | Multi-touch pointer events | **Landscape-first split**: Left thumb holds **ADS/AIM** (configurable Hold or Toggle), **Gadget/Explosive** quick buttons, and **Reload/Vent**; Right thumb holds **FIRE** (supports continuous drag-to-adjust aim in Mode C/touch) plus top-corner **Recenter**, **Scoreboard**, and **Pause/Leave**. Respects `env(safe-area-inset-*)`. |
| **Dual Ammo & Heat Gauge** | `CGAME` prediction + `WEAPON_FIRE_VFX_BROADCAST` / `STATUS_EFFECT_EVENT` | Paired dual arc around lower-center/right: **Energy Ammo (`ammo_charge` / `maxAmmoCharge`)** segmented bar + **Thermal Heat (`heat_pct` `0–100%`)** gradient curve. Displays pulsing `OVERHEATED` lockout badge when `heat_pct == 100` until cooled below `30%`, plus `COOLDOWN_BOOST` / `SHIELD_OVERCHARGE` / `RESPAWN_INVULN` timers. |
| **Projected Floating Damage Numbers** | `HIT_CONFIRMED_EVENT` (`world_pos` or CV normalized `(x, y)`) | Object pool of 12 DOM `<span>` elements. For `PVE_ENTITY`, projects 3D impact `Vector3.project(camera)` to CSS `(px, py)`; for `PVP_PLAYER`, anchors to CV target's hit-zone screen coordinate `(nx * vw, ny * vh)`. Rises `48 px` over `650 ms` with ease-out fade; larger scale + gold/crimson tint for `HIT_CRIT_HEAD`. |
| **Tag Cards (`TAG_CARD_EVENT`)** | Server `TAG_CARD_EVENT` | Top-center/upper-left slide-in card (`2.8 s` display): `[Attacker] -> [Weapon/Gadget Icon] -> [Victim]` + `distance_est_m` badge + `HEADSHOT` pill + active `streak` flame badge. |
| **Live Leaderboard Overlay** | `LEADERBOARD_DELTA` / `ROOM_STATE_SNAPSHOT` | Hold/toggle Scoreboard button opens translucent HUD table: `SOLO_PVE` (Wave, Drones Destroyed, Accuracy, Score), `FFA_PVP` (Rank, Player, Kills, Deaths, Score), `TEAMS_PVP` (`TEAM_ALPHA` vs `TEAM_BRAVO` header totals + player rows). |
| **Top 3 Podium Screen** | `MATCH_END_SUMMARY` | Full-screen end-of-match overlay showcasing **1st / 2nd / 3rd Place Podium** cards (rank medal, player callsign, team color, score, K/D, headshots, best streak), full match standings drawer, and **Rematch / Gunsmith / Leave Room** buttons. |
| **Flash Bang Overlay & Accessibility Cap** | `STATUS_EFFECT_EVENT` (`FLASHED`, `severity`, `duration_ms`) | Radial optical wash + Web Audio `400 Hz` low-pass filter tapering smoothly back to normal over `duration_ms`. **Accessibility Guardrail**: Peak overlay opacity is strictly capped at **`0.85`** using warm neutral `#EAECEF` (never pure `#FFFFFF` rapid strobing), and an explicit HUD/Settings **"Reduced Flash Mode"** replaces whiteout with a dark tactical blur + static border vignette while preserving the gameplay HUD readability penalty. |
