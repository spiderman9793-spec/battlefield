/**
 * Canonical Real Arena Weapon, Gunsmith, Gadget, ArmoryRules, PvE & Supply Drop Catalog.
 * Pure ES module shared by both authoritative Node.js server and browser client.
 */

export const PROTOCOL_VERSION = '1.0.0';

export const TEAM_COLORS = {
  NONE: '#38BDF8',
  TEAM_ALPHA: '#00E5FF',
  TEAM_BRAVO: '#FF3D00'
};

export const FFA_PALETTE = [
  '#00E5FF',
  '#FF3D00',
  '#A855F7',
  '#22C55E',
  '#FACC15',
  '#EC4899'
];

export const WEAPON_CATALOG = {
  blaster_pulse_rifle: {
    weaponId: 'blaster_pulse_rifle',
    displayName: 'GEPARD Pulse Rifle',
    archetype: 'AUTO_RIFLE',
    description: 'Balanced full-auto tactical AR rifle with crisp ADS sight.',
    fireMode: 'AUTO',
    accentColor: '#00E5FF',
    allowedSlots: ['OPTIC', 'BARREL', 'CORE_BATTERY', 'COOLING_SHROUD', 'GRIP'],
    baseStats: {
      baseDamage: 20,
      headshotMultiplier: 1.6,
      fireRateRpm: 600,
      pelletsPerShot: 1,
      maxAmmoCharge: 30,
      ammoCostPerShot: 1,
      reloadDurationMs: 1600,
      heatPerShotPct: 6.5,
      coolingRatePctPerSec: 18,
      coolDelayMs: 350,
      overheatRecoveryPct: 30,
      hipSpreadDeg: 2.4,
      adsSpreadDeg: 0.6,
      adsFovDeg: 51,
      adsTransitionMs: 180,
      effectiveRangeM: 25
    }
  },
  blaster_scatter_shotgun: {
    weaponId: 'blaster_scatter_shotgun',
    displayName: 'BREAKER Scattergun',
    archetype: 'SHOTGUN',
    description: 'Close-quarters 8-pellet scatter blaster. Devastating at room range.',
    fireMode: 'SEMI',
    accentColor: '#FF6B00',
    allowedSlots: ['OPTIC', 'BARREL', 'CORE_BATTERY', 'COOLING_SHROUD', 'GRIP'],
    baseStats: {
      baseDamage: 12,
      headshotMultiplier: 1.4,
      fireRateRpm: 85,
      pelletsPerShot: 8,
      maxAmmoCharge: 8,
      ammoCostPerShot: 1,
      reloadDurationMs: 2100,
      heatPerShotPct: 24,
      coolingRatePctPerSec: 16,
      coolDelayMs: 450,
      overheatRecoveryPct: 30,
      hipSpreadDeg: 6.5,
      adsSpreadDeg: 4.2,
      adsFovDeg: 58,
      adsTransitionMs: 220,
      effectiveRangeM: 10
    }
  },
  blaster_precision_rail: {
    weaponId: 'blaster_precision_rail',
    displayName: 'LONGBOW Onyx Rail',
    archetype: 'RAIL_MARKSMAN',
    description: 'High-impact marksman blaster; punches 25% chip through shields.',
    fireMode: 'SEMI',
    accentColor: '#C084FC',
    allowedSlots: ['OPTIC', 'BARREL', 'CORE_BATTERY', 'COOLING_SHROUD', 'GRIP'],
    baseStats: {
      baseDamage: 68,
      headshotMultiplier: 1.75,
      fireRateRpm: 55,
      pelletsPerShot: 1,
      maxAmmoCharge: 6,
      ammoCostPerShot: 1,
      reloadDurationMs: 2300,
      heatPerShotPct: 34,
      coolingRatePctPerSec: 14,
      coolDelayMs: 550,
      overheatRecoveryPct: 30,
      hipSpreadDeg: 3.2,
      adsSpreadDeg: 0.15,
      adsFovDeg: 36,
      adsTransitionMs: 260,
      effectiveRangeM: 40
    }
  },
  blaster_rapid_smg: {
    weaponId: 'blaster_rapid_smg',
    displayName: 'VIPER Rapid SMG',
    archetype: 'SMG',
    description: '900 RPM close-range sidearm shredder with fast cooling.',
    fireMode: 'AUTO',
    accentColor: '#22C55E',
    allowedSlots: ['OPTIC', 'BARREL', 'CORE_BATTERY', 'COOLING_SHROUD', 'GRIP'],
    baseStats: {
      baseDamage: 13,
      headshotMultiplier: 1.5,
      fireRateRpm: 900,
      pelletsPerShot: 1,
      maxAmmoCharge: 40,
      ammoCostPerShot: 1,
      reloadDurationMs: 1450,
      heatPerShotPct: 4.5,
      coolingRatePctPerSec: 22,
      coolDelayMs: 280,
      overheatRecoveryPct: 30,
      hipSpreadDeg: 3.6,
      adsSpreadDeg: 1.4,
      adsFovDeg: 55,
      adsTransitionMs: 150,
      effectiveRangeM: 15
    }
  }
};

export const ATTACHMENT_CATALOG = {
  // OPTIC
  optic_reflex_holo: {
    attachmentId: 'optic_reflex_holo',
    displayName: 'Reflex Holo Sight',
    slot: 'OPTIC',
    description: '-10% ADS time, 1.2x clean holo frame',
    compatibleWeapons: ['blaster_pulse_rifle', 'blaster_scatter_shotgun', 'blaster_precision_rail', 'blaster_rapid_smg'],
    adsZoomFactor: 1.2,
    modifiers: [{ stat: 'adsStability', mode: 'MULTIPLICATIVE', delta: 0.08 }]
  },
  optic_marksman_2x: {
    attachmentId: 'optic_marksman_2x',
    displayName: 'Marksman 2x Prism',
    slot: 'OPTIC',
    description: '+15% ADS stability, 2.0x zoom optic',
    compatibleWeapons: ['blaster_pulse_rifle', 'blaster_precision_rail', 'blaster_rapid_smg'],
    adsZoomFactor: 2.0,
    modifiers: [{ stat: 'adsStability', mode: 'MULTIPLICATIVE', delta: 0.15 }]
  },
  // BARREL
  barrel_rifled_accel: {
    attachmentId: 'barrel_rifled_accel',
    displayName: 'Rifled Accelerator',
    slot: 'BARREL',
    description: '+10% range & +5% dmg, +8% heat/shot',
    compatibleWeapons: ['blaster_pulse_rifle', 'blaster_precision_rail', 'blaster_rapid_smg'],
    adsZoomFactor: 1.0,
    modifiers: [
      { stat: 'damage', mode: 'MULTIPLICATIVE', delta: 0.05 },
      { stat: 'heatCapacity', mode: 'MULTIPLICATIVE', delta: -0.08 }
    ]
  },
  barrel_scatter_choke: {
    attachmentId: 'barrel_scatter_choke',
    displayName: 'Vortex Choke',
    slot: 'BARREL',
    description: '-20% hip & ADS spread bloom',
    compatibleWeapons: ['blaster_scatter_shotgun', 'blaster_pulse_rifle', 'blaster_rapid_smg'],
    adsZoomFactor: 1.0,
    modifiers: [{ stat: 'adsStability', mode: 'MULTIPLICATIVE', delta: 0.20 }]
  },
  // CORE_BATTERY
  core_high_cap: {
    attachmentId: 'core_high_cap',
    displayName: 'High-Cap Plasma Cell',
    slot: 'CORE_BATTERY',
    description: '+25% ammo capacity, +10% reload duration',
    compatibleWeapons: ['blaster_pulse_rifle', 'blaster_scatter_shotgun', 'blaster_precision_rail', 'blaster_rapid_smg'],
    adsZoomFactor: 1.0,
    modifiers: [{ stat: 'heatCapacity', mode: 'MULTIPLICATIVE', delta: 0.05 }],
    ammoCapacityMult: 1.25,
    reloadMult: 1.1
  },
  core_overclock: {
    attachmentId: 'core_overclock',
    displayName: 'Overclock Core',
    slot: 'CORE_BATTERY',
    description: '+8% damage, -15% ammo capacity',
    compatibleWeapons: ['blaster_pulse_rifle', 'blaster_scatter_shotgun', 'blaster_precision_rail', 'blaster_rapid_smg'],
    adsZoomFactor: 1.0,
    modifiers: [{ stat: 'damage', mode: 'MULTIPLICATIVE', delta: 0.08 }],
    ammoCapacityMult: 0.85,
    reloadMult: 0.95
  },
  // COOLING_SHROUD
  shroud_cryo_vent: {
    attachmentId: 'shroud_cryo_vent',
    displayName: 'Cryo Vent Manifold',
    slot: 'COOLING_SHROUD',
    description: '+20% thermal cooling rate',
    compatibleWeapons: ['blaster_pulse_rifle', 'blaster_scatter_shotgun', 'blaster_precision_rail', 'blaster_rapid_smg'],
    adsZoomFactor: 1.0,
    modifiers: [{ stat: 'coolingRate', mode: 'MULTIPLICATIVE', delta: 0.20 }]
  },
  shroud_thermal_sink: {
    attachmentId: 'shroud_thermal_sink',
    displayName: 'Thermal Sink Fins',
    slot: 'COOLING_SHROUD',
    description: '+20% heat capacity before overheat',
    compatibleWeapons: ['blaster_pulse_rifle', 'blaster_scatter_shotgun', 'blaster_precision_rail', 'blaster_rapid_smg'],
    adsZoomFactor: 1.0,
    modifiers: [{ stat: 'heatCapacity', mode: 'MULTIPLICATIVE', delta: 0.20 }]
  },
  // GRIP
  grip_tactical_fore: {
    attachmentId: 'grip_tactical_fore',
    displayName: 'Tactical Foregrip',
    slot: 'GRIP',
    description: '-20% spread bloom',
    compatibleWeapons: ['blaster_pulse_rifle', 'blaster_scatter_shotgun', 'blaster_precision_rail', 'blaster_rapid_smg'],
    adsZoomFactor: 1.0,
    modifiers: [{ stat: 'adsStability', mode: 'MULTIPLICATIVE', delta: 0.20 }]
  },
  grip_quickdraw: {
    attachmentId: 'grip_quickdraw',
    displayName: 'Quickdraw Polymer Grip',
    slot: 'GRIP',
    description: '+8% fire rate responsiveness & faster ADS',
    compatibleWeapons: ['blaster_pulse_rifle', 'blaster_scatter_shotgun', 'blaster_precision_rail', 'blaster_rapid_smg'],
    adsZoomFactor: 1.0,
    modifiers: [
      { stat: 'fireRate', mode: 'MULTIPLICATIVE', delta: 0.06 },
      { stat: 'adsStability', mode: 'MULTIPLICATIVE', delta: 0.10 }
    ]
  }
};

export const UPGRADE_TIERS = {
  damage: { label: 'Damage Output', unit: '%', tiers: [0, 0.05, 0.10, 0.15] },
  fireRate: { label: 'Fire Cadence', unit: '%', tiers: [0, 0.05, 0.10, 0.15] },
  heatCapacity: { label: 'Heat Capacity', unit: '%', tiers: [0, 0.10, 0.20, 0.30] },
  coolingRate: { label: 'Cooling Rate', unit: '%', tiers: [0, 0.12, 0.24, 0.35] },
  adsStability: { label: 'ADS Stability', unit: '%', tiers: [0, 0.14, 0.28, 0.40] }
};

export const GADGET_CATALOG = {
  frag_grenade: {
    gadgetId: 'frag_grenade',
    displayName: 'Frag Grenade',
    category: 'EXPLOSIVE',
    description: 'Parabolic throw (1.6s fuse). 75->20 splash in 4.5m; flanks shields.',
    maxCharges: 2,
    startingCharges: 1,
    cooldownMs: 18000,
    fuseMs: 1600,
    projectileSpeedMps: 14,
    blastRadiusM: 4.5,
    maxDamage: 75,
    minDamage: 20,
    statusApplied: 'NONE',
    statusDurationMs: 0,
    heatVentPct: 0
  },
  micro_rocket: {
    gadgetId: 'micro_rocket',
    displayName: 'Micro Rocket',
    category: 'EXPLOSIVE',
    description: '28 m/s linear plasma rocket. 85 direct + 45 splash; 1.5x vs Boss Shields.',
    maxCharges: 2,
    startingCharges: 1,
    cooldownMs: 20000,
    fuseMs: 0,
    projectileSpeedMps: 28,
    blastRadiusM: 3.5,
    maxDamage: 85,
    minDamage: 15,
    splashMaxDamage: 45,
    statusApplied: 'NONE',
    statusDurationMs: 0,
    heatVentPct: 0
  },
  flash_bang: {
    gadgetId: 'flash_bang',
    displayName: 'Flash Bang',
    category: 'TACTICAL',
    description: '0.9s fuse optical burst (10m). Look away (>85°) to dodge!',
    maxCharges: 2,
    startingCharges: 1,
    cooldownMs: 16000,
    fuseMs: 900,
    projectileSpeedMps: 15,
    blastRadiusM: 10.0,
    maxDamage: 0,
    minDamage: 0,
    statusApplied: 'FLASHED',
    statusDurationMs: 2600,
    heatVentPct: 0
  },
  cooldown_device: {
    gadgetId: 'cooldown_device',
    displayName: 'Cooldown Device',
    category: 'TACTICAL',
    description: 'Instantly vents 100% heat, clears OVERHEAT & boosts cooling 2x for 6s.',
    maxCharges: 2,
    startingCharges: 1,
    cooldownMs: 22000,
    fuseMs: 0,
    projectileSpeedMps: 0,
    blastRadiusM: 1.5,
    maxDamage: 0,
    minDamage: 0,
    statusApplied: 'COOLDOWN_BOOST',
    statusDurationMs: 6000,
    heatVentPct: 100
  }
};

export const ARMORY_PRESETS = {
  STANDARD_OPEN: {
    rulePreset: 'STANDARD_OPEN',
    allowCustomAttachments: true,
    allowStatUpgrades: true,
    maxUpgradeTier: 3,
    allowExplosives: true,
    allowTacticalGadgets: true
  },
  BALANCED_TIER_CAP: {
    rulePreset: 'BALANCED_TIER_CAP',
    allowCustomAttachments: true,
    allowStatUpgrades: true,
    maxUpgradeTier: 1,
    allowExplosives: true,
    allowTacticalGadgets: true
  },
  NO_UPGRADES: {
    rulePreset: 'NO_UPGRADES',
    allowCustomAttachments: true,
    allowStatUpgrades: false,
    maxUpgradeTier: 0,
    allowExplosives: true,
    allowTacticalGadgets: true
  },
  STOCK_ONLY: {
    rulePreset: 'STOCK_ONLY',
    allowCustomAttachments: false,
    allowStatUpgrades: false,
    maxUpgradeTier: 0,
    allowExplosives: false,
    allowTacticalGadgets: false
  }
};

export const SUPPLY_DROP_CATALOG = {
  DROP_AMMO_COOLING: {
    dropType: 'DROP_AMMO_COOLING',
    label: 'Cryo Ammo Cell',
    color: '#00E5FF',
    durationMs: 12000,
    description: '100% Ammo + 0% Heat + 2x Cooling (12s)'
  },
  DROP_SHIELD_REPAIR: {
    dropType: 'DROP_SHIELD_REPAIR',
    label: 'Aegis Shield Pack',
    color: '#10B981',
    durationMs: 15000,
    description: 'Restore 100 HP + 50 Shield Overcharge'
  },
  DROP_ORDNANCE_PACK: {
    dropType: 'DROP_ORDNANCE_PACK',
    label: 'Ordnance Resupply',
    color: '#F59E0B',
    durationMs: 0,
    description: '+1 Explosive & +1 Tactical Charge'
  },
  DROP_OVERCHARGE: {
    dropType: 'DROP_OVERCHARGE',
    label: 'Core Overcharge',
    color: '#EC4899',
    durationMs: 10000,
    description: '+20% Damage & +15% Fire Rate (10s)'
  }
};

export const ENEMY_ARCHETYPES = {
  drone_scout: {
    archetypeId: 'drone_scout',
    displayName: 'Scout Drone',
    baseHp: 60,
    score: 100,
    radiusM: 0.42,
    fireIntervalMs: 2200,
    damage: 10,
    color: '#38BDF8'
  },
  drone_shield: {
    archetypeId: 'drone_shield',
    displayName: 'Aegis Shield Drone',
    baseHp: 110,
    score: 175,
    radiusM: 0.55,
    fireIntervalMs: 2600,
    damage: 14,
    color: '#00E5FF'
  },
  drone_bomber: {
    archetypeId: 'drone_bomber',
    displayName: 'Rush Bomber Drone',
    baseHp: 45,
    score: 125,
    radiusM: 0.40,
    fireIntervalMs: 1200,
    damage: 28,
    color: '#FF3D00'
  },
  boss_dreadnought: {
    archetypeId: 'boss_dreadnought',
    displayName: 'Dreadnought Core',
    baseHp: 900,
    generatorHp: 180,
    score: 1000,
    radiusM: 1.25,
    fireIntervalMs: 1800,
    damage: 18,
    color: '#A855F7'
  }
};

export function createDefaultLoadout(weaponId = 'blaster_pulse_rifle') {
  return {
    primaryWeaponId: weaponId,
    attachments: {
      OPTIC: 'optic_reflex_holo',
      BARREL: null,
      CORE_BATTERY: null,
      COOLING_SHROUD: null,
      GRIP: null
    },
    upgradeTiers: {
      damage: 0,
      fireRate: 0,
      heatCapacity: 0,
      coolingRate: 0,
      adsStability: 0
    },
    explosiveGadgetId: 'frag_grenade',
    tacticalGadgetId: 'cooldown_device',
    clampedByArmoryRules: false
  };
}

/**
 * Deterministic ArmoryRules sanitizer & stat computer (S-ROOM / S-COMB authority).
 */
export function sanitizeAndComputeLoadout(requestedLoadout, armoryRules = ARMORY_PRESETS.STANDARD_OPEN) {
  const rules = armoryRules || ARMORY_PRESETS.STANDARD_OPEN;
  const weaponId = WEAPON_CATALOG[requestedLoadout?.primaryWeaponId]
    ? requestedLoadout.primaryWeaponId
    : 'blaster_pulse_rifle';
  const weapon = WEAPON_CATALOG[weaponId];

  let clamped = false;
  const attachments = {
    OPTIC: null,
    BARREL: null,
    CORE_BATTERY: null,
    COOLING_SHROUD: null,
    GRIP: null
  };

  for (const slot of Object.keys(attachments)) {
    const reqId = requestedLoadout?.attachments?.[slot] || null;
    if (reqId) {
      const def = ATTACHMENT_CATALOG[reqId];
      if (rules.allowCustomAttachments && def && def.slot === slot && def.compatibleWeapons.includes(weaponId)) {
        attachments[slot] = reqId;
      } else {
        clamped = true;
      }
    }
  }

  const upgradeTiers = {
    damage: 0,
    fireRate: 0,
    heatCapacity: 0,
    coolingRate: 0,
    adsStability: 0
  };

  for (const key of Object.keys(upgradeTiers)) {
    const rawTier = Math.max(0, Math.min(3, Math.floor(requestedLoadout?.upgradeTiers?.[key] ?? 0)));
    if (!rules.allowStatUpgrades || rules.maxUpgradeTier === 0) {
      if (rawTier > 0) clamped = true;
      upgradeTiers[key] = 0;
    } else {
      const capped = Math.min(rawTier, rules.maxUpgradeTier);
      if (capped !== rawTier) clamped = true;
      upgradeTiers[key] = capped;
    }
  }

  let explosiveGadgetId = requestedLoadout?.explosiveGadgetId ?? 'frag_grenade';
  if (!rules.allowExplosives) {
    if (explosiveGadgetId !== null) clamped = true;
    explosiveGadgetId = null;
  } else if (explosiveGadgetId && !['frag_grenade', 'micro_rocket'].includes(explosiveGadgetId)) {
    explosiveGadgetId = 'frag_grenade';
  }

  let tacticalGadgetId = requestedLoadout?.tacticalGadgetId ?? 'cooldown_device';
  if (!rules.allowTacticalGadgets) {
    if (tacticalGadgetId !== null) clamped = true;
    tacticalGadgetId = null;
  } else if (tacticalGadgetId && !['flash_bang', 'cooldown_device'].includes(tacticalGadgetId)) {
    tacticalGadgetId = 'cooldown_device';
  }

  const acceptedLoadout = {
    primaryWeaponId: weaponId,
    attachments,
    upgradeTiers,
    explosiveGadgetId,
    tacticalGadgetId,
    clampedByArmoryRules: clamped
  };

  const computedStats = computeWeaponStats(acceptedLoadout);
  return { acceptedLoadout, computedStats, wasClamped: clamped };
}

export function computeWeaponStats(loadout) {
  const weapon = WEAPON_CATALOG[loadout.primaryWeaponId] || WEAPON_CATALOG.blaster_pulse_rifle;
  const b = weapon.baseStats;

  let dmgMult = 1 + UPGRADE_TIERS.damage.tiers[loadout.upgradeTiers.damage || 0];
  let rofMult = 1 + UPGRADE_TIERS.fireRate.tiers[loadout.upgradeTiers.fireRate || 0];
  let heatCapMult = 1 + UPGRADE_TIERS.heatCapacity.tiers[loadout.upgradeTiers.heatCapacity || 0];
  let coolMult = 1 + UPGRADE_TIERS.coolingRate.tiers[loadout.upgradeTiers.coolingRate || 0];
  let stabMult = 1 + UPGRADE_TIERS.adsStability.tiers[loadout.upgradeTiers.adsStability || 0];
  let ammoMult = 1;
  let reloadMult = 1;
  let adsZoom = 1;
  let rangeMult = 1;

  for (const attId of Object.values(loadout.attachments || {})) {
    if (!attId) continue;
    const att = ATTACHMENT_CATALOG[attId];
    if (!att) continue;
    if (att.adsZoomFactor && att.adsZoomFactor > adsZoom) adsZoom = att.adsZoomFactor;
    if (att.ammoCapacityMult) ammoMult *= att.ammoCapacityMult;
    if (att.reloadMult) reloadMult *= att.reloadMult;
    if (attId === 'barrel_rifled_accel') rangeMult *= 1.1;
    for (const mod of att.modifiers) {
      if (mod.stat === 'damage') dmgMult += mod.delta;
      if (mod.stat === 'fireRate') rofMult += mod.delta;
      if (mod.stat === 'heatCapacity') heatCapMult += mod.delta;
      if (mod.stat === 'coolingRate') coolMult += mod.delta;
      if (mod.stat === 'adsStability') stabMult += mod.delta;
    }
  }

  // Enforce hard clamping bounds from 03-hit-detection-and-gameplay-systems.md §3.3
  const clampedDmgMult = Math.max(0.85, Math.min(1.20, dmgMult));
  const baseIntervalMs = 60000 / b.fireRateRpm;
  const fireIntervalMs = Math.max(0.82 * baseIntervalMs, baseIntervalMs / rofMult);
  const effectiveHeatPerShotPct = Math.max(0.72 * b.heatPerShotPct, b.heatPerShotPct / Math.max(0.75, heatCapMult));
  const coolingRatePctPerSec = Math.min(1.60 * b.coolingRatePctPerSec, b.coolingRatePctPerSec * coolMult);
  const spreadScale = Math.max(0.50, 1 / Math.max(0.8, stabMult));
  const adsFovDeg = Math.max(24, Math.min(70, b.adsFovDeg / (adsZoom > 1.3 ? 1.18 : 1.0)));

  return {
    weaponId: weapon.weaponId,
    damagePerPellet: Number((b.baseDamage * clampedDmgMult).toFixed(2)),
    pelletsPerShot: b.pelletsPerShot,
    headshotMultiplier: b.headshotMultiplier,
    fireIntervalMs: Number(fireIntervalMs.toFixed(1)),
    maxAmmoCharge: Math.max(1, Math.round(b.maxAmmoCharge * ammoMult)),
    ammoCostPerShot: b.ammoCostPerShot,
    reloadDurationMs: Math.max(400, Math.round(b.reloadDurationMs * reloadMult)),
    heatCapacityScale: Number(heatCapMult.toFixed(2)),
    effectiveHeatPerShotPct: Number(effectiveHeatPerShotPct.toFixed(2)),
    coolingRatePctPerSec: Number(coolingRatePctPerSec.toFixed(2)),
    coolDelayMs: b.coolDelayMs,
    overheatRecoveryPct: b.overheatRecoveryPct,
    hipSpreadDeg: Number((b.hipSpreadDeg * (0.7 + 0.3 * spreadScale)).toFixed(2)),
    adsSpreadDeg: Number((b.adsSpreadDeg * spreadScale).toFixed(2)),
    adsFovDeg: Number(adsFovDeg.toFixed(1)),
    adsTransitionMs: b.adsTransitionMs,
    effectiveRangeM: Number((b.effectiveRangeM * rangeMult).toFixed(1)),
    appliedUpgradeTiers: { ...loadout.upgradeTiers }
  };
}
