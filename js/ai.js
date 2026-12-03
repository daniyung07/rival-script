(function (global) {
  'use strict';

  const RS = (global.RivalScript = global.RivalScript || {});

  const TOKENS = ['DUCK', 'HOP', 'BLOCK', 'JAB', 'RETREAT'];
  const MAX_ORDER = 7;
  const DECAY_D = 0.9;

  class AdaptiveColossusAI {
    constructor(difficulty = 'ADAPTIVE') {
      this.difficulty = difficulty; // 'NOVICE' | 'STANDARD' | 'ADAPTIVE'
      this.reset(1337);
    }

    reset(seed = 1337) {
      this.rngState = (seed >>> 0) || 1337;
      this.markovTables = {};
      for (let m = 1; m <= MAX_ORDER; m++) {
        this.markovTables[m] = {};
      }
      this.tokenHistory = [];
      this.lastObservedState = null;

      // Human-observable delayed perception buffer (strictly zero Frame-0 input reading!)
      this.perceptionQueue = [];
      this.reactionDelayFrames =
        this.difficulty === 'NOVICE' ? 16 : this.difficulty === 'STANDARD' ? 12 : 9;

      this.blackboard = {
        currentDistance: 330,
        playerDuckHabitWeight: 0.2,
        playerHopHabitWeight: 0.2,
        playerBlockHabitWeight: 0.2,
        playerJabHabitWeight: 0.2,
        playerRetreatHabitWeight: 0.2,
        dominantHabit: 'NEUTRAL',
        activeStrategy: 'Pressure Check',
        combatPhase: 1,
        decisionCooldown: 24,
        guardHoldFrames: 0,
        lastMoveId: null,
        repeatCount: 0,
        intentWalkDir: 0,
        footsieMode: 'ADVANCE', // ADVANCE | BACKSTEP | SHIMMY | BAIT_PAUSE | PRESSURE
        footsieTimer: 0
      };
    }

    _rand() {
      let t = (this.rngState += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    setDifficulty(diff) {
      this.difficulty = diff;
      this.reactionDelayFrames =
        diff === 'NOVICE' ? 16 : diff === 'STANDARD' ? 12 : 9;
    }

    _observeToken(token) {
      if (!TOKENS.includes(token)) return;

      for (let m = 1; m <= MAX_ORDER; m++) {
        const tbl = this.markovTables[m];
        for (const ctxKey in tbl) {
          const dist = tbl[ctxKey];
          for (const k in dist) dist[k] *= DECAY_D;
        }
      }

      const maxM = Math.min(MAX_ORDER, this.tokenHistory.length);
      for (let m = 1; m <= maxM; m++) {
        const ctxKey = this.tokenHistory.slice(this.tokenHistory.length - m).join('|');
        if (!this.markovTables[m][ctxKey]) this.markovTables[m][ctxKey] = {};
        this.markovTables[m][ctxKey][token] = (this.markovTables[m][ctxKey][token] || 0) + 1.0;
      }

      this.tokenHistory.push(token);
      if (this.tokenHistory.length > 64) this.tokenHistory.shift();
      this._recomputeHabitWeights();
    }

    _recomputeHabitWeights() {
      const scores = { DUCK: 0.16, HOP: 0.16, BLOCK: 0.16, JAB: 0.16, RETREAT: 0.12 };

      const maxM = Math.min(MAX_ORDER, this.tokenHistory.length);
      for (let m = 1; m <= maxM; m++) {
        const ctxKey = this.tokenHistory.slice(this.tokenHistory.length - m).join('|');
        const dist = this.markovTables[m][ctxKey];
        if (!dist) continue;
        let sum = 0;
        for (const k in dist) sum += dist[k];
        if (sum <= 0.001) continue;
        const orderWeight = m * 0.72;
        for (const k in dist) scores[k] += (dist[k] / sum) * orderWeight;
      }

      const recent = this.tokenHistory.slice(-10);
      for (let i = 0; i < recent.length; i++) {
        const recency = Math.pow(DECAY_D, recent.length - 1 - i);
        scores[recent[i]] += recency * 0.42;
      }

      let total = 0;
      for (const k in scores) total += scores[k];
      if (total <= 0) total = 1;

      const bb = this.blackboard;
      bb.playerDuckHabitWeight = scores.DUCK / total;
      bb.playerHopHabitWeight = scores.HOP / total;
      bb.playerBlockHabitWeight = scores.BLOCK / total;
      bb.playerJabHabitWeight = scores.JAB / total;
      bb.playerRetreatHabitWeight = scores.RETREAT / total;

      let bestK = 'NEUTRAL';
      let bestV = 0.27;
      const entries = [
        ['DUCK', bb.playerDuckHabitWeight],
        ['HOP', bb.playerHopHabitWeight],
        ['BLOCK', bb.playerBlockHabitWeight],
        ['JAB', bb.playerJabHabitWeight],
        ['RETREAT', bb.playerRetreatHabitWeight]
      ];
      for (let i = 0; i < entries.length; i++) {
        if (entries[i][1] > bestV) {
          bestV = entries[i][1];
          bestK = entries[i][0];
        }
      }
      bb.dominantHabit = bestK;
    }

    // Main tick: returns { moveDir: -1|0|1, guard: boolean, attackId: string|null }
    update(simState) {
      const viper = simState.viper;
      const colossus = simState.colossus;
      const bb = this.blackboard;
      bb.combatPhase = simState.round;

      // 1. Push strictly human-observable visual state into delayed perception queue
      let visibleToken = null;
      if (viper.state === 'SLIP_DUCK') visibleToken = 'DUCK';
      else if (viper.state === 'SLIP_HOP') visibleToken = 'HOP';
      else if (viper.state === 'GUARD') visibleToken = 'BLOCK';
      else if (viper.state === 'ATTACK' && (viper.moveId === 'JAB' || viper.jabChainCount >= 1)) visibleToken = 'JAB';
      else if (viper.isRetreating && viper.retreatFrames > 14) visibleToken = 'RETREAT';

      this.perceptionQueue.push({
        distance: Math.abs(colossus.x - viper.x),
        viperX: viper.x,
        colossusX: colossus.x,
        token: visibleToken,
        viperState: viper.state,
        viperAttacking: viper.state === 'ATTACK',
        viperJabSpamming: viper.state === 'ATTACK' && viper.moveId === 'JAB',
        viperWhiffingSlip:
          (viper.state === 'SLIP_DUCK' || viper.state === 'SLIP_HOP') &&
          !viper.slipConfirmedThisUse &&
          viper.stateFrame > viper.slipActiveFrames,
        viperCornered: Math.abs(viper.x) > 420
      });

      if (this.perceptionQueue.length <= this.reactionDelayFrames) {
        return { moveDir: 0, guard: false, attackId: null };
      }

      const perceived = this.perceptionQueue.shift();
      bb.currentDistance = perceived.distance;

      // Record discrete transitions into Multi-Markov chains
      if (perceived.token && perceived.token !== this.lastObservedState) {
        this._observeToken(perceived.token);
      }
      this.lastObservedState = perceived.token;

      if (colossus.state !== 'IDLE' && colossus.state !== 'WALK' && colossus.state !== 'GUARD') {
        return { moveDir: 0, guard: false, attackId: null };
      }

      if (bb.decisionCooldown > 0) bb.decisionCooldown--;
      if (bb.footsieTimer > 0) bb.footsieTimer--;

      const dirToViper = perceived.viperX < perceived.colossusX ? -1 : 1;

      // 2. Active Iron Guard Counter-Measure (organic duration + optional reversal or backstep!)
      if (bb.guardHoldFrames > 0) {
        bb.guardHoldFrames--;
        if (bb.guardHoldFrames === 0 && perceived.distance <= 215) {
          if (this._rand() < 0.72) {
            const counterMove = this._selectAttack(simState, perceived, true);
            bb.decisionCooldown = this.difficulty === 'NOVICE' ? 24 : this.difficulty === 'STANDARD' ? 16 : 11;
            return { moveDir: 0, guard: false, attackId: counterMove };
          } else {
            // Occasionally backstep out of guard to reset neutral organically!
            bb.footsieMode = 'BACKSTEP';
            bb.footsieTimer = 18;
            return { moveDir: -dirToViper, guard: false, attackId: null };
          }
        }
        return { moveDir: 0, guard: true, attackId: null };
      }

      // After blocking pokes, probabilistically retaliate or reset spacing (not 100% robotic!)
      if (colossus.counterReadyFrames > 0 && perceived.distance <= 220) {
        colossus.counterReadyFrames = 0;
        if (bb.playerJabHabitWeight > 0.30 || this._rand() < 0.65) {
          const counterMove = this._selectAttack(simState, perceived, true);
          bb.decisionCooldown = this.difficulty === 'NOVICE' ? 24 : this.difficulty === 'STANDARD' ? 16 : 11;
          return { moveDir: 0, guard: false, attackId: counterMove };
        }
      }

      // Reactive Defense specifically punishes Jab Spam; leaves organic room for honest neutral pokes!
      if (perceived.viperAttacking && perceived.distance <= 178) {
        const jabBias = bb.playerJabHabitWeight;
        const reactChance = perceived.viperJabSpamming
          ? (jabBias > 0.28 ? 0.82 : this.difficulty === 'NOVICE' ? 0.40 : 0.60)
          : (jabBias > 0.36 ? 0.48 : this.difficulty === 'ADAPTIVE' ? 0.34 : 0.24);
        if (this._rand() < reactChance) {
          const roll = this._rand();
          if (roll < 0.40) {
            bb.guardHoldFrames = 10 + Math.floor(this._rand() * 10);
            bb.activeStrategy = 'Iron Guard → Mixup';
            return { moveDir: 0, guard: true, attackId: null };
          } else if (roll < 0.84) {
            const armorMove = jabBias > 0.34 ? (this._rand() < 0.58 ? 'HAYMAKER' : 'OVERDRIVE') : (this._rand() < 0.55 ? 'BACKHAND' : 'HAYMAKER');
            bb.activeStrategy = 'Hyper-Armor Trade ↑';
            bb.decisionCooldown = this.difficulty === 'NOVICE' ? 24 : this.difficulty === 'STANDARD' ? 16 : 11;
            return { moveDir: 0, guard: false, attackId: armorMove };
          } else {
            // Organic whiff-bait backstep!
            bb.footsieMode = 'BACKSTEP';
            bb.footsieTimer = 14;
            bb.activeStrategy = 'Footsie Backstep';
            return { moveDir: -dirToViper, guard: false, attackId: null };
          }
        }
      }

      // Natural Probabilistic Whiff-Punish on blind Slips (never 100% robotic auto-trigger!)
      if (perceived.viperWhiffingSlip && perceived.distance <= 215 && bb.decisionCooldown <= 6) {
        const punChance = this.difficulty === 'NOVICE' ? 0.16 : this.difficulty === 'STANDARD' ? 0.28 : 0.44;
        if (this._rand() < punChance) {
          const punMove = perceived.distance > 180 ? 'SWEEP' : 'BACKHAND';
          bb.activeStrategy = 'Punish Whiffed Slip';
          bb.decisionCooldown = 14 + Math.floor(this._rand() * 12);
          return { moveDir: 0, guard: false, attackId: punMove };
        }
      }

      // 3. Organic Live Footsies & Dynamic Spacing (Walk in, Pressure, Shimmy, Occasional Backstep & Bait Pause!)
      if (bb.footsieTimer <= 0) {
        const r = this._rand();
        if (perceived.distance > 235) {
          bb.footsieMode = r < 0.86 ? 'ADVANCE' : 'BAIT_PAUSE';
          bb.footsieTimer = 16 + Math.floor(this._rand() * 16);
        } else if (perceived.distance < 135) {
          if (r < 0.58) bb.footsieMode = 'PRESSURE';
          else if (r < 0.80) bb.footsieMode = 'SHIMMY';
          else bb.footsieMode = 'BACKSTEP';
          bb.footsieTimer = 14 + Math.floor(this._rand() * 14);
        } else {
          if (r < 0.50) bb.footsieMode = 'ADVANCE';
          else if (r < 0.72) bb.footsieMode = 'SHIMMY';
          else if (r < 0.86) bb.footsieMode = 'BACKSTEP';
          else bb.footsieMode = 'BAIT_PAUSE';
          bb.footsieTimer = 14 + Math.floor(this._rand() * 18);
        }
      }

      // Execute natural footsie motion when outside strike window OR waiting between exchanges
      const engageDist = 190 + (bb.footsieMode === 'PRESSURE' ? 18 : 0);
      if (perceived.distance > engageDist) {
        if (bb.footsieMode === 'BAIT_PAUSE' && perceived.distance < 270) {
          bb.activeStrategy = 'Footsie Bait';
          return { moveDir: 0, guard: false, attackId: null };
        }
        if (bb.footsieMode === 'BACKSTEP' && perceived.distance < 245 && Math.abs(colossus.x) < 420) {
          bb.activeStrategy = 'Spacing Reset';
          return { moveDir: -dirToViper, guard: false, attackId: null };
        }
        bb.intentWalkDir = dirToViper;
        bb.activeStrategy = 'Closing Distance';
        return { moveDir: dirToViper, guard: false, attackId: null };
      }

      // Inside strike range: organic rhythm — shimmer, micro-backstep, brief guard, or burst swing!
      if (bb.decisionCooldown > 0) {
        if (bb.footsieMode === 'BACKSTEP' && Math.abs(colossus.x) < 420) {
          return { moveDir: -dirToViper, guard: false, attackId: null };
        }
        if (bb.footsieMode === 'SHIMMY') {
          const shimDir = bb.footsieTimer % 16 < 8 ? dirToViper : -dirToViper;
          return { moveDir: shimDir, guard: false, attackId: null };
        }
        if (bb.playerJabHabitWeight > 0.34 && bb.decisionCooldown > 5 && this._rand() < 0.65) {
          return { moveDir: 0, guard: true, attackId: null };
        }
        if (perceived.distance > 165 && bb.footsieMode === 'ADVANCE') {
          return { moveDir: dirToViper, guard: false, attackId: null };
        }
        return { moveDir: 0, guard: false, attackId: null };
      }

      // 4. Behavior Tree Selector weighted by Multi-Markov Opponent Model + Organic Tempo Jitter
      const moveId = this._selectAttack(simState, perceived, false);

      // Vary cadence organically: fast double-pressure burst (36% Adaptive) vs medium spacing vs patient bait!
      const isBurst = this._rand() < (this.difficulty === 'ADAPTIVE' ? 0.36 : 0.22);
      const baseCd = isBurst
        ? 7
        : this.difficulty === 'NOVICE'
        ? 22
        : this.difficulty === 'STANDARD'
        ? 16
        : 11;
      const redlineBoost = simState.round >= 3 ? -3 : 0;
      bb.decisionCooldown = Math.max(6, baseCd + redlineBoost + Math.floor(this._rand() * 17));

      return { moveDir: 0, guard: false, attackId: moveId };
    }

    _selectAttack(simState, perceived, isArmorCounter) {
      const bb = this.blackboard;
      const isNovice = this.difficulty === 'NOVICE';
      const isStandard = this.difficulty === 'STANDARD';
      const adaptStrength = isNovice ? 0.35 : isStandard ? 0.90 : 1.45;

      const weights = {
        BACKHAND: 1.15,  // 24f Mid fast discipline check (40 Poise)
        HAYMAKER: 1.20,  // 29f High 2-hit Hyper-Armor (65 Poise)
        SWEEP: 1.15,     // 27f Low core hop test (45 Poise)
        OVERDRIVE: isNovice ? 0.32 : isStandard ? 0.56 : 0.72, // 36f Unblockable (100 Poise)
        FEINT_LOW: simState.round >= 2 ? (isNovice ? 0.14 : isStandard ? 0.48 : 0.85) : 0.0
      };

      if (isArmorCounter) {
        weights.HAYMAKER *= 1.5;
        weights.BACKHAND *= 1.35;
        weights.OVERDRIVE *= isNovice ? 0.85 : 1.25;
      }

      if (perceived.distance > 195) {
        weights.BACKHAND *= 0.45;
        weights.OVERDRIVE *= 1.5;
        weights.SWEEP *= 1.25;
      }

      // Multi-Markov Habit Counter Shifts
      if (bb.playerJabHabitWeight > 0.26) {
        const boost = (bb.playerJabHabitWeight - 0.22) * 5.8 * adaptStrength;
        weights.HAYMAKER += boost * 1.25; // 65 Poise crushes jab spam!
        weights.OVERDRIVE += boost * 1.10; // 100 Poise crushes jab spam!
        weights.BACKHAND += boost * 0.75; // 24f fast mid check
        bb.activeStrategy = 'Crush Jab Spam (Hyper-Armor ↑)';
      } else if (bb.playerBlockHabitWeight > 0.25) {
        const boost = (bb.playerBlockHabitWeight - 0.22) * 5.8 * adaptStrength;
        weights.OVERDRIVE += boost * 1.4;
        weights.HAYMAKER += boost * 0.55;
        bb.activeStrategy = 'Guard Shatter (Overdrive ↑)';
      } else if (bb.playerDuckHabitWeight > 0.25) {
        const boost = (bb.playerDuckHabitWeight - 0.22) * 6.0 * adaptStrength;
        if (simState.round >= 2) {
          weights.FEINT_LOW += boost * 1.5;
          weights.SWEEP += boost * 0.7;
          bb.activeStrategy = 'Bait Early Duck (Rd2 Feint ↑)';
        } else {
          weights.SWEEP += boost * 1.4;
          bb.activeStrategy = 'Punish Duck Habit (Sweep ↑)';
        }
      } else if (bb.playerHopHabitWeight > 0.25) {
        const boost = (bb.playerHopHabitWeight - 0.22) * 5.6 * adaptStrength;
        weights.HAYMAKER += boost * 1.25;
        weights.BACKHAND += boost * 1.15;
        bb.activeStrategy = 'Anti-Hop Check (High/Mid ↑)';
      } else {
        bb.activeStrategy = simState.round >= 3 ? 'Redline Relentless' : 'Adaptive Mixup';
      }

      if (bb.lastMoveId && weights[bb.lastMoveId] > 0) {
        weights[bb.lastMoveId] *= bb.repeatCount >= 1 ? 0.26 : 0.60;
      }

      let total = 0;
      const keys = Object.keys(weights);
      for (let i = 0; i < keys.length; i++) total += Math.max(0, weights[keys[i]]);
      let roll = this._rand() * total;
      let chosen = 'HAYMAKER';
      for (let i = 0; i < keys.length; i++) {
        roll -= Math.max(0, weights[keys[i]]);
        if (roll <= 0) {
          chosen = keys[i];
          break;
        }
      }

      if (chosen === bb.lastMoveId) bb.repeatCount++;
      else {
        bb.lastMoveId = chosen;
        bb.repeatCount = 0;
      }
      return chosen;
    }

    exportState() {
      return JSON.stringify({
        rngState: this.rngState,
        difficulty: this.difficulty,
        markovTables: this.markovTables,
        tokenHistory: this.tokenHistory,
        lastObservedState: this.lastObservedState,
        perceptionQueue: this.perceptionQueue,
        blackboard: this.blackboard
      });
    }

    importState(serialized) {
      const data = typeof serialized === 'string' ? JSON.parse(serialized) : serialized;
      this.rngState = data.rngState;
      this.difficulty = data.difficulty;
      this.markovTables = data.markovTables;
      this.tokenHistory = data.tokenHistory;
      this.lastObservedState = data.lastObservedState;
      this.perceptionQueue = data.perceptionQueue;
      this.blackboard = data.blackboard;
    }
  }

  RS.AdaptiveAI = AdaptiveColossusAI;
})(window);
