import {
  ARMORY_PRESETS,
  ENEMY_ARCHETYPES,
  FFA_PALETTE,
  GADGET_CATALOG,
  PROTOCOL_VERSION,
  SUPPLY_DROP_CATALOG,
  TEAM_COLORS,
  WEAPON_CATALOG,
  createDefaultLoadout,
  sanitizeAndComputeLoadout
} from './catalog.js';

function randId(prefix, len = 8) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = prefix + '_';
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function wrapToPi(rad) {
  let r = rad;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function angleDiffRad(a, b) {
  return Math.abs(wrapToPi(a - b));
}

function vec3Dist(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function normalizeVec3(v) {
  const len = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

const SQUAD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

export class RealArenaEngine {
  constructor(sendToPlayerFn, broadcastToRoomFn) {
    this.sendToPlayer = sendToPlayerFn;
    this.broadcastToRoom = broadcastToRoomFn;
    this.rooms = new Map();
    this.playerToRoom = new Map();
    this.playerMeta = new Map();
    this.seqCounter = 1;
  }

  envelope(type, roomCode, senderId, payload) {
    return {
      protocol_version: PROTOCOL_VERSION,
      msg_id: randId('msg', 10),
      type,
      seq: this.seqCounter++,
      client_ts_ms: Date.now(),
      server_ts_ms: Date.now(),
      room_code: roomCode || null,
      sender_id: senderId || 'server_auth',
      payload
    };
  }

  send(playerId, type, roomCode, payload) {
    this.sendToPlayer(playerId, this.envelope(type, roomCode, 'server_auth', payload));
  }

  broadcast(room, type, payload, excludePlayerId = null) {
    this.broadcastToRoom(room.roomCode, this.envelope(type, room.roomCode, 'server_auth', payload), excludePlayerId);
  }

  allocateRoomCode() {
    for (let attempt = 0; attempt < 100; attempt++) {
      let code = '';
      for (let i = 0; i < 4; i++) {
        code += SQUAD_ALPHABET[Math.floor(Math.random() * SQUAD_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return 'ARNA';
  }

  registerConnection(playerId, meta = {}) {
    this.playerMeta.set(playerId, {
      ipPrefix: meta.ipPrefix || '127.0.0',
      geohashBucket: meta.geohashBucket || 'local0',
      displayName: meta.displayName || 'Operative'
    });
  }

  handleDisconnect(playerId) {
    const roomCode = this.playerToRoom.get(playerId);
    if (!roomCode) return;
    const room = this.rooms.get(roomCode);
    if (!room) return;
    const player = room.players.get(playerId);
    if (!player) return;

    player.isConnected = false;
    this.broadcast(room, 'PLAYER_LOBBY_UPDATED', {
      playerId,
      teamId: player.teamId,
      markerColorHex: player.markerColorHex,
      isReady: player.isReady,
      isConnected: false,
      eventKind: 'DISCONNECTED'
    });

    const connectedHumans = [...room.players.values()].filter((p) => !p.isBot && p.isConnected);
    if (connectedHumans.length === 0) {
      this.rooms.delete(roomCode);
    } else if (player.isHost) {
      player.isHost = false;
      connectedHumans[0].isHost = true;
      this.broadcastRoomSnapshot(room, 'HOST_MIGRATED');
    }
  }

  handleMessage(playerId, msg) {
    if (!msg || typeof msg !== 'object') return;
    const { type, payload = {} } = msg;

    switch (type) {
      case 'DISCOVER_NEARBY_REQ':
        return this.onDiscoverNearby(playerId, payload);
      case 'ROOM_CREATE_REQ':
        return this.onRoomCreate(playerId, payload);
      case 'ROOM_JOIN_REQ':
        return this.onRoomJoin(playerId, payload);
      case 'SESSION_RESUME_REQ':
        return this.onSessionResume(playerId, payload);
      case 'ROOM_LEAVE_REQ':
        return this.onRoomLeave(playerId);
      case 'TEAM_SELECT_REQ':
        return this.onTeamSelect(playerId, payload);
      case 'PLAYER_READY_REQ':
        return this.onPlayerReady(playerId, payload);
      case 'LOADOUT_UPDATE_REQ':
        return this.onLoadoutUpdate(playerId, payload);
      case 'ARMORY_RULES_UPDATE_REQ':
        return this.onArmoryRulesUpdate(playerId, payload);
      case 'PLAYER_CALIBRATE_REQ':
        return this.onCalibrate(playerId, payload);
      case 'MATCH_START_REQ':
        return this.onMatchStart(playerId, payload);
      case 'BOT_ADD_REQ':
        return this.onAddBot(playerId, payload);
      case 'BOT_REMOVE_REQ':
        return this.onRemoveBot(playerId, payload);
      case 'CLOCK_PING':
        return this.send(playerId, 'CLOCK_PONG', this.playerToRoom.get(playerId), {
          pingSeq: payload.pingSeq || 0,
          clientSendTsMs: payload.clientSendTsMs || Date.now(),
          serverRxTsMs: Date.now(),
          serverTxTsMs: Date.now()
        });
      case 'PLAYER_POSE_TELEMETRY':
        return this.onPoseTelemetry(playerId, payload);
      case 'WEAPON_FIRE_REQ':
        return this.onWeaponFire(playerId, payload);
      case 'HIT_CLAIM_REQ':
        return this.onHitClaim(playerId, payload);
      case 'GADGET_DEPLOY_REQ':
        return this.onGadgetDeploy(playerId, payload);
      case 'SUPPLY_DROP_CLAIM_REQ':
        return this.onSupplyDropClaim(playerId, payload);
      case 'REMATCH_REQ':
        return this.onRematch(playerId);
      default:
        break;
    }
  }

  createPlayerState(playerId, displayName, teamId, isHost, arMode, requestedLoadout, armoryRules, isBot = false, botIndex = 0) {
    const { acceptedLoadout, computedStats } = sanitizeAndComputeLoadout(
      requestedLoadout || createDefaultLoadout(),
      armoryRules
    );
    const markerColorHex =
      teamId === 'TEAM_ALPHA'
        ? TEAM_COLORS.TEAM_ALPHA
        : teamId === 'TEAM_BRAVO'
          ? TEAM_COLORS.TEAM_BRAVO
          : FFA_PALETTE[botIndex % FFA_PALETTE.length];

    return {
      playerId,
      displayName: (displayName || 'Operative').slice(0, 24),
      teamId,
      markerColorHex,
      isHost,
      isReady: isHost || isBot,
      isConnected: true,
      isBot,
      combatState: 'ALIVE',
      livesRemaining: null,
      hp: 500,
      maxHp: 500,
      shield: 0,
      maxShield: 100,
      ammo_charge: computedStats.maxAmmoCharge,
      max_ammo_charge: computedStats.maxAmmoCharge,
      heat_pct: 0,
      isOverheated: false,
      isReloading: false,
      reloadEndMs: 0,
      lastFireMs: 0,
      lastHeatGainMs: 0,
      explosiveCharges: acceptedLoadout.explosiveGadgetId ? 1 : 0,
      tacticalCharges: acceptedLoadout.tacticalGadgetId ? 1 : 0,
      explosiveCooldownEndMs: 0,
      tacticalCooldownEndMs: 0,
      activeEffects: [],
      kills: 0,
      deaths: 0,
      assists: 0,
      headshotKills: 0,
      damageDealt: 0,
      shotsFired: 0,
      shotsHit: 0,
      score: 0,
      streak: 0,
      maxStreak: 0,
      firstReachedScoreTsMs: Date.now(),
      respawnAtMs: 0,
      loadout: acceptedLoadout,
      computedStats,
      arMode: arMode || 'AR_MODE_DESKTOP_FALLBACK',
      pose: {
        calibratedYawRad: 0,
        pitchRad: 0,
        rollRad: 0,
        local_pos_m: [0, 1.55, 0],
        isAds: false
      },
      poseHistory: [],
      recentDamageByAttacker: new Map(),
      botState: isBot
        ? {
            angleRad: (botIndex * 1.9) + 0.6,
            radiusM: 4.8 + (botIndex % 3) * 1.3,
            strafeDir: botIndex % 2 === 0 ? 1 : -1,
            nextFireMs: Date.now() + 1800 + botIndex * 450,
            posM: [Math.sin(botIndex * 2.1) * 5.2, 1.55, -Math.cos(botIndex * 2.1) * 5.2],
            vx: 0,
            vz: 0,
            tacticalMode: 'STRAFE_PEEK',
            modeUntilMs: Date.now() + 2000 + botIndex * 400,
            nextStrafeFlipMs: Date.now() + 1300 + botIndex * 350,
            flankSign: botIndex % 2 === 0 ? 1 : -1,
            coverIdx: botIndex % 3,
            currentSpeedMps: 0
          }
        : null
    };
  }

  serializePlayer(p) {
    return {
      playerId: p.playerId,
      displayName: p.displayName,
      teamId: p.teamId,
      markerColorHex: p.markerColorHex,
      isHost: p.isHost,
      isReady: p.isReady,
      isConnected: p.isConnected,
      isBot: !!p.isBot,
      combatState: p.combatState,
      livesRemaining: p.livesRemaining,
      hp: Math.round(p.hp),
      maxHp: p.maxHp,
      shield: Math.round(p.shield),
      maxShield: p.maxShield,
      ammo_charge: p.ammo_charge,
      max_ammo_charge: p.max_ammo_charge,
      heat_pct: Number(p.heat_pct.toFixed(1)),
      isOverheated: p.isOverheated,
      isReloading: p.isReloading,
      explosiveCharges: p.explosiveCharges,
      tacticalCharges: p.tacticalCharges,
      activeEffects: p.activeEffects,
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      score: p.score,
      streak: p.streak,
      loadout: p.loadout,
      pose: p.pose
    };
  }

  serializeRoom(room) {
    return {
      roomCode: room.roomCode,
      phase: room.phase,
      matchConfig: room.matchConfig,
      armoryRules: room.armoryRules,
      calibrationState: room.calibrationState,
      players: [...room.players.values()].map((p) => this.serializePlayer(p)),
      teamScores: { ...room.teamScores },
      waveNumber: room.pve.waveNumber,
      startedAtServerMs: room.startedAtServerMs,
      endsAtServerMs: room.endsAtServerMs
    };
  }

  broadcastRoomSnapshot(room, snapshotReason = 'PERIODIC_SYNC') {
    this.broadcast(room, 'ROOM_STATE_SNAPSHOT', {
      roomState: this.serializeRoom(room),
      snapshotReason
    });
  }

  onDiscoverNearby(playerId, payload) {
    const meta = this.playerMeta.get(playerId) || {};
    const nearbyRooms = [];
    for (const room of this.rooms.values()) {
      if (!room.matchConfig.discoverableNearby) continue;
      if (room.phase === 'POST_MATCH' || room.phase === 'CLOSED') continue;
      if (room.matchConfig.gameMode === 'SOLO_PVE') continue;
      const host = [...room.players.values()].find((p) => p.isHost) || [...room.players.values()][0];
      const matchSignals = [];
      if (room.hostIpPrefix === meta.ipPrefix) matchSignals.push('IP_PREFIX_MATCH');
      if (payload?.geohashPrefix && room.geohashBucket === payload.geohashPrefix) matchSignals.push('GEOHASH_BUCKET');
      if (matchSignals.length === 0) matchSignals.push('IP_PREFIX_MATCH');

      nearbyRooms.push({
        roomCode: room.roomCode,
        hostDisplayName: host?.displayName || 'Host',
        gameMode: room.matchConfig.gameMode,
        phase: room.phase === 'COUNTDOWN' ? 'CALIBRATING' : room.phase,
        playerCount: room.players.size,
        maxPlayers: room.matchConfig.maxPlayers,
        matchSignals,
        distanceBucketLabel: matchSignals.includes('GEOHASH_BUCKET') ? 'WITHIN_500M' : 'SAME_NETWORK_OR_CARRIER_POOL',
        rulePreset: room.armoryRules.rulePreset
      });
    }

    this.send(playerId, 'DISCOVER_NEARBY_RES', null, { nearbyRooms });
  }

  onRoomCreate(playerId, payload) {
    this.onRoomLeave(playerId, true);

    const gameMode = ['SOLO_PVE', 'FFA_PVP', 'TEAMS_PVP'].includes(payload.gameMode)
      ? payload.gameMode
      : 'SOLO_PVE';
    const roomCode = this.allocateRoomCode();
    const meta = this.playerMeta.get(playerId) || {};
    const armoryRules = ARMORY_PRESETS[payload.armoryRulePreset] || ARMORY_PRESETS.STANDARD_OPEN;

    const maxPlayers = gameMode === 'SOLO_PVE' ? 1 : gameMode === 'FFA_PVP' ? 4 : 6;
    const matchConfig = {
      gameMode,
      maxPlayers,
      startingLives: gameMode === 'SOLO_PVE' ? 3 : null,
      scoreLimit: gameMode === 'FFA_PVP' ? 20 : gameMode === 'TEAMS_PVP' ? 30 : 99,
      matchDurationSec: gameMode === 'FFA_PVP' ? 300 : gameMode === 'TEAMS_PVP' ? 360 : 900,
      respawnDelayMs: gameMode === 'SOLO_PVE' ? 3000 : 3500,
      respawnInvulnMs: gameMode === 'SOLO_PVE' ? 2500 : 2000,
      friendlyFire: false,
      supplyDropIntervalSec: gameMode === 'SOLO_PVE' ? 35 : 45,
      discoverableNearby: payload.discoverableNearby !== false
    };

    const initialTeam = gameMode === 'TEAMS_PVP' ? 'TEAM_ALPHA' : 'NONE';
    const hostPlayer = this.createPlayerState(
      playerId,
      payload.displayName || 'Operative',
      initialTeam,
      true,
      payload.arMode,
      payload.loadout,
      armoryRules,
      false,
      0
    );
    if (gameMode === 'SOLO_PVE') hostPlayer.livesRemaining = 3;

    const room = {
      roomCode,
      phase: 'LOBBY',
      hostIpPrefix: meta.ipPrefix || '127.0.0',
      geohashBucket: payload.geohashPrefix || meta.geohashBucket || 'local0',
      matchConfig,
      armoryRules: { ...armoryRules },
      calibrationState: {
        originMode: gameMode === 'SOLO_PVE' ? 'LOCAL_FLOOR_SOLO' : 'HOST_FORWARD_AXIS',
        sharedReferenceYawRad: 0,
        playerCalibrations: [
          {
            playerId,
            arMode: hostPlayer.arMode,
            yawOffsetRad: 0,
            eyeHeightM: 1.55,
            isCalibrated: true,
            calibratedAtServerMs: Date.now()
          }
        ],
        allReady: true
      },
      players: new Map([[playerId, hostPlayer]]),
      teamScores: { TEAM_ALPHA: 0, TEAM_BRAVO: 0 },
      startedAtServerMs: null,
      endsAtServerMs: null,
      lastTickMs: Date.now(),
      lastSnapshotMs: 0,
      nextDropAtMs: 0,
      drops: new Map(),
      pendingDropClaims: new Map(),
      gadgets: [],
      pve: {
        waveNumber: 0,
        waveState: 'WAVE_INCOMING',
        waveClearAtMs: 0,
        entities: new Map(),
        nextEntitySeq: 1
      }
    };

    this.rooms.set(roomCode, room);
    this.playerToRoom.set(playerId, roomCode);

    // Optional instant bots requested at room creation
    const botCount = Math.min(maxPlayers - 1, Number(payload.botCount || 0));
    for (let i = 0; i < botCount; i++) {
      this._spawnBotInRoom(room);
    }

    const reconnectToken = randId('tok', 26);
    this.send(playerId, 'ROOM_CREATE_RES', roomCode, {
      roomState: this.serializeRoom(room),
      selfPlayerId: playerId,
      reconnectToken,
      computedStats: hostPlayer.computedStats
    });
  }

  onRoomJoin(playerId, payload) {
    const code = String(payload.roomCode || '').trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      return this.send(playerId, 'COMMAND_ERROR', null, {
        failedMsgId: null,
        failedMessageType: 'ROOM_JOIN_REQ',
        errorCode: 'ROOM_NOT_FOUND',
        message: `Squad code "${code}" not found.`,
        retryAfterMs: null
      });
    }

    if (room.players.size >= room.matchConfig.maxPlayers) {
      // If bots occupy slots, replace a bot for the real human player!
      const bot = [...room.players.values()].find((p) => p.isBot);
      if (bot) {
        room.players.delete(bot.playerId);
      } else {
        return this.send(playerId, 'COMMAND_ERROR', code, {
          failedMsgId: null,
          failedMessageType: 'ROOM_JOIN_REQ',
          errorCode: 'ROOM_FULL',
          message: `Room ${code} is full (${room.matchConfig.maxPlayers}/${room.matchConfig.maxPlayers}).`,
          retryAfterMs: null
        });
      }
    }

    this.onRoomLeave(playerId, true);

    let teamId = 'NONE';
    if (room.matchConfig.gameMode === 'TEAMS_PVP') {
      const alphaCount = [...room.players.values()].filter((p) => p.teamId === 'TEAM_ALPHA').length;
      const bravoCount = [...room.players.values()].filter((p) => p.teamId === 'TEAM_BRAVO').length;
      teamId = alphaCount <= bravoCount ? 'TEAM_ALPHA' : 'TEAM_BRAVO';
    }

    const joined = this.createPlayerState(
      playerId,
      payload.displayName || 'Operative',
      teamId,
      false,
      payload.arMode,
      payload.loadout,
      room.armoryRules,
      false,
      room.players.size
    );
    room.players.set(playerId, joined);
    this.playerToRoom.set(playerId, code);

    room.calibrationState.playerCalibrations.push({
      playerId,
      arMode: joined.arMode,
      yawOffsetRad: 0,
      eyeHeightM: 1.55,
      isCalibrated: true,
      calibratedAtServerMs: Date.now()
    });

    this.send(playerId, 'ROOM_JOIN_RES', code, {
      roomState: this.serializeRoom(room),
      selfPlayerId: playerId,
      reconnectToken: randId('tok', 26),
      computedStats: joined.computedStats
    });

    this.broadcast(room, 'PLAYER_LOBBY_UPDATED', {
      playerId,
      teamId: joined.teamId,
      markerColorHex: joined.markerColorHex,
      isReady: joined.isReady,
      isConnected: true,
      eventKind: 'JOINED'
    }, playerId);
    this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
  }

  onSessionResume(playerId, payload) {
    const code = String(payload.roomCode || '').toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      return this.send(playerId, 'COMMAND_ERROR', null, {
        failedMsgId: null,
        failedMessageType: 'SESSION_RESUME_REQ',
        errorCode: 'ROOM_NOT_FOUND',
        message: 'Session expired.',
        retryAfterMs: null
      });
    }
    const p = room.players.get(playerId);
    if (!p) return;
    p.isConnected = true;
    this.send(playerId, 'SESSION_RESUME_RES', code, {
      resumed: true,
      roomState: this.serializeRoom(room),
      rotatedReconnectToken: randId('tok', 26),
      computedStats: p.computedStats,
      activeDrops: [...room.drops.values()],
      activePveEntities: [...room.pve.entities.values()]
    });
  }

  onRoomLeave(playerId, silent = false) {
    const code = this.playerToRoom.get(playerId);
    if (!code) return;
    this.playerToRoom.delete(playerId);
    const room = this.rooms.get(code);
    if (!room) return;
    const p = room.players.get(playerId);
    room.players.delete(playerId);

    const humans = [...room.players.values()].filter((x) => !x.isBot);
    if (humans.length === 0) {
      this.rooms.delete(code);
      return;
    }

    if (p?.isHost) humans[0].isHost = true;
    if (!silent) {
      this.broadcast(room, 'PLAYER_LOBBY_UPDATED', {
        playerId,
        teamId: p?.teamId || 'NONE',
        markerColorHex: p?.markerColorHex || '#00E5FF',
        isReady: false,
        isConnected: false,
        eventKind: 'LEFT'
      });
      this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
    }
  }

  _spawnBotInRoom(room) {
    if (room.players.size >= room.matchConfig.maxPlayers) return null;
    const idx = room.players.size;
    let teamId = 'NONE';
    if (room.matchConfig.gameMode === 'TEAMS_PVP') {
      const alpha = [...room.players.values()].filter((p) => p.teamId === 'TEAM_ALPHA').length;
      const bravo = [...room.players.values()].filter((p) => p.teamId === 'TEAM_BRAVO').length;
      teamId = bravo <= alpha ? 'TEAM_BRAVO' : 'TEAM_ALPHA';
    }
    const botWeapons = ['blaster_pulse_rifle', 'blaster_rapid_smg', 'blaster_scatter_shotgun', 'blaster_precision_rail'];
    const botLoadout = createDefaultLoadout(botWeapons[idx % botWeapons.length]);
    const botNames = ['Valkyrie-AI', 'Specter-AI', 'Nova-AI', 'Kestrel-AI', 'Orion-AI'];
    const botId = randId('bot', 6);
    const bot = this.createPlayerState(
      botId,
      botNames[idx % botNames.length],
      teamId,
      false,
      'AR_MODE_DESKTOP_FALLBACK',
      botLoadout,
      room.armoryRules,
      true,
      idx
    );
    bot.pose.local_pos_m = [...bot.botState.posM];
    bot.pose.calibratedYawRad = Math.atan2(bot.pose.local_pos_m[0], bot.pose.local_pos_m[2]);
    room.players.set(botId, bot);
    return bot;
  }

  onAddBot(playerId) {
    const room = this._getRoom(playerId);
    if (!room || room.matchConfig.gameMode === 'SOLO_PVE') return;
    const bot = this._spawnBotInRoom(room);
    if (bot) this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
  }

  onRemoveBot(playerId) {
    const room = this._getRoom(playerId);
    if (!room) return;
    const bots = [...room.players.values()].filter((p) => p.isBot);
    if (bots.length > 0) {
      room.players.delete(bots[bots.length - 1].playerId);
      this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
    }
  }

  onTeamSelect(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room) return;
    const p = room.players.get(playerId);
    if (!p) return;
    if (room.matchConfig.gameMode === 'TEAMS_PVP') {
      p.teamId = payload.targetTeamId === 'TEAM_BRAVO' ? 'TEAM_BRAVO' : 'TEAM_ALPHA';
      p.markerColorHex = TEAM_COLORS[p.teamId];
    } else if (payload.requestedMarkerColorHex) {
      p.markerColorHex = payload.requestedMarkerColorHex;
    }
    this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
  }

  onPlayerReady(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room) return;
    const p = room.players.get(playerId);
    if (!p) return;
    p.isReady = !!payload.isReady;
    this.broadcast(room, 'PLAYER_LOBBY_UPDATED', {
      playerId,
      teamId: p.teamId,
      markerColorHex: p.markerColorHex,
      isReady: p.isReady,
      isConnected: true,
      eventKind: 'READY_CHANGED'
    });
  }

  onLoadoutUpdate(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room) return;
    const p = room.players.get(playerId);
    if (!p) return;

    const { acceptedLoadout, computedStats, wasClamped } = sanitizeAndComputeLoadout(
      payload.requestedLoadout,
      room.armoryRules
    );
    p.loadout = acceptedLoadout;
    p.computedStats = computedStats;
    p.max_ammo_charge = computedStats.maxAmmoCharge;
    p.ammo_charge = Math.min(p.ammo_charge, computedStats.maxAmmoCharge);
    if (room.phase === 'LOBBY') {
      p.ammo_charge = computedStats.maxAmmoCharge;
      p.explosiveCharges = acceptedLoadout.explosiveGadgetId ? 1 : 0;
      p.tacticalCharges = acceptedLoadout.tacticalGadgetId ? 1 : 0;
    }

    this.send(playerId, 'LOADOUT_UPDATE_ACK', room.roomCode, {
      playerId,
      acceptedLoadout,
      computedStats,
      wasClamped
    });
    this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
  }

  onArmoryRulesUpdate(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room) return;
    const p = room.players.get(playerId);
    if (!p?.isHost) return;

    const req = payload.armoryRules || {};
    const preset = ARMORY_PRESETS[req.rulePreset] || ARMORY_PRESETS.STANDARD_OPEN;
    room.armoryRules = {
      rulePreset: preset.rulePreset,
      allowCustomAttachments: req.allowCustomAttachments ?? preset.allowCustomAttachments,
      allowStatUpgrades: req.allowStatUpgrades ?? preset.allowStatUpgrades,
      maxUpgradeTier: Math.max(0, Math.min(3, req.maxUpgradeTier ?? preset.maxUpgradeTier)),
      allowExplosives: req.allowExplosives ?? preset.allowExplosives,
      allowTacticalGadgets: req.allowTacticalGadgets ?? preset.allowTacticalGadgets
    };

    const clampedPlayerIds = [];
    const updatedPlayerLoadouts = {};
    for (const member of room.players.values()) {
      const res = sanitizeAndComputeLoadout(member.loadout, room.armoryRules);
      member.loadout = res.acceptedLoadout;
      member.computedStats = res.computedStats;
      member.max_ammo_charge = res.computedStats.maxAmmoCharge;
      member.ammo_charge = res.computedStats.maxAmmoCharge;
      member.explosiveCharges = res.acceptedLoadout.explosiveGadgetId ? 1 : 0;
      member.tacticalCharges = res.acceptedLoadout.tacticalGadgetId ? 1 : 0;
      if (res.wasClamped) clampedPlayerIds.push(member.playerId);
      updatedPlayerLoadouts[member.playerId] = res.acceptedLoadout;
    }

    this.broadcast(room, 'ARMORY_RULES_UPDATED', {
      armoryRules: room.armoryRules,
      clampedPlayerIds,
      updatedPlayerLoadouts
    });
    this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
  }

  onCalibrate(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room) return;
    const yawOffsetRad = wrapToPi(-(payload.rawHeadingRad || 0));
    const entry = room.calibrationState.playerCalibrations.find((c) => c.playerId === playerId);
    if (entry) {
      entry.arMode = payload.arMode || entry.arMode;
      entry.yawOffsetRad = yawOffsetRad;
      entry.eyeHeightM = payload.eyeHeightM || 1.55;
      entry.isCalibrated = true;
      entry.calibratedAtServerMs = Date.now();
    }
    this.send(playerId, 'PLAYER_CALIBRATE_ACK', room.roomCode, {
      playerId,
      yawOffsetRad,
      calibrationState: room.calibrationState
    });
  }

  onMatchStart(playerId) {
    const room = this._getRoom(playerId);
    if (!room) return;
    const p = room.players.get(playerId);
    if (!p?.isHost) return;

    // Auto-add 1 practice bot in PvP if host starts solo so PvP is immediately playable in Chrome!
    if (room.matchConfig.gameMode !== 'SOLO_PVE' && room.players.size < 2) {
      this._spawnBotInRoom(room);
    }

    this._startMatchNow(room);
  }

  onRematch(playerId) {
    const room = this._getRoom(playerId);
    if (!room) return;
    const p = room.players.get(playerId);
    if (!p?.isHost && room.matchConfig.gameMode !== 'SOLO_PVE') return;
    this._startMatchNow(room);
  }

  _startMatchNow(room) {
    const now = Date.now();
    const prev = room.phase;
    room.phase = 'ACTIVE';
    room.startedAtServerMs = now;
    room.endsAtServerMs = now + room.matchConfig.matchDurationSec * 1000;
    room.teamScores = { TEAM_ALPHA: 0, TEAM_BRAVO: 0 };
    room.drops.clear();
    room.pendingDropClaims.clear();
    room.gadgets = [];
    room.pve.entities.clear();
    room.pve.waveNumber = 0;

    let botIdx = 0;
    for (const member of room.players.values()) {
      member.combatState = 'ALIVE';
      member.livesRemaining = room.matchConfig.gameMode === 'SOLO_PVE' ? 3 : null;
      member.hp = member.maxHp;
      member.shield = 0;
      member.ammo_charge = member.computedStats.maxAmmoCharge;
      member.max_ammo_charge = member.computedStats.maxAmmoCharge;
      member.heat_pct = 0;
      member.isOverheated = false;
      member.isReloading = false;
      member.explosiveCharges = member.loadout.explosiveGadgetId ? 1 : 0;
      member.tacticalCharges = member.loadout.tacticalGadgetId ? 1 : 0;
      member.activeEffects = [];
      member.kills = 0;
      member.deaths = 0;
      member.assists = 0;
      member.headshotKills = 0;
      member.damageDealt = 0;
      member.shotsFired = 0;
      member.shotsHit = 0;
      member.score = 0;
      member.streak = 0;
      member.maxStreak = 0;
      member.recentDamageByAttacker.clear();

      if (member.isBot && member.botState) {
        member.botState.angleRad = botIdx * 2.1 + 0.5;
        member.botState.posM = [
          Math.sin(member.botState.angleRad) * 6.0,
          1.55,
          -Math.cos(member.botState.angleRad) * 6.0
        ];
        member.pose.local_pos_m = [...member.botState.posM];
        botIdx++;
      }
    }

    this.broadcast(room, 'MATCH_PHASE_CHANGED', {
      previousPhase: prev,
      newPhase: 'ACTIVE',
      countdownSec: 0,
      startedAtServerMs: room.startedAtServerMs,
      endsAtServerMs: room.endsAtServerMs
    });

    room.nextDropAtMs = now + (room.matchConfig.gameMode === 'SOLO_PVE' ? 18000 : 20000);
    if (room.matchConfig.gameMode === 'SOLO_PVE') {
      this._spawnWave(room, 1);
    }

    this.broadcastRoomSnapshot(room, 'PHASE_TRANSITION');
  }

  onPoseTelemetry(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room) return;
    const p = room.players.get(playerId);
    if (!p || !payload.pose) return;
    const now = Date.now();
    p.pose = {
      calibratedYawRad: payload.pose.calibratedYawRad ?? 0,
      pitchRad: payload.pose.pitchRad ?? 0,
      rollRad: payload.pose.rollRad ?? 0,
      local_pos_m: payload.pose.local_pos_m ?? null,
      isAds: !!payload.pose.isAds
    };
    p.poseHistory.push({ ts: now, pose: { ...p.pose } });
    if (p.poseHistory.length > 20) p.poseHistory.shift();
  }

  onWeaponFire(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room || room.phase !== 'ACTIVE') return;
    const p = room.players.get(playerId);
    if (!p) return;
    const now = Date.now();

    if (p.combatState === 'RESPAWNING' || p.combatState === 'ELIMINATED') return;

    if (payload.action === 'RELOAD_START' || payload.action === 'VENT_HEAT') {
      if (!p.isReloading && !p.isOverheated && p.ammo_charge < p.max_ammo_charge) {
        p.isReloading = true;
        p.reloadEndMs = now + p.computedStats.reloadDurationMs;
      } else if (payload.action === 'VENT_HEAT' && !p.isOverheated && p.heat_pct > 0) {
        p.heat_pct = Math.max(0, p.heat_pct - 18);
      }
      this.broadcast(room, 'WEAPON_FIRE_VFX_BROADCAST', {
        shooterId: playerId,
        shotSeq: payload.shotSeq || 0,
        weaponId: p.loadout.primaryWeaponId,
        isAds: !!payload.isAds,
        muzzleOriginM: payload.muzzleOriginM || p.pose.local_pos_m || [0, 1.45, 0],
        aimDirection: payload.aimDirection || [0, 0, -1],
        ammo_charge: p.ammo_charge,
        heat_pct: Number(p.heat_pct.toFixed(1)),
        isOverheated: p.isOverheated
      });
      return;
    }

    // FIRE validation
    if (p.isOverheated || p.combatState === 'OVERHEATED') {
      return;
    }
    if (p.isReloading) p.isReloading = false;

    if (p.ammo_charge < p.computedStats.ammoCostPerShot) {
      p.isReloading = true;
      p.reloadEndMs = now + p.computedStats.reloadDurationMs;
      return;
    }

    const minInterval = p.computedStats.fireIntervalMs * 0.80;
    if (now - p.lastFireMs < minInterval) return;

    p.lastFireMs = now;
    p.lastHeatGainMs = now;
    p.shotsFired += 1;
    p.ammo_charge = Math.max(0, p.ammo_charge - p.computedStats.ammoCostPerShot);
    p.heat_pct = Math.min(100, p.heat_pct + p.computedStats.effectiveHeatPerShotPct);

    if (p.heat_pct >= 100) {
      p.heat_pct = 100;
      p.isOverheated = true;
      p.combatState = 'OVERHEATED';
      this._emitStatusEffect(room, p, 'OVERHEATED', 1.0, now + 4500, playerId, 'APPLIED');
    } else if (p.ammo_charge === 0) {
      p.isReloading = true;
      p.reloadEndMs = now + p.computedStats.reloadDurationMs;
    }

    this.broadcast(room, 'WEAPON_FIRE_VFX_BROADCAST', {
      shooterId: playerId,
      shotSeq: payload.shotSeq || 0,
      weaponId: p.loadout.primaryWeaponId,
      isAds: !!payload.isAds,
      muzzleOriginM: payload.muzzleOriginM || p.pose.local_pos_m || [0, 1.45, 0],
      aimDirection: payload.aimDirection || [0, 0, -1],
      ammo_charge: p.ammo_charge,
      heat_pct: Number(p.heat_pct.toFixed(1)),
      isOverheated: p.isOverheated
    });

    // Trigger Cross-Fire & Evasive Reaction on Drones / Bots aimed at or fired upon
    const aimDir = normalizeVec3(payload.aimDirection || [0, 0, -1]);
    const pPos = p.pose.local_pos_m || [0, 1.55, 0];

    for (const ent of room.pve.entities.values()) {
      const toEnt = normalizeVec3([ent.posM[0] - pPos[0], ent.posM[1] - pPos[1], ent.posM[2] - pPos[2]]);
      const dot = aimDir[0] * toEnt[0] + aimDir[1] * toEnt[1] + aimDir[2] * toEnt[2];
      if (dot > 0.84) {
        ent.evadeDir = -(ent.evadeDir || 1);
        ent.evadeUntilMs = now + 900;
        if (!ent.telegraphedForShot && ent.nextActionMs > now + 380) {
          ent.telegraphedForShot = true;
          ent.nextActionMs = now + 320;
          this.broadcast(room, 'PVE_ENTITY_ACTION', {
            entityId: ent.entityId,
            archetypeId: ent.archetypeId,
            actionType: 'TELEGRAPH_LASER',
            originM: ent.posM,
            targetPlayerId: playerId,
            damageOnHit: 0
          });
        }
      }
    }

    for (const bot of room.players.values()) {
      if (!bot.isBot || bot.combatState !== 'ALIVE' || !bot.botState) continue;
      if (room.matchConfig.gameMode === 'TEAMS_PVP' && bot.teamId === p.teamId) continue;
      const toBot = normalizeVec3([bot.botState.posM[0] - pPos[0], bot.botState.posM[1] - pPos[1], bot.botState.posM[2] - pPos[2]]);
      const dot = aimDir[0] * toBot[0] + aimDir[1] * toBot[1] + aimDir[2] * toBot[2];
      if (dot > 0.78) {
        bot.botState.aggroTargetId = playerId;
        bot.botState.aggroUntilMs = now + 8000;
        bot.botState.strafeDir *= -1;
        if (!bot.botState.telegraphedForShot && bot.botState.nextFireMs > now + 340) {
          bot.botState.telegraphedForShot = true;
          bot.botState.nextFireMs = now + 260;
          this.broadcast(room, 'PVE_ENTITY_ACTION', {
            entityId: bot.playerId,
            archetypeId: 'bot_soldier',
            actionType: 'TELEGRAPH_LASER',
            originM: [bot.botState.posM[0], 1.38, bot.botState.posM[2]],
            targetPlayerId: playerId,
            damageOnHit: 0
          });
        }
      }
    }
  }

  onHitClaim(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room || room.phase !== 'ACTIVE') return;
    const attacker = room.players.get(playerId);
    if (!attacker || attacker.combatState === 'RESPAWNING' || attacker.combatState === 'ELIMINATED') return;

    if (payload.target_kind === 'PVE_ENTITY') {
      return this._resolvePveHit(room, attacker, payload);
    }
    if (payload.target_kind === 'PVP_PLAYER') {
      return this._resolvePvpHit(room, attacker, payload);
    }
  }

  _getOverchargeMult(player, room) {
    if (room.armoryRules.rulePreset === 'STOCK_ONLY') return 1.0;
    const has = player.activeEffects.some((e) => e.effectType === 'OVERCHARGE' && e.expiresAtServerMs > Date.now());
    return has ? 1.2 : 1.0;
  }

  _resolvePveHit(room, attacker, payload) {
    const entity = room.pve.entities.get(payload.entityId);
    if (!entity || entity.hp <= 0) return;

    const stats = attacker.computedStats;
    const ocMult = this._getOverchargeMult(attacker, room);
    let totalDamage = 0;
    let isCrit = false;
    let outcome = 'HIT_BODY';

    const subPartId = payload.subPartId || 'MAIN';
    const zone = payload.hitboxZone || 'HULL';

    // Determine damage (weapon vs gadget)
    if (payload.sourceType === 'GADGET') {
      const g = GADGET_CATALOG[payload.gadgetId];
      if (!g) return;
      totalDamage = g.maxDamage;
      if (entity.archetypeId === 'boss_dreadnought' && payload.gadgetId === 'micro_rocket' && subPartId !== 'MAIN') {
        totalDamage *= 1.5;
      }
      if (zone === 'CORE_WEAKPOINT') {
        isCrit = true;
        outcome = 'HIT_CRIT_HEAD';
      }
    } else {
      // Weapon damage (supports shotgun pelletHitsByZone!)
      const pellets = payload.pelletHitsByZone;
      if (pellets && (pellets.CORE_WEAKPOINT || pellets.HULL || pellets.SHIELD)) {
        const coreHits = pellets.CORE_WEAKPOINT || 0;
        const hullHits = pellets.HULL || 0;
        const shieldHits = pellets.SHIELD || 0;
        let shieldChip = 0;
        if (shieldHits > 0) {
          shieldChip = stats.weaponId === 'blaster_precision_rail' ? 0.25 : 0;
        }
        totalDamage =
          coreHits * stats.damagePerPellet * stats.headshotMultiplier +
          hullHits * stats.damagePerPellet +
          shieldHits * stats.damagePerPellet * shieldChip;
        isCrit = coreHits > 0;
        outcome = coreHits > 0 ? 'HIT_CRIT_HEAD' : hullHits > 0 ? 'HIT_BODY' : 'HIT_SHIELD';
      } else {
        // Single projectile / beam
        if (zone === 'SHIELD') {
          outcome = 'HIT_SHIELD';
          const chip = stats.weaponId === 'blaster_precision_rail' ? 0.25 : 0;
          totalDamage = stats.damagePerPellet * chip;
        } else if (zone === 'CORE_WEAKPOINT') {
          // Boss Dreadnought core invulnerable if shield generators active
          const hasGen =
            entity.archetypeId === 'boss_dreadnought' &&
            entity.shieldGenerators?.some((g) => g.active && g.hp > 0);
          if (hasGen) {
            outcome = 'HIT_SHIELD';
            totalDamage = 0;
          } else {
            outcome = 'HIT_CRIT_HEAD';
            isCrit = true;
            totalDamage = stats.damagePerPellet * stats.headshotMultiplier;
          }
        } else {
          outcome = 'HIT_BODY';
          totalDamage = stats.damagePerPellet;
        }
      }
      totalDamage *= ocMult;
    }

    totalDamage = Math.round(totalDamage);

    // Apply damage to boss shield generator or entity HP
    if (entity.archetypeId === 'boss_dreadnought' && (subPartId === 'LEFT_SHIELD_GEN' || subPartId === 'RIGHT_SHIELD_GEN')) {
      const gen = entity.shieldGenerators?.find((g) => g.subPartId === subPartId);
      if (gen && gen.active) {
        gen.hp = Math.max(0, gen.hp - totalDamage);
        if (gen.hp <= 0) {
          gen.active = false;
          const anyLeft = entity.shieldGenerators.some((g) => g.active);
          if (!anyLeft) {
            entity.bossPhase = 'PHASE_2_CORE_EXPOSED';
            entity.coreExposedUntilMs = Date.now() + 14000;
          }
        }
      }
    } else if (totalDamage > 0) {
      entity.hp = Math.max(0, entity.hp - totalDamage);
    }

    attacker.shotsHit += 1;
    attacker.damageDealt += totalDamage;

    let killed = entity.hp <= 0;
    if (killed) {
      outcome = 'HIT_ELIMINATION';
      const arch = ENEMY_ARCHETYPES[entity.archetypeId];
      attacker.kills += 1;
      attacker.score += arch.score;
      attacker.streak += 1;
      attacker.maxStreak = Math.max(attacker.maxStreak, attacker.streak);
      if (isCrit) attacker.headshotKills += 1;
      room.pve.entities.delete(entity.entityId);

      this.broadcast(room, 'TAG_CARD_EVENT', {
        tagCard: {
          cardId: randId('tag', 8),
          attackerId: attacker.playerId,
          attackerName: attacker.displayName,
          attackerTeamId: attacker.teamId,
          victimId: entity.entityId,
          victimName: arch.displayName,
          victimTeamId: 'NONE',
          weaponOrGadgetId: payload.gadgetId || attacker.loadout.primaryWeaponId,
          distanceEstM: Number(vec3Dist(attacker.pose.local_pos_m || [0, 1.55, 0], entity.posM).toFixed(1)),
          streak: attacker.streak,
          isHeadshot: isCrit,
          createdAtServerMs: Date.now()
        }
      });
    }

    this.broadcast(room, 'HIT_CONFIRMED_EVENT', {
      shotSeq: payload.shotSeq ?? null,
      sourceType: payload.sourceType || 'WEAPON',
      gadgetId: payload.gadgetId || null,
      gadgetInstanceId: payload.gadgetInstanceId || null,
      attackerId: attacker.playerId,
      targetId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      outcome,
      damageApplied: totalDamage,
      isCrit,
      targetHpAfter: Math.max(0, Math.round(entity.hp)),
      targetShieldAfter: 0,
      attackerHeatPct: Number(attacker.heat_pct.toFixed(1)),
      floatingNumberAnchorNorm: [0.5, 0.48]
    });

    this._broadcastLeaderboard(room);
    this._broadcastPveSnapshot(room);

    // Check wave clear
    if (killed && room.pve.entities.size === 0) {
      attacker.score += 250;
      const nextWave = room.pve.waveNumber + 1;
      this.broadcast(room, 'PVE_WAVE_EVENT', {
        waveNumber: room.pve.waveNumber,
        waveState: 'WAVE_CLEARED',
        enemyCount: 0,
        isBossWave: room.pve.waveNumber % 5 === 0
      });
      // Spawn bonus supply drop between waves
      this._spawnSupplyDrop(room);
      room.pve.waveClearAtMs = Date.now() + 2800;
      room.pve.pendingWaveNumber = nextWave;
    }
  }

  _resolvePvpHit(room, attacker, payload) {
    const now = Date.now();
    // Disambiguate candidate target: explicit claimedTargetPlayerId or best bearing match
    let victim = payload.claimedTargetPlayerId ? room.players.get(payload.claimedTargetPlayerId) : null;
    if (!victim) {
      victim = [...room.players.values()].find((p) => p.playerId !== attacker.playerId && p.combatState !== 'ELIMINATED');
    }
    if (!victim || victim.playerId === attacker.playerId) return;

    // Friendly fire guard
    if (room.matchConfig.gameMode === 'TEAMS_PVP' && victim.teamId === attacker.teamId && !room.matchConfig.friendlyFire) {
      return this.send(attacker.playerId, 'HIT_CONFIRMED_EVENT', room.roomCode, {
        shotSeq: payload.shotSeq ?? null,
        sourceType: 'WEAPON',
        gadgetId: null,
        gadgetInstanceId: null,
        attackerId: attacker.playerId,
        targetId: victim.playerId,
        targetKind: 'PVP_PLAYER',
        outcome: 'HIT_FRIENDLY_IGNORED',
        damageApplied: 0,
        isCrit: false,
        targetHpAfter: victim.hp,
        targetShieldAfter: victim.shield,
        attackerHeatPct: attacker.heat_pct,
        floatingNumberAnchorNorm: [0.5, 0.48]
      });
    }

    if (victim.combatState === 'RESPAWNING' || victim.combatState === 'ELIMINATED') return;

    // Invulnerability check
    const hasInvuln = victim.activeEffects.some((e) => e.effectType === 'RESPAWN_INVULN' && e.expiresAtServerMs > now);
    if (hasInvuln) {
      return this.send(attacker.playerId, 'HIT_CONFIRMED_EVENT', room.roomCode, {
        shotSeq: payload.shotSeq ?? null,
        sourceType: 'WEAPON',
        gadgetId: null,
        gadgetInstanceId: null,
        attackerId: attacker.playerId,
        targetId: victim.playerId,
        targetKind: 'PVP_PLAYER',
        outcome: 'HIT_REJECTED_INVULN',
        damageApplied: 0,
        isCrit: false,
        targetHpAfter: victim.hp,
        targetShieldAfter: victim.shield,
        attackerHeatPct: attacker.heat_pct,
        floatingNumberAnchorNorm: [0.5, 0.48]
      });
    }

    const stats = attacker.computedStats;
    const ocMult = this._getOverchargeMult(attacker, room);
    let damage = 0;
    let isCrit = false;

    const pellets = payload.pelletHitsByZone;
    if (pellets && (pellets.HEAD || pellets.TORSO || pellets.LIMB)) {
      damage =
        (pellets.HEAD || 0) * stats.damagePerPellet * stats.headshotMultiplier +
        (pellets.TORSO || 0) * stats.damagePerPellet +
        (pellets.LIMB || 0) * stats.damagePerPellet * 0.75;
      isCrit = (pellets.HEAD || 0) > 0;
    } else {
      const zoneMult =
        payload.hitZone === 'HEAD' ? stats.headshotMultiplier : payload.hitZone === 'LIMB' ? 0.75 : 1.0;
      damage = stats.damagePerPellet * zoneMult;
      isCrit = payload.hitZone === 'HEAD';
    }

    const damageMult = 2.0; // Balanced for 500 HP Light Wars AR pool
    damage = Math.round(damage * damageMult * ocMult);

    // If victim is an AI bot, lock aggro onto attacker & dodge-strafe + counter-fire
    if (victim.isBot && victim.botState) {
      victim.botState.aggroTargetId = attacker.playerId;
      victim.botState.aggroUntilMs = now + 9000;
      victim.botState.strafeDir *= -1;
      victim.botState.nextFireMs = Math.min(victim.botState.nextFireMs, now + 240);
    }

    this._applyDamageToPlayer(room, attacker, victim, damage, isCrit, {
      shotSeq: payload.shotSeq ?? null,
      sourceType: 'WEAPON',
      weaponOrGadgetId: attacker.loadout.primaryWeaponId,
      distanceEstM: payload.pinholeRangeM || 6.0,
      anchorNorm: payload.bboxNorm
        ? [payload.bboxNorm.x + payload.bboxNorm.w * 0.5, payload.bboxNorm.y + payload.bboxNorm.h * 0.28]
        : [0.5, 0.45]
    });
  }

  _applyDamageToPlayer(room, attacker, victim, damage, isCrit, meta) {
    const now = Date.now();
    if (victim.combatState === 'RESPAWNING' || victim.combatState === 'ELIMINATED') return;

    let remaining = damage;
    let hitShield = false;
    if (victim.shield > 0) {
      hitShield = true;
      const absorbed = Math.min(victim.shield, remaining);
      victim.shield -= absorbed;
      remaining -= absorbed;
    }
    if (remaining > 0) {
      victim.hp = Math.max(0, victim.hp - remaining);
    }

    if (attacker && attacker.playerId !== victim.playerId) {
      attacker.shotsHit += 1;
      attacker.damageDealt += damage;
      const prevDmg = victim.recentDamageByAttacker.get(attacker.playerId)?.dmg || 0;
      victim.recentDamageByAttacker.set(attacker.playerId, { dmg: prevDmg + damage, ts: now });
    }

    let outcome = isCrit ? 'HIT_CRIT_HEAD' : hitShield && remaining === 0 ? 'HIT_SHIELD' : 'HIT_BODY';
    if (victim.hp <= 0) {
      outcome = 'HIT_ELIMINATION';
      this._handlePlayerEliminated(room, attacker, victim, isCrit, meta);
    }

    this.broadcast(room, 'HIT_CONFIRMED_EVENT', {
      shotSeq: meta.shotSeq ?? null,
      sourceType: meta.sourceType || 'WEAPON',
      gadgetId: meta.gadgetId || null,
      gadgetInstanceId: meta.gadgetInstanceId || null,
      attackerId: attacker ? attacker.playerId : 'env_pve',
      targetId: victim.playerId,
      targetKind: 'PVP_PLAYER',
      outcome,
      damageApplied: damage,
      isCrit,
      targetHpAfter: Math.round(victim.hp),
      targetShieldAfter: Math.round(victim.shield),
      attackerHeatPct: attacker ? Number(attacker.heat_pct.toFixed(1)) : 0,
      floatingNumberAnchorNorm: meta.anchorNorm || [0.5, 0.45]
    });

    this._broadcastLeaderboard(room);
  }

  _handlePlayerEliminated(room, attacker, victim, isCrit, meta) {
    const now = Date.now();
    victim.deaths += 1;
    victim.streak = 0;

    if (room.matchConfig.gameMode === 'SOLO_PVE') {
      victim.livesRemaining = Math.max(0, (victim.livesRemaining ?? 3) - 1);
      if (victim.livesRemaining <= 0) {
        victim.combatState = 'ELIMINATED';
        this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
        this._endMatch(room, 'PVE_PLAYER_DEFEATED');
        return;
      }
    }

    victim.combatState = 'RESPAWNING';
    victim.respawnAtMs = now + room.matchConfig.respawnDelayMs;

    if (attacker && attacker.playerId !== victim.playerId) {
      attacker.kills += 1;
      attacker.streak += 1;
      attacker.maxStreak = Math.max(attacker.maxStreak, attacker.streak);
      let pts = 100;
      if (isCrit) {
        pts += 25;
        attacker.headshotKills += 1;
      }
      if (attacker.streak >= 3) pts += 50;
      attacker.score += pts;
      attacker.firstReachedScoreTsMs = now;

      if (room.matchConfig.gameMode === 'TEAMS_PVP' && (attacker.teamId === 'TEAM_ALPHA' || attacker.teamId === 'TEAM_BRAVO')) {
        room.teamScores[attacker.teamId] += 1;
      }

      // Assists
      for (const [assisterId, rec] of victim.recentDamageByAttacker.entries()) {
        if (assisterId !== attacker.playerId && now - rec.ts <= 5000 && rec.dmg >= 25) {
          const assister = room.players.get(assisterId);
          if (assister) {
            assister.assists += 1;
            assister.score += 50;
          }
        }
      }
      victim.recentDamageByAttacker.clear();

      this.broadcast(room, 'TAG_CARD_EVENT', {
        tagCard: {
          cardId: randId('tag', 8),
          attackerId: attacker.playerId,
          attackerName: attacker.displayName,
          attackerTeamId: attacker.teamId,
          victimId: victim.playerId,
          victimName: victim.displayName,
          victimTeamId: victim.teamId,
          weaponOrGadgetId: meta.weaponOrGadgetId || attacker.loadout.primaryWeaponId,
          distanceEstM: Number((meta.distanceEstM || 5.0).toFixed(1)),
          streak: attacker.streak,
          isHeadshot: isCrit,
          createdAtServerMs: now
        }
      });

      // Score limit check
      if (room.matchConfig.gameMode === 'FFA_PVP' && attacker.kills >= room.matchConfig.scoreLimit) {
        this._endMatch(room, 'SCORE_LIMIT_REACHED');
      } else if (
        room.matchConfig.gameMode === 'TEAMS_PVP' &&
        (room.teamScores.TEAM_ALPHA >= room.matchConfig.scoreLimit ||
          room.teamScores.TEAM_BRAVO >= room.matchConfig.scoreLimit)
      ) {
        this._endMatch(room, 'SCORE_LIMIT_REACHED');
      }
    }

    this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
  }

  onGadgetDeploy(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room || room.phase !== 'ACTIVE') return;
    const p = room.players.get(playerId);
    if (!p || p.combatState === 'RESPAWNING' || p.combatState === 'ELIMINATED') return;

    const g = GADGET_CATALOG[payload.gadgetId];
    if (!g) return;
    const now = Date.now();

    if (g.category === 'EXPLOSIVE') {
      if (!room.armoryRules.allowExplosives || p.explosiveCharges <= 0) return;
      p.explosiveCharges -= 1;
      p.explosiveCooldownEndMs = now + g.cooldownMs;
    } else {
      if (!room.armoryRules.allowTacticalGadgets || p.tacticalCharges <= 0) return;
      p.tacticalCharges -= 1;
      p.tacticalCooldownEndMs = now + g.cooldownMs;
    }

    const instanceId = randId('gdg', 8);
    const origin = payload.originM || p.pose.local_pos_m || [0, 1.45, 0];
    const bearingRad = ((payload.launchBearingDeg || 0) * Math.PI) / 180;
    const pitchRad = payload.launchPitchRad || 0;
    const dir = normalizeVec3([
      Math.sin(bearingRad) * Math.cos(pitchRad),
      Math.sin(pitchRad),
      -Math.cos(bearingRad) * Math.cos(pitchRad)
    ]);
    const rangeM = Math.max(2, Math.min(25, payload.estimatedTargetRangeM || 7.5));

    // Cooldown Device applies immediately
    if (g.gadgetId === 'cooldown_device') {
      p.heat_pct = 0;
      p.isOverheated = false;
      if (p.combatState === 'OVERHEATED') p.combatState = 'ALIVE';
      this._emitStatusEffect(room, p, 'COOLDOWN_BOOST', 1.0, now + g.statusDurationMs, playerId, 'APPLIED');

      // Friendly aura in TEAMS_PVP
      const affected = [p.playerId];
      if (room.matchConfig.gameMode === 'TEAMS_PVP') {
        for (const ally of room.players.values()) {
          if (ally.playerId !== p.playerId && ally.teamId === p.teamId) {
            const dist = vec3Dist(origin, ally.pose.local_pos_m || origin);
            if (dist <= 2.5) {
              ally.heat_pct = 0;
              ally.isOverheated = false;
              if (ally.combatState === 'OVERHEATED') ally.combatState = 'ALIVE';
              this._emitStatusEffect(room, ally, 'COOLDOWN_BOOST', 1.0, now + g.statusDurationMs, playerId, 'APPLIED');
              affected.push(ally.playerId);
            }
          }
        }
      }

      this.broadcast(room, 'GADGET_EVENT_BROADCAST', {
        entity: {
          instanceId,
          gadgetId: g.gadgetId,
          ownerId: playerId,
          originM: origin,
          velocityMps: [0, 0, 0],
          targetPosM: origin,
          fuseRemainingMs: 0
        },
        eventPhase: 'PULSE_APPLIED',
        affectedPlayerIds: affected,
        affectedEntityIds: []
      });
      this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
      return;
    }

    // Projectile / Fuse gadgets
    const flightMs =
      g.gadgetId === 'micro_rocket'
        ? Math.min(900, Math.round((rangeM / g.projectileSpeedMps) * 1000))
        : g.fuseMs;
    const detPos = [
      origin[0] + dir[0] * rangeM,
      Math.max(0.25, origin[1] + dir[1] * rangeM),
      origin[2] + dir[2] * rangeM
    ];

    const entity = {
      instanceId,
      gadgetId: g.gadgetId,
      ownerId: playerId,
      originM: origin,
      velocityMps: [dir[0] * g.projectileSpeedMps, dir[1] * g.projectileSpeedMps, dir[2] * g.projectileSpeedMps],
      targetPosM: detPos,
      fuseRemainingMs: flightMs,
      detonateAtMs: now + flightMs,
      lockedTargetId: payload.lockedTargetId || null
    };
    room.gadgets.push(entity);

    this.broadcast(room, 'GADGET_EVENT_BROADCAST', {
      entity: {
        instanceId: entity.instanceId,
        gadgetId: entity.gadgetId,
        ownerId: entity.ownerId,
        originM: entity.originM,
        velocityMps: entity.velocityMps,
        targetPosM: entity.targetPosM,
        fuseRemainingMs: entity.fuseRemainingMs
      },
      eventPhase: 'DEPLOYED',
      affectedPlayerIds: [],
      affectedEntityIds: []
    });
  }

  _detonateGadget(room, gdg) {
    const now = Date.now();
    const g = GADGET_CATALOG[gdg.gadgetId];
    const owner = room.players.get(gdg.ownerId);
    const affectedPlayers = [];
    const affectedEntities = [];

    if (gdg.gadgetId === 'flash_bang') {
      // Evaluate look-away orientation corroboration for all PvP opponents & PvE drones!
      for (const target of room.players.values()) {
        if (target.playerId === gdg.ownerId && room.matchConfig.gameMode === 'SOLO_PVE') continue;
        if (room.matchConfig.gameMode === 'TEAMS_PVP' && owner && target.teamId === owner.teamId && target.playerId !== owner.playerId) continue;
        const targetPos = target.pose.local_pos_m || [0, 1.55, 0];
        const dist = vec3Dist(targetPos, gdg.targetPosM);
        if (dist <= g.blastRadiusM) {
          const toFlash = normalizeVec3([
            gdg.targetPosM[0] - targetPos[0],
            gdg.targetPosM[1] - targetPos[1],
            gdg.targetPosM[2] - targetPos[2]
          ]);
          const yaw = target.pose.calibratedYawRad || 0;
          const lookDir = [-Math.sin(yaw), 0, -Math.cos(yaw)];
          const dot = Math.max(-1, Math.min(1, toFlash[0] * lookDir[0] + toFlash[2] * lookDir[2]));
          const thetaDeg = (Math.acos(dot) * 180) / Math.PI;

          if (thetaDeg <= 35) {
            this._emitStatusEffect(room, target, 'FLASHED', 0.85, now + 2600, gdg.ownerId, 'APPLIED');
            affectedPlayers.push(target.playerId);
          } else if (thetaDeg <= 85) {
            this._emitStatusEffect(room, target, 'FLASHED', 0.40, now + 1200, gdg.ownerId, 'APPLIED');
            affectedPlayers.push(target.playerId);
          }
        }
      }
      // Flash Bang also stuns PvE drones briefly
      for (const ent of room.pve.entities.values()) {
        if (vec3Dist(ent.posM, gdg.targetPosM) <= g.blastRadiusM) {
          ent.stunnedUntilMs = now + 2200;
          affectedEntities.push(ent.entityId);
        }
      }
    } else {
      // Frag Grenade or Micro Rocket splash
      for (const ent of [...room.pve.entities.values()]) {
        const dist = vec3Dist(ent.posM, gdg.targetPosM);
        if (dist <= g.blastRadiusM + (ENEMY_ARCHETYPES[ent.archetypeId]?.radiusM || 0.5)) {
          const ratio = Math.max(0, 1 - dist / g.blastRadiusM);
          let dmg = Math.round(g.minDamage + (g.maxDamage - g.minDamage) * ratio);
          if (ent.archetypeId === 'boss_dreadnought' && gdg.gadgetId === 'micro_rocket') {
            dmg = Math.round(dmg * 1.5);
          }
          if (owner) {
            this._resolvePveHit(room, owner, {
              target_kind: 'PVE_ENTITY',
              sourceType: 'GADGET',
              gadgetId: gdg.gadgetId,
              gadgetInstanceId: gdg.instanceId,
              entityId: ent.entityId,
              hitboxZone: 'HULL',
              subPartId:
                ent.archetypeId === 'boss_dreadnought' && ent.shieldGenerators?.some((sg) => sg.active)
                  ? ent.shieldGenerators.find((sg) => sg.active).subPartId
                  : 'MAIN'
            });
            affectedEntities.push(ent.entityId);
          }
        }
      }

      for (const target of room.players.values()) {
        if (target.playerId === gdg.ownerId) continue;
        if (room.matchConfig.gameMode === 'TEAMS_PVP' && owner && target.teamId === owner.teamId) continue;
        const targetPos = target.pose.local_pos_m || [0, 1.55, 0];
        const dist = vec3Dist(targetPos, gdg.targetPosM);
        if (dist <= g.blastRadiusM || target.playerId === gdg.lockedTargetId) {
          const effDist = target.playerId === gdg.lockedTargetId ? 0 : dist;
          const ratio = Math.max(0, 1 - effDist / g.blastRadiusM);
          const dmg = Math.round(g.minDamage + (g.maxDamage - g.minDamage) * ratio);
          this._applyDamageToPlayer(room, owner, target, dmg, false, {
            sourceType: 'GADGET',
            gadgetId: gdg.gadgetId,
            gadgetInstanceId: gdg.instanceId,
            weaponOrGadgetId: gdg.gadgetId,
            distanceEstM: effDist
          });
          affectedPlayers.push(target.playerId);
        }
      }
    }

    this.broadcast(room, 'GADGET_EVENT_BROADCAST', {
      entity: {
        instanceId: gdg.instanceId,
        gadgetId: gdg.gadgetId,
        ownerId: gdg.ownerId,
        originM: gdg.originM,
        velocityMps: [0, 0, 0],
        targetPosM: gdg.targetPosM,
        fuseRemainingMs: 0
      },
      eventPhase: 'DETONATED',
      affectedPlayerIds: affectedPlayers,
      affectedEntityIds: affectedEntities
    });
  }

  onSupplyDropClaim(playerId, payload) {
    const room = this._getRoom(playerId);
    if (!room || room.phase !== 'ACTIVE') return;
    const p = room.players.get(playerId);
    if (!p || p.combatState === 'RESPAWNING' || p.combatState === 'ELIMINATED') return;
    const drop = room.drops.get(payload.dropId);
    if (!drop) return;
    const now = Date.now();

    if (payload.claimPhase === 'START') {
      room.pendingDropClaims.set(`${playerId}:${drop.dropId}`, now);
      return;
    }

    // Verify hold or proximity
    const startedAt = room.pendingDropClaims.get(`${playerId}:${drop.dropId}`);
    const minHoldMs = room.matchConfig.gameMode === 'SOLO_PVE' ? 500 : 800;
    const distOk =
      p.pose.local_pos_m && vec3Dist(p.pose.local_pos_m, drop.posM) <= 2.2;
    if (!distOk && (!startedAt || now - startedAt < minHoldMs)) {
      return;
    }

    room.drops.delete(drop.dropId);
    room.pendingDropClaims.delete(`${playerId}:${drop.dropId}`);

    let grantedAmmo = 0;
    let grantedHeat = p.heat_pct;
    let grantedHp = 0;
    let grantedShield = 0;
    let grantedExp = 0;
    let grantedTac = 0;
    let grantedBuff = null;

    if (drop.dropType === 'DROP_AMMO_COOLING') {
      p.ammo_charge = p.max_ammo_charge;
      p.heat_pct = 0;
      p.isOverheated = false;
      p.isReloading = false;
      if (p.combatState === 'OVERHEATED') p.combatState = 'ALIVE';
      grantedAmmo = p.max_ammo_charge;
      grantedHeat = 0;
      this._emitStatusEffect(room, p, 'COOLDOWN_BOOST', 1.0, now + 12000, 'supply_drop', 'APPLIED');
      grantedBuff = { statusType: 'COOLDOWN_BOOST', durationMs: 12000 };
    } else if (drop.dropType === 'DROP_SHIELD_REPAIR') {
      p.hp = p.maxHp;
      p.shield = p.maxShield;
      grantedHp = p.maxHp;
      grantedShield = p.maxShield;
      this._emitStatusEffect(room, p, 'SHIELD_OVERCHARGE', 1.0, now + 15000, 'supply_drop', 'APPLIED');
      grantedBuff = { statusType: 'SHIELD_OVERCHARGE', durationMs: 15000 };
    } else if (drop.dropType === 'DROP_ORDNANCE_PACK') {
      if (p.loadout.explosiveGadgetId && room.armoryRules.allowExplosives) {
        p.explosiveCharges = Math.min(2, p.explosiveCharges + 1);
        grantedExp = 1;
      }
      if (p.loadout.tacticalGadgetId && room.armoryRules.allowTacticalGadgets) {
        p.tacticalCharges = Math.min(2, p.tacticalCharges + 1);
        grantedTac = 1;
      }
    } else if (drop.dropType === 'DROP_OVERCHARGE') {
      if (room.armoryRules.rulePreset !== 'STOCK_ONLY') {
        this._emitStatusEffect(room, p, 'OVERCHARGE', 1.0, now + 10000, 'supply_drop', 'APPLIED');
        grantedBuff = { statusType: 'OVERCHARGE', durationMs: 10000 };
      }
    }

    p.score += 25;

    this.broadcast(room, 'SUPPLY_DROP_CLAIMED', {
      dropId: drop.dropId,
      dropType: drop.dropType,
      claimedByPlayerId: playerId,
      grantedAmmoCharge: grantedAmmo,
      grantedHeatPct: grantedHeat,
      grantedHp,
      grantedShield,
      grantedExplosiveCharges: grantedExp,
      grantedTacticalCharges: grantedTac,
      grantedBuff
    });
    this._broadcastLeaderboard(room);
    this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
  }

  _emitStatusEffect(room, player, effectType, intensity, expiresAtServerMs, sourceId, action) {
    player.activeEffects = player.activeEffects.filter((e) => e.effectType !== effectType);
    const effect = { effectType, intensity, expiresAtServerMs, sourceId };
    if (action !== 'EXPIRED') {
      player.activeEffects.push(effect);
    }
    this.broadcast(room, 'STATUS_EFFECT_EVENT', {
      targetPlayerId: player.playerId,
      effect,
      action,
      updatedCombatState: player.combatState,
      updatedHeatPct: Number(player.heat_pct.toFixed(1)),
      updatedAmmoCharge: player.ammo_charge
    });
  }

  _spawnSupplyDrop(room) {
    if (room.drops.size >= 2) return;
    const types = ['DROP_AMMO_COOLING', 'DROP_SHIELD_REPAIR', 'DROP_ORDNANCE_PACK', 'DROP_OVERCHARGE'];
    const dropType = types[Math.floor(Math.random() * types.length)];
    const bearingDeg = Math.round(Math.random() * 359);
    const bearingRad = (bearingDeg * Math.PI) / 180;
    const radiusM = room.matchConfig.gameMode === 'SOLO_PVE' ? 3.5 + Math.random() * 2.5 : 5.0;
    const drop = {
      dropId: randId('drp', 8),
      dropType,
      bearingDeg,
      ringRadiusM: radiusM,
      posM: [
        Number((Math.sin(bearingRad) * radiusM).toFixed(2)),
        0,
        Number((-Math.cos(bearingRad) * radiusM).toFixed(2))
      ],
      spawnedAtServerMs: Date.now(),
      expiresAtServerMs: Date.now() + 30000
    };
    room.drops.set(drop.dropId, drop);
    this.broadcast(room, 'SUPPLY_DROP_SPAWN', { drop });
  }

  _spawnWave(room, waveNumber) {
    room.pve.waveNumber = waveNumber;
    const isBoss = waveNumber % 5 === 0;
    const now = Date.now();
    room.pve.entities.clear();

    const addEnemy = (archetypeId, angleRad, distM, yM) => {
      const arch = ENEMY_ARCHETYPES[archetypeId];
      const scale = 1 + Math.floor((waveNumber - 1) / 2) * 0.15;
      const maxHp = Math.round(arch.baseHp * scale);
      const id = `${archetypeId}_${room.pve.nextEntitySeq++}`;
      const posM = [Math.sin(angleRad) * distM, yM, -Math.cos(angleRad) * distM];
      const ent = {
        entityId: id,
        archetypeId,
        hp: maxHp,
        maxHp,
        posM,
        facingYawRad: Math.atan2(-posM[0], -posM[2]),
        baseAngleRad: angleRad,
        baseDistM: distM,
        baseYM: yM,
        strafePhase: Math.random() * Math.PI * 2,
        evadeDir: Math.random() < 0.5 ? 1 : -1,
        evadeUntilMs: 0,
        telegraphedForShot: false,
        lockedTargetPos: null,
        nextActionMs: now + 1500 + Math.random() * 1400,
        stunnedUntilMs: 0,
        bossPhase: isBoss ? 'PHASE_1_SHIELD_NODES' : null,
        coreExposedUntilMs: 0,
        shieldGenerators:
          archetypeId === 'boss_dreadnought'
            ? [
                { subPartId: 'LEFT_SHIELD_GEN', hp: arch.generatorHp, maxHp: arch.generatorHp, active: true },
                { subPartId: 'RIGHT_SHIELD_GEN', hp: arch.generatorHp, maxHp: arch.generatorHp, active: true }
              ]
            : undefined
      };
      room.pve.entities.set(id, ent);
    };

    if (isBoss) {
      addEnemy('boss_dreadnought', 0, 8.0, 2.3);
      addEnemy('drone_scout', -0.55, 6.2, 1.8);
      addEnemy('drone_scout', 0.55, 6.2, 1.8);
    } else {
      const count = Math.min(7, 2 + waveNumber);
      for (let i = 0; i < count; i++) {
        const spread = ((i - (count - 1) / 2) / Math.max(1, count - 1)) * 1.9;
        let arch = 'drone_scout';
        if (waveNumber >= 2 && i % 3 === 1) arch = 'drone_shield';
        if (waveNumber >= 3 && i % 4 === 2) arch = 'drone_bomber';
        addEnemy(arch, spread, 5.2 + (i % 2) * 1.8, 1.45 + (i % 3) * 0.35);
      }
    }

    this.broadcast(room, 'PVE_WAVE_EVENT', {
      waveNumber,
      waveState: isBoss ? 'BOSS_WARNING' : 'WAVE_INCOMING',
      enemyCount: room.pve.entities.size,
      isBossWave: isBoss
    });
    this._broadcastPveSnapshot(room);
  }

  _broadcastPveSnapshot(room) {
    this.broadcast(room, 'PVE_ENTITY_SNAPSHOT', {
      waveNumber: room.pve.waveNumber,
      entities: [...room.pve.entities.values()].map((e) => ({
        entityId: e.entityId,
        archetypeId: e.archetypeId,
        hp: Math.round(e.hp),
        maxHp: e.maxHp,
        posM: e.posM,
        facingYawRad: e.facingYawRad,
        bossPhase: e.bossPhase,
        shieldGenerators: e.shieldGenerators
      }))
    });
  }

  _broadcastLeaderboard(room) {
    const sorted = this._buildSortedLeaderboard(room);
    this.broadcast(room, 'LEADERBOARD_DELTA', {
      entries: sorted,
      teamScores: { ...room.teamScores }
    });
  }

  _buildSortedLeaderboard(room) {
    const list = [...room.players.values()].sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.kills !== a.kills) return b.kills - a.kills;
      if (a.deaths !== b.deaths) return a.deaths - b.deaths;
      if (b.headshotKills !== a.headshotKills) return b.headshotKills - a.headshotKills;
      return a.firstReachedScoreTsMs - b.firstReachedScoreTsMs;
    });
    return list.map((p, idx) => ({
      rank: idx + 1,
      playerId: p.playerId,
      displayName: p.displayName,
      teamId: p.teamId,
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      score: p.score,
      damageDealt: Math.round(p.damageDealt),
      accuracyPct: p.shotsFired > 0 ? Number(Math.min(100, (p.shotsHit / p.shotsFired) * 100).toFixed(1)) : 0,
      maxStreak: p.maxStreak
    }));
  }

  _endMatch(room, endReason) {
    if (room.phase === 'POST_MATCH') return;
    const prev = room.phase;
    room.phase = 'POST_MATCH';
    const leaderboard = this._buildSortedLeaderboard(room);
    let winningTeamId = 'NONE';
    if (room.matchConfig.gameMode === 'TEAMS_PVP') {
      winningTeamId = room.teamScores.TEAM_ALPHA >= room.teamScores.TEAM_BRAVO ? 'TEAM_ALPHA' : 'TEAM_BRAVO';
    } else if (leaderboard[0]) {
      winningTeamId = leaderboard[0].teamId;
    }

    this.broadcast(room, 'MATCH_PHASE_CHANGED', {
      previousPhase: prev,
      newPhase: 'POST_MATCH',
      countdownSec: null,
      startedAtServerMs: room.startedAtServerMs,
      endsAtServerMs: Date.now()
    });

    this.broadcast(room, 'MATCH_END_SUMMARY', {
      endReason,
      leaderboard,
      top3Podium: {
        first: leaderboard[0] || null,
        second: leaderboard[1] || null,
        third: leaderboard[2] || null,
        winningTeamId,
        mvpPlayerId: leaderboard[0]?.playerId || null
      },
      teamScores: { ...room.teamScores },
      matchDurationActualSec: Math.max(1, Math.round((Date.now() - (room.startedAtServerMs || Date.now())) / 1000))
    });
  }

  tick(now = Date.now()) {
    for (const room of this.rooms.values()) {
      const dt = Math.min(0.2, Math.max(0.01, (now - room.lastTickMs) / 1000));
      room.lastTickMs = now;

      if (room.phase !== 'ACTIVE') continue;

      // Match timer expiry
      if (room.endsAtServerMs && now >= room.endsAtServerMs) {
        this._endMatch(room, 'TIME_EXPIRED');
        continue;
      }

      // 1. Player updates: cooling, reloads, status effects, respawns, bot AI
      for (const p of room.players.values()) {
        // Expire status effects
        for (const eff of [...p.activeEffects]) {
          if (eff.expiresAtServerMs <= now) {
            this._emitStatusEffect(room, p, eff.effectType, 0, now, eff.sourceId, 'EXPIRED');
          }
        }

        // Respawn check
        if (p.combatState === 'RESPAWNING' && now >= p.respawnAtMs) {
          p.combatState = 'ALIVE';
          p.hp = p.maxHp;
          p.shield = 0;
          p.heat_pct = 0;
          p.isOverheated = false;
          p.ammo_charge = p.max_ammo_charge;
          this._emitStatusEffect(
            room,
            p,
            'RESPAWN_INVULN',
            1.0,
            now + room.matchConfig.respawnInvulnMs,
            'server_auth',
            'APPLIED'
          );
          this.broadcastRoomSnapshot(room, 'PLAYER_CHANGE');
        }

        // Gadget cooldown recharge
        if (p.loadout.explosiveGadgetId && room.armoryRules.allowExplosives && p.explosiveCharges === 0 && now >= p.explosiveCooldownEndMs) {
          p.explosiveCharges = 1;
        }
        if (p.loadout.tacticalGadgetId && room.armoryRules.allowTacticalGadgets && p.tacticalCharges === 0 && now >= p.tacticalCooldownEndMs) {
          p.tacticalCharges = 1;
        }

        // Reload completion
        if (p.isReloading && now >= p.reloadEndMs) {
          p.isReloading = false;
          p.ammo_charge = p.max_ammo_charge;
        }

        // Thermal Cooling
        const hasBoost = p.activeEffects.some((e) => e.effectType === 'COOLDOWN_BOOST' && e.expiresAtServerMs > now);
        const coolDelay = p.computedStats.coolDelayMs || 350;
        if (p.heat_pct > 0 && (p.isOverheated || p.isReloading || now - p.lastHeatGainMs >= coolDelay)) {
          let mult = 1.0;
          if (hasBoost) mult *= 2.0;
          if (p.isReloading) mult *= 1.6;
          p.heat_pct = Math.max(0, p.heat_pct - p.computedStats.coolingRatePctPerSec * mult * dt);
          if (p.isOverheated && p.heat_pct <= (p.computedStats.overheatRecoveryPct || 30)) {
            p.isOverheated = false;
            p.combatState = 'ALIVE';
            this._emitStatusEffect(room, p, 'OVERHEATED', 0, now, p.playerId, 'EXPIRED');
          }
        }

        // Bot AI in PvP modes
        if (p.isBot && p.combatState === 'ALIVE' && p.botState) {
          this._tickBot(room, p, dt, now);
        }
      }

      // 2. Gadget fuse / detonation
      for (let i = room.gadgets.length - 1; i >= 0; i--) {
        const gdg = room.gadgets[i];
        if (now >= gdg.detonateAtMs) {
          room.gadgets.splice(i, 1);
          this._detonateGadget(room, gdg);
        }
      }

      // 3. Supply Drops
      if (now >= room.nextDropAtMs) {
        this._spawnSupplyDrop(room);
        room.nextDropAtMs = now + room.matchConfig.supplyDropIntervalSec * 1000;
      }
      for (const [dropId, drop] of room.drops.entries()) {
        if (now >= drop.expiresAtServerMs) room.drops.delete(dropId);
      }

      // 4. PvE Wave Director
      if (room.matchConfig.gameMode === 'SOLO_PVE') {
        if (room.pve.entities.size === 0 && room.pve.pendingWaveNumber && now >= room.pve.waveClearAtMs) {
          const nextW = room.pve.pendingWaveNumber;
          room.pve.pendingWaveNumber = 0;
          this._spawnWave(room, nextW);
        } else {
          this._tickPveEntities(room, dt, now);
        }
      }

      // 5. High-rate 20 Hz lightweight pose stream for butter-smooth 60 FPS character & drone interpolation
      this._broadcastPoseTick(room);

      // 6. Periodic sync snapshot (~2.5 Hz for HP/ammo/timers/inventory)
      if (now - room.lastSnapshotMs >= 400) {
        room.lastSnapshotMs = now;
        this.broadcastRoomSnapshot(room, 'PERIODIC_SYNC');
        if (room.matchConfig.gameMode === 'SOLO_PVE' && room.pve.entities.size > 0) {
          this._broadcastPveSnapshot(room);
        }
      }
    }
  }

  _broadcastPoseTick(room) {
    const players = [];
    for (const p of room.players.values()) {
      if (p.combatState !== 'ALIVE' || !p.pose?.local_pos_m) continue;
      players.push({
        playerId: p.playerId,
        posM: p.pose.local_pos_m,
        yawRad: p.pose.calibratedYawRad || 0,
        vx: p.botState ? Number((p.botState.vx || 0).toFixed(2)) : 0,
        vz: p.botState ? Number((p.botState.vz || 0).toFixed(2)) : 0,
        speedMps: p.botState ? Number((p.botState.currentSpeedMps || 0).toFixed(2)) : 0,
        stance: p.botState?.tacticalMode || 'COMBAT'
      });
    }
    const pve =
      room.matchConfig.gameMode === 'SOLO_PVE' && room.pve.entities.size > 0
        ? [...room.pve.entities.values()].map((e) => ({
            entityId: e.entityId,
            posM: e.posM,
            facingYawRad: e.facingYawRad || 0
          }))
        : undefined;
    if (players.length > 0 || pve) {
      this.broadcast(room, 'ENTITY_POSE_TICK', { players, pve });
    }
  }

  _tickBot(room, bot, dt, now) {
    const bs = bot.botState;
    const opponents = [...room.players.values()].filter(
      (o) =>
        o.playerId !== bot.playerId &&
        o.combatState === 'ALIVE' &&
        (room.matchConfig.gameMode !== 'TEAMS_PVP' || o.teamId !== bot.teamId)
    );
    if (opponents.length === 0) return;

    const target =
      (bs.aggroTargetId &&
        bs.aggroUntilMs > now &&
        opponents.find((o) => o.playerId === bs.aggroTargetId)) ||
      opponents.slice().sort((a, b) => vec3Dist(bs.posM, a.pose.local_pos_m || [0, 1.55, 0]) - vec3Dist(bs.posM, b.pose.local_pos_m || [0, 1.55, 0]))[0];

    const tPos = target.pose.local_pos_m || [0, 1.55, 0];
    const dx = tPos[0] - bs.posM[0];
    const dy = tPos[1] - bs.posM[1];
    const dz = tPos[2] - bs.posM[2];
    const distXZ = Math.max(0.05, Math.hypot(dx, dz));
    const dirX = dx / distXZ;
    const dirZ = dz / distXZ;
    const perpX = -dirZ;
    const perpZ = dirX;

    // Tactical Battle Royale State Machine
    if (bot.hp < bot.maxHp * 0.4 && bs.tacticalMode !== 'RETREAT_ZIGZAG') {
      bs.tacticalMode = 'RETREAT_ZIGZAG';
      bs.modeUntilMs = now + 2200;
    } else if (now >= (bs.modeUntilMs || 0)) {
      if (distXZ > 6.8) {
        bs.tacticalMode = 'FLANK_SPRINT';
        bs.modeUntilMs = now + 2000 + Math.random() * 900;
        bs.flankSign = Math.random() < 0.5 ? 1 : -1;
      } else {
        const roll = Math.random();
        if (roll < 0.48) {
          bs.tacticalMode = 'STRAFE_PEEK';
          bs.modeUntilMs = now + 2400 + Math.random() * 1400;
        } else if (roll < 0.78) {
          bs.tacticalMode = 'FLANK_SPRINT';
          bs.modeUntilMs = now + 1700 + Math.random() * 800;
          bs.flankSign = -bs.flankSign;
        } else {
          bs.tacticalMode = 'COVER_PEEK';
          bs.modeUntilMs = now + 2100 + Math.random() * 900;
          bs.coverIdx = Math.floor(Math.random() * 3);
        }
      }
    }

    if (now >= (bs.nextStrafeFlipMs || 0)) {
      bs.strafeDir *= -1;
      bs.nextStrafeFlipMs = now + 1150 + Math.random() * 1100;
    }

    // Desired tactical velocity (Battle Royale sprint / combat strafe / cover peek / zigzag retreat)
    let desiredVx = 0;
    let desiredVz = 0;
    if (bs.tacticalMode === 'FLANK_SPRINT') {
      const flankSpeed = 4.05;
      const forwardBias = distXZ > 4.6 ? 0.65 : 0.15;
      const rawX = dirX * forwardBias + perpX * bs.flankSign * 0.85;
      const rawZ = dirZ * forwardBias + perpZ * bs.flankSign * 0.85;
      const len = Math.max(0.01, Math.hypot(rawX, rawZ));
      desiredVx = (rawX / len) * flankSpeed;
      desiredVz = (rawZ / len) * flankSpeed;
    } else if (bs.tacticalMode === 'COVER_PEEK') {
      const covers = [
        [-3.5, -4.5],
        [3.5, -4.5],
        [0, -7.2]
      ];
      const cov = covers[bs.coverIdx % covers.length];
      const offsetBehindX = cov[0] - dirX * 1.35 + perpX * bs.strafeDir * 0.55;
      const offsetBehindZ = cov[1] - dirZ * 1.35 + perpZ * bs.strafeDir * 0.55;
      const cx = offsetBehindX - bs.posM[0];
      const cz = offsetBehindZ - bs.posM[2];
      const cDist = Math.hypot(cx, cz);
      if (cDist > 0.45) {
        desiredVx = (cx / cDist) * 3.7;
        desiredVz = (cz / cDist) * 3.7;
      } else {
        // Peek side-to-side around crate
        desiredVx = perpX * bs.strafeDir * 2.1;
        desiredVz = perpZ * bs.strafeDir * 2.1;
      }
    } else if (bs.tacticalMode === 'RETREAT_ZIGZAG') {
      const retX = -dirX * 0.72 + perpX * bs.strafeDir * 0.68;
      const retZ = -dirZ * 0.72 + perpZ * bs.strafeDir * 0.68;
      const len = Math.max(0.01, Math.hypot(retX, retZ));
      desiredVx = (retX / len) * 3.45;
      desiredVz = (retZ / len) * 3.45;
    } else {
      // STRAFE_PEEK: combat A/D weave maintaining 3.8..6.2m range
      const radialPush = distXZ < 3.6 ? -1.1 : distXZ > 6.4 ? 1.3 : 0;
      const rawX = perpX * bs.strafeDir * 2.35 + dirX * radialPush;
      const rawZ = perpZ * bs.strafeDir * 2.35 + dirZ * radialPush;
      desiredVx = rawX;
      desiredVz = rawZ;
    }

    // Smooth inertia acceleration / deceleration (no sudden velocity snaps)
    const accelAlpha = 1 - Math.exp(-8.5 * dt);
    bs.vx = (bs.vx || 0) + (desiredVx - (bs.vx || 0)) * accelAlpha;
    bs.vz = (bs.vz || 0) + (desiredVz - (bs.vz || 0)) * accelAlpha;

    let nx = bs.posM[0] + bs.vx * dt;
    let nz = bs.posM[2] + bs.vz * dt;

    // Gentle separation from crates so soldiers don't walk inside crates
    const crateObstacles = [
      [-3.5, -4.5],
      [3.5, -4.5],
      [0, -7.2]
    ];
    for (const [ox, oz] of crateObstacles) {
      const cdx = nx - ox;
      const cdz = nz - oz;
      const cd = Math.hypot(cdx, cdz);
      if (cd < 1.15 && cd > 0.001) {
        nx = ox + (cdx / cd) * 1.15;
        nz = oz + (cdz / cd) * 1.15;
      }
    }

    // Arena boundary clamp
    nx = Math.max(-9.0, Math.min(9.0, nx));
    nz = Math.max(-9.0, Math.min(9.0, nz));

    bs.posM = [Number(nx.toFixed(3)), 1.55, Number(nz.toFixed(3))];
    bs.currentSpeedMps = Math.hypot(bs.vx, bs.vz);
    bot.pose.local_pos_m = bs.posM;

    // Realistic smooth heading turn: face movement while sprinting, face enemy while aiming/strafing
    const combatAimYaw = Math.atan2(-dx, -dz);
    const isSprintingAway = bs.tacticalMode === 'FLANK_SPRINT' && bs.currentSpeedMps > 3.1 && now < bs.nextFireMs - 340;
    const desiredYaw = isSprintingAway ? Math.atan2(-bs.vx, -bs.vz) : combatAimYaw;
    let yawDiff = desiredYaw - (bot.pose.calibratedYawRad || 0);
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    bot.pose.calibratedYawRad = (bot.pose.calibratedYawRad || 0) + yawDiff * Math.min(1, 10 * dt);

    if (!bs.telegraphedForShot && now >= bs.nextFireMs - 280) {
      bs.telegraphedForShot = true;
      this.broadcast(room, 'PVE_ENTITY_ACTION', {
        entityId: bot.playerId,
        archetypeId: 'bot_soldier',
        actionType: 'TELEGRAPH_LASER',
        originM: [bs.posM[0], 1.38, bs.posM[2]],
        targetPlayerId: target.playerId,
        damageOnHit: 0
      });
    }

    if (now >= bs.nextFireMs) {
      bs.telegraphedForShot = false;
      bs.nextFireMs = now + 950 + Math.random() * 850;
      const aimDir = normalizeVec3([dx, dy, dz]);
      this.broadcast(room, 'WEAPON_FIRE_VFX_BROADCAST', {
        shooterId: bot.playerId,
        shotSeq: (bs.shotSeq = (bs.shotSeq || 0) + 1),
        weaponId: bot.loadout.primaryWeaponId,
        isAds: true,
        muzzleOriginM: [bs.posM[0], 1.38, bs.posM[2]],
        aimDirection: aimDir,
        ammo_charge: bot.ammo_charge,
        heat_pct: 20,
        isOverheated: false
      });

      // 42% chance to land hit (balanced fun bot accuracy)
      const invuln = target.activeEffects.some((e) => e.effectType === 'RESPAWN_INVULN' && e.expiresAtServerMs > now);
      if (!invuln && Math.random() < 0.42) {
        const dmg = Math.round(bot.computedStats.damagePerPellet * 0.75);
        this._applyDamageToPlayer(room, bot, target, dmg, false, {
          sourceType: 'WEAPON',
          weaponOrGadgetId: bot.loadout.primaryWeaponId,
          distanceEstM: vec3Dist(bs.posM, tPos),
          anchorNorm: [0.5, 0.5]
        });
      }
    }
  }

  _tickPveEntities(room, dt, now) {
    const player = [...room.players.values()][0];
    if (!player) return;
    const pPos = player.pose.local_pos_m || [0, 1.55, 0];
    const pYaw = player.pose.calibratedYawRad || 0;
    const pLook = [-Math.sin(pYaw), 0, -Math.cos(pYaw)];

    for (const ent of [...room.pve.entities.values()]) {
      if (ent.stunnedUntilMs > now) continue;

      // Check if player's real-world camera aim is locked onto this drone -> reactive evasion!
      const toDroneXZ = normalizeVec3([ent.posM[0] - pPos[0], 0, ent.posM[2] - pPos[2]]);
      const aimDot = pLook[0] * toDroneXZ[0] + pLook[2] * toDroneXZ[2];
      const beingAimedAt = aimDot > 0.94;
      const evading = ent.evadeUntilMs > now || beingAimedAt;
      const speedMult = evading ? 1.85 : 1.0;

      if (ent.archetypeId === 'drone_scout') {
        ent.strafePhase += dt * 1.45 * speedMult * (ent.evadeDir || 1);
        const ang = ent.baseAngleRad + Math.sin(ent.strafePhase) * 0.58;
        ent.posM = [
          Number((pPos[0] + Math.sin(ang) * ent.baseDistM).toFixed(2)),
          Number((ent.baseYM + Math.sin(ent.strafePhase * 2) * 0.30).toFixed(2)),
          Number((pPos[2] - Math.cos(ang) * ent.baseDistM).toFixed(2))
        ];
      } else if (ent.archetypeId === 'drone_shield') {
        ent.strafePhase += dt * 0.65 * speedMult;
        ent.baseDistM = Math.max(2.6, ent.baseDistM - dt * 0.25);
        const ang = ent.baseAngleRad + Math.sin(ent.strafePhase) * 0.28;
        ent.posM = [
          Number((pPos[0] + Math.sin(ang) * ent.baseDistM).toFixed(2)),
          ent.baseYM,
          Number((pPos[2] - Math.cos(ang) * ent.baseDistM).toFixed(2))
        ];
      } else if (ent.archetypeId === 'drone_bomber') {
        const dx = pPos[0] - ent.posM[0];
        const dy = pPos[1] - ent.posM[1];
        const dz = pPos[2] - ent.posM[2];
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const speed = 2.15;
        ent.posM = [
          Number((ent.posM[0] + (dx / d) * speed * dt).toFixed(2)),
          Number((ent.posM[1] + (dy / d) * speed * dt).toFixed(2)),
          Number((ent.posM[2] + (dz / d) * speed * dt).toFixed(2))
        ];
        if (d <= 1.55) {
          room.pve.entities.delete(ent.entityId);
          this.broadcast(room, 'PVE_ENTITY_ACTION', {
            entityId: ent.entityId,
            archetypeId: ent.archetypeId,
            actionType: 'BOMBER_CHARGE',
            originM: ent.posM,
            targetPlayerId: player.playerId,
            damageOnHit: 45
          });
          if (player.combatState === 'ALIVE') {
            this._applyDamageToPlayer(room, null, player, 45, false, {
              sourceType: 'WEAPON',
              weaponOrGadgetId: 'drone_bomber'
            });
          }
          continue;
        }
      } else if (ent.archetypeId === 'boss_dreadnought') {
        ent.strafePhase += dt * 0.65;
        ent.posM = [
          Number((pPos[0] + Math.sin(ent.strafePhase) * 2.8).toFixed(2)),
          Number((2.25 + Math.cos(ent.strafePhase * 1.5) * 0.3).toFixed(2)),
          Number((pPos[2] - 7.5 + Math.sin(ent.strafePhase * 0.7) * 0.9).toFixed(2))
        ];

        if (ent.hp <= ent.maxHp * 0.40) {
          ent.bossPhase = 'PHASE_3_OVERDRIVE_BARRAGE';
        } else if (ent.bossPhase === 'PHASE_2_CORE_EXPOSED' && now >= ent.coreExposedUntilMs) {
          ent.bossPhase = 'PHASE_1_SHIELD_NODES';
          const gen = ent.shieldGenerators?.find((g) => !g.active);
          if (gen) {
            gen.active = true;
            gen.hp = gen.maxHp;
          }
        }
      }

      // Face player
      ent.facingYawRad = Math.atan2(pPos[0] - ent.posM[0], pPos[2] - ent.posM[2]);

      // Telegraph red aim laser 320ms before firing bolt
      if (!ent.telegraphedForShot && now >= ent.nextActionMs - 320 && player.combatState === 'ALIVE') {
        ent.telegraphedForShot = true;
        ent.lockedTargetPos = [...pPos];
        this.broadcast(room, 'PVE_ENTITY_ACTION', {
          entityId: ent.entityId,
          archetypeId: ent.archetypeId,
          actionType: 'TELEGRAPH_LASER',
          originM: ent.posM,
          targetPlayerId: player.playerId,
          damageOnHit: 0
        });
      }

      // Fire cross-fire plasma bolt
      if (now >= ent.nextActionMs && player.combatState === 'ALIVE') {
        const arch = ENEMY_ARCHETYPES[ent.archetypeId];
        ent.telegraphedForShot = false;
        ent.nextActionMs = now + (ent.bossPhase === 'PHASE_3_OVERDRIVE_BARRAGE' ? 1150 : arch.fireIntervalMs);
        const invuln = player.activeEffects.some((e) => e.effectType === 'RESPAWN_INVULN' && e.expiresAtServerMs > now);

        this.broadcast(room, 'PVE_ENTITY_ACTION', {
          entityId: ent.entityId,
          archetypeId: ent.archetypeId,
          actionType: ent.archetypeId === 'boss_dreadnought' ? 'BOSS_BARRAGE' : 'FIRE_BOLT',
          originM: ent.posM,
          targetPlayerId: player.playerId,
          damageOnHit: arch.damage
        });

        // Dodgeable cross-fire: if player stepped >0.45m since laser lock, miss chance rises!
        const dodged = ent.lockedTargetPos ? vec3Dist(pPos, ent.lockedTargetPos) > 0.45 : false;
        const hitProb = dodged ? 0.15 : 0.52;
        if (!invuln && Math.random() < hitProb) {
          this._applyDamageToPlayer(room, null, player, arch.damage, false, {
            sourceType: 'WEAPON',
            weaponOrGadgetId: ent.archetypeId
          });
        }
      }
    }
  }

  _getRoom(playerId) {
    const code = this.playerToRoom.get(playerId);
    return code ? this.rooms.get(code) : null;
  }
}
