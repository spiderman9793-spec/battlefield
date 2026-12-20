# 05 — Data Models & Declarative JSON Schemas

**Status**: Canonical Data Contract (`M3`)  
**Schema Standard**: JSON Schema Draft 2020-12 (`https://json-schema.org/draft/2020-12/schema`)  
**Schema Files**:
- `schemas/entities.schema.json`
- `schemas/loadout-armory.schema.json`
- `schemas/match-room.schema.json`
- `schemas/protocol-messages.schema.json`
- `schemas/telemetry-events.schema.json`

---

## 1. Schema Conventions & Engineering Standards

All domain models, network envelopes, and observability records follow strict declarative JSON Schema Draft 2020-12 contracts:

1. **Strict Structural Validation (`additionalProperties: false`)**:
   - Every `ProtocolEnvelope`, message payload `$defs`, entity object, loadout definition, and telemetry event enforces `additionalProperties: false` so undocumented or tampered fields (e.g., client-injected `damage` overrides) fail schema validation immediately at `S-GATE`.
2. **Explicit SI & Angular Unit Suffixes**:
   - **Distances / Coordinates**: Meters (`_m`, e.g., `local_pos_m`, `position_m`, `pinholeRangeM`, `blastRadiusM`, `eyeHeightM`).
   - **Velocities**: Meters per second (`_mps`, e.g., `velocity_mps`, `projectileSpeedMps`).
   - **Timestamps & Durations**: Milliseconds (`_ms` / `Ms`, e.g., `client_ts_ms`, `server_ts_ms`, `reloadDurationMs`, `fuseMs`) except explicit match-config intervals in seconds (`matchDurationSec`, `supplyDropIntervalSec`, `reconnectGraceSec`).
   - **Angles**: Radians (`Rad`, e.g., `calibratedYawRad`, `pitchRad`, `rollRad`, `yawOffsetRad`) for 3D transforms and degrees (`Deg`, e.g., `bearingDeg`, `adsFovDeg`, `hipSpreadDeg`) for human-facing compass bearings and optics FOV.
   - **Percentages & Normalized Ratios**: `0..100` (`Pct`, e.g., `heat_pct`, `accuracyPct`, `packetLossPct`) vs `0..1` (`Norm` / `Confidence` / `intensity`).
3. **Composable `$id` & Relative `$ref` Resolution**:
   - All five schema files share the base namespace `https://lightwars-ar.openweb.spec/schemas/` and cross-reference sibling definitions via relative paths (e.g., `"entities.schema.json#/$defs/PlayerMatchState"`), enabling zero-network offline validation in both Node.js (`Ajv` 2020) and Python (`jsonschema`) tooling.
4. **Discriminated Unions (`oneOf` + `const`)**:
   - `protocol-messages.schema.json` binds each `MessageType` literal to its exact payload `$def` via 45 mutually exclusive `oneOf` branches.
   - `HIT_CLAIM_REQ` discriminates PvP CV hits (`target_kind: "PVP_PLAYER"`) from Solo PvE 3D raycast hits (`target_kind: "PVE_ENTITY"`).

---

## 2. Entity-Relationship Model

```mermaid
erDiagram
    ROOM_STATE ||--|| MATCH_CONFIG : configures
    ROOM_STATE ||--|| ARMORY_RULES : enforces
    ROOM_STATE ||--|| CALIBRATION_STATE : tracks
    ROOM_STATE ||--|{ PLAYER_MATCH_STATE : contains
    ROOM_STATE ||--o{ SUPPLY_DROP_ENTITY : spawns
    ROOM_STATE ||--o{ PVE_ENEMY_ENTITY : hosts_in_SOLO_PVE
    ROOM_STATE ||--o{ PROJECTILE_OR_DEPLOYABLE : simulates

    PLAYER_PROFILE ||--o{ PLAYER_MATCH_STATE : instantiates
    PLAYER_MATCH_STATE ||--|| PLAYER_LOADOUT : equips
    PLAYER_MATCH_STATE ||--o{ POSE_TELEMETRY : streams
    PLAYER_MATCH_STATE ||--o{ ACTIVE_STATUS_EFFECT : endures

    WEAPON_DEFINITION ||--|{ STAT_UPGRADE_DEFINITION : defines
    WEAPON_DEFINITION ||--o{ ATTACHMENT_DEFINITION : allows
    PLAYER_LOADOUT }o--|| WEAPON_DEFINITION : selects
    PLAYER_LOADOUT }o--o{ ATTACHMENT_DEFINITION : mounts
    PLAYER_LOADOUT }o--o{ GADGET_DEFINITION : equips
    PLAYER_LOADOUT ||--|| COMPUTED_WEAPON_STATS : resolves_via_server

    ROOM_STATE ||--o{ TAG_CARD : emits
    ROOM_STATE ||--o{ LEADERBOARD_ENTRY : ranks
    LEADERBOARD_ENTRY ||--o| TOP3_PODIUM : populates
```

---

## 3. Authoritative State Invariants

1. **Armory Rules Clamping Invariant (`S-ROOM`)**:
   - Whenever `ARMORY_RULES_UPDATE_REQ` or `LOADOUT_UPDATE_REQ` is processed:
     - If `rulePreset === "STOCK_ONLY"`, all attachment slots are set to `null`, all `upgradeTiers` are clamped to `0`, and gadgets are cleared if `allowExplosives === false` / `allowTacticalGadgets === false`.
     - If `allowStatUpgrades === false`, all `upgradeTiers` are forced to `0`; otherwise each tier in `{ damage, fireRate, heatCapacity, coolingRate, adsStability }` is clamped to `min(requestedTier, armoryRules.maxUpgradeTier)`.
     - If any field changed during clamping, `clampedByArmoryRules: true` is recorded and broadcast in `ARMORY_RULES_UPDATED` or `LOADOUT_UPDATE_ACK` alongside server-derived `ComputedWeaponStats`.
2. **Dual Energy-Ammo & Thermal Heat Invariant (`S-COMB`)**:
   - Every blaster maintains `0 <= ammo_charge <= max_ammo_charge` AND `0 <= heat_pct <= 100`.
   - Firing deducts `ammoCostPerShot` from `ammo_charge` and adds `effectiveHeatPerShotPct` to `heat_pct`.
   - When `heat_pct >= 100`, `heat_pct` clamps to `100`, `isOverheated` flips to `true`, and `combatState` transitions to `OVERHEATED` (`STATUS_EFFECT_EVENT`) until passive cooling brings `heat_pct <= overheatRecoveryPct` or `cooldown_device` / `DROP_AMMO_COOLING` resets `heat_pct -> 0`.
3. **Mixed Mode A (6DoF) & Mode B (3DoF) Spatial Invariant**:
   - `PoseTelemetry.local_pos_m` MUST be a 3-element `[x, y, z]` array (`Vec3Meters`) when `arMode === "AR_MODE_WEBXR"` and MUST be `null` when `arMode === "AR_MODE_CAMERA_GYRO"` (or unpositioned `AR_MODE_DESKTOP_FALLBACK`).
   - `SupplyDropEntity` and `ProjectileOrDeployableEntity` always carry `bearingDeg` + `rangeZoneM` / `estimatedTargetRangeM` alongside optional `position_m` / `origin_m` so Mode B 3DoF clients render and interact accurately without WebXR 6DoF anchors.
4. **Session Resume Token Rotation Invariant**:
   - `reconnectToken` is valid only for `reconnectGraceSec` (`30 s` active / `60 s` lobby) after disconnect. A successful `SESSION_RESUME_REQ` requires `isConnected === false` (or verified token-owner zombie socket eviction), returns a newly minted `rotatedReconnectToken` in `SESSION_RESUME_RES`, and maintains a `5 s` dual-token overlap window before retiring the prior token.
5. **Solo PvE Lives & Dreadnought Sub-Parts Invariant**:
   - `MatchConfig.startingLives` defaults to `3` in `SOLO_PVE` (`null` in timed PvP), mirrored per player in `PlayerMatchState.livesRemaining`.
   - `PveEnemyEntity.shieldGenerators` tracks `LEFT_SHIELD_GEN` and `RIGHT_SHIELD_GEN` sub-part HP for `boss_dreadnought`; `CORE_WEAKPOINT` stays invulnerable (`HIT_SHIELD`) while any generator remains `active: true`.
6. **Zero-PII Telemetry Invariant**:
   - `telemetry-events.schema.json` forbids camera pixel buffers, raw GPS latitude/longitude (`coarseGeohash` capped at `<= 6` chars), client IP strings, and display names; `AntiCheatAuditEvent` uses a 64-character hex `playerIdHash` derived via server-side HMAC-SHA256.

---

## 4. Schema File Reference & Illustrative Valid Payloads

### 4.1 `schemas/loadout-armory.schema.json`
Defines `WeaponDefinition`, `AttachmentDefinition`, `StatUpgradeDefinition`, `GadgetDefinition`, `ArmoryRules`, `PlayerLoadout`, and `ComputedWeaponStats`.

**Illustrative `ArmoryRules` + `PlayerLoadout` + `ComputedWeaponStats` Payloads**:
```json
{
  "rulePreset": "BALANCED_TIER_CAP",
  "allowCustomAttachments": true,
  "allowStatUpgrades": true,
  "maxUpgradeTier": 2,
  "allowExplosives": true,
  "allowTacticalGadgets": true
}
```
```json
{
  "primaryWeaponId": "blaster_pulse_rifle",
  "attachments": {
    "OPTIC": "holo_reflex_1x",
    "BARREL": "focused_emitter_mk1",
    "CORE_BATTERY": "high_density_cell",
    "COOLING_SHROUD": null,
    "GRIP": "angled_stabilizer"
  },
  "upgradeTiers": {
    "damage": 2,
    "fireRate": 1,
    "heatCapacity": 2,
    "coolingRate": 1,
    "adsStability": 2
  },
  "explosiveGadgetId": "frag_grenade",
  "tacticalGadgetId": "cooldown_device",
  "clampedByArmoryRules": false
}
```

### 4.2 `schemas/entities.schema.json`
Defines `PlayerProfile`, `PlayerMatchState` (including `livesRemaining` for `SOLO_PVE`), `PoseTelemetry`, `PveEnemyEntity` (including optional `shieldGenerators` for `boss_dreadnought`), `SupplyDropEntity`, `ProjectileOrDeployableEntity`, and `StatusEffectType` (including `OVERCHARGE`).

**Illustrative `PoseTelemetry` (Mode B 3DoF `local_pos_m: null`), `PveEnemyEntity` (`boss_dreadnought`), & `SupplyDropEntity` Payloads**:
```json
{
  "playerId": "plr_9f8e7d6c",
  "serverRxTsMs": 1766059200450,
  "clientTsMs": 1766059200412,
  "arMode": "AR_MODE_CAMERA_GYRO",
  "calibratedYawRad": 0.418879,
  "pitchRad": -0.05236,
  "rollRad": 0.01745,
  "local_pos_m": null,
  "isAds": true,
  "cvTargetVisibleCount": 1
}
```
```json
{
  "entityId": "boss_w5_01",
  "archetypeId": "boss_dreadnought",
  "waveNumber": 5,
  "aiState": "ATTACK_TELEGRAPH",
  "position_m": [0.0, 1.4, -4.5],
  "velocity_mps": [0.2, 0.0, 0.0],
  "orientation": { "yawRad": 3.14159, "pitchRad": 0.0, "rollRad": 0.0 },
  "hp": 900,
  "maxHp": 900,
  "shieldHp": 360,
  "maxShieldHp": 360,
  "weakpointActive": false,
  "targetPlayerId": "plr_9f8e7d6c",
  "shieldGenerators": [
    { "subPartId": "LEFT_SHIELD_GEN", "hp": 180, "maxHp": 180, "active": true },
    { "subPartId": "RIGHT_SHIELD_GEN", "hp": 0, "maxHp": 180, "active": false }
  ]
}
```
```json
{
  "dropId": "drop_0042_alpha",
  "dropType": "DROP_AMMO_COOLING",
  "position_m": [2.4, 0.0, -4.1],
  "bearingDeg": 149.6,
  "rangeZoneM": 4.75,
  "state": "ACTIVE",
  "spawnedAtServerMs": 1766059190000,
  "expiresAtServerMs": 1766059235000,
  "claimedByPlayerId": null
}
```

### 4.3 `schemas/match-room.schema.json`
Defines `RoomState`, `NearbyRoomSummary`, `MatchConfig` (including `startingLives`, `allowNearbyDiscovery`, `requireSquadCodeOnly`), `CalibrationState`, `LeaderboardEntry`, `Top3Podium`, and `TagCard`.

**Illustrative `NearbyRoomSummary` & `TagCard` Payloads**:
```json
{
  "roomCode": "KVMQ",
  "hostDisplayName": "NovaStriker",
  "gameMode": "TEAMS_PVP",
  "phase": "LOBBY",
  "playerCount": 4,
  "maxPlayers": 6,
  "matchSignals": ["GEOHASH_BUCKET", "IP_PREFIX_MATCH"],
  "proximitySignal": "BOTH",
  "distanceBucketLabel": "SAME_NETWORK_OR_CARRIER_POOL",
  "proximityTier": "SAME_NETWORK_OR_CARRIER_POOL",
  "rulePreset": "BALANCED_TIER_CAP"
}
```
```json
{
  "cardId": "tag_88192",
  "attackerId": "plr_9f8e7d6c",
  "attackerName": "NovaStriker",
  "attackerTeamId": "TEAM_ALPHA",
  "victimId": "plr_3a2b1c0d",
  "victimName": "VortexEcho",
  "victimTeamId": "TEAM_BRAVO",
  "weaponOrGadgetId": "blaster_precision_rail",
  "distanceEstM": 11.4,
  "streak": 3,
  "isHeadshot": true,
  "timestampServerMs": 1766059211820
}
```

### 4.4 `schemas/protocol-messages.schema.json`
Defines `ProtocolEnvelope` and all 45 canonical `MessageType` payloads, including discriminated `HIT_CLAIM_REQ` (`PVP_PLAYER` vs `PVE_ENTITY` with `pelletHitsByZone`, `sourceType`, `subPartId`), `HIT_CONFIRMED_EVENT` (nullable `shotSeq` for gadget splash), `GADGET_DEPLOY_REQ` (`lockedTargetId`/`lockedTargetKind`), `SUPPLY_DROP_CLAIM_REQ` (`claimPhase`), `SUPPLY_DROP_CLAIMED` (`grantedBuff`), and `COMMAND_ERROR`.

**Illustrative `HIT_CLAIM_REQ` (`PVP_PLAYER`), `HIT_CLAIM_REQ` (`PVE_ENTITY` Gadget), & `COMMAND_ERROR` Envelopes**:
```json
{
  "protocol_version": "1.0.0",
  "msg_id": "msg_01jf8z9x7w6v5u4t",
  "type": "HIT_CLAIM_REQ",
  "seq": 412,
  "client_ts_ms": 1766059205120,
  "server_ts_ms": null,
  "room_code": "KVMQ",
  "sender_id": "plr_9f8e7d6c",
  "payload": {
    "target_kind": "PVP_PLAYER",
    "shotSeq": 29,
    "weaponId": "blaster_scatter_shotgun",
    "claimedTargetPlayerId": "plr_3a2b1c0d",
    "bboxNorm": { "x": 0.44, "y": 0.22, "w": 0.14, "h": 0.48 },
    "hitZone": "TORSO",
    "pelletHitsByZone": { "HEAD": 1, "TORSO": 5, "LIMB": 1 },
    "markerColorConfidence": 0.89,
    "detectedMarkerRgb": [255, 61, 0],
    "pinholeRangeM": 6.8,
    "aimOriginLocalM": null,
    "aimDirectionWorld": [0.405, -0.052, -0.913],
    "cvFrameTsMs": 1766059205095
  }
}
```
```json
{
  "protocol_version": "1.0.0",
  "msg_id": "msg_01jf8z9x7w6v5u4u",
  "type": "HIT_CLAIM_REQ",
  "seq": 413,
  "client_ts_ms": 1766059206120,
  "server_ts_ms": null,
  "room_code": "SOLO",
  "sender_id": "plr_9f8e7d6c",
  "payload": {
    "target_kind": "PVE_ENTITY",
    "shotSeq": 30,
    "sourceType": "GADGET",
    "weaponId": null,
    "gadgetId": "micro_rocket",
    "gadgetInstanceId": "gdt_0089_rkt",
    "entityId": "boss_w5_01",
    "subPartId": "LEFT_SHIELD_GEN",
    "hitboxZone": "SHIELD",
    "impactPointM": [-0.8, 1.4, -4.4],
    "rayOriginM": [0.0, 1.55, 0.0],
    "rayDirection": [-0.178, -0.033, -0.983],
    "clientImpactTsMs": 1766059206110
  }
}
```
```json
{
  "protocol_version": "1.0.0",
  "msg_id": "msg_01jf8z9x8a1b2c3d",
  "type": "COMMAND_ERROR",
  "seq": 904,
  "client_ts_ms": 1766059205150,
  "server_ts_ms": 1766059205150,
  "room_code": "KVMQ",
  "sender_id": "SERVER",
  "payload": {
    "failedMsgId": "msg_01jf8z9x7w6v5u4t",
    "failedMessageType": "WEAPON_FIRE_REQ",
    "errorCode": "ERR_WEAPON_OVERHEATED",
    "message": "Blaster locked out at 100% heat; wait for cooling or deploy cooldown_device.",
    "retryAfterMs": 1450
  }
}
```

### 4.5 `schemas/telemetry-events.schema.json`
Defines `ArCapabilityReportEvent` (including `fallbackReasonCode` and `clientPlatform`), `CvFrameBudgetEvent`, `NetworkTransportHealthEvent`, and `AntiCheatAuditEvent`.

**Illustrative `ArCapabilityReportEvent`, `CvFrameBudgetEvent`, & `NetworkTransportHealthEvent` Payloads**:
```json
{
  "eventType": "AR_CAPABILITY_REPORT",
  "sessionId": "sess_a1b2c3d4e5",
  "arMode": "AR_MODE_CAMERA_GYRO",
  "webxrSupported": true,
  "cameraAccessSupported": false,
  "orientationSensorType": "ABSOLUTE_ORIENTATION_SENSOR",
  "deviceTier": "MID",
  "fallbackReasonCode": "CAMERA_ACCESS_UNSUPPORTED_IN_PVP",
  "clientPlatform": "ANDROID_CHROME",
  "timestampMs": 1766059195000
}
```
```json
{
  "eventType": "CV_FRAME_BUDGET",
  "sessionId": "sess_a1b2c3d4e5",
  "arMode": "AR_MODE_CAMERA_GYRO",
  "renderFps": 45.2,
  "cvHz": 12.0,
  "cvInferenceMsP50": 18.4,
  "cvInferenceMsP95": 27.9,
  "cvResolutionWidth": 320,
  "cvResolutionHeight": 240,
  "dprScale": 1.25,
  "thermalState": "FAIR",
  "timestampMs": 1766059220000
}
```
```json
{
  "eventType": "NETWORK_TRANSPORT_HEALTH",
  "sessionId": "sess_a1b2c3d4e5",
  "roomCode": "KVMQ",
  "activeTelemetryChannel": "RTC_DATA_CHANNEL",
  "iceCandidateType": "SRFLX",
  "rttMsP50": 34.5,
  "rttMsP95": 61.2,
  "packetLossPct": 0.4,
  "clockOffsetMs": -12.8,
  "iceRestartCount": 1,
  "fallbackReason": "NONE",
  "timestampMs": 1766059220500
}
```
