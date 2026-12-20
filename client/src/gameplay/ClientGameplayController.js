import { WEAPON_CATALOG, computeWeaponStats, createDefaultLoadout } from '../shared/catalog.js';
import { PersonTracker } from '../cv/PersonTracker.js';

export class ClientGameplayController {
  constructor({ ar, render, net, sound, hud }) {
    this.ar = ar;
    this.render = render;
    this.net = net;
    this.sound = sound;
    this.hud = hud;

    this.roomState = null;
    this.selfId = net.playerId;
    this.loadout = createDefaultLoadout();
    this.computedStats = computeWeaponStats(this.loadout);

    this.pveEntities = [];
    this.activeDrops = [];
    this.leaderboard = [];
    this.cvDetections = [];
    this.personTracker = new PersonTracker();

    // Local predicted combat state
    this.isFiring = false;
    this.isAds = false;
    this.shotSeq = 1;
    this.deploySeq = 1;
    this.lastFireMs = 0;
    this.ammoCharge = this.computedStats.maxAmmoCharge;
    this.heatPct = 0;
    this.isOverheated = false;
    this.isReloading = false;
    this.reloadEndMs = 0;
    this.flashedUntilMs = 0;
    this.flashIntensity = 0;

    // Supply Drop claim channel
    this.claimingDropId = null;
    this.claimStartMs = 0;

    // Telemetry & CV loop cadence
    this.lastPoseSentMs = 0;
    this.lastCvSampleMs = 0;
    this.cvWorkerBusy = false;
    this.cvWorker = null;
    this.killStreak = 0;
    this.lastCalibratedYawRad = 0;

    this.render.onFootstep = () => {
      if (this.roomState?.phase === 'ACTIVE') {
        this.sound.playFootstep();
      }
    };

    this._initVisionWorker();
    this._bindNetworkEvents();
  }

  _initVisionWorker() {
    try {
      this.cvWorker = new Worker(new URL('../cv/VisionWorker.js', import.meta.url), { type: 'module' });
      this.cvWorker.onmessage = (ev) => {
        this.cvWorkerBusy = false;
        this.cvDetections = ev.data?.detections || [];
      };
      this.cvWorker.onerror = () => {
        this.cvWorkerBusy = false;
      };
    } catch {
      this.cvWorker = null;
    }
  }

  _bindNetworkEvents() {
    this.net.onMessage((env) => {
      const { type, payload } = env;
      if (!payload) return;

      if (type === 'WELCOME_HANDSHAKE') {
        this.selfId = payload.playerId || this.net.playerId;
      }

      if (type === 'ROOM_CREATE_RES' || type === 'ROOM_JOIN_RES') {
        this.roomState = payload.roomState;
        this.selfId = payload.selfPlayerId;
        this.computedStats = payload.computedStats;
        this.ammoCharge = this.computedStats.maxAmmoCharge;
        this.render.setViewmodelLoadout(this.getSelfPlayer()?.loadout || this.loadout);
        this.hud.onRoomUpdated(this.roomState, this.selfId);
      }

      if (type === 'ROOM_STATE_SNAPSHOT') {
        this.roomState = payload.roomState;
        const me = this.getSelfPlayer();
        if (me) {
          this.loadout = me.loadout;
          this.computedStats = computeWeaponStats(me.loadout);
          // Reconcile server authoritative state
          this.ammoCharge = me.ammo_charge;
          this.heatPct = me.heat_pct;
          this.isOverheated = me.isOverheated;
          this.isReloading = me.isReloading;
        }
        this.hud.onRoomUpdated(this.roomState, this.selfId);
      }

      if (type === 'LOADOUT_UPDATE_ACK') {
        this.loadout = payload.acceptedLoadout;
        this.computedStats = payload.computedStats;
        this.ammoCharge = this.computedStats.maxAmmoCharge;
        this.render.setViewmodelLoadout(this.loadout);
        this.hud.onLoadoutAck(payload);
      }

      if (type === 'ARMORY_RULES_UPDATED') {
        const myLoadout = payload.updatedPlayerLoadouts?.[this.selfId];
        if (myLoadout) {
          this.loadout = myLoadout;
          this.computedStats = computeWeaponStats(myLoadout);
          this.render.setViewmodelLoadout(myLoadout);
        }
        this.hud.showToast(
          payload.clampedPlayerIds?.includes(this.selfId)
            ? `Host Armory Rule (${payload.armoryRules.rulePreset}) clamped your loadout`
            : `Armory Rules set to ${payload.armoryRules.rulePreset}`
        );
      }

      if (type === 'MATCH_PHASE_CHANGED') {
        if (this.roomState) {
          this.roomState.phase = payload.newPhase;
          this.roomState.startedAtServerMs = payload.startedAtServerMs;
          this.roomState.endsAtServerMs = payload.endsAtServerMs;
        }
        if (payload.newPhase === 'ACTIVE') {
          this.heatPct = 0;
          this.isOverheated = false;
          this.isReloading = false;
          this.killStreak = 0;
          this.ammoCharge = this.computedStats.maxAmmoCharge;
          this.pveEntities = [];
          this.activeDrops = [];
          this.render.setViewmodelLoadout(this.loadout);
          this.sound.startMusic('COMBAT');
        } else {
          this.sound.startMusic('MENU');
        }
        this.hud.onPhaseChanged(payload);
      }

      if (type === 'PVE_WAVE_EVENT') {
        if (payload.waveState !== 'WAVE_CLEARED') {
          this.sound.playWaveHorn(!!payload.isBossWave);
          this.sound.startMusic(payload.isBossWave ? 'BOSS' : 'COMBAT');
        }
        this.hud.showBanner(
          payload.isBossWave
            ? `WARNING: DREADNOUGHT BOSS — WAVE ${payload.waveNumber}`
            : payload.waveState === 'WAVE_CLEARED'
              ? `WAVE ${payload.waveNumber} CLEARED (+250 PTS)`
              : `WAVE ${payload.waveNumber} INCOMING — ${payload.enemyCount} HOSTILES`,
          payload.isBossWave ? 'boss' : 'wave'
        );
      }

      if (type === 'PVE_ENTITY_SNAPSHOT') {
        this.pveEntities = payload.entities || [];
        this.render.syncPveEntities(this.pveEntities);
      }

      if (type === 'ENTITY_POSE_TICK') {
        if (this.roomState?.players && payload.players) {
          for (const tp of payload.players) {
            const p = this.roomState.players.find((x) => x.playerId === tp.playerId);
            if (p && p.pose && tp.posM) {
              p.pose.local_pos_m = tp.posM;
              p.pose.calibratedYawRad = tp.yawRad ?? p.pose.calibratedYawRad;
            }
          }
        }
        if (payload.pve && this.pveEntities.length > 0) {
          for (const te of payload.pve) {
            const ent = this.pveEntities.find((x) => x.entityId === te.entityId);
            if (ent && te.posM) {
              ent.posM = te.posM;
              ent.facingYawRad = te.facingYawRad ?? ent.facingYawRad;
            }
          }
        }
        this.render.updateRemoteTargets(payload.players, this.selfId, this.ar.hasLiveCamera);
        if (payload.pve) {
          this.render.updatePveTargets(payload.pve);
        }
      }

      if (type === 'PVE_ENTITY_ACTION') {
        const botMuzzle = this.render.getBotMuzzlePos(payload.entityId);
        const origin = botMuzzle || payload.originM || [0, 1.5, -5];
        const targetPos = [this.ar.position.x, this.ar.position.y - 0.12, this.ar.position.z];
        if (payload.actionType === 'TELEGRAPH_LASER') {
          this.render.spawnTelegraphLaser(origin, targetPos, '#FF2A00');
        } else {
          this.render.spawnEnemyBolt(origin, targetPos, payload.archetypeId === 'boss_dreadnought' ? '#A855F7' : '#FF3D00');
        }
      }

      if (type === 'WEAPON_FIRE_VFX_BROADCAST') {
        if (payload.shooterId === this.selfId) {
          this.ammoCharge = payload.ammo_charge;
          this.heatPct = payload.heat_pct;
          if (payload.isOverheated && !this.isOverheated) {
            this.sound.playOverheat();
          }
          this.isOverheated = payload.isOverheated;
        } else {
          const shooter = this.roomState?.players?.find((p) => p.playerId === payload.shooterId);
          const color = shooter?.markerColorHex || '#FF3D00';
          const muzzle = this.render.getBotMuzzlePos(payload.shooterId) || payload.muzzleOriginM || [0, 1.38, -5];
          const aim = payload.aimDirection || [0, 0, 1];
          const targetPt = [muzzle[0] + aim[0] * 14, muzzle[1] + aim[1] * 14, muzzle[2] + aim[2] * 14];
          this.render.triggerBotFireRecoil(payload.shooterId);
          this.render.spawnEnemyBolt(muzzle, targetPt, color);
          this.render.spawnLaserTracer(muzzle, aim, color, 20);
        }
      }

      if (type === 'HIT_CONFIRMED_EVENT') {
        if (payload.attackerId === this.selfId) {
          this.sound.playHit(payload.outcome);
          this.hud.showHitMarker(payload.outcome);
          if (payload.damageApplied > 0) {
            this.render.triggerHitFlinch(payload.targetId);
            let norm = payload.floatingNumberAnchorNorm || [0.5, 0.45];
            const pve = this.pveEntities.find((e) => e.entityId === payload.targetId);
            if (pve) {
              const proj = this.render.projectWorldToNorm(pve.posM);
              if (proj.inFront) norm = [proj.x, proj.y];
            }
            this.hud.spawnFloatingDamage(payload.damageApplied, payload.isCrit, payload.outcome, norm);
          }
        } else if (payload.targetId === this.selfId && payload.damageApplied > 0) {
          this.hud.flashDamageVignette();
          const attackerP = this.roomState?.players?.find((p) => p.playerId === payload.attackerId);
          const attackerE = this.pveEntities.find((e) => e.entityId === payload.attackerId);
          const attackerPos = attackerP?.pose?.local_pos_m || attackerE?.posM;
          if (attackerPos) {
            this.hud.showDirectionalDamage(attackerPos, this.ar.position, this.lastCalibratedYawRad);
          }
        }
      }

      if (type === 'TAG_CARD_EVENT') {
        this.hud.showTagCard(payload.tagCard);
        if (payload.tagCard?.attackerId === this.selfId) {
          this.killStreak += 1;
          this.hud.awardLBucks(payload.tagCard.isHeadshot ? 15 : 10, 1);
          if (this.killStreak >= 2) {
            this.sound.playStreak(this.killStreak);
            const titles = { 2: 'DOUBLE TAG!', 3: 'TRIPLE TAG!', 4: 'MEGA STREAK!', 5: 'UNSTOPPABLE!' };
            const label = titles[Math.min(5, this.killStreak)] || `${this.killStreak}× RAMPAGE!`;
            this.hud.showStreakBanner(label, this.killStreak);
          }
        } else if (payload.tagCard?.victimId === this.selfId) {
          this.killStreak = 0;
        }
      }

      if (type === 'GADGET_EVENT_BROADCAST') {
        this.render.spawnGadgetVisual(payload.entity, payload.eventPhase);
        if (payload.eventPhase === 'DETONATED' && payload.entity.gadgetId !== 'cooldown_device') {
          this.sound.playExplosion();
        }
      }

      if (type === 'STATUS_EFFECT_EVENT') {
        if (payload.targetPlayerId === this.selfId) {
          if (payload.effect.effectType === 'FLASHED' && payload.action === 'APPLIED') {
            const dur = Math.max(0, payload.effect.expiresAtServerMs - Date.now());
            this.flashedUntilMs = Date.now() + dur;
            this.flashIntensity = payload.effect.intensity;
            this.isAds = false;
            this.sound.setFlashedMuffle(dur);
            this.hud.triggerFlashBang(payload.effect.intensity, dur);
          }
          if (payload.effect.effectType === 'OVERHEATED' && payload.action === 'EXPIRED') {
            this.isOverheated = false;
          }
          if (payload.effect.effectType === 'COOLDOWN_BOOST' && payload.action === 'APPLIED') {
            this.heatPct = 0;
            this.isOverheated = false;
          }
        }
      }

      if (type === 'SUPPLY_DROP_SPAWN') {
        this.activeDrops.push(payload.drop);
        this.render.syncSupplyDrops(this.activeDrops);
        this.hud.showToast(`Supply Drop incoming: ${payload.drop.dropType.replace('DROP_', '')}`);
      }

      if (type === 'SUPPLY_DROP_CLAIMED') {
        this.activeDrops = this.activeDrops.filter((d) => d.dropId !== payload.dropId);
        this.render.syncSupplyDrops(this.activeDrops);
        if (this.claimingDropId === payload.dropId) {
          this.claimingDropId = null;
          this.hud.setDropClaimProgress(0, null);
        }
        if (payload.claimedByPlayerId === this.selfId) {
          this.sound.playDropClaim();
          this.hud.showToast(`Supply Claimed: ${payload.dropType.replace('DROP_', '')}`);
        }
      }

      if (type === 'LEADERBOARD_DELTA') {
        this.leaderboard = payload.entries || [];
        this.hud.updateLeaderboard(this.leaderboard, payload.teamScores);
      }

      if (type === 'MATCH_END_SUMMARY') {
        this.isFiring = false;
        this.isAds = false;
        this.ar.exitPointerLock();
        this.sound.startMusic('MENU');
        const myEntry = (payload.leaderboard || []).find((e) => e.playerId === this.selfId);
        const matchReward = myEntry ? Math.max(40, myEntry.rank === 1 ? 150 : 75) : 50;
        this.hud.awardLBucks(matchReward, 0, 1);
        this.hud.showPodium(payload, matchReward);
      }

      if (type === 'COMMAND_ERROR') {
        this.hud.showToast(payload.message, 'error');
      }
    });
  }

  getSelfPlayer() {
    return this.roomState?.players?.find((p) => p.playerId === this.selfId) || null;
  }

  setFiring(down) {
    this.isFiring = down;
    if (down) {
      this.sound.ensureContext();
      this.tryFireOnce();
    }
  }

  setAds(active) {
    if (Date.now() < this.flashedUntilMs) {
      this.isAds = false;
      return;
    }
    this.isAds = active;
  }

  triggerReloadOrVent() {
    if (this.isOverheated || this.isReloading) return;
    this.isReloading = true;
    this.reloadEndMs = Date.now() + this.computedStats.reloadDurationMs;
    this.sound.playReload();
    this.net.send('WEAPON_FIRE_REQ', {
      shotSeq: this.shotSeq++,
      weaponId: this.loadout.primaryWeaponId,
      isAds: this.isAds,
      action: 'RELOAD_START',
      muzzleOriginM: this.render.getMuzzleWorldPos(),
      aimDirection: this.render.getAimDirection(),
      clientAmmoCharge: this.ammoCharge,
      clientHeatPct: this.heatPct
    });
  }

  deployGadget(slotType) {
    const me = this.getSelfPlayer();
    if (!me || me.combatState === 'RESPAWNING') return;
    const gadgetId = slotType === 'EXPLOSIVE' ? this.loadout.explosiveGadgetId : this.loadout.tacticalGadgetId;
    if (!gadgetId) return;

    const dir = this.render.getAimDirection();
    const bearingDeg = (((Math.atan2(dir[0], -dir[2]) * 180) / Math.PI) + 360) % 360;
    const pitchRad = Math.asin(Math.max(-1, Math.min(1, dir[1])));

    // Optional target lock for micro_rocket
    let lockedTargetId = null;
    let lockedTargetKind = null;
    let estRange = 8.0;
    const hits = this.render.raycastTargets(1.5, 1, 30);
    if (hits.length > 0) {
      const ud = hits[0].object.userData;
      estRange = Math.max(2, hits[0].distance);
      if (ud.entityId) {
        lockedTargetId = ud.entityId;
        lockedTargetKind = 'PVE_ENTITY';
      } else if (ud.playerId) {
        lockedTargetId = ud.playerId;
        lockedTargetKind = 'PVP_PLAYER';
      }
    }

    this.net.send('GADGET_DEPLOY_REQ', {
      gadgetId,
      clientDeploySeq: this.deploySeq++,
      originM: [this.ar.position.x, this.ar.position.y - 0.1, this.ar.position.z],
      launchBearingDeg: Number(bearingDeg.toFixed(1)),
      launchPitchRad: Number(pitchRad.toFixed(3)),
      estimatedTargetRangeM: Number(estRange.toFixed(1)),
      lockedTargetId,
      lockedTargetKind
    });
  }

  tryFireOnce() {
    if (!this.roomState || this.roomState.phase !== 'ACTIVE') return;
    const me = this.getSelfPlayer();
    if (me && (me.combatState === 'RESPAWNING' || me.combatState === 'ELIMINATED')) return;
    if (this.isOverheated) return;

    const now = Date.now();
    if (now - this.lastFireMs < this.computedStats.fireIntervalMs) return;

    if (this.ammoCharge < this.computedStats.ammoCostPerShot) {
      this.triggerReloadOrVent();
      return;
    }

    this.lastFireMs = now;
    if (this.isReloading) this.isReloading = false;
    this.ammoCharge = Math.max(0, this.ammoCharge - this.computedStats.ammoCostPerShot);
    this.heatPct = Math.min(100, this.heatPct + this.computedStats.effectiveHeatPerShotPct);
    if (this.heatPct >= 100) {
      this.heatPct = 100;
      this.isOverheated = true;
      this.sound.playOverheat();
    }

    const weaponId = this.loadout.primaryWeaponId;
    const weaponDef = WEAPON_CATALOG[weaponId];
    const muzzle = this.render.getMuzzleWorldPos();
    const aimDir = this.render.getAimDirection();

    this.sound.playBlaster(weaponId);
    this.render.injectFireFeedback(weaponId);
    this.render.spawnLaserTracer(muzzle, aimDir, weaponDef?.accentColor || '#00E5FF', this.computedStats.effectiveRangeM);

    const currentShotSeq = this.shotSeq++;
    this.net.send('WEAPON_FIRE_REQ', {
      shotSeq: currentShotSeq,
      weaponId,
      isAds: this.isAds,
      action: 'FIRE',
      muzzleOriginM: muzzle,
      aimDirection: aimDir,
      clientAmmoCharge: this.ammoCharge,
      clientHeatPct: Number(this.heatPct.toFixed(1))
    });

    // Hit Detection: 1) Real-Human Camera Detections (PvP), 2) 3D Mesh Raycast (PvE Drones / Desktop Bots)
    const spread = this.isAds ? this.computedStats.adsSpreadDeg : this.computedStats.hipSpreadDeg;
    const isPvp = this.roomState.matchConfig.gameMode !== 'SOLO_PVE';

    // Check Real-Human Camera Targets first when live camera is active in PvP
    let hitHandled = false;
    if (isPvp && this.ar.hasLiveCamera && this.cvDetections.length > 0) {
      const pad = 0.03 + spread * 0.006;
      for (const det of this.cvDetections) {
        const b = det.bboxNorm;
        if (0.5 >= b.x - pad && 0.5 <= b.x + b.w + pad && 0.5 >= b.y - pad && 0.5 <= b.y + b.h + pad) {
          const relY = (0.5 - b.y) / Math.max(0.05, b.h);
          const hitZone = relY < 0.22 ? 'HEAD' : relY < 0.65 ? 'TORSO' : 'LIMB';
          const opponent = (this.roomState.players || []).find(
            (p) =>
              p.playerId !== this.selfId &&
              p.combatState !== 'ELIMINATED' &&
              (this.roomState.matchConfig.gameMode !== 'TEAMS_PVP' || p.teamId !== me?.teamId)
          );
          if (opponent) {
            this.render.spawnImpactSparks(
              [
                muzzle[0] + aimDir[0] * det.pinholeRangeM,
                muzzle[1] + aimDir[1] * det.pinholeRangeM,
                muzzle[2] + aimDir[2] * det.pinholeRangeM
              ],
              weaponDef?.accentColor || '#00E5FF'
            );
            this.net.send('HIT_CLAIM_REQ', {
              target_kind: 'PVP_PLAYER',
              shotSeq: currentShotSeq,
              weaponId,
              claimedTargetPlayerId: opponent.playerId,
              bboxNorm: b,
              hitZone,
              markerColorConfidence: det.confidence ?? 0.9,
              detectedMarkerRgb: null,
              pinholeRangeM: det.pinholeRangeM,
              aimOriginLocalM: null,
              aimDirectionWorld: aimDir,
              cvFrameTsMs: now
            });
            hitHandled = true;
            break;
          }
        }
      }
    }

    const hits = hitHandled
      ? []
      : this.render.raycastTargets(spread, this.computedStats.pelletsPerShot, this.computedStats.effectiveRangeM);

    if (hits.length > 0) {
      const first = hits[0];
      const ud = first.object.userData;
      this.render.spawnImpactSparks([first.point.x, first.point.y, first.point.z], weaponDef?.accentColor || '#00E5FF');

      if (ud.targetKind === 'PVE_ENTITY') {
        const pelletHitsByZone = {};
        if (this.computedStats.pelletsPerShot > 1) {
          for (const h of hits) {
            const z = h.object.userData.hitboxZone || 'HULL';
            pelletHitsByZone[z] = (pelletHitsByZone[z] || 0) + 1;
          }
        }
        this.net.send('HIT_CLAIM_REQ', {
          target_kind: 'PVE_ENTITY',
          shotSeq: currentShotSeq,
          sourceType: 'WEAPON',
          weaponId,
          entityId: ud.entityId,
          subPartId: ud.subPartId || 'MAIN',
          hitboxZone: ud.hitboxZone || 'HULL',
          impactPointM: [first.point.x, first.point.y, first.point.z],
          rayOriginM: muzzle,
          rayDirection: aimDir,
          clientImpactTsMs: now,
          ...(this.computedStats.pelletsPerShot > 1 ? { pelletHitsByZone } : {})
        });
      } else if (ud.targetKind === 'PVP_PLAYER') {
        const pelletHitsByZone = {};
        if (this.computedStats.pelletsPerShot > 1) {
          for (const h of hits) {
            const z = h.object.userData.hitZone || 'TORSO';
            pelletHitsByZone[z] = (pelletHitsByZone[z] || 0) + 1;
          }
        }
        this.net.send('HIT_CLAIM_REQ', {
          target_kind: 'PVP_PLAYER',
          shotSeq: currentShotSeq,
          weaponId,
          claimedTargetPlayerId: ud.playerId,
          bboxNorm: { x: 0.45, y: 0.35, w: 0.1, h: 0.3 },
          hitZone: ud.hitZone || 'TORSO',
          markerColorConfidence: 1.0,
          detectedMarkerRgb: null,
          pinholeRangeM: Number(Math.max(1, first.distance).toFixed(1)),
          aimOriginLocalM: [this.ar.position.x, this.ar.position.y, this.ar.position.z],
          aimDirectionWorld: aimDir,
          cvFrameTsMs: now,
          ...(this.computedStats.pelletsPerShot > 1 ? { pelletHitsByZone } : {})
        });
      }
    } else if (this.roomState.matchConfig.gameMode !== 'SOLO_PVE' && this.cvDetections.length > 0) {
      // Live Camera CV Crosshair Intersection Check
      for (const det of this.cvDetections) {
        const b = det.bboxNorm;
        const pad = 0.04;
        if (0.5 >= b.x - pad && 0.5 <= b.x + b.w + pad && 0.5 >= b.y - pad && 0.5 <= b.y + b.h + pad) {
          const relY = (0.5 - b.y) / b.h;
          const hitZone = relY < 0.2 ? 'HEAD' : relY < 0.65 ? 'TORSO' : 'LIMB';
          this.net.send('HIT_CLAIM_REQ', {
            target_kind: 'PVP_PLAYER',
            shotSeq: currentShotSeq,
            weaponId,
            claimedTargetPlayerId: det.playerId,
            bboxNorm: b,
            hitZone,
            markerColorConfidence: det.markerColorConfidence,
            detectedMarkerRgb: det.detectedMarkerRgb,
            pinholeRangeM: det.pinholeRangeM,
            aimOriginLocalM: null,
            aimDirectionWorld: aimDir,
            cvFrameTsMs: now
          });
          break;
        }
      }
    }
  }

  tick(dt, timeSec) {
    const pose = this.ar.update(dt);
    this.lastCalibratedYawRad = pose.calibratedYawRad || 0;
    const now = Date.now();

    // Auto-fire for full-auto weapons
    const weaponDef = WEAPON_CATALOG[this.loadout.primaryWeaponId];
    if (this.isFiring && weaponDef?.fireMode === 'AUTO') {
      this.tryFireOnce();
    }

    // Sync remote players if active (hide virtual bots when live AR camera is scanning real humans!)
    if (this.roomState?.phase === 'ACTIVE') {
      const renderPlayers = this.ar.hasLiveCamera
        ? (this.roomState.players || []).filter((p) => !p.isBot)
        : this.roomState.players || [];
      this.render.syncRemotePlayers(renderPlayers, this.selfId);

      // Telemetry at 15 Hz
      if (now - this.lastPoseSentMs >= 66) {
        this.lastPoseSentMs = now;
        this.net.send('PLAYER_POSE_TELEMETRY', {
          pose: {
            playerId: this.selfId,
            serverRxTsMs: now,
            clientTsMs: now,
            arMode: pose.arMode,
            calibratedYawRad: pose.calibratedYawRad,
            pitchRad: pose.pitchRad,
            rollRad: pose.rollRad,
            local_pos_m: pose.local_pos_m,
            isAds: this.isAds,
            cvTargetVisibleCount: this.cvDetections.length
          }
        });
      }

      // Real-Human On-Device Detection via MediaPipe ObjectDetector (when live camera active)
      if (this.ar.hasLiveCamera && this.roomState.matchConfig.gameMode !== 'SOLO_PVE') {
        if (this.personTracker.status === 'IDLE') {
          this.personTracker.init();
        } else if (this.personTracker.status === 'READY') {
          this.cvDetections = this.personTracker.detect(this.ar.videoEl);
        }
      } else {
        this.cvDetections = [];
      }

      // Supply Drop Auto-Claim / Aim-Hold Check
      this._tickSupplyDropClaims(pose, now);
    }

    // Render 3D Frame
    this.render.renderFrame(dt, pose, {
      isAds: this.isAds,
      adsFovDeg: this.computedStats.adsFovDeg,
      heatPct: this.heatPct,
      isOverheated: this.isOverheated,
      timeSec
    });

    // Update HUD
    this.hud.tick({
      selfPlayer: this.getSelfPlayer(),
      roomState: this.roomState,
      pveEntities: this.pveEntities,
      activeDrops: this.activeDrops,
      cvDetections: this.cvDetections,
      personTrackerStatus: this.personTracker.status,
      hasLiveCamera: this.ar.hasLiveCamera,
      ammoCharge: this.ammoCharge,
      maxAmmo: this.computedStats.maxAmmoCharge,
      heatPct: this.heatPct,
      isOverheated: this.isOverheated,
      isReloading: this.isReloading,
      isAds: this.isAds,
      spreadDeg: this.isAds ? this.computedStats.adsSpreadDeg : this.computedStats.hipSpreadDeg,
      render: this.render,
      arMode: pose.arMode,
      pose
    });
  }

  _tickSupplyDropClaims(pose, now) {
    if (this.activeDrops.length === 0) {
      if (this.claimingDropId) {
        this.claimingDropId = null;
        this.hud.setDropClaimProgress(0, null);
      }
      return;
    }

    let candidate = null;
    for (const drop of this.activeDrops) {
      const dist = Math.hypot(pose.position.x - drop.posM[0], pose.position.z - drop.posM[2]);
      const proj = this.render.projectWorldToNorm([drop.posM[0], 0.9, drop.posM[2]]);
      const aimedAt = proj.inFront && Math.hypot(proj.x - 0.5, proj.y - 0.5) < 0.14;
      if (dist <= 2.1 || aimedAt) {
        candidate = drop;
        break;
      }
    }

    if (!candidate) {
      if (this.claimingDropId) {
        this.claimingDropId = null;
        this.hud.setDropClaimProgress(0, null);
      }
      return;
    }

    const holdReq = this.roomState.matchConfig.gameMode === 'SOLO_PVE' ? 550 : 850;
    if (this.claimingDropId !== candidate.dropId) {
      this.claimingDropId = candidate.dropId;
      this.claimStartMs = now;
      this.net.send('SUPPLY_DROP_CLAIM_REQ', {
        dropId: candidate.dropId,
        claimPhase: 'START',
        claimerBearingDeg: (((pose.calibratedYawRad * 180) / Math.PI) + 360) % 360,
        claimerPosM: pose.local_pos_m,
        cvBeaconVisible: true
      });
    } else {
      const pct = Math.min(1, (now - this.claimStartMs) / holdReq);
      this.hud.setDropClaimProgress(pct, candidate.dropType);
      if (pct >= 1) {
        this.net.send('SUPPLY_DROP_CLAIM_REQ', {
          dropId: candidate.dropId,
          claimPhase: 'COMPLETE',
          claimerBearingDeg: (((pose.calibratedYawRad * 180) / Math.PI) + 360) % 360,
          claimerPosM: pose.local_pos_m,
          cvBeaconVisible: true
        });
        this.claimingDropId = null;
        this.hud.setDropClaimProgress(0, null);
      }
    }
  }
}
