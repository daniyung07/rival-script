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
      // Parallel m-th order Markov chains (orders 1..7)
      this.markovTables = {};
      for (let m = 1; m <= MAX_ORDER; m++) {
        this.markovTables[m] = {};
      }
      this.tokenHistory = [];
      this.lastObservedState = null;

      // Human-observable delayed perception buffer (no Frame-0 input reading!)
      this.perceptionQueue = [];
      this.reactionDelayFrames =
        this.difficulty === 'NOVICE' ? 18 : this.difficulty === 'STANDARD' ? 14 : 11;

      // Blackboard variables (BB_Colossus)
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
        decisionCooldown: 42,
        lastMoveId: null,
        repeatCount: 0,
        intentWalkDir: 0
      };
    }

    // Seeded deterministic PRNG (serialized into Replay Takeover snapshots!)
    _rand() {
      let t = (this.rngState += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    setDifficulty(diff) {
      this.difficulty = diff;
      this.reactionDelayFrames =
        diff === 'NOVICE' ? 18 : diff === 'STANDARD' ? 14 : 11;
    }

    // Record a visible player habit token (strictly after human observation delay)
    _observeToken(token) {
      if (!TOKENS.includes(token)) return;

      // Apply decay D = 0.9 across all Markov transition weights so AI forgets stale Round 1 habits
      for (let m = 1; m <= MAX_ORDER; m++) {
        const tbl = this.markovTables[m];
        for (const ctxKey in tbl) {
          const dist = tbl[ctxKey];
          for (const k in dist) {
            dist[k] *= DECAY_D;
          }
        }
      }

      // Update m-th order Markov tables (m = 1..min(7, history.length))
      const maxM = Math.min(MAX_ORDER, this.tokenHistory.length);
      for (let m = 1; m <= maxM; m++) {
        const ctxKey = this.tokenHistory.slice(this.tokenHistory.length - m).join('|');
        if (!this.markovTables[m][ctxKey]) {
          this.markovTables[m][ctxKey] = {};
        }
        this.markovTables[m][ctxKey][token] = (this.markovTables[m][ctxKey][token] || 0) + 1.0;
      }

      this.tokenHistory.push(token);
      if (this.tokenHistory.length > 64) {
        this.tokenHistory.shift();
      }
      this._recomputeHabitWeights();
    }

    _recomputeHabitWeights() {
      const scores = { DUCK: 0.18, HOP: 0.18, BLOCK: 0.18, JAB: 0.18, RETREAT: 0.12 };

      // Weighted multi-order prediction: higher-order exact n-gram matches carry higher precision
      const maxM = Math.min(MAX_ORDER, this.tokenHistory.length);
      for (let m = 1; m <= maxM; m++) {
        const ctxKey = this.tokenHistory.slice(this.tokenHistory.length - m).join('|');
        const dist = this.markovTables[m][ctxKey];
        if (!dist) continue;
        let sum = 0;
        for (const k in dist) sum += dist[k];
        if (sum <= 0.001) continue;
        const orderWeight = m * 0.65;
        for (const k in dist) {
          scores[k] += (dist[k] / sum) * orderWeight;
        }
      }

      // Also blend recent 8-token empirical frequency for warm responsiveness
      const recent = this.tokenHistory.slice(-8);
      if (recent.length > 0) {
        for (let i = 0; i < recent.length; i++) {
          const recency = Math.pow(DECAY_D, recent.length - 1 - i);
          scores[recent[i]] += recency * 0.35;
        }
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

      // Identify dominant habit for Training / Post-Match telemetry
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

    // Main tick: returns { moveDir: -1|0|1, attackId: string|null }
    update(simState) {
      const viper = simState.viper;
      const colossus = simState.colossus;
      const bb = this.blackboard;
      bb.combatPhase = simState.round;

      // 1. Push ONLY human-observable visual state into delayed perception queue
      let visibleToken = null;
      if (viper.state === 'SLIP_DUCK') visibleToken = 'DUCK';
      else if (viper.state === 'SLIP_HOP') visibleToken = 'HOP';
      else if (viper.state === 'GUARD') visibleToken = 'BLOCK';
      else if (viper.state === 'ATTACK') visibleToken = 'JAB';
      else if (viper.isRetreating && viper.retreatFrames > 16) visibleToken = 'RETREAT';

      this.perceptionQueue.push({
        distance: Math.abs(colossus.x - viper.x),
        viperX: viper.x,
        colossusX: colossus.x,
        token: visibleToken,
        viperState: viper.state,
        viperCornered: Math.abs(viper.x) > 430
      });

      if (this.perceptionQueue.length <= this.reactionDelayFrames) {
        return { moveDir: 0, attackId: null };
      }

      const perceived = this.perceptionQueue.shift();
      bb.currentDistance = perceived.distance;

      // Register discrete observable transitions into Multi-Markov predictor
      if (perceived.token && perceived.token !== this.lastObservedState) {
        this._observeToken(perceived.token);
      }
      this.lastObservedState = perceived.token;

      // If Colossus cannot act right now, wait
      if (colossus.state !== 'IDLE' && colossus.state !== 'WALK') {
        return { moveDir: 0, attackId: null };
      }

      // Smooth breathing cooldown between swings so players can read & punish
      if (bb.decisionCooldown > 0) {
        bb.decisionCooldown--;
      }

      const dirToViper = perceived.viperX < perceived.colossusX ? -1 : 1;
      const desiredRange = 165;

      // Spacing behavior tree branch
      if (perceived.distance > 195) {
        bb.intentWalkDir = dirToViper;
        bb.activeStrategy = 'Closing Distance';
        return { moveDir: dirToViper, attackId: null };
      }

      // Inside strike zone: wait for cadence cooldown, micro-spacing
      if (bb.decisionCooldown > 0) {
        if (perceived.distance > desiredRange + 15) {
          return { moveDir: dirToViper, attackId: null };
        }
        return { moveDir: 0, attackId: null };
      }

      // Behavior Tree Selector: pick move weighted by Multi-Markov Opponent Model
      const moveId = this._selectAttack(simState, perceived);

      // Cadence delay scales slightly with difficulty and Round 3 Redline
      const baseCd =
        this.difficulty === 'NOVICE' ? 46 : this.difficulty === 'STANDARD' ? 30 : 21;
      const redlineBoost = simState.round >= 3 ? -5 : 0;
      bb.decisionCooldown = Math.max(14, baseCd + redlineBoost + Math.floor(this._rand() * 20));

      return { moveDir: 0, attackId: moveId };
    }

    _selectAttack(simState, perceived) {
      const bb = this.blackboard;
      const adaptStrength =
        this.difficulty === 'NOVICE' ? 0.35 : this.difficulty === 'STANDARD' ? 0.85 : 1.35;

      // Base probability weights
      const weights = {
        BACKHAND: 1.05,  // 24f Mid discipline check
        HAYMAKER: 1.15,  // 29f High core duck test
        SWEEP: 1.05,     // 27f Low core hop test
        OVERDRIVE: 0.58, // 36f Unblockable guard breaker
        FEINT_LOW: simState.round >= 2 ? 0.72 : 0.0 // Unlocks Round 2+!
      };

      // Distance suitability
      if (perceived.distance > 195) {
        weights.BACKHAND *= 0.4;
        weights.OVERDRIVE *= 1.4;
      }

      // Adaptive Multi-Markov shifts (BTD_CheckHabitWeight)
      if (bb.playerBlockHabitWeight > 0.25) {
        const boost = (bb.playerBlockHabitWeight - 0.22) * 5.2 * adaptStrength;
        weights.OVERDRIVE += boost;
        weights.HAYMAKER += boost * 0.45; // 48 Guard dmg!
        bb.activeStrategy = 'Guard Shatter (Overdrive ↑)';
      } else if (bb.playerDuckHabitWeight > 0.25) {
        const boost = (bb.playerDuckHabitWeight - 0.22) * 5.6 * adaptStrength;
        if (simState.round >= 2) {
          weights.FEINT_LOW += boost * 1.35;
          weights.SWEEP += boost * 0.65;
          bb.activeStrategy = 'Bait Early Duck (Rd2 Feint ↑)';
        } else {
          weights.SWEEP += boost * 1.3;
          bb.activeStrategy = 'Punish Duck Habit (Sweep ↑)';
        }
      } else if (bb.playerHopHabitWeight > 0.25) {
        const boost = (bb.playerHopHabitWeight - 0.22) * 5.2 * adaptStrength;
        weights.HAYMAKER += boost * 1.15;
        weights.BACKHAND += boost * 1.0;
        bb.activeStrategy = 'Anti-Hop Check (High/Mid ↑)';
      } else if (bb.playerJabHabitWeight > 0.27) {
        const boost = (bb.playerJabHabitWeight - 0.24) * 4.8 * adaptStrength;
        weights.HAYMAKER += boost * 1.0; // 2-hit Hyper-Armor powers through jabs!
        weights.OVERDRIVE += boost * 0.85; // 3-hit Hyper-Armor!
        bb.activeStrategy = 'Armor Through Pokes ↑';
      } else {
        bb.activeStrategy = simState.round >= 3 ? 'Redline Relentless' : 'Adaptive Mixup';
      }

      // Anti-monotony damping so fight feels human and dynamic
      if (bb.lastMoveId && weights[bb.lastMoveId] > 0) {
        weights[bb.lastMoveId] *= bb.repeatCount >= 1 ? 0.28 : 0.62;
      }

      // Sample move from normalized weights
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

    // Exact serialization for Replay Takeover circular ring buffer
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
