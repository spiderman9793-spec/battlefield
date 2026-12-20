import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

const loader = new GLTFLoader();
let cachedGltf = null;
let loadPromise = null;

function tagSubMesh(mesh, meta) {
  mesh.userData = { ...mesh.userData, ...meta };
  return mesh;
}

export async function preloadCharacterModel() {
  if (cachedGltf) return cachedGltf;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const gltf = await loader.loadAsync('/models/soldier.glb');
      cachedGltf = gltf;
      return gltf;
    } catch {
      return null;
    }
  })();

  return loadPromise;
}

export function getCachedCharacterGltf() {
  return cachedGltf;
}

/**
 * Instantiates a skeletal-animated rigged human operative with Idle/Walk/Run blending,
 * bone-attached head/torso hitboxes, team AR vest beacon, and hit-flinch animation.
 */
export function buildRiggedCharacterInstance(player, fallbackBuilder) {
  const gltf = cachedGltf;
  if (!gltf) {
    return fallbackBuilder(player);
  }

  const root = new THREE.Group();
  const model = SkeletonUtils.clone(gltf.scene);

  // Normalize scale to ~1.78m standing height & align boots to floor (y = -1.55 relative to eye root)
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const rawH = Math.max(0.1, box.max.y - box.min.y);
  const scale = 1.78 / rawH;
  model.scale.setScalar(scale);
  model.position.set(0, -1.55 - box.min.y * scale, 0);
  // Soldier.glb faces -Z natively matching Three.js forward convention
  root.add(model);

  const color = new THREE.Color(player.markerColorHex || '#FF3D00');
  let headBone = null;
  let spineBone = null;
  let rightArmBone = null;
  let leftArmBone = null;

  model.traverse((obj) => {
    if (obj.isMesh || obj.isSkinnedMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      tagSubMesh(obj, {
        playerId: player.playerId,
        targetKind: 'PVP_PLAYER',
        hitZone: 'TORSO'
      });
    }
    if (obj.isBone) {
      const n = obj.name.toLowerCase();
      if (!headBone && n.includes('head')) headBone = obj;
      if (!spineBone && (n.includes('spine2') || n.includes('spine1') || n.includes('chest'))) spineBone = obj;
      if (!rightArmBone && n.includes('rightarm') && !n.includes('fore')) rightArmBone = obj;
      if (!leftArmBone && n.includes('leftarm') && !n.includes('fore')) leftArmBone = obj;
    }
  });

  // Bone-attached invisible precision HEAD hitbox + glowing AR visor strip
  const invisMat = new THREE.MeshBasicMaterial({ visible: false });
  if (headBone) {
    const headHit = tagSubMesh(new THREE.Mesh(new THREE.SphereGeometry(0.16 / scale, 8, 8), invisMat), {
      playerId: player.playerId,
      targetKind: 'PVP_PLAYER',
      hitZone: 'HEAD'
    });
    headHit.position.set(0, 0.08 / scale, 0);
    headBone.add(headHit);

    const visorRing = new THREE.Mesh(
      new THREE.BoxGeometry(0.15 / scale, 0.03 / scale, 0.045 / scale),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.0 })
    );
    visorRing.position.set(0, 0.05 / scale, -0.125 / scale);
    headBone.add(visorRing);
  }

  // Visible Tactical Carbine held ready at chest/shoulder aiming forward (-Z) + Team AR Vest Strip
  let gunMuzzleNode = null;
  if (spineBone) {
    const vestBadge = new THREE.Mesh(
      new THREE.BoxGeometry(0.20 / scale, 0.042 / scale, 0.04 / scale),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.0 })
    );
    vestBadge.position.set(0, 0.09 / scale, -0.155 / scale);
    spineBone.add(vestBadge);

    const gunGroup = new THREE.Group();
    gunGroup.position.set(0.16 / scale, 0.10 / scale, -0.26 / scale);
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.85, roughness: 0.24 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.9, roughness: 0.20 });
    const glowMat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.6 });

    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.062 / scale, 0.092 / scale, 0.40 / scale), gunMat);
    gunGroup.add(receiver);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.017 / scale, 0.019 / scale, 0.36 / scale, 10), steelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.020 / scale, -0.32 / scale);
    gunGroup.add(barrel);

    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.036 / scale, 0.15 / scale, 0.058 / scale), gunMat);
    mag.rotation.x = 0.18;
    mag.position.set(0, -0.095 / scale, -0.04 / scale);
    gunGroup.add(mag);

    const optic = new THREE.Mesh(new THREE.BoxGeometry(0.044 / scale, 0.044 / scale, 0.10 / scale), gunMat);
    optic.position.set(0, 0.068 / scale, 0.02 / scale);
    gunGroup.add(optic);

    const muzzleGlow = new THREE.Mesh(new THREE.SphereGeometry(0.030 / scale, 8, 8), glowMat);
    muzzleGlow.position.set(0, 0.020 / scale, -0.50 / scale);
    gunGroup.add(muzzleGlow);

    gunMuzzleNode = new THREE.Object3D();
    gunMuzzleNode.position.set(0, 0.020 / scale, -0.54 / scale);
    gunGroup.add(gunMuzzleNode);

    spineBone.add(gunGroup);
  }

  // Setup AnimationMixer with Idle / Walk / Run cross-fading
  const mixer = new THREE.AnimationMixer(model);
  const actions = {};
  for (const clip of gltf.animations || []) {
    const action = mixer.clipAction(clip);
    actions[clip.name.toLowerCase()] = action;
  }

  const idleAct = actions.idle || Object.values(actions)[0] || null;
  const walkAct = actions.walk || actions.run || idleAct;
  const runAct = actions.run || walkAct;

  let activeAction = idleAct;
  if (activeAction) {
    activeAction.play();
  }

  const switchTo = (nextAct, duration = 0.22) => {
    if (!nextAct || nextAct === activeAction) return;
    nextAct.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (activeAction) activeAction.crossFadeTo(nextAct, duration, true);
    activeAction = nextAct;
  };

  root.userData = {
    playerId: player.playerId,
    targetKind: 'PVP_PLAYER',
    isRiggedGltf: true,
    mixer,
    spineBone,
    headBone,
    gunMuzzleNode,
    actions: { idleAct, walkAct, runAct },
    switchTo,
    lastPos: new THREE.Vector3(),
    hitFlinch: 0
  };

  return root;
}
