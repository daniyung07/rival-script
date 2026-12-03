(function (global) {
  'use strict';

  const RS = (global.RivalScript = global.RivalScript || {});

  const FPS = 60;
  const FRAME_MS = 1000 / FPS;

  // Arena & 2.5D Plane Geometry (cm)
  const ARENA = {
    MIN_X: -550,
    MAX_X: 550,
    WIDTH: 1100,
    MAX_SEPARATION: 600,
    START_VIPER_X: -165,
    START_COLOSSUS_X: 165,
    PUDDLES: [
      { x1: -440, x2: -245, zY: 0 },
      { x1: -115, x2: 105, zY: 0 },
      { x1: 235, x2: 430, zY: 0 }
    ]
  };

  // Camera 52.0° Horizontal FOV Frustum Trigonometry
  const CAMERA = {
    HFOV_DEG: 52.0,
    TAN_HALF_HFOV: Math.tan((52.0 * Math.PI) / 360), // tan(26°) ≈ 0.4877326
    Y_MIN_MELEE: 360.0,
    Y_MAX_TETHER: 740.0,
    Y_REDLINE_MULT: 0.88,      // 12% tighter inside 420 cm -> 316.8 cm at melee
    Y_REDLINE_THRESHOLD: 420.0,
    Y_SLIP_ZOOM: 259.2,        // Close melee Guided Slip zoom (<= 220 cm)
    SLIP_ZOOM_MAX_SEP: 220.0,
    BASE_Z: 100.0
  };

  // Asymmetric Base Stats
  const STATS = {
    VIPER_BASE_HP: 850,
    COLOSSUS_BASE_HP: 1400,
    VIPER_BASE_GUARD: 100,
    VIPER_MAX_FOCUS: 100,
    VIPER_WALK_SPEED: 7.4,      // cm/frame (~444 cm/s crisp arcade speed)
    VIPER_BACK_SPEED: 6.0,
    COLOSSUS_WALK_SPEED: 4.35,  // cm/frame (~261 cm/s relentless juggernaut pressure)
    COLOSSUS_BACK_SPEED: 2.6,
    PUSHBOX_HALF_VIPER: 34,
    PUSHBOX_HALF_COLOSSUS: 52,
    REDLINE_DAMAGE_MULT: 1.20,  // Round 3 +20% global damage
    SLIP_BASE_ACTIVE: 12,       // 12f / 200 ms active evade starting Frame 1
    SLIP_WHIFF_RECOVERY: 16,    // 16f whiff lag stops spam
    SLIP_SPAM_WINDOW: 32,       // progressive shrink window
    SLIP_GUARD_RESTORE: 25,
    SLIP_FOCUS_GAIN: 22,
    OFF_BALANCE_BONUS_FRAMES: 32,
    NEUTRAL_CHAIN_CAP: 3,       // Max 3 hits in neutral (L-L-M = 128.7 dmg); no jab infinites!
    COLOSSUS_WAKEUP_ARMOR: 10   // Iron poise grace after neutral hitstun so Viper cannot loop jabs
  };

  // Guts Scaling Tiers (checked BEFORE hit connects; chip damage bypasses Guts)
  // Calibrated for ~1.57x Effective HP Colossus dominance + steeper Viper low-HP clutch
  const GUTS_TIERS = {
    viper: [
      { below: 0.20, mult: 0.56 },
      { below: 0.35, mult: 0.66 },
      { below: 0.50, mult: 0.78 },
      { below: 0.70, mult: 0.88 }
    ],
    colossus: [
      { below: 0.20, mult: 0.60 },
      { below: 0.35, mult: 0.72 },
      { below: 0.50, mult: 0.82 },
      { below: 0.70, mult: 0.91 }
    ]
  };

  // Exact Combo Proration Tables
  const COMBO_SCALING = {
    NEUTRAL: [1.00, 1.00, 0.85, 0.75, 0.65, 0.55, 0.45, 0.40],
    SLIP_COUNTER: [1.25, 1.15, 1.00, 0.90, 0.80, 0.70, 0.60, 0.50],
    FINISHER_RAW_MIN: 120,
    FINISHER_FLOOR: 0.50
  };

  // DT_MoveData_Viper (60 FPS Frame Data)
  const VIPER_MOVES = {
    JAB: {
      id: 'JAB',
      name: 'Light Jab',
      notation: 'L',
      height: 'HIGH_MID',
      startup: 5,
      active: 3,
      recovery: 9,
      damage: 38,
      poise: 14,
      hitstop: 4,
      hitstun: 18,
      pushback: 16,
      rangeMin: 16,
      rangeMax: 132,
      zMin: 92,
      zMax: 158,
      focusGain: 6,
      focusCost: 0,
      cancels: ['JAB', 'HOOK', 'SWEEP', 'HEAVY', 'EX']
    },
    HOOK: {
      id: 'HOOK',
      name: 'Mid Hook',
      notation: 'M',
      height: 'MID',
      startup: 8,
      active: 3,
      recovery: 13,
      damage: 62,
      poise: 26,
      hitstop: 6,
      hitstun: 22,
      pushback: 22,
      rangeMin: 16,
      rangeMax: 152,
      zMin: 78,
      zMax: 150,
      focusGain: 10,
      focusCost: 0,
      cancels: ['HOOK', 'SWEEP', 'HEAVY', 'EX']
    },
    SWEEP: {
      id: 'SWEEP',
      name: 'Low Sweep',
      notation: '2M',
      height: 'LOW',
      startup: 10,
      active: 4,
      recovery: 18,
      damage: 70,
      poise: 32,
      hitstop: 7,
      hitstun: 26,
      pushback: 38,
      rangeMin: 15,
      rangeMax: 160,
      zMin: 0,
      zMax: 58,
      focusGain: 12,
      focusCost: 0,
      tripsUnarmored: true,
      cancels: ['HOOK', 'HEAVY', 'EX']
    },
    HEAVY: {
      id: 'HEAVY',
      name: 'Viper Fang',
      notation: 'H',
      height: 'MID',
      startup: 12,
      active: 4,
      recovery: 20,
      damage: 105,
      poise: 45,
      hitstop: 9,
      hitstun: 28,
      pushback: 32,
      rangeMin: 16,
      rangeMax: 166,
      zMin: 72,
      zMax: 162,
      focusGain: 15,
      focusCost: 0,
      cancels: ['EX']
    },
    EX: {
      id: 'EX',
      name: 'EX Crimson Fang',
      notation: 'EX',
      height: 'MID',
      startup: 10,
      active: 5,
      recovery: 22,
      damage: 140,
      poise: 85,
      hitstop: 12,
      hitstun: 36,
      pushback: 92,
      rangeMin: 15,
      rangeMax: 188,
      zMin: 60,
      zMax: 170,
      focusGain: 0,
      focusCost: 50,
      armorBreakBonus: true,
      cancels: []
    }
  };

  // DT_MoveData_Colossus (60 FPS Frame Data — exact blueprint specs)
  const COLOSSUS_MOVES = {
    BACKHAND: {
      id: 'BACKHAND',
      name: 'Heavy Backhand',
      height: 'MID',
      startup: 24,       // 400.0 ms
      active: 4,
      recovery: 22,
      offBalanceTotal: 54, // 22 + 32
      damage: 175,       // Rd3: 210
      armorHits: 1,
      poise: 40,
      chipPct: 0.12,     // 21.0 HP chip
      guardDamage: 34,   // cracks in 3 blocks
      hitstop: 9,
      hitstun: 20,
      pushback: 82,
      rangeMin: 20,
      rangeMax: 196,
      zMin: 72,
      zMax: 156,
      telegraphFrame: 5,
      audioCueFrame: 2,
      evadeHint: 'DUCK / WEAVE'
    },
    HAYMAKER: {
      id: 'HAYMAKER',
      name: 'Colossus Haymaker',
      height: 'HIGH',
      startup: 29,       // 483.3 ms
      active: 5,
      recovery: 34,
      offBalanceTotal: 66, // 34 + 32
      damage: 265,       // Rd3: 318
      armorHits: 2,
      poise: 65,
      chipPct: 0.15,     // 39.8 HP chip
      guardDamage: 48,   // 2 leaves 4/100; cracks in 3
      hitstop: 11,
      hitstun: 26,
      pushback: 112,
      rangeMin: 20,
      rangeMax: 212,
      zMin: 102,
      zMax: 196,
      telegraphFrame: 6,
      audioCueFrame: 2,
      evadeHint: 'DUCK SLIP'
    },
    SWEEP: {
      id: 'SWEEP',
      name: 'Tremor Sweep',
      height: 'LOW',
      startup: 27,       // 450.0 ms
      active: 5,
      recovery: 30,
      offBalanceTotal: 62, // 30 + 32
      damage: 210,       // Rd3: 252
      armorHits: 1,
      poise: 45,
      chipPct: 0.14,     // 29.4 HP chip
      guardDamage: 38,   // cracks in 3 blocks
      hitstop: 10,
      hitstun: 24,
      pushback: 92,
      rangeMin: 16,
      rangeMax: 218,
      zMin: 0,
      zMax: 66,
      telegraphFrame: 6,
      audioCueFrame: 2,
      evadeHint: 'HOP SLIP'
    },
    OVERDRIVE: {
      id: 'OVERDRIVE',
      name: 'Overdrive Ground Smash',
      height: 'UNBLOCKABLE',
      startup: 36,       // 600.0 ms
      active: 6,
      recovery: 44,
      offBalanceTotal: 76, // 44 + 32
      damage: 340,       // Rd3: 408
      armorHits: 3,
      poise: 100,
      chipPct: 1.00,     // Unblockable pass-through
      guardDamage: 100,  // Instant Guard shatter
      hitstop: 13,
      hitstun: 34,
      pushback: 138,
      rangeMin: 0,
      rangeMax: 244,
      zMin: 0,
      zMax: 185,
      telegraphFrame: 6,
      audioCueFrame: 2,
      silencePocketFrame: 32, // 4f (~67ms) silence pocket right before impact
      spawnsCrack: true,
      evadeHint: 'UNBLOCKABLE · SLIP!'
    },
    FEINT_LOW: {
      id: 'FEINT_LOW',
      name: 'High Feint → Low',
      height: 'LOW',
      fakeHeight: 'HIGH',
      feintSwitchFrame: 16, // 16f fake high flare -> 24f low sweep
      startup: 40,          // 666.7 ms total
      active: 5,
      recovery: 30,
      offBalanceTotal: 62,
      damage: 210,          // Rd3: 252
      armorHits: 1,
      poise: 45,
      chipPct: 0.14,
      guardDamage: 38,
      hitstop: 10,
      hitstun: 24,
      pushback: 92,
      rangeMin: 16,
      rangeMax: 218,
      zMin: 0,
      zMax: 66,
      telegraphFrame: 4,
      audioCueFrame: 2,
      roundMin: 2,
      evadeHint: 'FEINT → HOP!'
    }
  };

  // Pre-Match Artifacts (Narrative-Mechanical Contracts — exact blueprint numbers)
  const ARTIFACTS = {
    STANDARD: {
      id: 'STANDARD',
      name: 'Standard Wraps',
      tagline: 'Balanced Tactical Baseline',
      hpMult: 1.00,
      slipFrames: 12,
      slipCounterMult: 1.00,
      comboDamageMult: 1.00,
      focusGainMult: 1.00,
      poiseDamageMult: 1.00,
      guardEnabled: true,
      guardMaxMult: 1.00,
      focusDecayMult: 1.00,
      upside: '850 HP · 12f (200ms) Guided Slip · Standard Guard',
      downside: 'No special modifier · 3.61 clean 5-hit punishes to KO',
      accent: '#cbd5e1'
    },
    GLASS_FANG: {
      id: 'GLASS_FANG',
      name: 'Glass Fang',
      tagline: 'High-Ceiling Execution Contract',
      hpMult: 0.80,             // 680 HP (-20%) -> 2.57 Haymakers
      slipFrames: 12,
      slipCounterMult: 1.35,    // 522.9 dmg 5-hit -> 2.68 punishes to KO
      comboDamageMult: 1.00,
      focusGainMult: 1.00,
      poiseDamageMult: 1.00,
      guardEnabled: true,
      guardMaxMult: 1.00,
      focusDecayMult: 1.00,
      upside: '+35% Slip Counter dmg (522.9 on 5-hit · 2.68 punishes to KO)',
      downside: '-20% Max HP (680 HP · survives only 2.57 Haymakers)',
      accent: '#f97316'
    },
    CHRONO_TAPE: {
      id: 'CHRONO_TAPE',
      name: 'Chrono Tape',
      tagline: 'Pure Reflex — Zero Safety Net',
      hpMult: 1.00,             // 850 HP
      slipFrames: 16,           // 16f (267 ms) generous evade window
      slipCounterMult: 1.00,
      comboDamageMult: 1.00,
      focusGainMult: 1.05,
      poiseDamageMult: 1.00,
      guardEnabled: false,      // Disables normal blocking completely!
      guardMaxMult: 0,
      focusDecayMult: 1.00,
      upside: '+4f Guided Slip window (16f / 267ms evade)',
      downside: 'Normal Guard DISABLED — missed reads take full damage',
      accent: '#38bdf8'
    },
    VENGEANCE_CORE: {
      id: 'VENGEANCE_CORE',
      name: 'Vengeance Core',
      tagline: 'Razor Window · Relentless Meter',
      hpMult: 1.00,
      slipFrames: 11,           // 11f (183 ms) tight window
      slipCounterMult: 1.10,    // 426.0 dmg -> 3.29 punishes
      comboDamageMult: 1.00,
      focusGainMult: 1.60,      // +60% Focus charge
      poiseDamageMult: 1.60,    // +60% Poise-break charge
      guardEnabled: true,
      guardMaxMult: 1.00,
      focusDecayMult: 1.00,
      upside: '+10% Slip Counter dmg & +60% Focus / Poise-Break charge',
      downside: '-1f Guided Slip window (11f / 183ms tighter reads)',
      accent: '#ef4444'
    },
    IRON_LUNG: {
      id: 'IRON_LUNG',
      name: 'Iron Lung',
      tagline: 'Endurance & Guard Stability',
      hpMult: 1.1494,           // 977 HP (+15%) -> 3.69 Haymakers
      slipFrames: 12,
      slipCounterMult: 1.00,
      comboDamageMult: 0.88,    // -12% combo dmg (340.8 dmg -> 4.11 punishes)
      focusGainMult: 1.00,
      poiseDamageMult: 1.00,
      guardEnabled: true,
      guardMaxMult: 1.15,       // +15% Guard Stability
      focusDecayMult: 0.50,     // Slower Focus decay
      upside: '+15% HP (977) · +15% Guard Stability · Slower Focus decay',
      downside: '-12% Combo damage (340.8 on 5-hit · 4.11 punishes to KO)',
      accent: '#22c55e'
    }
  };

  // Double-Coded Colorblind-Safe Telegraph Presets (COBLIS-informed luminance contrast)
  const CVD_PRESETS = {
    STANDARD: {
      id: 'STANDARD',
      name: 'Standard',
      HIGH: '#FFD166',         // Warm Gold (Diamond Crescent)
      MID: '#FF9F43',          // Amber-White (Horizontal Bracket)
      LOW: '#38E8FF',          // Bright Cyan (Ground Chevron Ring)
      UNBLOCKABLE: '#FF3CAC'   // Magenta/White Core (Fracture Reticle)
    },
    PROTANOPIA: {
      id: 'PROTANOPIA',
      name: 'Protanopia-Safe',
      HIGH: '#FFE66D',
      MID: '#F8FAFC',
      LOW: '#4EA8FF',
      UNBLOCKABLE: '#FF9E00'
    },
    DEUTERANOPIA: {
      id: 'DEUTERANOPIA',
      name: 'Deuteranopia-Safe',
      HIGH: '#FFE066',
      MID: '#F8FAFC',
      LOW: '#3BC9DB',
      UNBLOCKABLE: '#D0BFFF'
    },
    TRITANOPIA: {
      id: 'TRITANOPIA',
      name: 'Tritanopia-Safe',
      HIGH: '#FF6B6B',
      MID: '#FFF3BF',
      LOW: '#20C997',
      UNBLOCKABLE: '#FF2E63'
    }
  };

  // Helper: Guts multiplier from current HP ratio BEFORE hit connects
  function getGutsMultiplier(archetype, hpRatio) {
    const tiers = GUTS_TIERS[archetype] || GUTS_TIERS.viper;
    for (let i = 0; i < tiers.length; i++) {
      if (hpRatio < tiers[i].below) return tiers[i].mult;
    }
    return 1.0;
  }

  // Helper: Combo proration multiplier
  function getComboScale(hitIndex, isSlipCounter, rawDamage) {
    const table = isSlipCounter ? COMBO_SCALING.SLIP_COUNTER : COMBO_SCALING.NEUTRAL;
    let scale = table[Math.min(hitIndex, table.length - 1)];
    if (isSlipCounter && rawDamage >= COMBO_SCALING.FINISHER_RAW_MIN) {
      scale = Math.max(scale, COMBO_SCALING.FINISHER_FLOOR);
    }
    return scale;
  }

  RS.Constants = {
    FPS,
    FRAME_MS,
    ARENA,
    CAMERA,
    STATS,
    GUTS_TIERS,
    COMBO_SCALING,
    VIPER_MOVES,
    COLOSSUS_MOVES,
    ARTIFACTS,
    CVD_PRESETS,
    getGutsMultiplier,
    getComboScale
  };
})(window);
