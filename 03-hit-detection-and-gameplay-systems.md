# 03 — Hit Detection, Shared-Space Physics & Gameplay Systems

**Deliverable**: `03-hit-detection-and-gameplay-systems.md`  
**Related Specifications**: [01-architecture-decisions.md](./01-architecture-decisions.md) (`ADR-003`, `ADR-006`, `ADR-007`), [02-client-webar-and-rendering.md](./02-client-webar-and-rendering.md), [04-multiplayer-protocol-and-networking.md](./04-multiplayer-protocol-and-networking.md), [05-data-schemas.md](./05-data-schemas.md)  
**Authority Boundary**: Client subsystems (`C-CV`, `C-GAME`) generate bounded, timestamped hit/deploy claims; server subsystems (`S-COMB`, `S-PVE`, `S-DROP`, `S-ROOM`) hold exclusive authority over weapon stats, `ArmoryRules`, damage, status effects, cooldowns, eliminations, and scoring.

---

## 1. End-to-End Hit Detection Pipeline

Because `SOLO_PVE` engages virtual 3D entities in the player's room while `FFA_PVP` and `TEAMS_PVP` engage real human opponents visible through the rear camera, `HIT_CLAIM_REQ` is strictly discriminated by `target_kind` (`"PVP_PLAYER"` vs `"PVE_ENTITY"`).

### 1.1 PvP Hit Detection Pipeline (`FFA_PVP` / `TEAMS_PVP`, `target_kind: "PVP_PLAYER"`)

```mermaid
sequenceDiagram
    autonumber
    participant User as Player Touch (C-HUD)
    participant CGAME as C-GAME (ClientGameplayController)
    participant CCV as C-CV (VisionWorker @ 10-15 Hz)
    participant CNET as C-NET (WSS / RTCDataChannel)
    participant SCOMB as S-COMB (CombatAuthority)

    Note over CCV: Continuously processes downscaled rear-cam frames<br/>MediaPipe Pose Landmarker (or Person Detector fallback)
    CCV-->>CGAME: Latest CVDetectionFrame (bboxes, zones, color ROI, range_est_m)

    User->>CGAME: Press FIRE
    CGAME->>CGAME: Local Check (ammo_charge > 0, heat_pct < 100, cadence OK)
    CGAME->>CNET: WEAPON_FIRE_REQ (shotSeq, weaponId, isAds, action: "FIRE", aimDirection, clientAmmoCharge, clientHeatPct)
    CGAME->>CGAME: Test Crosshair Ray / ADS Cone vs Latest CV Hitbox Zones<br/>(HEAD > TORSO > LIMB)

    alt Crosshair Cone Intersects Candidate Person Box
        CGAME->>CGAME: Gray-World ROI + Calibrated Bearing + Pinhole Range (if >= 40% visible)
        CGAME->>CNET: HIT_CLAIM_REQ (target_kind: "PVP_PLAYER", hitZone, pelletHitsByZone?, bboxNorm, pinholeRangeM)
        CNET->>SCOMB: Forward HIT_CLAIM_REQ
        SCOMB->>SCOMB: Validate Attacker State, Cadence, ArmoryRules & Rewind <= 250ms
        SCOMB->>SCOMB: Disambiguate Candidate Target (Bearing + Marker Color + Range Plausibility)
        SCOMB->>SCOMB: Check Target PlayerCombatState, RESPAWN_INVULN & Friendly-Fire Rules
        alt Valid Hit Corroborated
            SCOMB-->>CNET: HIT_CONFIRMED_EVENT (HitOutcome, dmg, floatingNumberAnchorNorm, targetHpAfter)
            opt Victim HP <= 0
                SCOMB-->>CNET: TAG_CARD_EVENT + LEADERBOARD_DELTA + ROOM_STATE_SNAPSHOT (PlayerCombatState: RESPAWNING)<br/>then STATUS_EFFECT_EVENT (RESPAWN_INVULN on respawn)
            end
        else Rejected (Friendly / Invuln / Stale / Implausible)
            SCOMB-->>CNET: HIT_CONFIRMED_EVENT (HIT_FRIENDLY_IGNORED | HIT_REJECTED_*) or COMMAND_ERROR
        end
    else No CV Person Under Crosshair Cone
        Note over CGAME: Blaster fires tracer VFX only (miss; ammo/heat still consumed)
    end
```

### 1.2 VisionWorker (`C-CV`) Detection & Target Disambiguation Decision Flow

```mermaid
flowchart TD
    FRAME["Downscaled Camera Frame<br/>(480x360 nominal -> 240x180 thermal)"] --> THERM{"Thermal Budget<br/>Frame Time <= 45ms?"}
    THERM -->|"Yes (Nominal)"| POSE["MediaPipe Pose Landmarker<br/>(numPoses: 6, 33 Keypoints per Person)"]
    THERM -->|"No (Thermal Throttled)"| PERS["MediaPipe Person / Object Detector<br/>(Multi-Person 2D Bounding Box Fallback)"]

    POSE --> OCC{"Visible Height >= 40%<br/>& Hip Landmarks Confident?"}
    OCC -->|"Yes (Full/Mid Body)"| ZONES["Synthesize Normalized Hitbox Zones:<br/>HEAD (0-10), TORSO (11-12..23-24),<br/>LIMB (arms/legs 13-22, 25-32)"]
    OCC -->|"No (< 40% Occluded)"| ZONES_OCC["Occluded Mode:<br/>HEAD + TORSO only (Disable LIMB & Pinhole Range)"]
    PERS --> ZONES_FB["Proportional Box Slices:<br/>Top 16% HEAD, 16-62% TORSO,<br/>Margins LIMB"]

    ZONES --> CONE{"Crosshair (0.5, 0.5)<br/>+ Spread/ADS Cone<br/>Intersects Zone?"}
    ZONES_OCC --> CONE
    ZONES_FB --> CONE

    CONE -->|"Miss"| MISS["No HIT_CLAIM_REQ Emitted"]
    CONE -->|"Hit (Priority: HEAD > TORSO > LIMB)"| ROI["Gray-World WB Normalization + Torso ROI<br/>HSV / CIE Lab vs Room Team/Player Colors"]

    ROI --> RANGE["Pinhole Range Estimator (when >= 40% visible):<br/>pinholeRangeM = (K_torso_m * f_px) / apparent_torso_px<br/>clamped [0.8m, 35.0m]"]
    RANGE --> BEARING["Compute Target Azimuth:<br/>target_yaw = shooter_calibrated_yaw + atan2(nx - 0.5, f_norm)"]
    BEARING --> CLAIM["Emit HIT_CLAIM_REQ (target_kind: 'PVP_PLAYER')<br/>bboxNorm, hitZone, pelletHitsByZone?, markerColorConfidence, pinholeRangeM"]
```

#### PvP CV & Disambiguation Rules
1. **Hitbox Zone Multipliers (`HitClaimPvpPayload.hitZone`)**:
   - `HEAD`: Multiplies base weapon damage by **`WeaponBaseStats.headshotMultiplier`** (per-weapon `1.4x`–`1.75x`, triggering `HitOutcome: HIT_CRIT_HEAD` or `HIT_ELIMINATION` on lethal blow).
   - `TORSO`: `1.0x` base damage (`HIT_BODY`), spanning shoulders (`11–12`) to hips (`23–24`)—collapsing upper and lower chest into a single canonical zone.
   - `LIMB`: `0.75x` base damage (`HIT_BODY`).
2. **Shotgun Multi-Pellet Evaluation (`blaster_scatter_shotgun`)**: Fires `8` (`pelletsPerShot = 8`) deterministic pellet offsets within the weapon's hip/ADS cone against the latest `CVDetectionFrame`. Instead of sending 8 separate network packets, `C-GAME` emits a single `HIT_CLAIM_REQ` setting `hitZone` to the **plurality / highest-priority** hit zone (`HEAD > TORSO > LIMB`) **and** populating `pelletHitsByZone` (`{ HEAD?, TORSO?, LIMB? }`, sum `<= pelletsPerShot`).
3. **Indoor CV Robustness & Optional HSV / CIE Lab Color-Marker Disambiguation**:
   - **Multi-Person Tracking (`numPoses: 6`)**: `VisionWorker` configures MediaPipe Pose Landmarker with **`numPoses: 6`** (supporting full 3v3 `TEAMS_PVP` rooms) so crowded indoor skirmishes never drop distant or adjacent targets.
   - **Partial Occlusion Guard (`< 40%` Visible Height)**: When cover (furniture, hedges, doorways) obscures a player's legs (`< 40%` vertical frame height or low-confidence hip/knee landmarks), `C-CV` disables `LIMB` slicing and marks `pinholeRangeM` as suppressed/fallback-only so crouched peeking behind cover does not produce wildly inflated range estimates (`> 30 m`).
   - **Gray-World White-Balance Normalization**: Before HSV / CIE Lab histogram matching on the chest ROI (`landmarks 11-12-23-24`), `C-CV` applies per-frame **gray-world white-balance normalization** over background pixels to neutralize colored indoor LED/RGB lighting shifts.
   - **Marker Optionality & `FFA_PVP` Fallback**: `markerColorConfidence` (`0.0..1.0`) biases server disambiguation between `TEAM_ALPHA` (`#00E5FF`) and `TEAM_BRAVO` (`#FF3D00`) or `FFA_PVP` player tokens. When players wear casual clothing without distinct colors, `C-CV` and `S-COMB` fall back cleanly to **pose silhouette + calibrated angular bearing + CV pinhole range** against `PLAYER_POSE_TELEMETRY`.
4. **Server Corroboration (`S-COMB`)**:
   - Rewinds room pose history by up to `<= 250 ms` using NTP-synchronized `client_ts_ms` (`CLOCK_PING`/`CLOCK_PONG`).
   - Verifies attacker `PlayerCombatState == ALIVE` (not `OVERHEATED`, `RESPAWNING`, `ELIMINATED`, `SPECTATING`), `ammo_charge >= ammoCostPerShot`, `heat_pct < 100`, and elapsed time since last fire `>= 0.90 * fireIntervalMs`.
   - Verifies target `PlayerCombatState` is `ALIVE` (or `FLASHED`/`OVERHEATED`), has no active `RESPAWN_INVULN` (`STATUS_EFFECT_EVENT` -> `HIT_REJECTED_INVULN`), and is not on the attacker's team in `TEAMS_PVP` (`HIT_FRIENDLY_IGNORED`). Note: `RESPAWNING` is a `PlayerCombatState` replicated on death, whereas `RESPAWN_INVULN` is an `ActiveStatusEffect` emitted via `STATUS_EFFECT_EVENT` upon respawn.
   - Verifies spatial plausibility: if target telemetry exists and shooter is calibrated, target's calibrated bearing/pose must be plausibly reachable within the shooter's FOV/range cone (preventing fabricated claims against players standing directly behind the shooter).

---

### 1.3 PvE Hit Detection Pipeline (`SOLO_PVE`, `target_kind: "PVE_ENTITY"`)

```mermaid
flowchart LR
    FIRE["Player Fires / Deploys<br/>(C-GAME)"] --> TYPE{"Weapon vs Explosive"}
    TYPE -->|"Blaster Hitscan / Shotgun<br/>(WEAPON_FIRE_REQ)"| RAY["Three.js Raycaster<br/>from Camera Center + Spread Cone"]
    TYPE -->|"Explosive (GADGET_DEPLOY_REQ:<br/>frag_grenade / micro_rocket)"| SWEPT["Swept-Sphere / Splash Step<br/>(sourceType: 'GADGET', gadgetInstanceId)"]

    RAY --> HITBOX{"Hit Sub-Mesh Hitbox<br/>on PveEnemyEntity?"}
    SWEPT --> HITBOX

    HITBOX -->|"SHIELD<br/>(drone_shield arc <= 55 deg)"| SHIELD["Emit HIT_CLAIM_REQ<br/>hitboxZone: SHIELD -> HIT_SHIELD<br/>(0% std / 25% Rail & micro_rocket chip)"]
    HITBOX -->|"CORE_WEAKPOINT<br/>(Exposed Core / Eye)"| CRIT["Emit HIT_CLAIM_REQ<br/>hitboxZone: CORE_WEAKPOINT -> HIT_CRIT_HEAD (1.75x)"]
    HITBOX -->|"HULL<br/>(subPartId: MAIN)"| BODY["Emit HIT_CLAIM_REQ<br/>hitboxZone: HULL, subPartId: MAIN -> HIT_BODY (1.0x)"]
    HITBOX -->|"Shield Generator<br/>(boss_dreadnought)"| GEN["Emit HIT_CLAIM_REQ<br/>hitboxZone: HULL, subPartId: LEFT_SHIELD_GEN | RIGHT_SHIELD_GEN"]

    SHIELD & CRIT & BODY & GEN --> SRV["S-COMB + S-PVE Validation:<br/>Entity Alive, Ray/Gadget Plausible,<br/>Shield Arc Angle Check, Apply HP/Phase"]
    SRV --> RESP["HIT_CONFIRMED_EVENT (sourceType: WEAPON | GADGET)<br/>+ PVE_ENTITY_SNAPSHOT + LEADERBOARD_DELTA"]
```

- **Canonical PvE Hitbox Zones (`HitClaimPvePayload`)**: Uses `hitboxZone` (`"CORE_WEAKPOINT" | "HULL" | "SHIELD"`), optional `subPartId` (`"MAIN" | "LEFT_SHIELD_GEN" | "RIGHT_SHIELD_GEN"`), and `pelletHitsByZone` (`{ CORE_WEAKPOINT?, HULL?, SHIELD? }`) for `blaster_scatter_shotgun`.
- **Explosive Flow in `SOLO_PVE`**: Players deploy `frag_grenade` or `micro_rocket` via `GADGET_DEPLOY_REQ` (carrying optional `lockedTargetId`, `lockedTargetKind`, `estimatedTargetRangeM`). On swept-sphere / fuse detonation in the 3D AR scene, `C-GAME` emits `HIT_CLAIM_REQ` (`target_kind: "PVE_ENTITY"`, `sourceType: "GADGET"`, `gadgetId`, `gadgetInstanceId`), and `S-COMB` / `S-PVE` respond with `HIT_CONFIRMED_EVENT` (`sourceType: "GADGET"`, `gadgetId`, `gadgetInstanceId`).
- **`drone_shield` Frontal Shield Arc**: `S-PVE` stores each `drone_shield` entity's facing vector. If the dot product between the incoming ray direction and the drone's forward vector indicates impact within `±55°` of the front shield plate, `S-COMB` resolves `HitOutcome: HIT_SHIELD` (`0%` hull damage for standard blasters—`blaster_pulse_rifle`, `blaster_rapid_smg`, `blaster_scatter_shotgun`—and **`25%` chip damage** for `blaster_precision_rail` or `micro_rocket` splash). Players defeat it by physically strafing (`AR_MODE_WEBXR`), waiting for its attack telegraph rotation, or banking a `frag_grenade` behind it.
- **`boss_dreadnought` Multi-Phase Hitboxes**: `PveEnemyEntity.shieldGenerators` tracks left (`LEFT_SHIELD_GEN`, `180 HP`) and right (`RIGHT_SHIELD_GEN`, `180 HP`) destructible sub-parts. `CORE_WEAKPOINT` remains invulnerable (`HIT_SHIELD`) while either generator is alive; destroying both exposes the core for `1.75x` critical damage.

---

## 2. Mixed Mode A (6DoF) & Mode B (3DoF) Shared-Space Resolution (Zero Proprietary Cloud Anchors)

Per `ADR-003` and the zero-proprietary-SaaS constraint, proprietary cloud spatial anchors (e.g., Cloud Anchors) are **explicitly excluded / rejected**. Rooms frequently mix **Mode A (`AR_MODE_WEBXR`)** players (who emit `local_pos_m: [x, y, z]` relative to their calibrated start point) and **Mode B (`AR_MODE_CAMERA_GYRO`)** players (who emit `local_pos_m: null` and only have 3DoF orientation + CV pinhole range).

To ensure **explosives (`frag_grenade`, `micro_rocket`), `flash_bang`, and `SupplyDropEntity`** work fairly across mixed rooms, `S-COMB` and `S-DROP` use a **Dual-Tier Calibrated Polar-Sector & Metric Fallback Model**:

```text
Shared Match-Forward Reference (0 rad = -Z for ALL Players)
---------------------------------------------------------
                  Match Forward (0 rad)
                          ^
                          |   [SupplyDropEntity on Calibrated Bearing Ring]
                          |   (bearing_rad = +12 deg, ring_radius = 5.5m)
        Player B (Mode B) |
        3DoF: yaw/pitch   \     /  Flash Bang Detonation
        local_pos_m: null  \   /   (det_yaw, det_range_m)
                            \ /
     ----------------------- * -----------------------
                            / \
                           /   \   Player A (Mode A)
       Theta_look > 85 deg        6DoF: local_pos_m [x, y, z]
       (Looking Away ->           + calibrated yaw/pitch
        Flash Avoided!)
```

### 2.1 Resolution Rules by Entity / Gadget Type

| Mechanic | Mode A <-> Mode A (Both `local_pos_m != null`) | Mixed Mode A + Mode B or Mode B <-> Mode B (`local_pos_m == null`) | Server Authority (`S-COMB` / `S-DROP`) |
| :--- | :--- | :--- | :--- |
| **`frag_grenade`** | Thrower deploys via `GADGET_DEPLOY_REQ` (`originM`, `launchBearingDeg`, `launchPitchRad`, `estimatedTargetRangeM`, optional `lockedTargetId`). After `1600 ms` fuse, `S-COMB` checks Euclidean 3D distance `<= 4.5 m`. | Detonation is anchored at `(launchBearingDeg, estimatedTargetRangeM)` relative to thrower's Match-Forward frame (`estimatedTargetRangeM` derived from thrower pitch `[3.0 m .. 18.0 m]` or locked CV range). Targets within angular blast cone `atan2(4.5, estimatedTargetRangeM)` receive splash damage: `S-COMB` refines distance using **cached CV range brackets** populated *only* from recent `HIT_CLAIM_REQ.pinholeRangeM` or `GADGET_DEPLOY_REQ.estimatedTargetRangeM` (`<= 5 s` TTL); if no recent cached range exists, `S-COMB` falls back cleanly to angular sector + look-cone plausibility. | `S-COMB` validates `allowExplosives`, fuse timing, max `75` center damage with linear falloff to `20` at `4.5 m` edge, emitting `HIT_CONFIRMED_EVENT` (`sourceType: "GADGET"`). |
| **`micro_rocket`** | Deployed via `GADGET_DEPLOY_REQ`; linear ray at `28 m/s` from `originM` along `(launchBearingDeg, launchPitchRad)` up to `25 m`. | If CV target was locked inside reticle cone at launch (`lockedTargetId`, `lockedTargetKind: "PVP_PLAYER"`, `estimatedTargetRangeM`), rocket tracks impact to `estimatedTargetRangeM / 28` flight time; direct hit deals `85` dmg, nearby targets within angular splash sector (`3.5 m` equivalent radius) take `45 -> 15` falloff. | `S-COMB` checks direct hit vs splash sector, emits `HIT_CONFIRMED_EVENT` (`sourceType: "GADGET"`). |
| **`flash_bang` (Facing-Cone Corroboration)** | Detonates after `900 ms` at throw endpoint; checks distance `<= 10.0 m` **and** target's calibrated facing vector angle `theta_look` toward flash. | Uses calibrated bearing & range bracket (`<= 10.0 m` equivalent) **plus** exact **3DoF Look-Away Orientation Corroboration**: both Mode A and Mode B have accurate calibrated `yaw/pitch`!<br>- `theta_look <= 35°`: Full `FLASHED` (`0.85` capped opacity, `2600 ms`, audio muffle, **ADS disabled**; hip-fire allowed)<br>- `35° < theta_look <= 85°`: Partial (`0.40` opacity, `1200 ms`, ADS disabled)<br>- `theta_look > 85°` (turned away): **Avoided** (`0 ms` `FLASHED`) | `S-COMB` evaluates `theta_look` from each player's latest `PLAYER_POSE_TELEMETRY` and pushes individualized `STATUS_EFFECT_EVENT` (`FLASHED`, `intensity`, `expiresAtServerMs`). |
| **`SupplyDropEntity` (`SOLO_PVE`)** | Spawned on `local-floor` (`y = 0`) at `2.5 m–6.0 m` from player. Claimed by walking within `1.5 m` (`SUPPLY_DROP_CLAIM_REQ` with `claimPhase: "START"` -> `>= 800 ms` -> `"COMPLETE"`). | Spawned on virtual floor (`y = -1.55 m` below eye) at `3.0 m–5.0 m` along a random forward/lateral yaw. Claimed by aiming within `±0.262 rad` (`±15°`) of beacon and completing two-phase `SUPPLY_DROP_CLAIM_REQ` (`"START"` -> `>= 800 ms` -> `"COMPLETE"`). | `S-DROP` grants drop exclusively and emits `SUPPLY_DROP_CLAIMED`. |
| **`SupplyDropEntity` (`FFA_PVP` / `TEAMS_PVP`)** | Placed on a **room-centered virtual Calibrated Bearing Ring** (`5.0 m` virtual radius along `bearingDeg` from Match-Forward). Mode A players see the 3D pillar at `(5*sin(bearingRad), 0, -5*cos(bearingRad))` and claim via two-phase `SUPPLY_DROP_CLAIM_REQ` (`"START"` -> `>= 1000 ms` hold -> `"COMPLETE"`) when within `1.8 m` or aligned within `0.314 rad`. | Placed on the identical **room-centered virtual Calibrated Bearing Ring** (`5.0 m` virtual radius along `bearingDeg` from Match-Forward). Mode B players align within the pure radian shortest-angle sector `|atan2(sin(calibratedYawRad - bearingRad), cos(calibratedYawRad - bearingRad))| <= 0.314 rad` (`~18°`) and execute a **two-phase server-timed claim**: send `SUPPLY_DROP_CLAIM_REQ` (`claimPhase: "START"`), hold alignment for `>= 1000 ms` (interrupted if hit or turned outside `0.314 rad`), then send `claimPhase: "COMPLETE"` (server verifies elapsed hold `>= 1000 ms` to block `0 ms` instant-claim exploits). | `S-DROP` enforces atomic first-valid-claim lock and `>= 1000 ms` hold verification; emits `SUPPLY_DROP_CLAIMED`. |

### 2.2 Mode A vs Mode B Precision Trade-Offs (Explicit Architectural Disclosure)

| Dimension | Mode A (`AR_MODE_WEBXR`) Precision | Mode B (`AR_MODE_CAMERA_GYRO`) Precision | Mitigation in Shared Rooms |
| :--- | :--- | :--- | :--- |
| **Translation Tracking** | True metric 6DoF (`±0.05–0.15 m` local drift) | No translation (`local_pos_m: null`); relies on CV pinhole range (`±15–25%` error beyond `12 m`) | Bearing-ring Supply Drops & angular-cone splash evaluation equalize reachability without requiring 6DoF positions. |
| **Heading Alignment** | Visual-inertial SLAM yaw (`< 1°/min` drift) | Magnetometer/gyro (`2–8°/min` drift on gyro-only fallback) | Explicit Match-Forward calibration + mid-match HUD "Recenter" button. |
| **Flash Bang Counterplay** | Exact 3D look-away vector | Exact 3DoF look-away vector | Turning away `> 85°` reliably defeats `flash_bang` on **both** Mode A and Mode B devices. |

---

## 3. Complete Gameplay Mechanics & Balance Specification

### 3.1 Weapon Catalog (`WeaponId`) & Dual Energy-Ammo / Thermal Heat Mechanics

Every weapon tracks **two coupled resource states** per `SPEC.md` Section 3.3:
1. **`ammo_charge`** (`0..maxAmmoCharge`): Discrete energy cell capacity consumed per shot. Replenished by manual active reload/recharge (`reloadMs`), automatic recharge when empty (`EMPTY_CELL`), or `DROP_AMMO_COOLING`.
2. **`heat_pct`** (`0..100`): Continuous thermal accumulation per shot. Reaching `100` forces `PlayerCombatState -> OVERHEATED` lockout until thermal dissipation drops `heat_pct <= 30%`. Active venting or `cooldown_device` accelerates or instantly clears `heat_pct`.

| `WeaponId` | Archetype & Role | Fire Mode & RPM (Interval) | Base Damage & `headshotMultiplier` | `maxAmmoCharge` / Cost / Reload | Heat/Shot & Cool Rate (`/s`) | Overheat Lockout (`100% -> 30%`) | Effective Range | Hip Spread / `adsSpreadDeg` / `adsFovDeg` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`blaster_pulse_rifle`** | Balanced automatic energy rifle | Full-Auto<br>`600 RPM` (`100 ms`) | `20` dmg<br>(`1.6x` = `32` head) | `30` cells / `1` per shot / `1600 ms` | `+6.5%` / shot<br>`18% / s` cool (`350 ms` delay) | `~3.9 s` passive (`1.4 s` w/ vent) | `25 m` (falloff `18–30 m`) | `2.4°` hip / `0.6°` ADS / `51°` (`1.28x` zoom) |
| **`blaster_scatter_shotgun`** | Close-range 8-pellet burst | Semi-Auto<br>`85 RPM` (`705 ms`) | `12 x 8` = `96` max<br>(`1.4x` head) | `8` cells / `1` per shot / `2100 ms` | `+24%` / shot<br>`16% / s` cool (`450 ms` delay) | `~4.4 s` passive | `10 m` (steep falloff `> 12 m`) | `6.5°` hip / `4.2°` ADS / `58°` (`1.12x` zoom) |
| **`blaster_precision_rail`** | High-damage ADS marksman beam | Semi-Auto<br>`55 RPM` (`1090 ms`) | `68` dmg<br>(`1.75x` = `119` head) | `6` cells / `1` per shot / `2300 ms` | `+34%` / shot<br>`14% / s` cool (`550 ms` delay) | `~5.0 s` passive | `40 m` (zero falloff `<= 35 m`) | `3.2°` hip / `0.15°` ADS / `36°` (`1.80x` zoom) |
| **`blaster_rapid_smg`** | High-ROF CQB shredder | Full-Auto<br>`900 RPM` (`67 ms`) | `13` dmg<br>(`1.5x` = `19.5` head) | `40` cells / `1` per shot / `1450 ms` | `+4.5%` / shot<br>`22% / s` cool (`280 ms` delay) | `~3.2 s` passive | `15 m` (falloff `12–22 m`) | `3.6°` hip / `1.4°` ADS / `55°` (`1.18x` zoom) |

*Base Player Health*: `100 HP` (plus up to `+50` temporary `SHIELD_OVERCHARGE` from `DROP_SHIELD_REPAIR`).

### 3.2 Dual Energy-Ammo & Thermal Heat State Machine

```mermaid
stateDiagram-v2
    [*] --> READY

    READY: ammo_charge > 0<br/>heat_pct < 100
    READY --> FIRING: FIRE Pressed & Cadence Elapsed

    FIRING: Consume ammo_charge (-1)<br/>Add heat_pct (+heatPerShot)
    FIRING --> OVERHEATED: heat_pct >= 100
    FIRING --> EMPTY_CELL: ammo_charge == 0 AND heat_pct < 100
    FIRING --> PASSIVE_COOLING: Trigger Released / Between Shots

    PASSIVE_COOLING: After coolDelayMs, heat_pct -= coolingRate * dt
    PASSIVE_COOLING --> FIRING: FIRE Pressed (ammo > 0)
    PASSIVE_COOLING --> ACTIVE_VENT_RELOAD: User Taps Reload/Vent
    PASSIVE_COOLING --> READY: heat_pct == 0

    EMPTY_CELL: Cannot Fire (ammo_charge == 0)<br/>Triggers Cell Recharge Cycle
    EMPTY_CELL --> ACTIVE_VENT_RELOAD: Auto or Manual Reload Start

    ACTIVE_VENT_RELOAD: Recharges ammo_charge -> max<br/>+ 1.6x Vent Cooling Speed
    ACTIVE_VENT_RELOAD --> READY: Reload Complete (reloadMs)
    ACTIVE_VENT_RELOAD --> OVERHEATED: Interrupted only if previously 100%

    OVERHEATED: PlayerCombatState = OVERHEATED<br/>Firing Locked Out; Forced Cooling Only
    OVERHEATED --> READY: heat_pct <= 30% OR cooldown_device / DROP_AMMO_COOLING
```

---

### 3.3 Gunsmith Attachments, Stat Upgrades & Host `ArmoryRules` Enforcement

Players customize their `PlayerLoadout` in the Gunsmith pre-match or between spawns. All stat modifications are calculated **deterministically by the server** from declarative `WeaponDefinition`, `AttachmentDefinition`, and `StatUpgradeDefinition` tables—never accepted from client fire payloads (`ADR-007`).

#### 5 Gunsmith Attachment Slots (`AttachmentSlot`)
| `AttachmentSlot` | Visual Mesh Change (`C-REN`) | Gameplay Trade-off Examples |
| :--- | :--- | :--- |
| **`OPTIC`** | Top rail holo frame vs magnified prism scope | **Reflex Holo** (`-10%` ADS time, `adsZoomFactor: 1.2x`) vs **Marksman 2x** (`+15%` ADS stability, `adsZoomFactor: 2.0x`) |
| **`BARREL`** | Muzzle accelerator shroud vs choke/suppressor | **Rifled Accelerator** (`+10%` effective range, `+8%` heat/shot) vs **Scatter Choke** (`-20%` pellet spread) |
| **`CORE_BATTERY`** | Glowing plasma cell pack on side/receiver | **High-Cap Cell** (`+25%` `maxAmmoCharge`, `+10%` reloadMs) vs **Overclock Core** (`+8%` damage, `-15%` `maxAmmoCharge`) |
| **`COOLING_SHROUD`** | Slotted heatsink fins along barrel | **Cryo Vent Manifold** (`+20%` `coolingRate`) vs **Thermal Sink** (`+20%` heat capacity before `OVERHEATED`) |
| **`GRIP`** | Angled vs vertical foregrip | **Tactical Foregrip** (`-20%` hip/ADS spread bloom) vs **Quickdraw Grip** (`-20%` ADS transition time) |

#### 5 Stat Upgrade Categories (`UpgradeStatKey`, Tiers `0..maxUpgradeTier`) & Clamping Bounds
| `UpgradeStatKey` | Tier `0` (Stock) | Tier `1` | Tier `2` | Tier `3` (Max) | Hard Clamping Bound (Post-Attachment + Upgrade) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`damage`** | `+0%` | `+5%` | `+10%` | `+15%` | Clamped to `[0.85x, 1.20x]` of base weapon damage (prevents 1-tap pulse/SMG breaks) |
| **`fireRate`** | `+0%` | `+5%` | `+10%` | `+15%` | Minimum shot interval clamped `>= 0.82 * baseIntervalMs` |
| **`heatCapacity`** | `+0%` | `+10%` | `+20%` | `+30%` | Effective heat-per-shot reduction capped at `>= 0.72 * baseHeatPerShot` |
| **`coolingRate`** | `+0%` | `+12%` | `+24%` | `+35%` | Max cooling rate clamped `<= 1.60 * baseCoolingRate` |
| **`adsStability`** | `+0%` | `+14%` | `+28%` | `+40%` | Spread reduction clamped `>= 0.50 * baseAdsSpreadDeg` |

#### Host `ArmoryRules` Presets & Enforcement Flow
| `rulePreset` | `allowCustomAttachments` | `allowStatUpgrades` | `maxUpgradeTier` | Default `allowExplosives` / `allowTacticalGadgets` | Competitive Use Case |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`STANDARD_OPEN`** | `true` | `true` | `3` | `true` / `true` | Full Gunsmith customization, max Tier 3 upgrades, all ordnance enabled |
| **`BALANCED_TIER_CAP`** | `true` | `true` | `1` (or `2`) | `true` / `true` | Attachments allowed; stat upgrades capped to `maxUpgradeTier` |
| **`NO_UPGRADES`** | `true` | `false` | `0` | `true` / `true` | Tactical attachment trade-offs allowed; zero numerical stat tier grinding |
| **`STOCK_ONLY`** | `false` | `false` | `0` | Host Toggle (`false` optional) | Pure tournament parity—stock weapons only |

**Enforcement Flow (`S-ROOM` + `S-COMB`)**:
1. Host sends `ARMORY_RULES_UPDATE_REQ` in Lobby; `S-ROOM` validates host role and broadcasts `ARMORY_RULES_UPDATED`.
2. On `LOADOUT_UPDATE_REQ` and `MATCH_START_REQ`, `S-ROOM` clamps/strips disallowed attachments, caps any upgrade tier `> rules.maxUpgradeTier`, clears upgrades if `!allowStatUpgrades`, and removes blocked gadgets if `!allowExplosives` or `!allowTacticalGadgets`—returning sanitized `ComputedWeaponStats` in `LOADOUT_UPDATE_ACK`.
3. At runtime, `S-COMB` ignores any `GADGET_DEPLOY_REQ` violating `allowExplosives`/`allowTacticalGadgets` with `COMMAND_ERROR` and computes damage strictly from the server-cached `ComputedWeaponStats`.

---

### 3.4 Explosives & Tactical Gadgets (`GadgetId`)

| `GadgetId` | Category & `ArmoryRules` Gate | Max Charges / Cooldown | Delivery & Area Geometry | Exact Combat Effect |
| :--- | :--- | :--- | :--- | :--- |
| **`frag_grenade`** | Explosive (`allowExplosives`) | `1` base (up to `2` via `DROP_ORDNANCE_PACK`), `18 s` cooldown | Parabolic 3D throw (`1600 ms` fuse); `4.5 m` spherical/sector splash | `75` center damage tapering linearly to `20` at `4.5 m`; penetrates `drone_shield` frontal arc by flanking behind shield. |
| **`micro_rocket`** | Explosive (`allowExplosives`) | `1` base (`max 2`), `20 s` cooldown | Fast linear projectile (`28 m/s`); `3.5 m` blast radius on impact | `85` direct hit + `45 -> 15` splash; deals `1.5x` bonus damage to `boss_dreadnought` shield generators. |
| **`flash_bang`** | Tactical (`allowTacticalGadgets`) | `1` base (`max 2`), `16 s` cooldown | Lobbed canister (`900 ms` fuse); `10.0 m` radius + `theta_look` facing check | Applies `STATUS_EFFECT_EVENT` (`FLASHED`): `0.85` capped opacity + audio muffle + **ADS disabled** (hip-fire remains allowed) for `2600 ms` if looking (`<=35°`), `1200 ms` peripheral (`35°–85°`), `0 ms` if turned away (`>85°`). |
| **`cooldown_device`** | Tactical (`allowTacticalGadgets`) | `1` base (`max 2`), `22 s` cooldown | Self-deployed cryo pulse (`1.5 m` friendly aura in `TEAMS_PVP`) | **Instantly resets `heat_pct` to `0`** (clears `OVERHEATED` lockout immediately!) and grants `COOLDOWN_BOOST` (`2.0x` cooling rate for `6.0 s`). |

---

### 3.5 Game Modes, `SOLO_PVE` Progression, Supply Drops, Tag Cards & Top 3 Podium

#### Game Mode Rules Matrix
| `GameMode` | Player Count | Objective & Win Condition | Respawn & Invulnerability | Subsystems Active |
| :--- | :--- | :--- | :--- | :--- |
| **`SOLO_PVE`** | `1` player | Survive escalating waves & defeat `boss_dreadnought` every 5th wave; `livesRemaining: 3` (`MatchConfig.startingLives = 3`; `0` lives = Match End) | `3.0 s` respawn if `livesRemaining > 0` + `2.5 s` `RESPAWN_INVULN` | `S-ROOM`, `S-COMB`, `S-PVE`, `S-DROP` |
| **`FFA_PVP`** | `2–4` players | First to `20` eliminations or highest `total_score` at `5:00` match timer | `3.5 s` `RESPAWNING` + `2.0 s` `RESPAWN_INVULN` | `S-ROOM`, `S-COMB`, `S-DROP` |
| **`TEAMS_PVP`** | `2–6` players (up to 3v3) | `TEAM_ALPHA` vs `TEAM_BRAVO`; first team to `30` eliminations or highest team score at `6:00`; friendly fire OFF (`HIT_FRIENDLY_IGNORED`) | `3.5 s` `RESPAWNING` + `2.0 s` `RESPAWN_INVULN` | `S-ROOM`, `S-COMB`, `S-DROP` |

#### `SOLO_PVE` Enemy Archetypes (`EnemyArchetypeId`) & `boss_dreadnought` State Machine (`S-PVE`)

| `EnemyArchetypeId` | HP (Wave 1 Base) | Movement & Attack Pattern | Weakpoint / Armor Mechanics | Score |
| :--- | :--- | :--- | :--- | :--- |
| **`drone_scout`** | `60` | Agile lateral strafing at `4–8 m`; fires telegraphed plasma bolts every `2.2 s` | `CORE_WEAKPOINT` (`1.75x` central lens) | `+100` |
| **`drone_shield`** | `110` | Slow steady advance with frontal energy shield (`±55°` arc) | Front shield blocks standard blasters (`HIT_SHIELD`); flank side/rear vents or use `frag_grenade`/`micro_rocket` | `+175` |
| **`drone_bomber`** | `45` | High-speed direct rush; pulsing red audio/visual charge `1.2 s` before proximity blast | Fragile hull (`45 HP`), prioritizes target priority | `+125` |
| **`boss_dreadnought`** | `900` (+ `2x 180 HP` Generators) | Multi-phase hovering dreadnought spawning every 5th wave (`Wave 5, 10, ...`) | Multi-phase shield generator -> exposed core cycle (below) | `+1000` |

```mermaid
stateDiagram-v2
    [*] --> PHASE_1_SHIELD_NODES: Wave 5 / Boss Spawn (PVE_WAVE_EVENT)
    PHASE_1_SHIELD_NODES: Left & Right Shield Generators Active<br/>Central Core Invulnerable (HIT_SHIELD)<br/>Spawns 2x drone_scout Escorts
    PHASE_1_SHIELD_NODES --> PHASE_2_CORE_EXPOSED: Both Shield Generators Destroyed
    PHASE_2_CORE_EXPOSED: Central CORE_WEAKPOINT Open (1.75x dmg)<br/>Duration 14s or Until 35% Boss HP Lost
    PHASE_2_CORE_EXPOSED --> PHASE_3_OVERDRIVE_BARRAGE: Boss HP <= 40%
    PHASE_2_CORE_EXPOSED --> PHASE_1_SHIELD_NODES: Shield Timer Expires (Regenerate 1 Node)
    PHASE_3_OVERDRIVE_BARRAGE: Core Stays Exposed + Rapid Drone Bomber Spawns<br/>High-Cadence Telegraphed Plasma Sweeps
    PHASE_3_OVERDRIVE_BARRAGE --> [*]: Boss HP == 0 (Wave Cleared + Big Supply Drop)
```

#### Cross-Mode Supply Drops (`SupplyDropType`, Managed by `S-DROP`)
`S-DROP` operates across **all three modes** (`SOLO_PVE` between/during waves every `35 s`, `FFA_PVP` / `TEAMS_PVP` every `45 s` on the calibrated bearing ring, max `2` concurrent drops in PvP):

| `SupplyDropType` | Color / Icon | Exact Server Effect (`SUPPLY_DROP_CLAIMED`) | Duration |
| :--- | :--- | :--- | :--- |
| **`DROP_AMMO_COOLING`** | Cyan / Cryo Cell | Restores `ammo_charge` to `100%`, resets `heat_pct` to `0%`, applies `COOLDOWN_BOOST` (`2.0x` cooling rate) | `12.0 s` buff |
| **`DROP_SHIELD_REPAIR`** | Emerald / Shield | Restores `HP` up to `100` and grants `+50` temporary `SHIELD_OVERCHARGE` buffer | `15.0 s` (or until depleted) |
| **`DROP_ORDNANCE_PACK`** | Amber / Rocket | Grants `+1` explosive charge (`frag_grenade`/`micro_rocket`) and `+1` tactical charge (`flash_bang`/`cooldown_device`) up to `max 2` | Instant |
| **`DROP_OVERCHARGE`** | Magenta / Bolt | Applies `StatusEffectType.OVERCHARGE` granting `+20%` damage and `+15%` fire rate (automatically disabled or stat-capped to `0%` when `ArmoryRules.rulePreset === "STOCK_ONLY"`) | `10.0 s` buff |

#### Tag Cards, Leaderboard Scoring & Top 3 Podium Ranking
- **Scoring Table (`LEADERBOARD_DELTA`)**:
  - PvP Elimination: `+100` pts | Headshot Bonus: `+25` pts | Assist (dealt `>= 25%` damage within `5 s` of elimination): `+50` pts | Multi-kill / Streak Bonus (`3+` streak): `+50` pts per kill | Supply Drop Claim: `+25` pts | PvE Drone/Boss kill: `+100` to `+1000` pts (+ Wave Clear `+250`).
- **Tag Card (`TAG_CARD_EVENT`)**: Triggered on every elimination; displays Attacker callsign & team badge, Weapon/Gadget icon, Victim callsign, `distance_est_m`, `is_headshot` flag, and Attacker's active streak count.
- **Top 3 Podium (`MATCH_END_SUMMARY`)**: At match completion, `S-ROOM` computes the final `Top3Podium` using strict deterministic tie-breakers:
  1. `total_score` (descending)
  2. `eliminations` (descending)
  3. `deaths` (ascending)
  4. `headshot_kills` (descending)
  5. `first_reached_score_ts_ms` (ascending — whoever reached the tied score earliest wins the higher podium step).
