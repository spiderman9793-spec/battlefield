import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildBlasterViewmodel, buildGadgetMesh, buildPveEnemyMesh, buildPvpPlayerMesh, buildSupplyDropMesh } from './EntityMeshes.js';
import { buildRiggedCharacterInstance, preloadCharacterModel } from './CharacterRigLoader.js';
import { getConcreteFloorTextures, getCrateTexture, getSmokePuffTexture, getWallPanelTexture } from './ProceduralTextures.js';
import { GADGET_CATALOG, WEAPON_CATALOG } from '../shared/catalog.js';

export class RenderPipeline {
  constructor(canvasEl) {
    this.canvasEl = canvasEl;
    this.renderer = new THREE.WebGLRenderer({
      canvas: canvasEl,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Main World Scene (Layer 1)
    this.worldScene = new THREE.Scene();
    this.worldScene.fog = new THREE.FogExp2(0x111824, 0.025);
    this.camera = new THREE.PerspectiveCamera(Number(localStorage.getItem('ra_fov') || 65), 16 / 9, 0.05, 120);
    this.camera.position.set(0, 1.55, 0);
    this.onFootstep = null;
    this._lastStepHalf = -1;

    // Viewmodel Scene (Layer 2, depth cleared)
    this.vmScene = new THREE.Scene();
    this.vmCamera = new THREE.PerspectiveCamera(55, 16 / 9, 0.01, 5);

    // PBR Studio Environment Reflections
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.worldScene.environment = envTex;
    this.vmScene.environment = envTex;
    pmrem.dispose();

    // Realistic Indoor Lighting + Shadow Caster
    const worldHemi = new THREE.HemisphereLight(0xdceeff, 0x262e3d, 0.85);
    this.worldScene.add(worldHemi);
    const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.65);
    keyLight.position.set(4, 10, 5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 30;
    keyLight.shadow.camera.left = -12;
    keyLight.shadow.camera.right = 12;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    this.worldScene.add(keyLight);

    const vmHemi = new THREE.HemisphereLight(0xdceeff, 0x1e293b, 1.0);
    this.vmScene.add(vmHemi);
    const vmKey = new THREE.DirectionalLight(0xffffff, 1.4);
    vmKey.position.set(2, 4, 3);
    this.vmScene.add(vmKey);

    // Realistic Indoor Tactical Room Environment (hidden when live camera AR is active)
    this.arenaGroup = this._buildRealisticIndoorArena();
    this.worldScene.add(this.arenaGroup);

    // Real-World AR Shadow Catcher (projects real floor shadows onto camera feed!)
    this.arShadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.ShadowMaterial({ opacity: 0.42 })
    );
    this.arShadowFloor.rotation.x = -Math.PI / 2;
    this.arShadowFloor.position.y = 0.002;
    this.arShadowFloor.receiveShadow = true;
    this.arShadowFloor.visible = false;
    this.worldScene.add(this.arShadowFloor);

    // Entity maps
    this.pveMeshes = new Map();
    this.pvpMeshes = new Map();
    this.dropMeshes = new Map();
    this.tracers = [];
    this.enemyBolts = [];
    this.gadgetVfx = [];
    this.sparks = [];
    this.casings = [];
    this.smokePuffs = [];

    // Viewmodel & First-Person Body Movement State
    this.viewmodel = null;
    this.vmOffset = new THREE.Vector3(0.16, -0.15, -0.34);
    this.recoilZ = 0;
    this.recoilPitch = 0;
    this.cameraShake = 0;
    this.muzzleFlashAlpha = 0;
    this.adsAlpha = 0;
    this.baseFov = 65;
    this.prevCamPos = new THREE.Vector3(0, 1.55, 0);
    this.prevCamQuat = new THREE.Quaternion();
    this.walkBobPhase = 0;
    this.swayOffset = new THREE.Vector2(0, 0);
    this.strafeTilt = 0;
    this.lastSteamMs = 0;

    this.raycaster = new THREE.Raycaster();
    this._cvCanvas = document.createElement('canvas');
    this._cvCanvas.width = 320;
    this._cvCanvas.height = 240;
    this._cvCtx = this._cvCanvas.getContext('2d', { willReadFrequently: true });

    this.resize();
    window.addEventListener('resize', () => this.resize());
    preloadCharacterModel();
  }

  _buildRealisticIndoorArena() {
    const group = new THREE.Group();
    const floorTex = getConcreteFloorTextures();
    const wallTex = getWallPanelTexture();
    const crateTex = getCrateTexture();

    // Concrete tiled floor receiving real shadows
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.72, metalness: 0.12 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    group.add(floor);

    // Surrounding architectural walls (24m x 24m indoor laser-tag warehouse / room)
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.68, metalness: 0.15 });
    const wallSpecs = [
      [0, 2.4, -12, 0],
      [0, 2.4, 12, Math.PI],
      [-12, 2.4, 0, Math.PI / 2],
      [12, 2.4, 0, -Math.PI / 2]
    ];
    for (const [x, y, z, ry] of wallSpecs) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(24, 4.8), wallMat);
      w.position.set(x, y, z);
      w.rotation.y = ry;
      w.receiveShadow = true;
      group.add(w);
    }

    // Ceiling & Overhead Softbox Light Panels
    const ceil = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshStandardMaterial({ color: 0x111722, roughness: 0.9 })
    );
    ceil.rotation.x = Math.PI / 2;
    ceil.position.y = 4.8;
    group.add(ceil);

    const panelMat = new THREE.MeshBasicMaterial({ color: 0xe6f4ff });
    for (const lx of [-5, 5]) {
      for (const lz of [-5, 5]) {
        const lightPanel = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.9), panelMat);
        lightPanel.rotation.x = Math.PI / 2;
        lightPanel.position.set(lx, 4.78, lz);
        group.add(lightPanel);
      }
    }

    // Architectural concrete columns & tactical crates casting real shadows
    const colMat = new THREE.MeshStandardMaterial({ color: 0x2c3442, roughness: 0.78, metalness: 0.12 });
    const crateMat = new THREE.MeshStandardMaterial({ map: crateTex, roughness: 0.62, metalness: 0.25 });

    const coverItems = [
      { kind: 'col', pos: [-4.6, 2.4, -5.2], size: [0.75, 4.8, 0.75] },
      { kind: 'col', pos: [4.6, 2.4, -5.2], size: [0.75, 4.8, 0.75] },
      { kind: 'crate', pos: [-3.4, 0.55, -4.6], size: [1.1, 1.1, 1.1] },
      { kind: 'crate', pos: [3.6, 0.55, -4.4], size: [1.1, 1.1, 1.1] },
      { kind: 'crate', pos: [-5.8, 0.6, 1.8], size: [1.2, 1.2, 1.2] },
      { kind: 'crate', pos: [5.8, 0.6, 1.8], size: [1.2, 1.2, 1.2] },
      { kind: 'col', pos: [0, 0.65, 6.4], size: [2.2, 1.3, 0.65] }
    ];
    for (const item of coverItems) {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(...item.size),
        item.kind === 'crate' ? crateMat : colMat
      );
      m.position.set(...item.pos);
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }

    return group;
  }

  setCameraVideoSource(videoEl, enabled) {
    this.arenaGroup.visible = !enabled;
    this.arShadowFloor.visible = !!enabled;
    this.worldScene.fog = enabled ? null : new THREE.FogExp2(0x111824, 0.025);
    if (videoEl) {
      videoEl.classList.toggle('hidden', !enabled);
    }
  }

  setViewmodelLoadout(loadout) {
    if (this.viewmodel) {
      this.vmScene.remove(this.viewmodel.root);
    }
    this.viewmodel = buildBlasterViewmodel(loadout);
    this.vmScene.add(this.viewmodel.root);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vmCamera.aspect = w / h;
    this.vmCamera.updateProjectionMatrix();
  }

  injectFireFeedback(weaponId) {
    const def = WEAPON_CATALOG[weaponId] || WEAPON_CATALOG.blaster_pulse_rifle;
    const kick =
      weaponId === 'blaster_precision_rail'
        ? 0.085
        : weaponId === 'blaster_scatter_shotgun'
          ? 0.075
          : 0.032;
    this.recoilZ = Math.min(0.12, this.recoilZ + kick);
    this.recoilPitch = Math.min(0.15, this.recoilPitch + kick * 1.35);
    this.cameraShake = Math.min(0.03, this.cameraShake + kick * 0.25);
    this.muzzleFlashAlpha = 1.0;
    if (this.viewmodel) {
      this.viewmodel.muzzleFlash.material.color.set(def.accentColor);
      if (this.viewmodel.muzzleLight) {
        this.viewmodel.muzzleLight.color.set(def.accentColor);
        this.viewmodel.muzzleLight.intensity = 6.5;
      }
      // Eject subtle glowing energy casing from ejection port
      const casing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, 0.004, 0.018, 6),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.6, metalness: 0.9 })
      );
      casing.position.set(this.vmOffset.x + 0.025, this.vmOffset.y + 0.02, this.vmOffset.z - 0.13);
      this.vmScene.add(casing);
      this.casings.push({
        mesh: casing,
        vel: new THREE.Vector3(0.45 + Math.random() * 0.25, 0.55 + Math.random() * 0.25, -0.05),
        life: 0.45
      });
    }
  }

  spawnTelegraphLaser(originArr, targetArr, colorHex = '#FF2A00') {
    const start = new THREE.Vector3(...originArr);
    const end = new THREE.Vector3(...targetArr);
    const dist = start.distanceTo(end) || 1;
    const mid = start.clone().add(end).multiplyScalar(0.5);
    const geo = new THREE.CylinderGeometry(0.004, 0.004, dist, 6);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(mid);
    mesh.lookAt(end);
    this.worldScene.add(mesh);
    this.tracers.push({ mesh, life: 0.28, maxLife: 0.28 });
  }

  spawnEnemyBolt(originArr, targetArr, colorHex = '#FF3D00') {
    const start = new THREE.Vector3(...originArr);
    const end = new THREE.Vector3(...targetArr);
    const dir = end.clone().sub(start).normalize();
    const bolt = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.026, 0.28, 4, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(colorHex) })
    );
    bolt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    bolt.position.copy(start);
    this.worldScene.add(bolt);
    this.enemyBolts.push({ mesh: bolt, vel: dir.multiplyScalar(15.0), life: 1.1 });
  }

  spawnLaserTracer(originArr, dirArr, colorHex = '#00E5FF', lengthM = 28) {
    const start = new THREE.Vector3(...originArr);
    const dir = new THREE.Vector3(...dirArr).normalize();
    const end = start.clone().addScaledVector(dir, lengthM);
    const mid = start.clone().add(end).multiplyScalar(0.5);

    const geo = new THREE.CylinderGeometry(0.012, 0.012, start.distanceTo(end), 6);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(mid);
    mesh.lookAt(end);
    this.worldScene.add(mesh);
    this.tracers.push({ mesh, life: 0.11, maxLife: 0.11 });
  }

  spawnImpactSparks(pointArr, colorHex = '#00E5FF') {
    const color = new THREE.Color(colorHex);
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.028, 6, 6),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 })
      );
      m.position.set(pointArr[0], pointArr[1], pointArr[2]);
      const vel = new THREE.Vector3((Math.random() - 0.5) * 4.5, 0.5 + Math.random() * 3.2, (Math.random() - 0.5) * 4.5);
      this.worldScene.add(m);
      this.sparks.push({ mesh: m, vel, life: 0.30, maxLife: 0.30 });
    }
  }

  spawnSmokePuff(posArr, scaleStart = 0.25, scaleEnd = 1.6, life = 0.85, opacity = 0.45, vy = 1.1) {
    const mat = new THREE.SpriteMaterial({
      map: getSmokePuffTexture(),
      color: 0xd1d5db,
      transparent: true,
      opacity,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(posArr[0], posArr[1], posArr[2]);
    sprite.scale.setScalar(scaleStart);
    this.worldScene.add(sprite);
    this.smokePuffs.push({ sprite, scaleStart, scaleEnd, life, maxLife: life, maxOpacity: opacity, vy });
  }

  triggerBotFireRecoil(playerId) {
    const pvp = this.pvpMeshes.get(playerId);
    if (pvp?.userData) pvp.userData.fireRecoil = 1.0;
  }

  triggerHitFlinch(targetId) {
    const pvp = this.pvpMeshes.get(targetId);
    if (pvp?.userData) pvp.userData.hitFlinch = 1.0;
    const pve = this.pveMeshes.get(targetId);
    if (pve) pve.rotation.x -= 0.22;
  }

  spawnGadgetVisual(entity, phase) {
    if (phase === 'DEPLOYED') {
      const mesh = buildGadgetMesh(entity.gadgetId);
      mesh.position.set(...entity.originM);
      this.worldScene.add(mesh);
      const totalMs = Math.max(250, entity.fuseRemainingMs || 800);
      this.gadgetVfx.push({
        kind: 'PROJECTILE',
        instanceId: entity.instanceId,
        gadgetId: entity.gadgetId,
        mesh,
        start: new THREE.Vector3(...entity.originM),
        target: new THREE.Vector3(...entity.targetPosM),
        elapsed: 0,
        duration: totalMs / 1000,
        lastSmokeT: 0
      });
    } else if (phase === 'DETONATED' || phase === 'PULSE_APPLIED') {
      for (let i = this.gadgetVfx.length - 1; i >= 0; i--) {
        if (this.gadgetVfx[i].instanceId === entity.instanceId) {
          this.worldScene.remove(this.gadgetVfx[i].mesh);
          this.gadgetVfx.splice(i, 1);
        }
      }
      this.cameraShake = Math.min(0.065, this.cameraShake + 0.045);
      const gDef = GADGET_CATALOG[entity.gadgetId];
      const blastRadius = gDef?.blastRadiusM || 3.5;
      const pos = entity.targetPosM;

      if (entity.gadgetId === 'cooldown_device') {
        // Cryo Expanding Cyan Rings
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(1, 0.06, 8, 28),
          new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.85 })
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.set(pos[0], 0.15, pos[2]);
        this.worldScene.add(ring);
        this.gadgetVfx.push({ kind: 'BLAST', mesh: ring, targetScale: 2.2, elapsed: 0, duration: 0.6 });
        for (let i = 0; i < 6; i++) {
          this.spawnSmokePuff([pos[0] + (Math.random() - 0.5) * 1.4, 0.3, pos[2] + (Math.random() - 0.5) * 1.4], 0.3, 1.1, 0.9, 0.35, 0.8);
        }
        return;
      }

      if (entity.gadgetId === 'flash_bang') {
        const burst = new THREE.Mesh(
          new THREE.SphereGeometry(1, 16, 12),
          new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending })
        );
        burst.position.set(...pos);
        this.worldScene.add(burst);
        this.gadgetVfx.push({ kind: 'BLAST', mesh: burst, targetScale: 2.8, elapsed: 0, duration: 0.25 });
        return;
      }

      // Multi-Stage Realistic BOOM Explosion (Frag Grenade & Micro Rocket)
      // 1. Bright Fireball Core
      const fireball = new THREE.Mesh(
        new THREE.SphereGeometry(1, 18, 14),
        new THREE.MeshBasicMaterial({ color: 0xffb300, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending })
      );
      fireball.position.set(...pos);
      this.worldScene.add(fireball);
      this.gadgetVfx.push({ kind: 'BLAST', mesh: fireball, targetScale: Math.min(3.2, blastRadius * 0.65), elapsed: 0, duration: 0.32 });

      // 2. Shockwave Ground Ring
      const wave = new THREE.Mesh(
        new THREE.RingGeometry(0.65, 1.0, 28),
        new THREE.MeshBasicMaterial({ color: 0xff6b00, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
      );
      wave.rotation.x = -Math.PI / 2;
      wave.position.set(pos[0], Math.max(0.06, pos[1] * 0.2), pos[2]);
      this.worldScene.add(wave);
      this.gadgetVfx.push({ kind: 'BLAST', mesh: wave, targetScale: blastRadius, elapsed: 0, duration: 0.44 });

      // 3. Flying Shrapnel Embers
      for (let i = 0; i < 16; i++) {
        const m = new THREE.Mesh(
          new THREE.BoxGeometry(0.045, 0.045, 0.08),
          new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xfacc15 : 0xff3d00, transparent: true, opacity: 1 })
        );
        m.position.set(...pos);
        const vel = new THREE.Vector3((Math.random() - 0.5) * 9, 2.5 + Math.random() * 6.0, (Math.random() - 0.5) * 9);
        this.worldScene.add(m);
        this.sparks.push({ mesh: m, vel, life: 0.55, maxLife: 0.55 });
      }

      // 4. Billowing Explosion Smoke Puffs
      for (let i = 0; i < 7; i++) {
        this.spawnSmokePuff(
          [pos[0] + (Math.random() - 0.5) * 1.4, pos[1] + 0.2 + Math.random() * 0.6, pos[2] + (Math.random() - 0.5) * 1.4],
          0.45,
          2.6,
          1.15,
          0.6,
          1.4 + Math.random() * 0.8
        );
      }
    }
  }

  syncPveEntities(entities) {
    const activeIds = new Set(entities.map((e) => e.entityId));
    for (const [id, mesh] of this.pveMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.worldScene.remove(mesh);
        this.pveMeshes.delete(id);
      }
    }

    const nowMs = performance.now();
    for (const ent of entities) {
      let mesh = this.pveMeshes.get(ent.entityId);
      if (!mesh) {
        mesh = buildPveEnemyMesh(ent);
        mesh.position.set(...ent.posM);
        mesh.userData.targetPos = new THREE.Vector3(...ent.posM);
        mesh.userData.targetYaw = ent.facingYawRad || 0;
        mesh.userData.lastPoseRxMs = nowMs;
        this.worldScene.add(mesh);
        this.pveMeshes.set(ent.entityId, mesh);
      } else if (nowMs - (mesh.userData.lastPoseRxMs || 0) > 500) {
        mesh.userData.targetPos.set(...ent.posM);
        mesh.userData.targetYaw = ent.facingYawRad || 0;
      }

      if (ent.archetypeId === 'boss_dreadnought' && ent.shieldGenerators) {
        const lg = ent.shieldGenerators.find((g) => g.subPartId === 'LEFT_SHIELD_GEN');
        const rg = ent.shieldGenerators.find((g) => g.subPartId === 'RIGHT_SHIELD_GEN');
        if (mesh.userData.leftGen) mesh.userData.leftGen.visible = !!lg?.active;
        if (mesh.userData.rightGen) mesh.userData.rightGen.visible = !!rg?.active;
        if (mesh.userData.dome) mesh.userData.dome.visible = !!(lg?.active || rg?.active);
        if (mesh.userData.coreMat) {
          const exposed = ent.bossPhase !== 'PHASE_1_SHIELD_NODES';
          mesh.userData.coreMat.color.setHex(exposed ? 0xff2a00 : 0xa855f7);
          mesh.userData.coreMat.emissive.setHex(exposed ? 0xff2a00 : 0xa855f7);
          mesh.userData.coreMat.emissiveIntensity = exposed ? 2.8 : 1.1;
        }
      }
    }
  }

  updatePveTargets(pveList) {
    const nowMs = performance.now();
    for (const ent of pveList || []) {
      const mesh = this.pveMeshes.get(ent.entityId);
      if (!mesh || !ent.posM) continue;
      mesh.userData.targetPos.set(ent.posM[0], ent.posM[1], ent.posM[2]);
      mesh.userData.targetYaw = ent.facingYawRad || 0;
      mesh.userData.lastPoseRxMs = nowMs;
    }
  }

  syncRemotePlayers(players, selfId) {
    const activeIds = new Set(
      players
        .filter((p) => p.playerId !== selfId && p.combatState !== 'RESPAWNING' && p.combatState !== 'ELIMINATED')
        .map((p) => p.playerId)
    );

    for (const [id, mesh] of this.pvpMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.worldScene.remove(mesh);
        this.pvpMeshes.delete(id);
      }
    }

    const nowMs = performance.now();
    for (const p of players) {
      if (!activeIds.has(p.playerId)) continue;
      if (!p.pose?.local_pos_m) continue;
      let mesh = this.pvpMeshes.get(p.playerId);
      if (!mesh) {
        mesh = buildRiggedCharacterInstance(p, buildPvpPlayerMesh);
        mesh.position.set(...p.pose.local_pos_m);
        mesh.rotation.y = p.pose.calibratedYawRad || 0;
        mesh.userData.lastPos.copy(mesh.position);
        mesh.userData.targetPos = new THREE.Vector3(...p.pose.local_pos_m);
        mesh.userData.targetVel = new THREE.Vector3();
        mesh.userData.targetYaw = p.pose.calibratedYawRad || 0;
        mesh.userData.lastPoseRxMs = nowMs;
        mesh.userData.smoothSpeed = 0;
        mesh.userData.fireRecoil = 0;
        this.worldScene.add(mesh);
        this.pvpMeshes.set(p.playerId, mesh);
      } else if (nowMs - (mesh.userData.lastPoseRxMs || 0) > 500) {
        mesh.userData.targetPos.set(...p.pose.local_pos_m);
        mesh.userData.targetYaw = p.pose.calibratedYawRad || 0;
      }
    }
  }

  updateRemoteTargets(posePlayers, selfId, hideBots = false) {
    const nowMs = performance.now();
    for (const tp of posePlayers || []) {
      if (tp.playerId === selfId) continue;
      const mesh = this.pvpMeshes.get(tp.playerId);
      if (!mesh) continue;
      mesh.visible = !(hideBots && tp.playerId.startsWith('bot_'));
      if (tp.posM && mesh.userData.targetPos) {
        mesh.userData.targetPos.set(tp.posM[0], tp.posM[1], tp.posM[2]);
      }
      if (tp.vx !== undefined && tp.vz !== undefined && mesh.userData.targetVel) {
        mesh.userData.targetVel.set(tp.vx, 0, tp.vz);
      }
      if (tp.yawRad !== undefined) {
        mesh.userData.targetYaw = tp.yawRad;
      }
      mesh.userData.serverSpeedMps = tp.speedMps ?? 0;
      mesh.userData.tacticalMode = tp.stance || 'COMBAT';
      mesh.userData.lastPoseRxMs = nowMs;
    }
  }

  syncSupplyDrops(drops) {
    const activeIds = new Set(drops.map((d) => d.dropId));
    for (const [id, mesh] of this.dropMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.worldScene.remove(mesh);
        this.dropMeshes.delete(id);
      }
    }
    for (const d of drops) {
      let mesh = this.dropMeshes.get(d.dropId);
      if (!mesh) {
        mesh = buildSupplyDropMesh(d);
        mesh.position.set(...d.posM);
        this.worldScene.add(mesh);
        this.dropMeshes.set(d.dropId, mesh);
      }
    }
  }

  raycastTargets(spreadDeg, pellets = 1, maxRangeM = 45) {
    const targets = [...this.pveMeshes.values(), ...this.pvpMeshes.values()];
    const hits = [];
    const spreadRad = (spreadDeg * Math.PI) / 180;

    for (let i = 0; i < pellets; i++) {
      const angle = i === 0 ? 0 : Math.random() * Math.PI * 2;
      const mag = i === 0 ? 0 : Math.random() * Math.tan(spreadRad);
      const ndc = new THREE.Vector2(Math.cos(angle) * mag, Math.sin(angle) * mag);
      this.raycaster.setFromCamera(ndc, this.camera);
      this.raycaster.far = maxRangeM;
      const res = this.raycaster.intersectObjects(targets, true);
      if (res.length > 0) hits.push(res[0]);
    }
    return hits;
  }

  projectWorldToNorm(posArr) {
    const v = new THREE.Vector3(...posArr);
    v.project(this.camera);
    return {
      x: (v.x + 1) * 0.5,
      y: (1 - v.y) * 0.5,
      inFront: v.z < 1
    };
  }

  setBaseFov(fovDeg) {
    this.baseFov = Math.max(50, Math.min(95, Number(fovDeg) || 65));
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
  }

  getBotMuzzlePos(playerId) {
    const mesh = this.pvpMeshes.get(playerId);
    if (mesh?.userData?.gunMuzzleNode) {
      const wp = new THREE.Vector3();
      mesh.userData.gunMuzzleNode.getWorldPosition(wp);
      return [wp.x, wp.y, wp.z];
    }
    if (mesh) {
      const fwd = new THREE.Vector3(0, 0, -0.55).applyEuler(mesh.rotation);
      return [mesh.position.x + fwd.x, mesh.position.y + 1.32, mesh.position.z + fwd.z];
    }
    return null;
  }

  getMuzzleWorldPos() {
    if (!this.viewmodel) {
      return [this.camera.position.x, this.camera.position.y - 0.12, this.camera.position.z];
    }
    const worldPos = this.viewmodel.muzzleLocalPos.clone();
    worldPos.applyMatrix4(this.viewmodel.root.matrixWorld);
    const camLocal = worldPos.clone();
    camLocal.applyMatrix4(this.camera.matrixWorld);
    return [camLocal.x, camLocal.y, camLocal.z];
  }

  getAimDirection() {
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    return [Number(dir.x.toFixed(4)), Number(dir.y.toFixed(4)), Number(dir.z.toFixed(4))];
  }

  renderFrame(dt, pose, { isAds, adsFovDeg = 51, heatPct = 0, isOverheated = false, timeSec = 0 }) {
    // 1. First-Person Body Movement: Walk Stride Head-Bob + Strafe Roll Tilt + Aim Inertia
    const moveVec = pose.position.clone().sub(this.prevCamPos);
    const moveSpeed = Math.hypot(moveVec.x, moveVec.z) / Math.max(0.001, dt);
    this.prevCamPos.copy(pose.position);

    if (moveSpeed > 0.2) {
      this.walkBobPhase += dt * Math.min(12, moveSpeed * 3.1);
      const stepHalf = Math.floor(this.walkBobPhase / Math.PI);
      if (stepHalf !== this._lastStepHalf) {
        this._lastStepHalf = stepHalf;
        this.onFootstep?.();
      }
    }

    // Strafe velocity projection for subtle camera roll lean
    const rightVec = new THREE.Vector3(1, 0, 0).applyQuaternion(pose.quaternion);
    const lateralSpeed = (moveVec.x * rightVec.x + moveVec.z * rightVec.z) / Math.max(0.001, dt);
    const targetTilt = Math.max(-0.032, Math.min(0.032, -lateralSpeed * 0.008));
    this.strafeTilt = THREE.MathUtils.lerp(this.strafeTilt, targetTilt, Math.min(1, dt * 10));

    // Aim rotation inertia sway
    const dq = pose.quaternion.clone().multiply(this.prevCamQuat.clone().invert());
    this.prevCamQuat.copy(pose.quaternion);
    const dEuler = new THREE.Euler().setFromQuaternion(dq, 'YXZ');
    this.swayOffset.x = THREE.MathUtils.lerp(this.swayOffset.x, Math.max(-0.02, Math.min(0.02, -dEuler.y * 0.45)), Math.min(1, dt * 14));
    this.swayOffset.y = THREE.MathUtils.lerp(this.swayOffset.y, Math.max(-0.02, Math.min(0.02, dEuler.x * 0.45)), Math.min(1, dt * 14));

    const bobStrength = moveSpeed > 0.2 ? Math.min(1, moveSpeed / 3.5) : 0;
    const camHeadBobY = Math.abs(Math.sin(this.walkBobPhase)) * 0.032 * bobStrength * (1 - this.adsAlpha * 0.65);

    this.camera.position.copy(pose.position);
    this.camera.position.y += camHeadBobY;
    this.camera.quaternion.copy(pose.quaternion);
    if (Math.abs(this.strafeTilt) > 0.0005) {
      this.camera.rotateZ(this.strafeTilt);
    }

    if (this.cameraShake > 0.0005) {
      this.camera.position.x += (Math.random() - 0.5) * this.cameraShake;
      this.camera.position.y += (Math.random() - 0.5) * this.cameraShake;
      this.cameraShake *= Math.pow(0.0005, dt);
    }

    const targetAds = isAds ? 1 : 0;
    this.adsAlpha += (targetAds - this.adsAlpha) * Math.min(1, dt * 15);
    const targetFov = THREE.MathUtils.lerp(this.baseFov, adsFovDeg, this.adsAlpha);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    this.recoilZ *= Math.pow(0.0008, dt);
    this.recoilPitch *= Math.pow(0.0008, dt);
    this.muzzleFlashAlpha = Math.max(0, this.muzzleFlashAlpha - dt * 18);

    if (this.viewmodel) {
      const hip = new THREE.Vector3(0.15, -0.145, -0.32);
      const ads = new THREE.Vector3(0.0, -0.095, -0.25);
      this.vmOffset.lerpVectors(hip, ads, this.adsAlpha);
      const amp = 1 - this.adsAlpha * 0.78;
      const idleX = Math.sin(timeSec * 2.1) * 0.0022 * amp;
      const idleY = Math.cos(timeSec * 4.2) * 0.0018 * amp;
      const walkX = Math.cos(this.walkBobPhase) * 0.011 * bobStrength * amp;
      const walkY = Math.abs(Math.sin(this.walkBobPhase)) * -0.010 * bobStrength * amp;

      this.viewmodel.root.position.set(
        this.vmOffset.x + idleX + walkX + this.swayOffset.x,
        this.vmOffset.y + idleY + walkY + this.swayOffset.y,
        this.vmOffset.z + this.recoilZ
      );
      this.viewmodel.root.rotation.set(this.recoilPitch, this.swayOffset.x * 1.4, this.strafeTilt * 1.2);
      this.viewmodel.muzzleFlash.material.opacity = this.muzzleFlashAlpha;
      this.viewmodel.muzzleFlash.scale.setScalar(0.75 + this.muzzleFlashAlpha * 0.75);
      if (this.viewmodel.muzzleLight) {
        this.viewmodel.muzzleLight.intensity *= Math.pow(0.0001, dt);
      }

      const t = Math.max(0, Math.min(1, heatPct / 100));
      const heatColor = new THREE.Color();
      if (t < 0.6) {
        heatColor.lerpColors(new THREE.Color(0x00e5ff), new THREE.Color(0xffb300), t / 0.6);
      } else {
        heatColor.lerpColors(new THREE.Color(0xffb300), new THREE.Color(0xff2a00), (t - 0.6) / 0.4);
      }
      this.viewmodel.heatMat.emissive.copy(heatColor);
      this.viewmodel.heatMat.emissiveIntensity = isOverheated ? 2.2 + Math.sin(timeSec * 18) * 0.8 : 0.15 + t * 1.6;

      // Overheat Vent Steam Particles rising from Cooling Shroud
      const nowMs = performance.now();
      if ((isOverheated || heatPct > 78) && nowMs - this.lastSteamMs > 110) {
        this.lastSteamMs = nowMs;
        const mPos = this.getMuzzleWorldPos();
        this.spawnSmokePuff(mPos, 0.08, 0.35, 0.55, isOverheated ? 0.42 : 0.22, 0.65);
      }
    }

    // Animate Ejected Casings
    for (let i = this.casings.length - 1; i >= 0; i--) {
      const c = this.casings[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.vmScene.remove(c.mesh);
        this.casings.splice(i, 1);
      } else {
        c.mesh.position.addScaledVector(c.vel, dt);
        c.vel.y -= 4.5 * dt;
        c.mesh.rotation.x += dt * 16;
        c.mesh.rotation.z += dt * 12;
      }
    }

    // Smooth 60 FPS Drone Interpolation & Rotor Spin
    const nowMs = performance.now();
    for (const mesh of this.pveMeshes.values()) {
      if (mesh.userData.targetPos) {
        const prevX = mesh.position.x;
        mesh.position.lerp(mesh.userData.targetPos, 1 - Math.exp(-13 * dt));
        const dx = (mesh.position.x - prevX) / Math.max(0.001, dt);
        mesh.rotation.z = THREE.MathUtils.lerp(mesh.rotation.z, Math.max(-0.28, Math.min(0.28, -dx * 0.08)), 1 - Math.exp(-10 * dt));
        let dy = (mesh.userData.targetYaw || 0) - mesh.rotation.y;
        while (dy > Math.PI) dy -= Math.PI * 2;
        while (dy < -Math.PI) dy += Math.PI * 2;
        mesh.rotation.y += dy * (1 - Math.exp(-10 * dt));
      }
      mesh.position.y += Math.sin(timeSec * 3.0 + mesh.position.x) * 0.0015;
      mesh.rotation.x = THREE.MathUtils.lerp(mesh.rotation.x, 0, dt * 6);
      if (mesh.userData.rotors) {
        for (const r of mesh.userData.rotors) r.rotation.y += dt * 28;
      }
    }

    // Smooth 60 FPS Enemy Soldier Interpolation + Battle Royale Tactical Stride & Aim Stance
    for (const mesh of this.pvpMeshes.values()) {
      if (mesh.userData.targetPos) {
        const leadSec = Math.min(0.09, Math.max(0, (nowMs - (mesh.userData.lastPoseRxMs || nowMs)) / 1000));
        const desiredPos = mesh.userData.targetPos.clone();
        if (mesh.userData.targetVel) {
          desiredPos.addScaledVector(mesh.userData.targetVel, leadSec);
        }
        mesh.position.lerp(desiredPos, 1 - Math.exp(-15 * dt));

        let yawDelta = (mesh.userData.targetYaw || 0) - mesh.rotation.y;
        while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
        while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
        mesh.rotation.y += yawDelta * (1 - Math.exp(-12 * dt));
      }

      const moved = mesh.position.distanceTo(mesh.userData.lastPos);
      mesh.userData.lastPos.copy(mesh.position);
      const instSpeed = moved / Math.max(0.001, dt);
      const targetSpeed = (mesh.userData.serverSpeedMps || 0) > 0.08 ? mesh.userData.serverSpeedMps : instSpeed;
      mesh.userData.smoothSpeed = THREE.MathUtils.lerp(
        mesh.userData.smoothSpeed || 0,
        targetSpeed,
        1 - Math.exp(-9 * dt)
      );
      const speed = mesh.userData.smoothSpeed;

      if (mesh.userData.hitFlinch > 0.01) {
        mesh.userData.hitFlinch *= Math.pow(0.001, dt);
      } else {
        mesh.userData.hitFlinch = 0;
      }
      if (mesh.userData.fireRecoil > 0.01) {
        mesh.userData.fireRecoil *= Math.pow(0.0005, dt);
      } else {
        mesh.userData.fireRecoil = 0;
      }

      if (mesh.userData.isRiggedGltf && mesh.userData.mixer) {
        const { idleAct, walkAct, runAct } = mesh.userData.actions;
        if (speed > 2.95) {
          mesh.userData.switchTo(runAct, 0.18);
          if (runAct) runAct.timeScale = THREE.MathUtils.clamp(speed / 3.85, 0.78, 1.35);
        } else if (speed > 0.25) {
          mesh.userData.switchTo(walkAct, 0.20);
          if (walkAct) walkAct.timeScale = THREE.MathUtils.clamp(speed / 1.75, 0.72, 1.45);
        } else {
          mesh.userData.switchTo(idleAct, 0.24);
          if (idleAct) idleAct.timeScale = 1.0;
        }
        mesh.userData.mixer.update(dt);

        if (mesh.userData.spineBone) {
          const forwardLean = speed > 2.95 ? 0.15 : speed > 0.25 ? 0.07 : 0.03;
          mesh.userData.spineBone.rotation.x += forwardLean - mesh.userData.hitFlinch * 0.34 - (mesh.userData.fireRecoil || 0) * 0.18;
          if (mesh.userData.targetVel && speed > 0.3) {
            const rightAxis = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), mesh.rotation.y);
            const strafeProj = mesh.userData.targetVel.x * rightAxis.x + mesh.userData.targetVel.z * rightAxis.z;
            mesh.userData.spineBone.rotation.z += THREE.MathUtils.clamp(-strafeProj * 0.035, -0.14, 0.14);
          }
        }
        if (mesh.userData.headBone) {
          mesh.userData.headBone.rotation.y += Math.sin(timeSec * 1.4) * 0.06;
        }
        continue;
      }

      const ap = mesh.userData.animParts;
      if (!ap) continue;

      if (speed > 0.22) {
        mesh.userData.walkPhase += dt * Math.min(13, speed * 3.6);
        const s = Math.sin(mesh.userData.walkPhase);
        const leftSwing = s * 0.52;
        const rightSwing = -s * 0.52;
        ap.leftLeg.hipPivot.rotation.x = leftSwing;
        ap.leftLeg.kneePivot.rotation.x = -Math.max(0, leftSwing) * 1.15;
        ap.rightLeg.hipPivot.rotation.x = rightSwing;
        ap.rightLeg.kneePivot.rotation.x = -Math.max(0, rightSwing) * 1.15;
        ap.hipGroup.position.y = Math.abs(Math.cos(mesh.userData.walkPhase)) * 0.045;
        ap.spineGroup.rotation.y = Math.sin(mesh.userData.walkPhase) * 0.08;
        ap.spineGroup.rotation.x = -0.06 + mesh.userData.hitFlinch * 0.35;
      } else {
        ap.leftLeg.hipPivot.rotation.x *= 0.84;
        ap.leftLeg.kneePivot.rotation.x *= 0.84;
        ap.rightLeg.hipPivot.rotation.x *= 0.84;
        ap.rightLeg.kneePivot.rotation.x *= 0.84;
        ap.hipGroup.position.y = Math.sin(timeSec * 2.4) * 0.012;
        ap.spineGroup.rotation.x = mesh.userData.hitFlinch * 0.35;
      }
      ap.headGroup.rotation.y = Math.sin(timeSec * 1.1) * 0.14;
    }

    for (const mesh of this.dropMeshes.values()) {
      if (mesh.userData.crate) {
        mesh.userData.crate.rotation.y += dt * 1.5;
        mesh.userData.crate.position.y = 0.9 + Math.sin(timeSec * 2.5) * 0.12;
      }
    }

    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        this.worldScene.remove(tr.mesh);
        this.tracers.splice(i, 1);
      } else {
        tr.mesh.material.opacity = (tr.life / tr.maxLife) * 0.9;
      }
    }

    for (let i = this.enemyBolts.length - 1; i >= 0; i--) {
      const b = this.enemyBolts[i];
      b.life -= dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      if (b.life <= 0 || b.mesh.position.distanceTo(this.camera.position) < 0.45) {
        this.worldScene.remove(b.mesh);
        this.enemyBolts.splice(i, 1);
      }
    }

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.worldScene.remove(sp.mesh);
        this.sparks.splice(i, 1);
      } else {
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.vel.y -= 9.8 * dt;
        sp.mesh.material.opacity = sp.life / sp.maxLife;
      }
    }

    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const sm = this.smokePuffs[i];
      sm.life -= dt;
      if (sm.life <= 0) {
        this.worldScene.remove(sm.sprite);
        this.smokePuffs.splice(i, 1);
      } else {
        const p = 1 - sm.life / sm.maxLife;
        sm.sprite.position.y += sm.vy * dt;
        sm.sprite.scale.setScalar(THREE.MathUtils.lerp(sm.scaleStart, sm.scaleEnd, p));
        sm.sprite.material.opacity = (1 - p) * sm.maxOpacity;
      }
    }

    for (let i = this.gadgetVfx.length - 1; i >= 0; i--) {
      const fx = this.gadgetVfx[i];
      fx.elapsed += dt;
      const p = Math.min(1, fx.elapsed / fx.duration);
      if (fx.kind === 'PROJECTILE') {
        fx.mesh.position.lerpVectors(fx.start, fx.target, p);
        if (fx.gadgetId === 'frag_grenade' || fx.gadgetId === 'flash_bang') {
          fx.mesh.position.y += Math.sin(p * Math.PI) * 1.45;
          fx.mesh.rotation.x += dt * 10;
          fx.mesh.rotation.z += dt * 7;
          if (fx.mesh.userData.fuseLed) {
            const blink = Math.sin(fx.elapsed * 26) > 0 ? 0xff2a00 : 0x330000;
            fx.mesh.userData.fuseLed.color.setHex(blink);
          }
        } else {
          fx.mesh.lookAt(fx.target);
          // Micro Rocket continuous smoke ribbon trail
          if (fx.elapsed - fx.lastSmokeT > 0.03) {
            fx.lastSmokeT = fx.elapsed;
            this.spawnSmokePuff([fx.mesh.position.x, fx.mesh.position.y, fx.mesh.position.z], 0.14, 0.55, 0.55, 0.45, 0.35);
          }
        }
      } else if (fx.kind === 'BLAST') {
        const s = THREE.MathUtils.lerp(0.2, fx.targetScale, p);
        fx.mesh.scale.setScalar(s);
        fx.mesh.material.opacity = (1 - p) * 0.78;
        if (p >= 1) {
          this.worldScene.remove(fx.mesh);
          this.gadgetVfx.splice(i, 1);
        }
      }
    }

    this.renderer.clear();
    this.renderer.render(this.worldScene, this.camera);
    this.renderer.clearDepth();
    this.renderer.render(this.vmScene, this.vmCamera);
  }
}
