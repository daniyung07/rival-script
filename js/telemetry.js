(function (global) {
  'use strict';

  const RS = (global.RivalScript = global.RivalScript || {});

  const GRADES = {
    BRILLIANT:  { id: 'BRILLIANT',  label: 'Brilliant',  symbol: '!!', color: '#26c6da' },
    GREAT:      { id: 'GREAT',      label: 'Great',      symbol: '!',  color: '#5c9ce6' },
    BEST:       { id: 'BEST',       label: 'Best',       symbol: '★',  color: '#81b64c' },
    EXCELLENT:  { id: 'EXCELLENT',  label: 'Excellent',  symbol: '✓',  color: '#96bc4b' },
    GOOD:       { id: 'GOOD',       label: 'Good',       symbol: '○',  color: '#a3b88c' },
    INACCURACY: { id: 'INACCURACY', label: 'Inaccuracy', symbol: '?!', color: '#f0c15c' },
    MISS:       { id: 'MISS',       label: 'Miss',       symbol: '✕',  color: '#ff7b54' },
    MISTAKE:    { id: 'MISTAKE',    label: 'Mistake',    symbol: '?',  color: '#e58f2a' },
    BLUNDER:    { id: 'BLUNDER',    label: 'Blunder',    symbol: '??', color: '#ca3431' }
  };

  // Calibrated Logistic State Evaluator (Blueprint Exact Equation)
  function computeExpectedPoints(simState) {
    const v = simState.viper;
    const c = simState.colossus;
    const vHpPct = Math.max(0, v.hp) / Math.max(1, v.maxHp);
    const cHpPct = Math.max(0, c.hp) / Math.max(1, c.maxHp);
    const fNorm = (v.focus / 100) * 2 - 1; // [-1, +1]

    // Stage/corner control: +1 when Colossus pinned at ±550 and Viper commands center
    const vCenter = (550 - Math.min(550, Math.abs(v.x))) / 550;
    const cCenter = (550 - Math.min(550, Math.abs(c.x))) / 550;
    const cPos = Math.max(-1, Math.min(1, (vCenter - cCenter) * 1.45));

    // Off-Balance stagger window [0, 1]
    const oBal = c.offBalanceFrames > 0 ? Math.min(1, c.offBalanceFrames / 54) : 0;

    const E = 2.25 * (vHpPct - cHpPct) + 0.35 * fNorm + 0.35 * cPos + 0.32 * oBal;
    return 1 / (1 + Math.exp(-E));
  }

  class TelemetryAndReplaySystem {
    constructor() {
      this.maxSnapshots = 3600; // 3 full minutes at 20 Hz (no 10s cap!)
      this.reset();
    }

    reset() {
      this.snapshots = [];          // circular ring buffer of deep state snapshots
      this.epCurve = [];            // { frame, round, ep } sampled for post-match chart
      this.events = [];             // ranked Chess.com V2 MatchReviewEvent array
      this.stats = {
        slipsAttempted: 0,
        slipsConfirmed: 0,
        slipsPunished: 0,
        slipsMissedPunish: 0,
        maxComboHits: 0,
        maxComboDamage: 0,
        totalDamageDealt: 0,
        totalDamageTaken: 0,
        guardCracks: 0,
        armorBounces: 0,
        negativePenalties: 0,
        feintsEvaded: 0,
        overdrivesEvaded: 0
      };
      this.pendingSlipReview = null; // tracks active Off-Balance punish conversion
      this.lastSampleFrame = -999;
      this.eventCounter = 0;
    }

    // Record 20 Hz ring-buffer snapshot (every 3 simulation frames)
    recordTick(simState, getSnapshotFn, isTakeoverMode) {
      if (isTakeoverMode) return;
      const frame = simState.matchFrame;
      if (frame - this.lastSampleFrame >= 3 && typeof getSnapshotFn === 'function') {
        const blob = getSnapshotFn();
        if (blob) {
          this.lastSampleFrame = frame;
          const ep = computeExpectedPoints(simState);
          this.snapshots.push({
            frame,
            round: simState.round,
            ep,
            blob
          });
          if (this.snapshots.length > this.maxSnapshots) {
            this.snapshots.shift();
          }
          // Sample EP curve every 12 frames (~5 Hz) for sleek high-res graph
          if (this.epCurve.length === 0 || frame - this.epCurve[this.epCurve.length - 1].frame >= 12) {
            this.epCurve.push({ frame, round: simState.round, ep });
          }
        }
      }

      // Check if an Off-Balance slip window ended without a punish -> flag Miss (-0.08 EP)!
      if (this.pendingSlipReview) {
        const pr = this.pendingSlipReview;
        if (simState.colossus.offBalanceFrames <= 0 && frame - pr.frame >= 16) {
          this._finalizePendingSlip(simState);
        }
      }
    }

    onGuidedSlip(simState, evadedMove) {
      this.stats.slipsConfirmed++;
      if (evadedMove.id === 'FEINT_LOW') this.stats.feintsEvaded++;
      if (evadedMove.id === 'OVERDRIVE') this.stats.overdrivesEvaded++;

      // Finalize any prior slip before tracking the new one
      if (this.pendingSlipReview) {
        this._finalizePendingSlip(simState);
      }

      this.pendingSlipReview = {
        frame: simState.matchFrame,
        round: simState.round,
        moveName: evadedMove.name,
        moveId: evadedMove.id,
        punishWindow: evadedMove.offBalanceTotal,
        epBefore: computeExpectedPoints(simState),
        damageDone: 0,
        hitsLanded: 0,
        lowHpClutch: simState.viper.hp / simState.viper.maxHp < 0.28
      };
    }

    onViperHitColossus(simState, dmg, hitCount, isSlipCounter, isArmorAbsorbed, isArmorBreak) {
      this.stats.totalDamageDealt += dmg;
      if (hitCount > this.stats.maxComboHits) this.stats.maxComboHits = hitCount;

      if (isArmorAbsorbed) {
        this.stats.armorBounces++;
        return;
      }

      if (isArmorBreak) {
        this._pushEvent(simState, GRADES.GREAT, +0.14, 'Armor Shattered!',
          `Broke Colossus's Hyper-Armor poise (${Math.round(dmg)} dmg) and forced Off-Balance stagger.`,
          Math.max(0, simState.matchFrame - 45));
        return;
      }

      if (this.pendingSlipReview && isSlipCounter) {
        this.pendingSlipReview.damageDone += dmg;
        this.pendingSlipReview.hitsLanded = Math.max(this.pendingSlipReview.hitsLanded, hitCount);
      }
    }

    _finalizePendingSlip(simState) {
      const pr = this.pendingSlipReview;
      this.pendingSlipReview = null;
      if (!pr) return;

      const epNow = computeExpectedPoints(simState);
      const dmg = Math.round(pr.damageDone);
      if (dmg > this.stats.maxComboDamage) this.stats.maxComboDamage = dmg;

      // Exact Blueprint rule: Clean Guided Slip with hesitated/missed punish -> Inaccuracy / Miss (-0.08 EP)
      if (dmg < 65) {
        this.stats.slipsMissedPunish++;
        this._pushEvent(
          simState,
          GRADES.MISS,
          -0.08,
          `Missed Punish after ${pr.moveName} Slip`,
          `Clean Guided Slip opened a ${pr.punishWindow}f Off-Balance window, but only ${dmg} dmg landed. Chain L-M-M-H-EX for 387+ dmg!`,
          pr.frame
        );
      } else {
        this.stats.slipsPunished++;
        const epDelta = Math.max(0.06, +(epNow - pr.epBefore + 0.08).toFixed(2));
        const isHighRiskMove = pr.moveId === 'OVERDRIVE' || pr.moveId === 'FEINT_LOW';
        if ((isHighRiskMove && dmg >= 260) || dmg >= 350 || (pr.lowHpClutch && dmg >= 220)) {
          this._pushEvent(
            simState,
            GRADES.BRILLIANT,
            +Math.min(0.32, Math.max(0.16, epDelta)).toFixed(2),
            `Brilliant Slip Counter (${dmg} dmg · ${pr.hitsLanded} Hits)`,
            `Read ${pr.moveName} cleanly and converted the ${pr.punishWindow}f Off-Balance window into a devastating counter flurry.`,
            pr.frame
          );
        } else if (dmg >= 190) {
          this._pushEvent(
            simState,
            GRADES.GREAT,
            +Math.min(0.22, Math.max(0.10, epDelta)).toFixed(2),
            `Great Slip Punish (${dmg} dmg · ${pr.hitsLanded} Hits)`,
            `Evaded ${pr.moveName} and punished Colossus for ${dmg} damage.`,
            pr.frame
          );
        } else {
          this._pushEvent(
            simState,
            GRADES.BEST,
            +Math.min(0.14, Math.max(0.06, epDelta)).toFixed(2),
            `Clean Slip & Punish (${dmg} dmg)`,
            `Slipped ${pr.moveName} and converted ${pr.hitsLanded} hit(s). Extend into H → EX for peak counter scaling.`,
            pr.frame
          );
        }
      }
    }

    onViperHitByColossus(simState, move, dmg, wasBlocked, wasGuardCrack, wasArmorCounter) {
      this.stats.totalDamageTaken += dmg;
      const epNow = computeExpectedPoints(simState);

      if (wasGuardCrack) {
        this.stats.guardCracks++;
        this._pushEvent(
          simState,
          GRADES.BLUNDER,
          -0.28,
          `Guard Cracked by ${move.name}`,
          move.height === 'UNBLOCKABLE'
            ? `Blocked Unblockable Overdrive Smash (-${Math.round(dmg)} HP). Use Duck/Hop Guided Slip instead of Guard!`
            : `Guard Stability collapsed under heavy pressure (-${Math.round(dmg)} HP). Use Guided Slip to restore +25 Guard.`,
          simState.matchFrame
        );
        return;
      }

      if (wasBlocked) {
        // Blocking is safe early, mildly inaccurate when guard stress is high
        const guardStress = 1 - simState.viper.guard / Math.max(1, simState.viper.maxGuard);
        if (guardStress > 0.65) {
          this._pushEvent(
            simState,
            GRADES.INACCURACY,
            -0.06,
            `High Guard Stress on ${move.name}`,
            `Blocked for ${dmg.toFixed(1)} unscaled chip HP, pushing Guard near shatter. Slip (${move.evadeHint}) to flip momentum.`,
            simState.matchFrame
          );
        }
        return;
      }

      // Raw hit taken! Grade by EP lost & severity
      const hpLossFrac = dmg / Math.max(1, simState.viper.maxHp);
      const epLost = Math.min(0.45, +(hpLossFrac * 0.72 + (wasArmorCounter ? 0.08 : 0)).toFixed(2));

      if (wasArmorCounter) {
        this._pushEvent(
          simState,
          GRADES.BLUNDER,
          -Math.max(0.21, epLost),
          `Armored Counter by ${move.name} (-${Math.round(dmg)} HP)`,
          `Light pokes bounce off Colossus's ${move.armorHits}-hit Hyper-Armor (${move.poise} Poise). Read the telegraph and ${move.evadeHint}!`,
          simState.matchFrame
        );
      } else if (move.id === 'OVERDRIVE' || move.id === 'HAYMAKER' || epLost >= 0.20) {
        this._pushEvent(
          simState,
          GRADES.BLUNDER,
          -Math.max(0.20, epLost),
          `Ate Raw ${move.name} (-${Math.round(dmg)} HP)`,
          `${move.startup}f (${Math.round((move.startup / 60) * 1000)}ms) startup — watch the ${move.height} telegraph and execute ${move.evadeHint}.`,
          simState.matchFrame
        );
      } else if (move.id === 'FEINT_LOW') {
        this._pushEvent(
          simState,
          GRADES.MISTAKE,
          -Math.max(0.14, epLost),
          `Baited by Rd2 High Feint → Low (-${Math.round(dmg)} HP)`,
          `Colossus canceled the 16f High flare into a 24f Low sweep. Delay your read for the cyan ground chevron, then Hop Slip!`,
          simState.matchFrame
        );
      } else {
        this._pushEvent(
          simState,
          GRADES.MISTAKE,
          -Math.max(0.11, epLost),
          `Hit by ${move.name} (-${Math.round(dmg)} HP)`,
          `Startup ${move.startup}f (${Math.round((move.startup / 60) * 1000)}ms). Evade with ${move.evadeHint} for a ${move.offBalanceTotal}f punish window.`,
          simState.matchFrame
        );
      }
      // Keep unused epNow referenced cleanly
      void epNow;
    }

    onNegativePenalty(simState) {
      this.stats.negativePenalties++;
      this._pushEvent(
        simState,
        GRADES.INACCURACY,
        -0.07,
        'Negative Penalty Triggered',
        'Excessive retreating drained Focus. Hold ground and counter incoming swings with Guided Slip instead of fleeing.',
        simState.matchFrame
      );
    }

    flushRound(simState) {
      if (this.pendingSlipReview) {
        this._finalizePendingSlip(simState);
      }
    }

    _pushEvent(simState, grade, epDelta, title, detail, eventFrame) {
      const ep = computeExpectedPoints(simState);
      this.eventCounter++;
      this.events.push({
        id: this.eventCounter,
        frame: eventFrame,
        round: simState.round,
        timeSec: +(eventFrame / 60).toFixed(1),
        grade,
        epDelta,
        epAtEvent: ep,
        title,
        detail
      });
    }

    // Find best circular-buffer snapshot ~leadFrames (1.4s) BEFORE a target moment
    findSnapshotIndexBefore(targetFrame, leadFrames = 84) {
      if (this.snapshots.length === 0) return -1;
      const desired = Math.max(0, targetFrame - leadFrames);
      let bestIdx = 0;
      for (let i = 0; i < this.snapshots.length; i++) {
        if (this.snapshots[i].frame <= desired) {
          bestIdx = i;
        } else {
          break;
        }
      }
      return bestIdx;
    }

    // Overall Chess.com-style Tactical Accuracy % (0–100)
    computeAccuracyScore() {
      if (this.events.length === 0) return 75;
      let totalPenalty = 0;
      let bonus = 0;
      for (let i = 0; i < this.events.length; i++) {
        const ev = this.events[i];
        if (ev.epDelta < 0) totalPenalty += Math.abs(ev.epDelta);
        else bonus += Math.min(0.08, ev.epDelta * 0.3);
      }
      const avgLoss = totalPenalty / Math.max(1, this.events.length);
      const raw = 96 * Math.exp(-3.4 * avgLoss) + bonus * 4;
      return Math.max(18, Math.min(99.4, +raw.toFixed(1)));
    }
  }

  RS.Telemetry = {
    GRADES,
    computeExpectedPoints,
    TelemetryAndReplaySystem
  };
})(window);
