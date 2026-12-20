import * as THREE from 'three';
import { ENEMY_ARCHETYPES, SUPPLY_DROP_CATALOG, WEAPON_CATALOG } from '../shared/catalog.js';
import { getBrushedMetalBump, getHexShieldTexture, getStippledGripBump } from './ProceduralTextures.js';

function tagSubMesh(mesh, meta) {
  mesh.userData = { ...mesh.userData, ...meta };
  return mesh;
}

function makeBeveledProfile(pts, depth, bevelSize = 0.0025) {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 2
  });
  geo.center();
  return geo;
}

/**
 * Builds articulated gloved hand gripping a forend/pistol grip.
 */
function buildArticulatedHand(gloveMat, armorMat, isSupport = true) {
  const hand = new THREE.Group();
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.032, 0.068), gloveMat);
  hand.add(palm);

  const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.012, 0.022), armorMat);
  knuckle.position.set(0, 0.014, 0.014);
  hand.add(knuckle);

  // 4 curled fingers
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.026, 4, 8), gloveMat);
    f.rotation.z = isSupport ? -1.15 : 1.15;
    f.position.set(isSupport ? 0.022 : -0.022, 0.012, -0.022 + i * 0.015);
    hand.add(f);
  }

  // Thumb
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.007, 0.028, 4, 8), gloveMat);
  thumb.rotation.set(0.4, 0, isSupport ? 0.75 : -0.75);
  thumb.position.set(isSupport ? -0.022 : 0.022, 0.020, -0.01);
  hand.add(thumb);

  return hand;
}

/**
 * Builds realistic multi-part tactical firearm viewmodel + articulated gloved hands + muzzle PointLight.
 */
export function buildBlasterViewmodel(loadout) {
  const weaponId = loadout?.primaryWeaponId || 'blaster_pulse_rifle';
  const weaponDef = WEAPON_CATALOG[weaponId] || WEAPON_CATALOG.blaster_pulse_rifle;
  const accent = new THREE.Color(weaponDef.accentColor);
  const metalBump = getBrushedMetalBump();
  const gripBump = getStippledGripBump();

  const root = new THREE.Group();

  const gunmetalMat = new THREE.MeshStandardMaterial({
    color: 0x333e4f,
    metalness: 0.80,
    roughness: 0.34,
    bumpMap: metalBump,
    bumpScale: 0.0025
  });
  const anodizedMat = new THREE.MeshStandardMaterial({
    color: 0x151c26,
    metalness: 0.88,
    roughness: 0.26,
    bumpMap: metalBump,
    bumpScale: 0.002
  });
  const steelBoltMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    metalness: 0.92,
    roughness: 0.22
  });
  const polymerMat = new THREE.MeshStandardMaterial({
    color: 0x1d2430,
    metalness: 0.12,
    roughness: 0.74,
    bumpMap: gripBump,
    bumpScale: 0.004
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0xb0743f,
    metalness: 0.88,
    roughness: 0.26
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: 0x141820,
    metalness: 0.06,
    roughness: 0.86,
    bumpMap: gripBump,
    bumpScale: 0.002
  });
  const sleeveMat = new THREE.MeshStandardMaterial({
    color: 0x222c3a,
    metalness: 0.08,
    roughness: 0.82
  });
  const glowMat = new THREE.MeshStandardMaterial({
    color: accent,
    emissive: accent,
    emissiveIntensity: 2.0,
    roughness: 0.15
  });
  const heatMat = new THREE.MeshStandardMaterial({
    color: 0x3d4859,
    emissive: new THREE.Color(0x00e5ff),
    emissiveIntensity: 0.15,
    metalness: 0.88,
    roughness: 0.26
  });

  const isRail = weaponId === 'blaster_precision_rail';
  const isShotgun = weaponId === 'blaster_scatter_shotgun';
  const isSmg = weaponId === 'blaster_rapid_smg';
  const recLen = isRail ? 0.34 : isShotgun ? 0.30 : isSmg ? 0.21 : 0.28;

  // Slim realistic Upper Receiver (chamfered)
  const upperGeo = makeBeveledProfile(
    [
      [-recLen * 0.48, -0.006],
      [recLen * 0.50, -0.006],
      [recLen * 0.50, 0.026],
      [recLen * 0.44, 0.036],
      [-recLen * 0.44, 0.036],
      [-recLen * 0.50, 0.018]
    ],
    0.038,
    0.0022
  );
  upperGeo.rotateY(Math.PI / 2);
  const upperRec = new THREE.Mesh(upperGeo, gunmetalMat);
  upperRec.position.set(0, 0.014, -0.13);
  root.add(upperRec);

  // Lower Receiver + Magwell
  const lowerGeo = makeBeveledProfile(
    [
      [-recLen * 0.42, -0.022],
      [recLen * 0.34, -0.022],
      [recLen * 0.42, 0.008],
      [-recLen * 0.42, 0.008]
    ],
    0.035,
    0.002
  );
  lowerGeo.rotateY(Math.PI / 2);
  const lowerRec = new THREE.Mesh(lowerGeo, anodizedMat);
  lowerRec.position.set(0, -0.008, -0.12);
  root.add(lowerRec);

  // Recessed Ejection Port + Brushed Steel Bolt Carrier
  const port = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.016, 0.062), steelBoltMat);
  port.position.set(0.020, 0.022, -0.13);
  root.add(port);

  // Charging Handle Latch
  const chargeHandle = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.009, 0.022), anodizedMat);
  chargeHandle.position.set(0, 0.032, 0.015);
  root.add(chargeHandle);

  // Buffer Tube & Tactical Stock
  if (!isSmg) {
    const buffer = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.14, 14), anodizedMat);
    buffer.rotation.x = Math.PI / 2;
    buffer.position.set(0, 0.012, 0.065);
    root.add(buffer);
  }

  // Picatinny Top Rail
  const railLen = isRail ? 0.38 : isSmg ? 0.18 : 0.32;
  const railBase = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.006, railLen), anodizedMat);
  railBase.position.set(0, 0.052, -0.18);
  root.add(railBase);
  const teeth = Math.floor(railLen / 0.018);
  for (let i = 0; i < teeth; i++) {
    const t = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.004, 0.008), gunmetalMat);
    t.position.set(0, 0.056, -0.04 - i * 0.018);
    root.add(t);
  }

  // Sculpted Stippled Pistol Grip + Trigger
  const gripGeo = makeBeveledProfile(
    [
      [-0.018, 0],
      [0.016, 0],
      [0.002, -0.095],
      [-0.032, -0.095]
    ],
    0.028,
    0.0025
  );
  gripGeo.rotateY(Math.PI / 2);
  const grip = new THREE.Mesh(gripGeo, polymerMat);
  grip.position.set(0, -0.056, -0.015);
  root.add(grip);

  const trigGuard = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.0026, 6, 12, Math.PI), anodizedMat);
  trigGuard.rotation.y = Math.PI / 2;
  trigGuard.rotation.z = Math.PI;
  trigGuard.position.set(0, -0.024, -0.062);
  root.add(trigGuard);

  // Weapon-Specific Forend, Barrel, Magazine & Muzzle Device
  if (isShotgun) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.014, 0.34, 16), heatMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.024, -0.40);
    root.add(barrel);

    const magTube = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.30, 14), anodizedMat);
    magTube.rotation.x = Math.PI / 2;
    magTube.position.set(0, -0.004, -0.38);
    root.add(magTube);

    const pump = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.13, 14), polymerMat);
    pump.rotation.x = Math.PI / 2;
    pump.position.set(0, -0.004, -0.34);
    root.add(pump);

    const choke = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.015, 0.045, 8), anodizedMat);
    choke.rotation.x = Math.PI / 2;
    choke.position.set(0, 0.024, -0.58);
    root.add(choke);
  } else if (isRail) {
    const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.038, 0.32), anodizedMat);
    handguard.position.set(0, 0.014, -0.42);
    root.add(handguard);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.012, 0.44, 16), heatMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.020, -0.54);
    root.add(barrel);

    for (let i = 0; i < 4; i++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.0032, 6, 18), glowMat);
      coil.position.set(0, 0.020, -0.36 - i * 0.062);
      root.add(coil);
    }

    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.022, 0.055), anodizedMat);
    brake.position.set(0, 0.020, -0.77);
    root.add(brake);
  } else if (isSmg) {
    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.030, 0.22), anodizedMat);
    slide.position.set(0, 0.028, -0.15);
    root.add(slide);

    const bronzeBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.22, 14), bronzeMat);
    bronzeBarrel.rotation.x = Math.PI / 2;
    bronzeBarrel.position.set(0, 0.024, -0.18);
    root.add(bronzeBarrel);

    const extMag = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.12, 0.034), polymerMat);
    extMag.rotation.x = 0.22;
    extMag.position.set(0, -0.10, -0.02);
    root.add(extMag);
  } else {
    // GEPARD Tactical Carbine: ventilated M-LOK handguard + curved mag + prong flash hider
    const handguard = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.23, 8), anodizedMat);
    handguard.rotation.x = Math.PI / 2;
    handguard.position.set(0, 0.014, -0.36);
    root.add(handguard);

    for (let i = 0; i < 4; i++) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.008, 0.024), glowMat);
      vent.position.set(0, 0.014, -0.29 - i * 0.042);
      root.add(vent);
    }

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.012, 0.24, 16), heatMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.016, -0.50);
    root.add(barrel);

    const flashHider = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.012, 0.048, 12), anodizedMat);
    flashHider.rotation.x = Math.PI / 2;
    flashHider.position.set(0, 0.016, -0.62);
    root.add(flashHider);

    const magGeo = makeBeveledProfile(
      [
        [-0.020, 0],
        [0.020, 0],
        [0.034, -0.08],
        [0.052, -0.15],
        [0.012, -0.155],
        [-0.005, -0.08]
      ],
      0.024,
      0.002
    );
    magGeo.rotateY(Math.PI / 2);
    const mag = new THREE.Mesh(magGeo, polymerMat);
    mag.position.set(0, -0.085, -0.17);
    root.add(mag);
  }

  // Articulated Left Support Hand + Sleek Tactical Sleeve
  if (!isSmg) {
    const supHand = buildArticulatedHand(gloveMat, anodizedMat, true);
    supHand.position.set(-0.004, -0.020, -0.32);
    root.add(supHand);

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.032, 0.28, 12), sleeveMat);
    forearm.rotation.set(1.22, 0.38, -0.45);
    forearm.position.set(-0.11, -0.11, -0.20);
    root.add(forearm);
  }

  const trigHand = buildArticulatedHand(gloveMat, anodizedMat, false);
  trigHand.rotation.x = -0.35;
  trigHand.position.set(0.002, -0.052, -0.015);
  root.add(trigHand);

  // Optics (EOTech Holo Sight / 2x Prism)
  const att = loadout?.attachments || {};
  if (att.OPTIC === 'optic_marksman_2x') {
    const mount = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.016, 0.08), anodizedMat);
    mount.position.set(0, 0.064, -0.13);
    root.add(mount);

    const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.020, 0.16, 20), anodizedMat);
    scopeTube.rotation.x = Math.PI / 2;
    scopeTube.position.set(0, 0.086, -0.13);
    root.add(scopeTube);

    const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.018, 0.038, 20), gunmetalMat);
    bell.rotation.x = Math.PI / 2;
    bell.position.set(0, 0.086, -0.045);
    root.add(bell);

    const lens = new THREE.Mesh(
      new THREE.CircleGeometry(0.019, 20),
      new THREE.MeshBasicMaterial({ color: 0x7fe3f2, transparent: true, opacity: 0.22 })
    );
    lens.position.set(0, 0.086, -0.025);
    root.add(lens);
  } else if (att.OPTIC === 'optic_reflex_holo') {
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.014, 0.076), anodizedMat);
    base.position.set(0, 0.064, -0.13);
    root.add(base);

    const hoodTop = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.007, 0.068), gunmetalMat);
    hoodTop.position.set(0, 0.106, -0.13);
    root.add(hoodTop);
    for (const sx of [-0.020, 0.020]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.038, 0.068), gunmetalMat);
      wall.position.set(sx, 0.087, -0.13);
      root.add(wall);
    }
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.034, 0.030),
      new THREE.MeshBasicMaterial({ color: 0x7fe3f2, transparent: true, opacity: 0.12, side: THREE.DoubleSide })
    );
    glass.position.set(0, 0.087, -0.13);
    root.add(glass);

    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.0022, 8, 8), glowMat);
    dot.position.set(0, 0.087, -0.13);
    root.add(dot);
  }

  if (att.BARREL === 'barrel_rifled_accel') {
    const sup = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.13, 16), anodizedMat);
    sup.rotation.x = Math.PI / 2;
    sup.position.set(0, 0.016, -0.68);
    root.add(sup);
  } else if (att.BARREL === 'barrel_scatter_choke') {
    const choke = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.034, 0.065), anodizedMat);
    choke.position.set(0, 0.018, -0.60);
    root.add(choke);
  }

  if (att.CORE_BATTERY) {
    const cellColor = att.CORE_BATTERY === 'core_overclock' ? 0xff5e4d : 0x7fe3f2;
    const cellMat = new THREE.MeshStandardMaterial({ color: cellColor, emissive: cellColor, emissiveIntensity: 1.5 });
    const cell = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.018, 0.068), cellMat);
    cell.position.set(0, -0.016, -0.16);
    root.add(cell);
  }

  if (att.COOLING_SHROUD) {
    const finCount = att.COOLING_SHROUD === 'shroud_thermal_sink' ? 5 : 3;
    for (let i = 0; i < finCount; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.005, 0.010), heatMat);
      fin.position.set(0, 0.014, -0.26 - i * 0.025);
      root.add(fin);
    }
  }

  if (att.GRIP) {
    const fg = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.068, 12), polymerMat);
    fg.rotation.x = att.GRIP === 'grip_quickdraw' ? -0.35 : 0.08;
    fg.position.set(0, -0.042, -0.32);
    root.add(fg);
  }

  const muzzleZ = isRail ? -0.80 : isSmg ? -0.30 : -0.65;
  const muzzlePos = new THREE.Vector3(0, 0.018, muzzleZ);
  const flashMat = new THREE.MeshBasicMaterial({
    color: accent,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  const muzzleFlash = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 10), flashMat);
  muzzleFlash.position.copy(muzzlePos);
  root.add(muzzleFlash);

  // Real-time muzzle flash PointLight that illuminates gun & surroundings!
  const muzzleLight = new THREE.PointLight(accent, 0, 3.5);
  muzzleLight.position.copy(muzzlePos);
  root.add(muzzleLight);

  return {
    root,
    heatMat,
    glowMat,
    muzzleFlash,
    muzzleLight,
    muzzleLocalPos: muzzlePos,
    baseAccent: accent
  };
}

/**
 * Builds Light Wars AR Quadcopter Drones with shadows & turbofan ducts.
 */
export function buildPveEnemyMesh(entity) {
  const archId = entity.archetypeId;
  const group = new THREE.Group();
  const rotors = [];
  group.userData = { entityId: entity.entityId, archetypeId: archId, targetKind: 'PVE_ENTITY', rotors };

  const metalBump = getBrushedMetalBump();
  const whiteShellMat = new THREE.MeshStandardMaterial({
    color: 0xe8eff7,
    metalness: 0.25,
    roughness: 0.24
  });
  const gunmetalMat = new THREE.MeshStandardMaterial({
    color: 0x202938,
    metalness: 0.80,
    roughness: 0.28,
    bumpMap: metalBump,
    bumpScale: 0.002
  });
  const darkBezelMat = new THREE.MeshStandardMaterial({
    color: 0x0c121d,
    metalness: 0.86,
    roughness: 0.22
  });
  const amberLedMat = new THREE.MeshStandardMaterial({
    color: 0xfde047,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.7
  });
  const eyeColor = archId === 'drone_shield' ? 0x38bdf8 : archId === 'drone_bomber' ? 0xff3d00 : 0xef4444;
  const redEyeMat = new THREE.MeshStandardMaterial({
    color: eyeColor,
    emissive: eyeColor,
    emissiveIntensity: 2.6
  });
  const rotorDiscMat = new THREE.MeshBasicMaterial({
    color: 0x94a3b8,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide
  });
  const bladeMat = new THREE.MeshBasicMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide
  });

  if (archId === 'boss_dreadnought') {
    const mainHull = tagSubMesh(new THREE.Mesh(new THREE.SphereGeometry(0.92, 24, 16), whiteShellMat), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'HULL',
      subPartId: 'MAIN'
    });
    mainHull.scale.set(1.5, 0.58, 1.15);
    mainHull.castShadow = true;
    group.add(mainHull);

    const armorBelly = tagSubMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.65, 0.45, 20), gunmetalMat), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'HULL',
      subPartId: 'MAIN'
    });
    armorBelly.position.y = -0.25;
    armorBelly.castShadow = true;
    group.add(armorBelly);

    const haloRing = tagSubMesh(new THREE.Mesh(new THREE.TorusGeometry(1.28, 0.08, 12, 36), gunmetalMat), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'HULL',
      subPartId: 'MAIN'
    });
    haloRing.rotation.x = Math.PI / 2.2;
    group.add(haloRing);
    rotors.push(haloRing);

    const core = tagSubMesh(new THREE.Mesh(new THREE.SphereGeometry(0.36, 20, 20), redEyeMat), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'CORE_WEAKPOINT',
      subPartId: 'MAIN'
    });
    core.position.set(0, 0, 0.78);
    group.add(core);
    group.userData.coreMat = redEyeMat;

    const genMatL = new THREE.MeshStandardMaterial({ color: 0x7fe3f2, emissive: 0x00e5ff, emissiveIntensity: 1.6 });
    const genMatR = new THREE.MeshStandardMaterial({ color: 0x7fe3f2, emissive: 0x00e5ff, emissiveIntensity: 1.6 });
    const leftGen = tagSubMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.56, 16), genMatL), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'HULL',
      subPartId: 'LEFT_SHIELD_GEN'
    });
    leftGen.position.set(-1.42, 0.1, 0.2);
    group.add(leftGen);

    const rightGen = tagSubMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.56, 16), genMatR), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'HULL',
      subPartId: 'RIGHT_SHIELD_GEN'
    });
    rightGen.position.set(1.42, 0.1, 0.2);
    group.add(rightGen);

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(1.6, 22, 16),
      new THREE.MeshBasicMaterial({
        map: getHexShieldTexture(),
        color: 0x7fe3f2,
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    group.add(dome);
    group.userData.leftGen = leftGen;
    group.userData.rightGen = rightGen;
    group.userData.dome = dome;
  } else {
    const isBomber = archId === 'drone_bomber';
    const isShield = archId === 'drone_shield';
    const shellMat = isBomber
      ? new THREE.MeshStandardMaterial({ color: 0x991b1b, metalness: 0.42, roughness: 0.30 })
      : isShield
        ? new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.45, roughness: 0.28 })
        : whiteShellMat;

    const rimLedMat = isShield
      ? new THREE.MeshStandardMaterial({ color: 0x7fe3f2, emissive: 0x00e5ff, emissiveIntensity: 1.8 })
      : isBomber
        ? new THREE.MeshStandardMaterial({ color: 0xff5e4d, emissive: 0xff2a00, emissiveIntensity: 2.0 })
        : amberLedMat;

    const cyanVentMat = new THREE.MeshStandardMaterial({ color: 0x7fe3f2, emissive: 0x38bdf8, emissiveIntensity: 2.0 });
    const silverMat = new THREE.MeshStandardMaterial({ color: 0xb8c4d4, metalness: 0.85, roughness: 0.24 });

    // 1. Angular Beveled Octagonal/Hex White Top Armor Cap (matching Light Wars AR screenshot!)
    const topCap = tagSubMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.27, 0.115, 6), shellMat), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'HULL',
      subPartId: 'MAIN'
    });
    topCap.rotation.y = Math.PI / 6;
    topCap.scale.set(1.18, 1.0, 1.28);
    topCap.position.y = 0.055;
    topCap.castShadow = true;
    group.add(topCap);

    // Beveled Dark Gunmetal Lower Fuselage
    const lowerBody = tagSubMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.265, 0.17, 0.115, 6), gunmetalMat), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'HULL',
      subPartId: 'MAIN'
    });
    lowerBody.rotation.y = Math.PI / 6;
    lowerBody.scale.set(1.16, 1.0, 1.26);
    lowerBody.position.y = -0.055;
    lowerBody.castShadow = true;
    group.add(lowerBody);

    // Cyan front corner vent LEDs (seen on white drone corners in screenshot!)
    for (const vx of [-0.165, 0.165]) {
      const vent = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.020, 0.032), cyanVentMat);
      vent.position.set(vx, 0.038, 0.285);
      vent.rotation.y = vx < 0 ? -0.45 : 0.45;
      group.add(vent);
    }

    // 2. Front Recessed Camera Housing + Silver Ring + Glowing Red Scanner Eye
    const camBox = tagSubMesh(new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.14, 0.10), darkBezelMat), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'HULL',
      subPartId: 'MAIN'
    });
    camBox.position.set(0, -0.02, 0.25);
    group.add(camBox);

    const silverRing = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.032, 22), silverMat);
    silverRing.rotation.x = Math.PI / 2;
    silverRing.position.set(0, -0.02, 0.295);
    group.add(silverRing);

    const eye = tagSubMesh(new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 16), redEyeMat), {
      entityId: entity.entityId,
      targetKind: 'PVE_ENTITY',
      hitboxZone: 'CORE_WEAKPOINT',
      subPartId: 'MAIN'
    });
    eye.position.set(0, -0.02, 0.305);
    group.add(eye);

    // 3. Underslung Turret Mount + Twin Silver Autocannons
    const turretPod = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.075, 0.18), gunmetalMat);
    turretPod.position.set(0, -0.145, 0.05);
    turretPod.castShadow = true;
    group.add(turretPod);
    for (const bx of [-0.058, 0.058]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.022, 0.24, 12), silverMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(bx, -0.15, 0.18);
      group.add(barrel);
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.032, 12), darkBezelMat);
      tip.rotation.x = Math.PI / 2;
      tip.position.set(bx, -0.15, 0.29);
      group.add(tip);
    }

    // 4. Wide-Spread Thick Turbofan Rotor Ducts + 4 Segmented Yellow/Amber Rim Lights
    const armCoords = [
      [-0.48, 0.055, -0.34],
      [0.48, 0.055, -0.34],
      [-0.48, 0.055, 0.32],
      [0.48, 0.055, 0.32]
    ];
    for (const [ax, ay, az] of armCoords) {
      const arm = tagSubMesh(new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.042, 0.52), silverMat), {
        entityId: entity.entityId,
        targetKind: 'PVE_ENTITY',
        hitboxZone: 'HULL',
        subPartId: 'MAIN'
      });
      arm.position.set(ax * 0.48, ay * 0.5, az * 0.48);
      arm.lookAt(ax, ay, az);
      arm.castShadow = true;
      group.add(arm);

      // Thick chunky outer duct shroud
      const outerWall = new THREE.Mesh(new THREE.CylinderGeometry(0.245, 0.235, 0.088, 26, 1, true), darkBezelMat);
      outerWall.material.side = THREE.DoubleSide;
      outerWall.position.set(ax, ay, az);
      outerWall.castShadow = true;
      group.add(outerWall);

      const innerWall = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.205, 0.088, 26, 1, true), gunmetalMat);
      innerWall.material.side = THREE.DoubleSide;
      innerWall.position.set(ax, ay, az);
      group.add(innerWall);

      const topBevel = new THREE.Mesh(new THREE.TorusGeometry(0.225, 0.022, 8, 26), gunmetalMat);
      topBevel.rotation.x = Math.PI / 2;
      topBevel.position.set(ax, ay + 0.042, az);
      group.add(topBevel);

      const botBevel = new THREE.Mesh(new THREE.TorusGeometry(0.220, 0.018, 8, 26), darkBezelMat);
      botBevel.rotation.x = Math.PI / 2;
      botBevel.position.set(ax, ay - 0.042, az);
      group.add(botBevel);

      // 4 Distinct Segmented Glowing Yellow-Amber LED Bars around each duct (just like screenshot!)
      for (let seg = 0; seg < 4; seg++) {
        const arc = new THREE.Mesh(
          new THREE.TorusGeometry(0.244, 0.011, 6, 12, Math.PI * 0.26),
          rimLedMat
        );
        arc.rotation.x = Math.PI / 2;
        arc.rotation.z = seg * (Math.PI / 2) + 0.28;
        arc.position.set(ax, ay, az);
        group.add(arc);
      }

      // Silver center motor hub cap + spinning rotor blades
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.06, 14), silverMat);
      hub.position.set(ax, ay + 0.01, az);
      group.add(hub);

      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.20, 22), rotorDiscMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(ax, ay + 0.005, az);
      group.add(disc);

      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.006, 0.036), bladeMat);
      blade.position.set(ax, ay + 0.01, az);
      group.add(blade);
      rotors.push(blade);
    }

    if (archId === 'drone_shield') {
      const shieldMat = new THREE.MeshBasicMaterial({
        map: getHexShieldTexture(),
        color: 0x7fe3f2,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const shieldArc = tagSubMesh(
        new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 0.90, 20, 1, true, -Math.PI * 0.32, Math.PI * 0.64), shieldMat),
        {
          entityId: entity.entityId,
          targetKind: 'PVE_ENTITY',
          hitboxZone: 'SHIELD',
          subPartId: 'MAIN'
        }
      );
      shieldArc.position.set(0, 0, 0.16);
      group.add(shieldArc);
    }
  }

  return group;
}

/**
 * Builds sculpted 3D gadget meshes: frag_grenade, micro_rocket, flash_bang, cooldown_device.
 */
export function buildGadgetMesh(gadgetId) {
  const group = new THREE.Group();
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.85, roughness: 0.28 });

  if (gadgetId === 'frag_grenade') {
    const oliveMat = new THREE.MeshStandardMaterial({ color: 0x3f4f36, metalness: 0.35, roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.085, 14, 12), oliveMat);
    body.scale.set(0.9, 1.18, 0.9);
    body.castShadow = true;
    group.add(body);

    // Ribbed fragmentation bands
    for (const ry of [-0.04, 0, 0.04]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.006, 6, 14), metalMat);
      band.rotation.x = Math.PI / 2;
      band.position.y = ry;
      group.add(band);
    }
    // Fuse neck + spoon lever + blinking red LED
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.028, 0.035, 10), metalMat);
    neck.position.y = 0.105;
    group.add(neck);
    const spoon = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.09, 0.022), metalMat);
    spoon.position.set(0.045, 0.06, 0);
    spoon.rotation.z = -0.25;
    group.add(spoon);
    const ledMat = new THREE.MeshBasicMaterial({ color: 0xff2a00 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), ledMat);
    led.position.set(0, 0.125, 0);
    group.add(led);
    group.userData.fuseLed = ledMat;
  } else if (gadgetId === 'micro_rocket') {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.30, 12), metalMat);
    body.rotation.x = Math.PI / 2;
    group.add(body);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.09, 12), new THREE.MeshStandardMaterial({ color: 0xff3d00, emissive: 0xff3d00, emissiveIntensity: 0.6 }));
    nose.rotation.x = -Math.PI / 2;
    nose.position.z = -0.19;
    group.add(nose);
    const thruster = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
    thruster.position.z = 0.16;
    group.add(thruster);
  } else if (gadgetId === 'flash_bang') {
    const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.048, 0.16, 14), metalMat);
    group.add(canister);
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(0.051, 0.051, 0.035, 14),
      new THREE.MeshBasicMaterial({ color: 0x7fe3f2 })
    );
    group.add(band);
  } else {
    // cooldown_device cryo puck
    const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.055, 16), metalMat);
    group.add(puck);
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.065, 16),
      new THREE.MeshBasicMaterial({ color: 0x00e5ff })
    );
    group.add(core);
  }

  return group;
}

/**
 * Builds Full Hierarchical Skeletal Tactical Operative with 2-Bone Knee Bend & Aiming Arms.
 */
export function buildPvpPlayerMesh(player) {
  const color = new THREE.Color(player.markerColorHex || '#7FE3F2');
  const group = new THREE.Group();

  const clothMat = new THREE.MeshStandardMaterial({
    color: 0x263140,
    metalness: 0.08,
    roughness: 0.84,
    bumpMap: getStippledGripBump(),
    bumpScale: 0.003
  });
  const plateMat = new THREE.MeshStandardMaterial({
    color: 0x181f29,
    metalness: 0.65,
    roughness: 0.38,
    bumpMap: getBrushedMetalBump(),
    bumpScale: 0.002
  });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0x8d6e5a, roughness: 0.75 });
  const vestMat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.6 });

  const hipGroup = new THREE.Group();
  group.add(hipGroup);

  const spineGroup = new THREE.Group();
  spineGroup.position.set(0, -0.46, 0);
  hipGroup.add(spineGroup);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.50, 0);
  spineGroup.add(headGroup);

  // Helmet + Face + Tactical Goggles
  const helmet = tagSubMesh(new THREE.Mesh(new THREE.SphereGeometry(0.145, 18, 14), plateMat), {
    playerId: player.playerId,
    targetKind: 'PVP_PLAYER',
    hitZone: 'HEAD'
  });
  helmet.scale.set(0.95, 1.0, 1.08);
  helmet.position.set(0, 0.07, 0);
  helmet.castShadow = true;
  headGroup.add(helmet);

  const face = tagSubMesh(new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.08, 6, 12), skinMat), {
    playerId: player.playerId,
    targetKind: 'PVP_PLAYER',
    hitZone: 'HEAD'
  });
  face.position.set(0, 0.0, -0.02);
  headGroup.add(face);

  const goggles = tagSubMesh(new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.055, 0.09), vestMat), {
    playerId: player.playerId,
    targetKind: 'PVP_PLAYER',
    hitZone: 'HEAD'
  });
  goggles.position.set(0, 0.04, -0.105);
  headGroup.add(goggles);

  // Torso + Plate Carrier + Pouches
  const torso = tagSubMesh(new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.28, 6, 14), clothMat), {
    playerId: player.playerId,
    targetKind: 'PVP_PLAYER',
    hitZone: 'TORSO'
  });
  torso.scale.set(1.18, 1, 0.75);
  torso.position.set(0, 0.18, 0);
  torso.castShadow = true;
  spineGroup.add(torso);

  const plate = tagSubMesh(new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.30, 0.25), plateMat), {
    playerId: player.playerId,
    targetKind: 'PVP_PLAYER',
    hitZone: 'TORSO'
  });
  plate.position.set(0, 0.22, -0.01);
  plate.castShadow = true;
  spineGroup.add(plate);

  const vestStrip = tagSubMesh(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.035, 0.265), vestMat), {
    playerId: player.playerId,
    targetKind: 'PVP_PLAYER',
    hitZone: 'TORSO'
  });
  vestStrip.position.set(0, 0.27, -0.01);
  spineGroup.add(vestStrip);

  for (const px of [-0.08, 0, 0.08]) {
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.085, 0.045), clothMat);
    pouch.position.set(px, 0.12, -0.14);
    spineGroup.add(pouch);
  }

  // Arms + Rifle Rig Group (aims with spine)
  const armsGroup = new THREE.Group();
  armsGroup.position.set(0, 0.32, 0);
  spineGroup.add(armsGroup);

  for (const sx of [-0.22, 0.22]) {
    const shoulder = tagSubMesh(new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 10), clothMat), {
      playerId: player.playerId,
      targetKind: 'PVP_PLAYER',
      hitZone: 'LIMB'
    });
    shoulder.position.set(sx, 0, 0);
    armsGroup.add(shoulder);

    const arm = tagSubMesh(new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.28, 4, 10), clothMat), {
      playerId: player.playerId,
      targetKind: 'PVP_PLAYER',
      hitZone: 'LIMB'
    });
    arm.position.set(sx * 0.85, -0.14, -0.13);
    arm.rotation.set(0.95, sx > 0 ? 0.28 : -0.35, 0);
    arm.castShadow = true;
    armsGroup.add(arm);
  }

  const rifleBody = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.07, 0.48), plateMat);
  rifleBody.position.set(0.05, -0.16, -0.36);
  rifleBody.castShadow = true;
  armsGroup.add(rifleBody);
  const rifleOptic = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.032, 0.06), vestMat);
  rifleOptic.position.set(0.05, -0.11, -0.32);
  armsGroup.add(rifleOptic);

  // 2-Bone Knee-Bending Legs (hipPivot -> thigh + kneePivot -> shin + boot)
  const makeLeg = (sx) => {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(sx, -0.52, 0);

    const thigh = tagSubMesh(new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.28, 4, 10), clothMat), {
      playerId: player.playerId,
      targetKind: 'PVP_PLAYER',
      hitZone: 'LIMB'
    });
    thigh.position.y = -0.18;
    thigh.castShadow = true;
    hipPivot.add(thigh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -0.36, 0);
    hipPivot.add(kneePivot);

    const kneePad = tagSubMesh(new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.08), plateMat), {
      playerId: player.playerId,
      targetKind: 'PVP_PLAYER',
      hitZone: 'LIMB'
    });
    kneePad.position.set(0, 0, -0.04);
    kneePivot.add(kneePad);

    const shin = tagSubMesh(new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.28, 4, 10), clothMat), {
      playerId: player.playerId,
      targetKind: 'PVP_PLAYER',
      hitZone: 'LIMB'
    });
    shin.position.y = -0.18;
    shin.castShadow = true;
    kneePivot.add(shin);

    const boot = tagSubMesh(new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.10, 0.20), plateMat), {
      playerId: player.playerId,
      targetKind: 'PVP_PLAYER',
      hitZone: 'LIMB'
    });
    boot.position.set(0, -0.38, -0.035);
    boot.castShadow = true;
    kneePivot.add(boot);

    hipGroup.add(hipPivot);
    return { hipPivot, kneePivot };
  };

  const leftLeg = makeLeg(-0.105);
  const rightLeg = makeLeg(0.105);

  group.userData = {
    playerId: player.playerId,
    targetKind: 'PVP_PLAYER',
    animParts: { hipGroup, spineGroup, headGroup, armsGroup, leftLeg, rightLeg },
    lastPos: new THREE.Vector3(),
    walkPhase: Math.random() * 6.28,
    hitFlinch: 0
  };

  return group;
}

export function buildSupplyDropMesh(drop) {
  const def = SUPPLY_DROP_CATALOG[drop.dropType] || SUPPLY_DROP_CATALOG.DROP_AMMO_COOLING;
  const color = new THREE.Color(def.color);
  const group = new THREE.Group();
  group.userData = { dropId: drop.dropId };

  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.35, 3.6, 16, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false })
  );
  beam.position.y = 1.8;
  group.add(beam);

  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.55, 0.72, 24),
    new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  group.add(ring);

  const crate = new THREE.Mesh(
    new THREE.BoxGeometry(0.46, 0.46, 0.46),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, emissive: color, emissiveIntensity: 0.85, metalness: 0.75, roughness: 0.25 })
  );
  crate.position.y = 0.9;
  crate.castShadow = true;
  group.add(crate);
  group.userData.crate = crate;

  return group;
}
