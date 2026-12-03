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
        intentWalkDir: 0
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
      else if (viper.state === 'ATTACK') visibleToken = 'JAB';
      else if (viper.isRetreating && viper.retreatFrames > 14) visibleToken = 'RETREAT';

      this.perceptionQueue.push({
        distance: Math.abs(colossus.x - viper.x),
        viperX: viper.x,
        colossusX: colossus.x,
        token: visibleToken,
        viperState: viper.state,
        viperAttacking: viper.state === 'ATTACK',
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

      const dirToViper = perceived.viperX < perceived.colossusX ? -1 : 1;

      // 2. Active Iron Guard Counter-Measure against neutral poke spam!
      if (bb.guardHoldFrames > 0) {
        bb.guardHoldFrames--;
        if (bb.guardHoldFrames === 0 && perceived.distance <= 215) {
          // Immediately retaliate out of Iron Guard with an armored counter!
          const counterMove = this._selectAttack(simState, perceived, true);
          bb.decisionCooldown = this.difficulty === 'NOVICE' ? 30 : this.difficulty === 'STANDARD' ? 18 : 11;
          return { moveDir: 0, guard: false, attackId: counterMove };
        }
        return { moveDir: 0, guard: true, attackId: null };
      }

      // If Colossus just finished blocking or eating neutral pokes, immediately retaliate with Hyper-Armor!
      if (colossus.counterReadyFrames > 0 && perceived.distance <= 220) {
        colossus.counterReadyFrames = 0;
        const counterMove = this._selectAttack(simState, perceived, true);
        bb.decisionCooldown = this.difficulty === 'NOVICE' ? 28 : this.difficulty === 'STANDARD' ? 16 : 10;
        return { moveDir: 0, guard: false, attackId: counterMove };
      }

      // If Viper is aggressively poking at close range, either Iron Guard or Armor right through!
      if (perceived.viperAttacking && perceived.distance <= 178) {
        const jabBias = bb.playerJabHabitWeight;
        if (jabBias > 0.28 || this._rand() < (this.difficulty === 'NOVICE' ? 0.35 : 0.72)) {
          if (this._rand() < 0.48) {
            // Raise Iron Guard briefly, then launch armored reversal!
            bb.guardHoldFrames = 14;
            bb.activeStrategy = 'Iron Guard → Reversal';
            return { moveDir: 0, guard: true, attackId: null };
          } else {
            // Fire Hyper-Armored strike straight through Viper's jab!
            const armorMove = jabBias > 0.36 ? (this._rand() < 0.55 ? 'HAYMAKER' : 'OVERDRIVE') : 'BACKHAND';
            bb.activeStrategy = 'Armor Through Pokes ↑';
            bb.decisionCooldown = this.difficulty === 'NOVICE' ? 28 : this.difficulty === 'STANDARD' ? 18 : 11;
            return { moveDir: 0, guard: false, attackId: armorMove };
          }
        }
      }

      // Whiff-punish Viper if she blindly spammed a Slip!
      if (perceived.viperWhiffingSlip && perceived.distance <= 225) {
        const punMove = perceived.distance > 185 ? 'OVERDRIVE' : 'BACKHAND';
        bb.activeStrategy = 'Whiff-Punish Slip';
        bb.decisionCooldown = 16;
        return { moveDir: 0, guard: false, attackId: punMove };
      }

      // 3. Relentless Spacing & Range Pressure
      const engageDist = bb.playerJabHabitWeight > 0.35 ? 210 : 196;
      if (perceived.distance > engageDist) {
        bb.intentWalkDir = dirToViper;
        bb.activeStrategy = 'Closing Distance';
        return { moveDir: dirToViper, guard: false, attackId: null };
      }

      // Inside strike range: short tactical cadence before launching mixup
      if (bb.decisionCooldown > 0) {
        if (perceived.distance > 168) {
          return { moveDir: dirToViper, guard: false, attackId: null };
        }
        // Hold Iron Guard briefly while resetting cadence against high-jab players!
        if (bb.playerJabHabitWeight > 0.32 && bb.decisionCooldown > 4) {
          return { moveDir: 0, guard: true, attackId: null };
        }
        return { moveDir: 0, guard: false, attackId: null };
      }

      // 4. Behavior Tree Selector weighted by Multi-Markov Opponent Model
      const moveId = this._selectAttack(simState, perceived, false);

      const baseCd =
        this.difficulty === 'NOVICE' ? 22 : this.difficulty === 'STANDARD' ? 18 : 13;
      const redlineBoost = simState.round >= 3 ? -4 : 0;
      bb.decisionCooldown = Math.max(8, baseCd + redlineBoost + Math.floor(this._rand() * 12));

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
