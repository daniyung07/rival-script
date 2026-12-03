(function (global) {
  'use strict';

  const RS = (global.RivalScript = global.RivalScript || {});

  class CombatEngine {
    constructor() {
      this.C = RS.Constants;
      this.ai = new RS.AdaptiveAI('ADAPTIVE');
      this.telemetry = new RS.Telemetry.TelemetryAndReplaySystem();

      this.artifactId = 'STANDARD';
      this.difficulty = 'ADAPTIVE';
      this.trainingMode = false;
      this.gameSpeed = 1.0;
      this.stepPaused = false;
      this.singleStepRequested = false;

      // Mode: 'VOID' (Face-Off / Artifact Select), 'INTRO', 'FIGHT', 'ROUND_END', 'MATCH_END', 'TAKEOVER_READY', 'TAKEOVER_LIVE'
      this.mode = 'VOID';
      this.isTakeover = false;
      this.takeoverOriginIndex = -1;
      this.takeoverScrubIndex = -1;
      this.takeoverCountdown = 0;

      // Live callback hooks for UI
      this.onModeChange = null;
      this.onCallout = null;
      this.onRoundBanner = null;
      this.onMatchComplete = null;

      this._initMatchState();
    }

    _initMatchState() {
      const C = this.C;
      this.round = 1;
      this.viperWins = 0;
      this.colossusWins = 0;
      this.matchFrame = 0;
      this.roundTimerFrames = 99 * C.FPS;
      this.bannerTimer = 0;
      this.bannerText = '';
      this.bannerSub = '';

      // Time dilation & hitstop
      this.hitstopFrames = 0;
      this.globalTimeDilation = 1.0;
      this.dilationFrames = 0;
      this.worldTickAccum = 0;
      this.speedAccum = 0;

      // Post-process & VFX state
      this.sceneFringe = 0; // Chromatic aberration strictly 0 in neutral; pulses on Guard Crack / Overdrive!
      this.screenFlash = 0;
      this.screenFlashColor = '#ffffff';
      this.wetness = 0.82;

      // Dynamic VFX arrays (not heavyweight; cleanly reset per round)
      this.particles = [];
      this.afterimages = [];
      this.strikeTrails = [];
      this.impactCracks = []; // Eroding Overdrive ground cracks
      this.floatingTexts = [];
      this.puddleRipples = [];

      // Camera rig state (52.0° Horizontal FOV)
      this.camera = {
        x: 0,
        y: C.CAMERA.Y_MIN_MELEE + 110,
        z: C.CAMERA.BASE_Z,
        targetX: 0,
        targetY: C.CAMERA.Y_MIN_MELEE + 110,
        shakeX: 0,
        shakeZ: 0,
        shakePower: 0,
        slipZoomTimer: 0
      };

      // Input state (player)
      this.input = {
        left: false,
        right: false,
        guard: false,
        bufferAction: null,
        bufferFrames: 0
      };

      this._setupRoundEntities();
    }

    _setupRoundEntities() {
      const C = this.C;
      const art = C.ARTIFACTS[this.artifactId] || C.ARTIFACTS.STANDARD;
      const vMaxHp = Math.round(C.STATS.VIPER_BASE_HP * art.hpMult);
      const vMaxGuard = art.guardEnabled ? Math.round(C.STATS.VIPER_BASE_GUARD * art.guardMaxMult) : 0;

      this.viper = {
        id: 'viper',
        x: C.ARENA.START_VIPER_X,
        z: 0,
        vx: 0,
        facing: 1,
        hp: vMaxHp,
        maxHp: vMaxHp,
        ghostHp: vMaxHp,
        guard: vMaxGuard,
        maxGuard: vMaxGuard,
        guardEnabled: art.guardEnabled,
        guardRegenDelay: 0,
        focus: 25,
        maxFocus: C.STATS.VIPER_MAX_FOCUS,
        tensionScore: 15,
        negativePenaltyFrames: 0,
        isRetreating: false,
        retreatFrames: 0,
        state: 'IDLE', // IDLE, WALK, GUARD, SLIP_DUCK, SLIP_HOP, ATTACK, HITSTUN, GUARD_CRACK, KO
        stateFrame: 0,
        moveId: null,
        moveHitConfirmed: false,
        hitstunFrames: 0,
        hitshakeX: 0,
        hitshakeZ: 0,
        slipActiveFrames: art.slipFrames,
        lastSlipEndFrame: -100,
        slipSpamCount: 0,
        slipConfirmedThisUse: false,
        slipCounterActive: false,
        comboHits: 0,
        comboDamage: 0,
        comboDisplayTimer: 0,
        neutralChainHits: 0,
        jabChainCount: 0,
        armorBounceLock: 0,
        lastFrameAdvantage: 0,
        footstepAccum: 0,
        sashNodes: this._createSash(C.ARENA.START_VIPER_X, 94)
      };

      this.colossus = {
        id: 'colossus',
        x: C.ARENA.START_COLOSSUS_X,
        z: 0,
        vx: 0,
        facing: -1,
        hp: C.STATS.COLOSSUS_BASE_HP,
        maxHp: C.STATS.COLOSSUS_BASE_HP,
        ghostHp: C.STATS.COLOSSUS_BASE_HP,
        state: 'IDLE', // IDLE, WALK, GUARD, ATTACK, HITSTUN, OFF_BALANCE, KO
        stateFrame: 0,
        moveId: null,
        moveHitConfirmed: false,
        armorHitsRemaining: 0,
        poiseRemaining: 0,
        armorFlashFrames: 0,
        armorAbsorbedThisAttack: false,
        wakeupArmorFrames: 0,
        counterReadyFrames: 0,
        neutralHitsTaken: 0,
        neutralHitDecay: 0,
        telegraphFired: false,
        feintSwitched: false,
        silenceFired: false,
        hitstunFrames: 0,
        offBalanceFrames: 0,
        hitshakeX: 0,
        hitshakeZ: 0,
        footstepAccum: 0
      };

      this.hitstopFrames = 0;
      this.globalTimeDilation = 1.0;
      this.dilationFrames = 0;
      this.sceneFringe = 0;
      this.afterimages = [];
      this.strikeTrails = [];
      this.impactCracks = [];
      this.floatingTexts = [];
    }

    _createSash(rootX, rootZ) {
      const nodes = [];
      for (let i = 0; i < 7; i++) {
        nodes.push({ x: rootX - i * 8, z: rootZ - i * 4, px: rootX - i * 8, pz: rootZ - i * 4 });
      }
      return nodes;
    }

    configure(opts = {}) {
      if (opts.artifactId && this.C.ARTIFACTS[opts.artifactId]) {
        this.artifactId = opts.artifactId;
      }
      if (opts.difficulty) {
        this.difficulty = opts.difficulty;
        this.ai.setDifficulty(opts.difficulty);
      }
      if (typeof opts.trainingMode === 'boolean') {
        this.trainingMode = opts.trainingMode;
      }
      if (typeof opts.gameSpeed === 'number') {
        this.gameSpeed = Math.max(0.25, Math.min(1.0, opts.gameSpeed));
      }
    }

    startNewMatch(opts = {}) {
      this.configure(opts);
      this.isTakeover = false;
      this.stepPaused = false;
      this.telemetry.reset();
      this.ai.setDifficulty(this.difficulty);
      const seed = ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || 1337;
      this.ai.reset(seed);
      this._initMatchState();
      this._beginRound(1);
    }

    returnToVoid() {
      this.isTakeover = false;
      this.stepPaused = false;
      this.mode = 'VOID';
      this._setupRoundEntities();
      RS.Audio.setCombatMode(false, 1);
      if (this.onModeChange) this.onModeChange(this.mode);
    }

    _beginRound(roundNum) {
      this.round = roundNum;
      this._setupRoundEntities();
      this.roundTimerFrames = 99 * this.C.FPS;
      this.mode = 'INTRO';
      this.bannerTimer = 86;
      const isRedline = roundNum >= 3;
      this.bannerText = isRedline ? 'ROUND 3 — REDLINE' : `ROUND ${roundNum}`;
      this.bannerSub =
        roundNum === 1
          ? 'READ TELEGRAPHS · SLIP HYPER-ARMOR'
          : roundNum === 2
          ? 'COLOSSUS UNLOCKS HIGH FEINT → LOW · BASS ENGAGED'
          : 'GLOBAL +20% DAMAGE · TIGHTENED CAMERA FRAMING';

      RS.Audio.setCombatMode(true, roundNum);
      RS.Audio.playRoundHorn(isRedline);
      if (this.onRoundBanner) this.onRoundBanner(this.bannerText, this.bannerSub, isRedline);
      if (this.onModeChange) this.onModeChange(this.mode);
    }

    // Queue player action with crisp 6-frame input buffer
    queueAction(actionName) {
      this.input.bufferAction = actionName;
      this.input.bufferFrames = 7;
    }

    // Main fixed 60 Hz step called from requestAnimationFrame accumulator
    stepFrame() {
      // Handle single-frame advance in Training Mode or Takeover Scrubber
      if (this.mode === 'TAKEOVER_READY') {
        if (this.takeoverCountdown > 0) {
          this.takeoverCountdown--;
          if (this.takeoverCountdown === 0) {
            this.mode = 'TAKEOVER_LIVE';
            if (this.onModeChange) this.onModeChange(this.mode);
          }
        }
        this._updateCamera();
        return;
      }

      if (this.stepPaused) {
        if (!this.singleStepRequested) {
          this._updateCamera();
          return;
        }
        this.singleStepRequested = false;
      }

      // Game speed slider support (Training Mode 0.25x / 0.5x / 1.0x)
      if (this.gameSpeed < 1.0 && (this.mode === 'FIGHT' || this.mode === 'TAKEOVER_LIVE')) {
        this.speedAccum += this.gameSpeed;
        if (this.speedAccum < 1.0) {
          this._updateCamera();
          return;
        }
        this.speedAccum -= 1.0;
      }

      if (this.mode === 'VOID') {
        this._updateVoidIdle();
        return;
      }

      if (this.mode === 'INTRO') {
        this._updateSash(this.viper);
        this._updateVFX(1.0);
        this._updateCamera();
        this.bannerTimer--;
        if (this.bannerTimer <= 0) {
          this.mode = 'FIGHT';
          if (this.onRoundBanner) this.onRoundBanner('FIGHT', '', this.round >= 3);
          if (this.onModeChange) this.onModeChange(this.mode);
        }
        return;
      }

      if (this.mode === 'ROUND_END') {
        this._updateSash(this.viper);
        this._updateVFX(0.45);
        this._updateCamera();
        this.bannerTimer--;
        if (this.bannerTimer <= 0) {
          if (this.viperWins >= 2 || this.colossusWins >= 2) {
            this.mode = 'MATCH_END';
            RS.Audio.setCombatMode(false, this.round);
            if (this.onMatchComplete) {
              this.onMatchComplete({
                winner: this.viperWins >= 2 ? 'VIPER' : 'COLOSSUS',
                viperWins: this.viperWins,
                colossusWins: this.colossusWins
              });
            }
            if (this.onModeChange) this.onModeChange(this.mode);
          } else {
            this._beginRound(this.round + 1);
          }
        }
        return;
      }

      if (this.mode === 'MATCH_END') {
        this._updateVFX(0.35);
        this._updateCamera();
        return;
      }

      // Active Combat ('FIGHT' or 'TAKEOVER_LIVE')
      this._stepCombatSimulation();
    }

    _updateVoidIdle() {
      this.viper.stateFrame++;
      this.colossus.stateFrame++;
      this._updateSash(this.viper);
      this.camera.targetX = 0;
      this.camera.targetY = 520;
      this.camera.z += (44 - this.camera.z) * 0.14;
      this.camera.x += (this.camera.targetX - this.camera.x) * 0.12;
      this.camera.y += (this.camera.targetY - this.camera.y) * 0.12;
    }

    _stepCombatSimulation() {
      const C = this.C;
      this.matchFrame++;

      // Decay screen effects smoothly
      this.sceneFringe = Math.max(0, this.sceneFringe * 0.84 - 0.02);
      this.screenFlash = Math.max(0, this.screenFlash - 0.08);

      // Hitstop freeze frames: fighters freeze & vibrate visually (hurtboxes stay stationary!)
      // NOTE: Input buffer is preserved across hitstop so combo hit-cancels feel razor crisp!
      if (this.hitstopFrames > 0) {
        this.hitstopFrames--;
        const dir = (this.hitstopFrames % 2 === 0 ? 1 : -1);
        const amp = Math.min(8, this.hitstopFrames * 0.9);
        if (this.colossus.state === 'HITSTUN') {
          this.colossus.hitshakeX = dir * amp;
          this.viper.hitshakeX = -dir * amp * 0.3;
        } else if (this.viper.state === 'HITSTUN' || this.viper.state === 'GUARD' || this.viper.state === 'GUARD_CRACK') {
          this.viper.hitshakeX = dir * amp;
          this.colossus.hitshakeX = -dir * amp * 0.25;
        }
        this._updateCamera();
        return;
      }
      this.viper.hitshakeX = 0;
      this.viper.hitshakeZ = 0;
      this.colossus.hitshakeX = 0;
      this.colossus.hitshakeZ = 0;

      if (this.input.bufferFrames > 0) this.input.bufferFrames--;
      else this.input.bufferAction = null;

      // Compensated Slow-Motion (SetGlobalTimeDilation 0.25; Viper runs at reciprocal 1/Dilation = 4x -> full 1.0 tick!)
      if (this.dilationFrames > 0) {
        this.dilationFrames--;
        if (this.dilationFrames <= 6) {
          this.globalTimeDilation = 0.25 + (1 - this.dilationFrames / 6) * 0.75;
        }
      } else {
        this.globalTimeDilation = 1.0;
      }

      // Viper ALWAYS steps at full compensated rate (1.0)!
      this._stepViper();

      // World + Colossus step according to GlobalTimeDilation!
      this.worldTickAccum += this.globalTimeDilation;
      while (this.worldTickAccum >= 1.0) {
        this.worldTickAccum -= 1.0;
        this._stepColossus();
        if (!this.isTakeover && this.roundTimerFrames > 0) {
          this.roundTimerFrames--;
        }
      }

      // Pushbox separation & tether clamp
      this._resolvePushboxes();

      // Deterministic 2D AABB Hit/Slip/Block evaluation
      this._evaluateCombatCollisions();

      // Smooth ghost health bars & dynamic audio mix
      if (this.viper.state !== 'HITSTUN' && this.viper.ghostHp > this.viper.hp) {
        this.viper.ghostHp = Math.max(this.viper.hp, this.viper.ghostHp - 4.2);
      }
      if (this.colossus.state !== 'HITSTUN' && this.colossus.state !== 'OFF_BALANCE' && this.colossus.ghostHp > this.colossus.hp) {
        this.colossus.ghostHp = Math.max(this.colossus.hp, this.colossus.ghostHp - 5.5);
      }

      if (this.viper.comboDisplayTimer > 0) {
        this.viper.comboDisplayTimer--;
      } else if (this.colossus.state !== 'HITSTUN' && this.colossus.state !== 'OFF_BALANCE') {
        this.viper.comboHits = 0;
        this.viper.comboDamage = 0;
        this.viper.slipCounterActive = false;
      }

      this._updateSash(this.viper);
      this._updateVFX(this.globalTimeDilation);
      this._updateCamera();
      RS.Audio.updateDynamicMix(
        this.globalTimeDilation,
        this.viper.hp / Math.max(1, this.viper.maxHp),
        1 / C.FPS
      );

      // Record circular ring buffer snapshot at 20 Hz (for Replay Takeover)
      if (!this.isTakeover) {
        this.telemetry.recordTick(this, () => this.exportSnapshot(), false);
      }

      // Check KO / Timeout
      this._checkRoundEnd();
    }

    _stepViper() {
      const C = this.C;
      const v = this.viper;
      const c = this.colossus;
      const art = C.ARTIFACTS[this.artifactId] || C.ARTIFACTS.STANDARD;
      v.stateFrame++;

      // Auto-face opponent whenever neutral
      if (v.state === 'IDLE' || v.state === 'WALK' || v.state === 'GUARD') {
        v.facing = c.x >= v.x ? 1 : -1;
      }

      // Guard stability passive regen when not blocking
      if (v.guardEnabled) {
        if (v.guardRegenDelay > 0) v.guardRegenDelay--;
        else if (v.state !== 'GUARD' && v.state !== 'GUARD_CRACK' && v.guard < v.maxGuard) {
          v.guard = Math.min(v.maxGuard, v.guard + 0.22);
        }
      }

      // Negative Penalty tick
      if (v.negativePenaltyFrames > 0) {
        v.negativePenaltyFrames--;
        v.focus = Math.max(0, v.focus - 0.45 * art.focusDecayMult);
      }

      // Handle Hitstun / Guard Crack
      if (v.state === 'HITSTUN' || v.state === 'GUARD_CRACK') {
        v.x += v.vx;
        v.vx *= 0.80;
        v.hitstunFrames--;
        if (v.hitstunFrames <= 0) {
          v.state = 'IDLE';
          v.stateFrame = 0;
          if (v.guardEnabled && v.guard <= 0) v.guard = Math.round(v.maxGuard * 0.45);
        }
        return;
      }

      // Handle Guided Slip (Duck / Hop)
      if (v.state === 'SLIP_DUCK' || v.state === 'SLIP_HOP') {
        const activeLen = v.slipActiveFrames;
        const isHop = v.state === 'SLIP_HOP';

        // Hop arc elevation on Z-axis
        if (isHop) {
          const totalDur = v.slipConfirmedThisUse ? activeLen + 6 : activeLen + 10;
          const t = Math.min(1, v.stateFrame / totalDur);
          v.z = Math.max(0, Math.sin(t * Math.PI) * 92);
        } else {
          v.z = 0;
        }

        // Spawn crimson afterimages during slip
        if (v.stateFrame % 3 === 0 && v.stateFrame <= activeLen + 4) {
          this.afterimages.push({
            x: v.x,
            z: v.z,
            facing: v.facing,
            state: v.state,
            stateFrame: v.stateFrame,
            alpha: v.slipConfirmedThisUse ? 0.65 : 0.34,
            confirmed: v.slipConfirmedThisUse
          });
        }

        // On CONFIRMED Guided Slip, allow immediate cancel into any attack!
        if (v.slipConfirmedThisUse && this.input.bufferAction) {
          const act = this.input.bufferAction;
          if (C.VIPER_MOVES[act]) {
            this._startViperAttack(act);
            return;
          }
        }

        // Whiff recovery (16f penalty if nothing was slipped) vs quick recovery on confirmed slip
        const totalFrames = v.slipConfirmedThisUse
          ? Math.max(activeLen, 10) + 4
          : activeLen + C.STATS.SLIP_WHIFF_RECOVERY;

        if (v.stateFrame >= totalFrames) {
          if (!v.slipConfirmedThisUse) {
            v.lastSlipEndFrame = this.matchFrame;
          }
          v.z = 0;
          v.state = 'IDLE';
          v.stateFrame = 0;
        }
        return;
      }

      // Handle Attack State + Hit-Cancel Chains (enables clean L-M-M-H-EX Slip Counter, blocks neutral jab infinites!)
      if (v.state === 'ATTACK') {
        const move = C.VIPER_MOVES[v.moveId];
        const total = move.startup + move.active + move.recovery;
        v.z = 0;

        if (v.armorBounceLock > 0) v.armorBounceLock--;

        // Slight forward lunge during startup/active so Slip Counter chains connect cleanly!
        if (v.stateFrame <= move.startup + 2 && v.armorBounceLock <= 0) {
          const baseLunge = move.id === 'EX' ? 6.5 : move.id === 'HEAVY' ? 4.4 : move.id === 'HOOK' ? 3.0 : 1.7;
          const lunge = v.slipCounterActive ? baseLunge : baseLunge * 0.65;
          v.x += v.facing * lunge;
        }

        // Hit-cancel window: defensive Slip cancel always responsive; offensive chains respect neutral cap!
        if (this.input.bufferAction) {
          const act = this.input.bufferAction;
          if ((act === 'SLIP_DUCK' || act === 'SLIP_HOP') && v.stateFrame >= move.startup + move.active) {
            this._startViperSlip(act);
            return;
          }
          if (v.moveHitConfirmed && v.armorBounceLock <= 0 && move.cancels.includes(act)) {
            const allowChain =
              (v.slipCounterActive && v.comboHits < 5) ||
              (!v.slipCounterActive &&
                v.neutralChainHits < C.STATS.NEUTRAL_CHAIN_CAP &&
                (act !== 'JAB' || v.jabChainCount < 2));
            if (allowChain && (act !== 'EX' || v.focus >= C.VIPER_MOVES.EX.focusCost)) {
              this._startViperAttack(act);
              return;
            }
          }
        }

        if (v.stateFrame >= total) {
          v.state = 'IDLE';
          v.stateFrame = 0;
          v.moveId = null;
          v.neutralChainHits = 0;
          v.jabChainCount = 0;
        }
        return;
      }

      // Neutral / Walk / Guard states -> check buffered actions immediately (Frame-1 responsiveness!)
      if (this.input.bufferAction) {
        const act = this.input.bufferAction;
        if (act === 'SLIP_DUCK' || act === 'SLIP_HOP') {
          this._startViperSlip(act);
          return;
        }
        if (C.VIPER_MOVES[act]) {
          if (act !== 'EX' || v.focus >= C.VIPER_MOVES.EX.focusCost) {
            this._startViperAttack(act);
            return;
          }
        }
      }

      // Guard holding (disabled under Chrono Tape!)
      if (this.input.guard && v.guardEnabled) {
        v.state = 'GUARD';
        v.vx = 0;
        v.isRetreating = false;
        v.retreatFrames = 0;
        return;
      }

      // Zero-slide crisp arcade locomotion
      let moveDir = 0;
      if (this.input.left) moveDir -= 1;
      if (this.input.right) moveDir += 1;

      if (moveDir !== 0) {
        const advancing = moveDir === v.facing;
        const spd = advancing ? C.STATS.VIPER_WALK_SPEED : C.STATS.VIPER_BACK_SPEED;
        v.x += moveDir * spd;
        v.state = 'WALK';

        // Footstep foley matched to concrete vs puddle
        v.footstepAccum += spd;
        if (v.footstepAccum >= 72) {
          v.footstepAccum = 0;
          const surf = this._getFloorSurface(v.x);
          RS.Audio.playFootstep(surf);
          if (surf === 'PUDDLE') this._spawnPuddleSplash(v.x, 7);
        }

        // Tension Pulse & Negative Penalty tracking
        if (advancing) {
          v.isRetreating = false;
          v.retreatFrames = 0;
          v.tensionScore = Math.min(100, v.tensionScore + 0.55);
          if (v.negativePenaltyFrames <= 0) {
            v.focus = Math.min(v.maxFocus, v.focus + 0.07 * art.focusGainMult);
          }
        } else {
          v.isRetreating = true;
          v.retreatFrames++;
          const cornerMult = Math.abs(v.x) > 380 ? 1.8 : 1.0;
          v.tensionScore = Math.max(-100, v.tensionScore - 0.72 * cornerMult * art.focusDecayMult);
          if (v.tensionScore <= -98 && v.negativePenaltyFrames <= 0 && !this.trainingMode) {
            v.negativePenaltyFrames = 180;
            this._addFloatingText(v.x, 195, 'NEGATIVE PENALTY', '#ef4444', 1.15);
            if (!this.isTakeover) this.telemetry.onNegativePenalty(this);
          }
        }
      } else {
        v.state = 'IDLE';
        v.isRetreating = false;
        v.retreatFrames = 0;
        v.vx = 0;
      }
    }

    _startViperSlip(slipType) {
      const C = this.C;
      const v = this.viper;
      const art = C.ARTIFACTS[this.artifactId] || C.ARTIFACTS.STANDARD;

      // Progressive anti-spam shrink (Sekiro style!) if mashing slips back-to-back on whiff
      if (this.matchFrame - v.lastSlipEndFrame < C.STATS.SLIP_SPAM_WINDOW) {
        v.slipSpamCount = Math.min(3, v.slipSpamCount + 1);
      } else {
        v.slipSpamCount = 0;
      }

      v.state = slipType; // 'SLIP_DUCK' or 'SLIP_HOP'
      v.stateFrame = 1;   // FRAME-1 ACTIVE EVADE!
      v.moveId = null;
      v.slipConfirmedThisUse = false;
      v.slipActiveFrames = Math.max(6, art.slipFrames - v.slipSpamCount * 2);
      v.facing = this.colossus.x >= v.x ? 1 : -1;
      this.input.bufferAction = null;
      this.input.bufferFrames = 0;
      if (!this.isTakeover) this.telemetry.stats.slipsAttempted++;
      RS.Audio.playWhoosh(false);
    }

    _startViperAttack(moveId) {
      const C = this.C;
      const move = C.VIPER_MOVES[moveId];
      const v = this.viper;
      if (!move) return;
      if (move.focusCost > 0) {
        if (v.focus < move.focusCost) return;
        v.focus = Math.max(0, v.focus - move.focusCost);
        this.screenFlash = 0.25;
        this.screenFlashColor = '#ff5a36';
      }
      v.state = 'ATTACK';
      v.stateFrame = 0;
      v.moveId = moveId;
      v.moveHitConfirmed = false;
      v.slipConfirmedThisUse = false;
      v.z = 0;
      v.facing = this.colossus.x >= v.x ? 1 : -1;
      v.tensionScore = Math.min(100, v.tensionScore + 8);
      this.input.bufferAction = null;
      this.input.bufferFrames = 0;
      RS.Audio.playWhoosh(moveId === 'HEAVY' || moveId === 'EX');
    }

    _stepColossus() {
      const C = this.C;
      const c = this.colossus;
      const v = this.viper;
      c.stateFrame++;
      if (c.armorFlashFrames > 0) c.armorFlashFrames--;
      if (c.wakeupArmorFrames > 0) c.wakeupArmorFrames--;
      if (c.counterReadyFrames > 0) c.counterReadyFrames--;
      if (c.neutralHitDecay > 0) {
        c.neutralHitDecay--;
        if (c.neutralHitDecay === 0) c.neutralHitsTaken = 0;
      }

      // Hitstun / Off-Balance Stagger
      if (c.state === 'HITSTUN') {
        c.x += c.vx;
        c.vx *= 0.82;
        c.hitstunFrames--;
        if (c.offBalanceFrames > 0) c.offBalanceFrames--;
        if (c.hitstunFrames <= 0) {
          if (c.offBalanceFrames > 0) {
            c.state = 'OFF_BALANCE';
            c.stateFrame = 0;
          } else {
            // Wake-up Iron Armor prevents Viper from infinite-looping jabs in neutral!
            c.state = 'IDLE';
            c.stateFrame = 0;
            c.wakeupArmorFrames = C.STATS.COLOSSUS_WAKEUP_ARMOR;
            c.counterReadyFrames = 20;
          }
        }
        return;
      }

      if (c.state === 'OFF_BALANCE') {
        c.x += c.vx;
        c.vx *= 0.85;
        c.offBalanceFrames--;
        if (c.offBalanceFrames <= 0) {
          c.state = 'IDLE';
          c.stateFrame = 0;
          c.wakeupArmorFrames = 8;
          c.neutralHitsTaken = 0;
          v.slipCounterActive = false;
        }
        return;
      }

      // Active Attack Execution
      if (c.state === 'ATTACK') {
        const move = C.COLOSSUS_MOVES[c.moveId];
        const total = move.startup + move.active + move.recovery;

        if (!c.telegraphFired && c.stateFrame >= move.audioCueFrame) {
          c.telegraphFired = true;
          const cueHeight = move.fakeHeight || move.height;
          RS.Audio.playTelegraph(cueHeight);
        }

        if (move.feintSwitchFrame && !c.feintSwitched && c.stateFrame >= move.feintSwitchFrame) {
          c.feintSwitched = true;
          RS.Audio.playTelegraph('LOW');
        }

        if (move.silencePocketFrame && !c.silenceFired && c.stateFrame >= move.silencePocketFrame) {
          c.silenceFired = true;
          RS.Audio.triggerSilencePocket(0.068);
        }

        if (c.stateFrame === move.startup - 2) {
          RS.Audio.playWhoosh(true);
        }
        if (c.stateFrame >= move.startup - 4 && c.stateFrame <= move.startup + 1) {
          c.x += c.facing * (move.id === 'OVERDRIVE' ? 5.2 : 3.6);
        }

        if (move.spawnsCrack && c.stateFrame === move.startup) {
          const impactX = Math.max(C.ARENA.MIN_X + 35, Math.min(C.ARENA.MAX_X - 35, c.x + c.facing * 120));
          this.impactCracks.push({
            x: impactX,
            age: 0,
            maxAge: 380,
            seed: Math.floor(Math.random() * 9999)
          });
          this._triggerCameraShake(14);
          this._spawnDebris(impactX, 4, 22, '#94a3b8');
          if (this._getFloorSurface(impactX) === 'PUDDLE') {
            this._spawnPuddleSplash(impactX, 18);
          }
        }

        if (c.stateFrame >= total) {
          c.state = 'IDLE';
          c.stateFrame = 0;
          c.moveId = null;
        }
        return;
      }

      // Face Viper cleanly when idle/walking/guarding
      c.facing = v.x >= c.x ? 1 : -1;

      // Run Adaptive Multi-Markov Rival AI
      const decision = this.ai.update(this);
      if (decision.attackId && C.COLOSSUS_MOVES[decision.attackId]) {
        this._startColossusAttack(decision.attackId);
        return;
      }

      if (decision.guard) {
        c.state = 'GUARD';
        return;
      }

      if (decision.moveDir !== 0) {
        const spd = decision.moveDir === c.facing ? C.STATS.COLOSSUS_WALK_SPEED : C.STATS.COLOSSUS_BACK_SPEED;
        c.x += decision.moveDir * spd;
        c.state = 'WALK';
        c.footstepAccum += spd;
        if (c.footstepAccum >= 64) {
          c.footstepAccum = 0;
          const surf = this._getFloorSurface(c.x);
          RS.Audio.playFootstep(surf === 'PUDDLE' ? 'PUDDLE' : 'HEAVY_BOOT');
          if (surf === 'PUDDLE') this._spawnPuddleSplash(c.x, 12);
          this._triggerCameraShake(1.6);
        }
      } else {
        c.state = 'IDLE';
      }
    }

    _startColossusAttack(moveId) {
      const move = this.C.COLOSSUS_MOVES[moveId];
      const c = this.colossus;
      c.state = 'ATTACK';
      c.stateFrame = 0;
      c.moveId = moveId;
      c.moveHitConfirmed = false;
      c.armorHitsRemaining = move.armorHits;
      c.poiseRemaining = move.poise;
      c.armorAbsorbedThisAttack = false;
      c.telegraphFired = false;
      c.feintSwitched = false;
      c.silenceFired = false;
      c.facing = this.viper.x >= c.x ? 1 : -1;
    }

    // Deterministic Pushbox Separation + Arena Walls (±550 cm) + 600 cm Separation Tether
    _resolvePushboxes() {
      const C = this.C;
      const v = this.viper;
      const c = this.colossus;

      const minSep = C.STATS.PUSHBOX_HALF_VIPER + C.STATS.PUSHBOX_HALF_COLOSSUS; // 86 cm
      let dx = c.x - v.x;
      const absDx = Math.abs(dx);

      if (absDx < minSep) {
        const push = (minSep - absDx) * 0.5;
        const sign = dx === 0 ? (v.facing >= 0 ? 1 : -1) : Math.sign(dx);
        v.x -= sign * push;
        c.x += sign * push;
      }

      // Clamp to playable 11m rooftop walls (-550 to +550 cm)
      const vMin = C.ARENA.MIN_X + C.STATS.PUSHBOX_HALF_VIPER;
      const vMax = C.ARENA.MAX_X - C.STATS.PUSHBOX_HALF_VIPER;
      const cMin = C.ARENA.MIN_X + C.STATS.PUSHBOX_HALF_COLOSSUS;
      const cMax = C.ARENA.MAX_X - C.STATS.PUSHBOX_HALF_COLOSSUS;

      v.x = Math.max(vMin, Math.min(vMax, v.x));
      c.x = Math.max(cMin, Math.min(cMax, c.x));

      // Re-resolve if corner clamp caused pushbox overlap
      dx = c.x - v.x;
      if (Math.abs(dx) < minSep) {
        const sign = dx === 0 ? (v.x < 0 ? 1 : -1) : Math.sign(dx);
        if (Math.abs(v.x) > Math.abs(c.x)) {
          c.x = v.x + sign * minSep;
        } else {
          v.x = c.x - sign * minSep;
        }
        v.x = Math.max(vMin, Math.min(vMax, v.x));
        c.x = Math.max(cMin, Math.min(cMax, c.x));
      }

      // 600 cm Maximum Fighter Separation Tether
      dx = c.x - v.x;
      if (Math.abs(dx) > C.ARENA.MAX_SEPARATION) {
        const mid = (v.x + c.x) * 0.5;
        const sign = Math.sign(dx);
        v.x = mid - sign * (C.ARENA.MAX_SEPARATION * 0.5);
        c.x = mid + sign * (C.ARENA.MAX_SEPARATION * 0.5);
      }
    }

    // Compute Deterministic 2D Virtual AABBs (used both by combat logic AND Training Mode overlay!)
    getBoxes() {
      const C = this.C;
      const v = this.viper;
      const c = this.colossus;

      const vPush = {
        minX: v.x - C.STATS.PUSHBOX_HALF_VIPER,
        maxX: v.x + C.STATS.PUSHBOX_HALF_VIPER,
        minZ: 0,
        maxZ: 152
      };
      const cPush = {
        minX: c.x - C.STATS.PUSHBOX_HALF_COLOSSUS,
        maxX: c.x + C.STATS.PUSHBOX_HALF_COLOSSUS,
        minZ: 0,
        maxZ: 212
      };

      // Hurtboxes dynamically compress on Duck Slip, lift on Hop Slip, and flatten cleanly on KO!
      let vHurt = { minX: v.x - 32, maxX: v.x + 32, minZ: 0, maxZ: 168 };
      if (v.state === 'KO') {
        vHurt = { minX: v.x - 68, maxX: v.x + 42, minZ: 0, maxZ: 46 };
      } else if (v.state === 'SLIP_DUCK' && v.stateFrame <= v.slipActiveFrames) {
        vHurt = { minX: v.x - 34, maxX: v.x + 34, minZ: 0, maxZ: 94 };
      } else if (v.state === 'SLIP_HOP' && v.stateFrame <= v.slipActiveFrames) {
        vHurt = { minX: v.x - 28, maxX: v.x + 28, minZ: 74, maxZ: 220 };
      }

      const cHurt =
        c.state === 'KO'
          ? { minX: c.x - 86, maxX: c.x + 68, minZ: 0, maxZ: 62 }
          : { minX: c.x - 56, maxX: c.x + 56, minZ: 0, maxZ: 224 };

      // Active Hitboxes
      let vHit = null;
      if (v.state === 'ATTACK' && v.moveId) {
        const m = C.VIPER_MOVES[v.moveId];
        if (v.stateFrame >= m.startup && v.stateFrame < m.startup + m.active) {
          vHit = this._makeDirectionalBox(v.x, v.facing, m.rangeMin, m.rangeMax, m.zMin, m.zMax);
        }
      }

      let cHit = null;
      if (c.state === 'ATTACK' && c.moveId) {
        const m = C.COLOSSUS_MOVES[c.moveId];
        if (c.stateFrame >= m.startup && c.stateFrame < m.startup + m.active) {
          cHit = this._makeDirectionalBox(c.x, c.facing, m.rangeMin, m.rangeMax, m.zMin, m.zMax);
        }
      }

      return { vPush, cPush, vHurt, cHurt, vHit, cHit };
    }

    _makeDirectionalBox(rootX, facing, rMin, rMax, zMin, zMax) {
      if (facing >= 0) {
        return { minX: rootX + rMin, maxX: rootX + rMax, minZ: zMin, maxZ: zMax };
      }
      return { minX: rootX - rMax, maxX: rootX - rMin, minZ: zMin, maxZ: zMax };
    }

    _aabbOverlap(a, b) {
      if (!a || !b) return false;
      return a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
    }

    _evaluateCombatCollisions() {
      const C = this.C;
      const v = this.viper;
      const c = this.colossus;
      const boxes = this.getBoxes();

      // 1. Check Colossus Attack vs Viper (Guided Slip check FIRST, then Guard, then Hit!)
      if (c.state === 'ATTACK' && c.moveId && !c.moveHitConfirmed) {
        const move = C.COLOSSUS_MOVES[c.moveId];
        const inActive = c.stateFrame >= move.startup && c.stateFrame < move.startup + move.active;
        const inSlipTriggerWindow = c.stateFrame >= move.startup - 2 && c.stateFrame < move.startup + move.active;
        const horizBox = this._makeDirectionalBox(c.x, c.facing, move.rangeMin, move.rangeMax + 14, 0, 220);

        // GUIDED SLIP EVADE EVALUATION
        if (
          inSlipTriggerWindow &&
          (v.state === 'SLIP_DUCK' || v.state === 'SLIP_HOP') &&
          v.stateFrame <= v.slipActiveFrames &&
          !v.slipConfirmedThisUse &&
          this._aabbOverlap(horizBox, boxes.vPush)
        ) {
          const validEvade =
            (v.state === 'SLIP_DUCK' && (move.height === 'HIGH' || move.height === 'MID' || move.height === 'UNBLOCKABLE')) ||
            (v.state === 'SLIP_HOP' && (move.height === 'LOW' || move.height === 'UNBLOCKABLE'));

          if (validEvade) {
            this._confirmGuidedSlip(move);
          }
        }

        // Standard Hitbox vs Hurtbox overlap (if not already slipped/consumed)
        if (inActive && !c.moveHitConfirmed && this._aabbOverlap(boxes.cHit, boxes.vHurt)) {
          this._applyColossusHit(move);
        }
      }

      // 2. Check Viper Attack vs Colossus (Single-hit deduplication via moveHitConfirmed)
      if (v.state === 'ATTACK' && v.moveId && !v.moveHitConfirmed && boxes.vHit) {
        if (this._aabbOverlap(boxes.vHit, boxes.cHurt)) {
          this._applyViperHit(C.VIPER_MOVES[v.moveId]);
        }
      }
    }

    _confirmGuidedSlip(move) {
      const C = this.C;
      const v = this.viper;
      const c = this.colossus;
      const art = C.ARTIFACTS[this.artifactId] || C.ARTIFACTS.STANDARD;

      c.moveHitConfirmed = true;
      v.slipConfirmedThisUse = true;
      v.slipCounterActive = true;
      v.slipSpamCount = 0;

      // Put Colossus into OFF-BALANCE STAGGER (+32 bonus frames -> 54–76f punish!)
      c.state = 'OFF_BALANCE';
      c.stateFrame = 0;
      c.offBalanceFrames = move.offBalanceTotal;
      c.vx = c.facing * 5.2; // Stumbles forward off balance!
      v.lastFrameAdvantage = move.offBalanceTotal;

      // Reward Focus, Tension, & Guard Stability (Sifu-inspired!)
      v.focus = Math.min(v.maxFocus, v.focus + C.STATS.SLIP_FOCUS_GAIN * art.focusGainMult);
      v.tensionScore = Math.min(100, v.tensionScore + 30);
      v.negativePenaltyFrames = 0;
      if (v.guardEnabled) {
        v.guard = Math.min(v.maxGuard, v.guard + C.STATS.SLIP_GUARD_RESTORE);
      }

      // Compensated Slow-Motion (GlobalTimeDilation = 0.25, Viper ticks at full 1.0!)
      this.globalTimeDilation = 0.25;
      this.dilationFrames = 26;
      this.camera.slipZoomTimer = 38;
      this.screenFlash = 0.22;
      this.screenFlashColor = '#38e8ff';

      // VFX & Audio
      RS.Audio.playGuidedSlip();
      this._spawnSparks(v.x, v.z + 95, 16, '#38e8ff');
      this._addFloatingText(
        v.x,
        196,
        `GUIDED SLIP! +${move.offBalanceTotal}f`,
        '#38e8ff',
        1.25
      );
      if (this.onCallout) {
        this.onCallout('GUIDED SLIP', `OFF-BALANCE +${move.offBalanceTotal}f · COUNTER WINDOW`, '#38e8ff');
      }

      if (!this.isTakeover) {
        this.telemetry.onGuidedSlip(this, move);
      }
    }

    _applyColossusHit(move) {
      const C = this.C;
      const v = this.viper;
      const c = this.colossus;
      c.moveHitConfirmed = true;

      const redlineMult = this.round >= 3 ? C.STATS.REDLINE_DAMAGE_MULT : 1.0;
      const diffMult =
        this.ai.difficulty === 'NOVICE' ? 0.78 : this.ai.difficulty === 'STANDARD' ? 0.92 : 1.0;
      const isGuarding = v.state === 'GUARD' && v.guardEnabled;

      // UNBLOCKABLE OVERDRIVE GROUND SMASH -> shatters Guard instantly & deals full damage!
      if (move.height === 'UNBLOCKABLE') {
        const guts = C.getGutsMultiplier('viper', v.hp / v.maxHp);
        const raw = move.damage * redlineMult * diffMult;
        const dmg = Math.max(1, raw * guts);
        v.hp = Math.max(0, v.hp - dmg);
        if (v.guardEnabled) v.guard = 0;
        v.state = isGuarding ? 'GUARD_CRACK' : 'HITSTUN';
        v.stateFrame = 0;
        v.hitstunFrames = move.hitstun;
        this._applyPushbackWithCornerTransfer(v, c, c.facing * move.pushback);
        this.hitstopFrames = move.hitstop;
        this.sceneFringe = 1.0; // Scene Fringe strictly pulses on Overdrive / Guard Crack!
        this.screenFlash = 0.42;
        this.screenFlashColor = '#ff3cac';
        this._triggerCameraShake(16);
        this._spawnSparks(v.x, 90, 32, '#ff3cac');
        this._addFloatingText(
          v.x,
          190,
          isGuarding ? `GUARD SHATTER! -${Math.round(dmg)}` : `OVERDRIVE! -${Math.round(dmg)}`,
          '#ff3cac',
          1.3
        );
        RS.Audio.playImpact({ weight: 2.0, isOverdrive: true, isGuardCrack: isGuarding });
        if (!this.isTakeover) {
          this.telemetry.onViperHitByColossus(this, move, dmg, false, isGuarding, c.armorAbsorbedThisAttack);
        }
        return;
      }

      // NORMAL BLOCK -> Unscaled chip damage (bypasses Guts!) + Guard Stability reduction
      if (isGuarding) {
        const chipDmg = move.damage * redlineMult * diffMult * move.chipPct;
        v.hp = Math.max(0, v.hp - chipDmg);
        v.guard = Math.max(0, v.guard - move.guardDamage);
        v.guardRegenDelay = 58;
        v.lastFrameAdvantage = -(move.hitstun - move.recovery);

        if (v.guard <= 0) {
          // GUARD CRACK!
          v.state = 'GUARD_CRACK';
          v.stateFrame = 0;
          v.hitstunFrames = 42;
          this.hitstopFrames = 13;
          this.sceneFringe = 0.95; // Chromatic aberration pulse strictly on Guard Crack!
          this.screenFlash = 0.36;
          this.screenFlashColor = '#f59e0b';
          this._triggerCameraShake(13);
          this._spawnSparks(v.x, 110, 28, '#fbbf24');
          this._addFloatingText(v.x, 194, 'GUARD CRACK!', '#fbbf24', 1.3);
          if (this.onCallout) this.onCallout('GUARD CRACK', 'STABILITY SHATTERED', '#fbbf24');
          RS.Audio.playImpact({ weight: 1.6, isGuardCrack: true });
          if (!this.isTakeover) {
            this.telemetry.onViperHitByColossus(this, move, chipDmg, true, true, false);
          }
        } else {
          // Clean Block — Colossus keeps tight pressure if player is turtling!
          this._applyPushbackWithCornerTransfer(v, c, c.facing * move.pushback * 0.7);
          this.hitstopFrames = Math.max(5, Math.floor(move.hitstop * 0.72));
          if (this.ai.difficulty === 'ADAPTIVE' || this.round >= 2) {
            this.ai.blackboard.decisionCooldown = Math.min(this.ai.blackboard.decisionCooldown, 8);
          }
          this._triggerCameraShake(5);
          this._spawnSparks(v.x + v.facing * 24, 110, 12, '#93c5fd');
          this._addFloatingText(v.x, 175, `BLOCK -${chipDmg.toFixed(1)}`, '#93c5fd', 0.92);
          RS.Audio.playImpact({ weight: 1.0, isBlock: true });
          if (!this.isTakeover) {
            this.telemetry.onViperHitByColossus(this, move, chipDmg, true, false, false);
          }
        }
        return;
      }

      // RAW CLEAN HIT ON VIPER (+15% Counter-Hit bonus if caught mid-attack or misread slip!)
      const isCounterHit =
        c.armorAbsorbedThisAttack ||
        v.state === 'ATTACK' ||
        v.state === 'SLIP_DUCK' ||
        v.state === 'SLIP_HOP';
      const guts = C.getGutsMultiplier('viper', v.hp / v.maxHp);
      const raw = move.damage * redlineMult * diffMult * (isCounterHit ? 1.15 : 1.0);
      const dmg = Math.max(1, raw * guts);
      v.hp = Math.max(0, v.hp - dmg);
      v.state = 'HITSTUN';
      v.stateFrame = 0;
      v.z = 0;
      v.hitstunFrames = isCounterHit ? move.hitstun + 4 : move.hitstun;
      v.slipCounterActive = false;
      this._applyPushbackWithCornerTransfer(v, c, c.facing * move.pushback);
      this.hitstopFrames = isCounterHit ? Math.min(13, move.hitstop + 2) : move.hitstop;
      this.screenFlash = isCounterHit ? 0.34 : 0.25;
      this.screenFlashColor = '#ef4444';
      this._triggerCameraShake(isCounterHit ? 14 : 11);
      this._spawnSparks(v.x, 115, isCounterHit ? 30 : 22, '#ef4444');

      const label = c.armorAbsorbedThisAttack
        ? `ARMOR COUNTER! -${Math.round(dmg)}`
        : isCounterHit
        ? `COUNTER HIT! -${Math.round(dmg)}`
        : `-${Math.round(dmg)}`;
      this._addFloatingText(v.x, 188, label, '#ef4444', isCounterHit ? 1.28 : 1.2);
      RS.Audio.playImpact({ weight: move.damage >= 250 || isCounterHit ? 1.75 : 1.3, isCounter: isCounterHit });

      if (!this.isTakeover) {
        this.telemetry.onViperHitByColossus(this, move, dmg, false, false, c.armorAbsorbedThisAttack);
      }
    }

    _applyViperHit(move) {
      const C = this.C;
      const v = this.viper;
      const c = this.colossus;
      const art = C.ARTIFACTS[this.artifactId] || C.ARTIFACTS.STANDARD;
      v.moveHitConfirmed = true;

      const redlineMult = this.round >= 3 ? C.STATS.REDLINE_DAMAGE_MULT : 1.0;
      const isSlipCounter = v.slipCounterActive || c.state === 'OFF_BALANCE';

      // Track neutral chain counts (prevent jab-spam infinites!)
      if (!isSlipCounter) {
        v.neutralChainHits++;
        if (move.id === 'JAB') v.jabChainCount++;
      }

      // 1. Check Colossus Startup Hyper-Armor (STRICT Blueprint Poise Math: 40–100 Poise vs 14 Poise Jab!)
      const colMove = c.state === 'ATTACK' && c.moveId ? C.COLOSSUS_MOVES[c.moveId] : null;
      const isColossusRecovery =
        colMove && c.stateFrame >= colMove.startup + colMove.active;
      const hasAttackArmor =
        colMove && c.stateFrame >= 1 && c.stateFrame < colMove.startup && c.poiseRemaining > 0;
      const hasWakeupArmor = !isSlipCounter && c.wakeupArmorFrames > 0 && move.id !== 'EX' && move.id !== 'HEAVY';

      if (hasAttackArmor || hasWakeupArmor) {
        const poiseDmg = move.poise * art.poiseDamageMult;
        if (hasAttackArmor) {
          c.poiseRemaining -= poiseDmg;
          c.armorHitsRemaining = Math.max(0, c.armorHitsRemaining - (move.armorBreakBonus ? 2 : 1));
          c.armorAbsorbedThisAttack = true;
        }
        c.armorFlashFrames = 12;

        const chipArmorDmg = Math.max(1, move.damage * 0.34 * redlineMult);
        c.hp = Math.max(0, c.hp - chipArmorDmg);
        v.focus = Math.min(v.maxFocus, v.focus + move.focusGain * 0.40 * art.focusGainMult);

        if (hasWakeupArmor || c.poiseRemaining > 0) {
          // Hyper-Armor ABSORBED the poke! Colossus powers straight through; Viper suffers steel recoil!
          v.armorBounceLock = move.id === 'JAB' ? 8 : 5;
          v.x -= v.facing * 22;
          this.hitstopFrames = 4;
          this._triggerCameraShake(4);
          this._spawnSparks(c.x - c.facing * 28, 130, 14, '#e2e8f0');
          this._addFloatingText(
            c.x,
            228,
            hasAttackArmor ? `HYPER-ARMOR (${Math.ceil(c.poiseRemaining)} POISE)` : 'IRON POISE!',
            '#cbd5e1',
            0.96
          );
          RS.Audio.playImpact({ weight: 0.9, isArmor: true });
          if (!this.isTakeover) {
            this.telemetry.onViperHitColossus(this, chipArmorDmg, 1, false, true, false);
          }
          return;
        } else {
          // Genuine POISE SHATTER (e.g. Heavy 45 Poise vs Backhand 40 Poise, or EX / Vengeance Core!)
          c.state = 'OFF_BALANCE';
          c.stateFrame = 0;
          c.offBalanceFrames = 48;
          v.slipCounterActive = true;
          this.hitstopFrames = 11;
          this.screenFlash = 0.25;
          this.screenFlashColor = '#fbbf24';
          this._triggerCameraShake(11);
          this._spawnSparks(c.x, 130, 26, '#fbbf24');
          this._addFloatingText(c.x, 232, 'ARMOR SHATTERED!', '#fbbf24', 1.25);
          if (this.onCallout) this.onCallout('ARMOR SHATTER', 'POISE BROKEN · PUNISH!', '#fbbf24');
          RS.Audio.playImpact({ weight: 1.5, isCounter: true, isArmor: true });
          if (!this.isTakeover) {
            this.telemetry.onViperHitColossus(this, chipArmorDmg, 1, true, false, true);
          }
          return;
        }
      }

      // 2. Colossus Neutral IRON GUARD (crushes mindless Jab spam, but 2M Low Sweep BREAKS it & H Heavy CRUSHES it!)
      const isJabSpamTrigger = !isSlipCounter && !isColossusRecovery && (v.jabChainCount >= 2 || (move.id === 'JAB' && c.neutralHitsTaken >= 2));
      const colossusBlocking = !isSlipCounter && !isColossusRecovery && (c.state === 'GUARD' || isJabSpamTrigger);

      if (colossusBlocking && move.id !== 'EX') {
        // 2M LOW SWEEP cracks Colossus's standing Iron Guard cleanly -> real mixup opener!
        if (move.id === 'SWEEP') {
          c.state = 'HITSTUN';
          c.stateFrame = 0;
          c.hitstunFrames = 26;
          c.counterReadyFrames = 0;
          c.armorFlashFrames = 0;
          this.ai.blackboard.guardHoldFrames = 0;
          const breakDmg = Math.max(1, move.damage * 1.15 * redlineMult * art.comboDamageMult * C.getGutsMultiplier('colossus', c.hp / c.maxHp));
          c.hp = Math.max(0, c.hp - breakDmg);
          v.comboHits++;
          v.comboDamage += breakDmg;
          v.comboDisplayTimer = 78;
          v.focus = Math.min(v.maxFocus, v.focus + move.focusGain * art.focusGainMult);
          this._applyPushbackWithCornerTransfer(c, v, v.facing * 26);
          this.hitstopFrames = 8;
          this._triggerCameraShake(6);
          this._spawnSparks(c.x - c.facing * 24, 38, 18, '#38e8ff');
          this._addFloatingText(c.x, 210, `LOW GUARD BREAK! -${Math.round(breakDmg)}`, '#38e8ff', 1.16);
          RS.Audio.playImpact({ weight: 1.25, isCounter: true });
          return;
        }

        // H HEAVY FANG crushes Iron Guard with heavy chip & safe pushback (no Viper recoil!)
        if (move.id === 'HEAVY') {
          c.state = 'IDLE';
          c.counterReadyFrames = 0;
          this.ai.blackboard.guardHoldFrames = 0;
          const crushDmg = Math.max(1, move.damage * 0.45 * redlineMult);
          c.hp = Math.max(0, c.hp - crushDmg);
          v.focus = Math.min(v.maxFocus, v.focus + 10 * art.focusGainMult);
          this._applyPushbackWithCornerTransfer(c, v, v.facing * 44);
          this.hitstopFrames = 7;
          this._triggerCameraShake(6);
          this._spawnSparks(c.x - c.facing * 28, 130, 18, '#fbbf24');
          this._addFloatingText(c.x, 224, `GUARD CRUSH! -${Math.round(crushDmg)}`, '#fbbf24', 1.08);
          RS.Audio.playImpact({ weight: 1.2, isBlock: true, isArmor: true });
          return;
        }

        // Light Jabs & repeated pokes bounce cleanly off Iron Guard!
        c.state = 'GUARD';
        c.armorFlashFrames = 8;
        c.counterReadyFrames = 18;
        const guardChip = Math.max(1, move.damage * 0.18 * redlineMult);
        c.hp = Math.max(0, c.hp - guardChip);
        v.x -= v.facing * 38;
        v.armorBounceLock = 7;
        v.neutralChainHits = C.STATS.NEUTRAL_CHAIN_CAP;
        this.hitstopFrames = 5;
        this._triggerCameraShake(3.5);
        this._spawnSparks(c.x - c.facing * 32, 128, 12, '#93c5fd');
        this._addFloatingText(c.x, 224, 'IRON GUARD!', '#93c5fd', 0.98);
        RS.Audio.playImpact({ weight: 0.95, isBlock: true, isArmor: true });
        return;
      }

      // 3. Clean Hit on Colossus (Neutral Mixup, Footsie WHIFF PUNISH!, or Full Guided Slip Counter!)
      const isWhiffPunish = !isSlipCounter && isColossusRecovery;
      const isEnhancedCounter = isSlipCounter || isWhiffPunish;
      if (isEnhancedCounter) v.slipCounterActive = true;

      const hitIndex = v.comboHits;
      const proration = C.getComboScale(hitIndex, isEnhancedCounter, move.damage);
      const artDmgMult = isSlipCounter
        ? art.slipCounterMult * art.comboDamageMult
        : isWhiffPunish
        ? 1.25 * art.comboDamageMult
        : art.comboDamageMult;
      const guts = C.getGutsMultiplier('colossus', c.hp / c.maxHp);

      const scaledBase = move.damage * proration * redlineMult * artDmgMult;
      const finalDmg = Math.max(1, scaledBase * guts);

      c.hp = Math.max(0, c.hp - finalDmg);
      v.comboHits++;
      v.comboDamage += finalDmg;
      v.comboDisplayTimer = 78;

      if (v.negativePenaltyFrames <= 0 && move.focusGain > 0) {
        v.focus = Math.min(v.maxFocus, v.focus + move.focusGain * art.focusGainMult);
      }

      if (isWhiffPunish) {
        this._addFloatingText(c.x, 240, 'WHIFF PUNISH!', '#fbbf24', 1.18);
        this._spawnSparks(c.x, 130, 18, '#fbbf24');
      }

      // Distinct Neutral vs Counter/Whiff-Punish hitstun & pushback!
      const isFinisher = isEnhancedCounter && (v.comboHits >= 5 || move.id === 'EX');
      let appliedHitstun;
      let pushScale;
      if (isEnhancedCounter) {
        appliedHitstun = isFinisher ? 18 : Math.max(14, move.hitstun - Math.max(0, v.comboHits - 4) * 3);
        pushScale = isFinisher ? 1.85 : 1 + Math.max(0, v.comboHits - 3) * 0.22;
      } else {
        // Real 3-hit neutral mixup combos connect cleanly (L->M->H / 2M->M->H), while jab spam still caps!
        c.neutralHitsTaken++;
        c.neutralHitDecay = 65;
        appliedHitstun = Math.min(18, Math.max(11, move.hitstun - 3));
        pushScale = move.id === 'JAB' ? 1.55 + c.neutralHitsTaken * 0.30 : 1.12;
      }
      this._applyPushbackWithCornerTransfer(c, v, v.facing * move.pushback * pushScale);

      c.state = 'HITSTUN';
      c.stateFrame = 0;
      c.hitstunFrames = appliedHitstun;
      if (isFinisher) {
        c.offBalanceFrames = 0;
        v.slipCounterActive = false;
        c.wakeupArmorFrames = C.STATS.COLOSSUS_WAKEUP_ARMOR;
      } else if (c.offBalanceFrames > 0) {
        c.offBalanceFrames = Math.max(c.offBalanceFrames, appliedHitstun + 4);
      }
      v.lastFrameAdvantage = appliedHitstun - move.recovery;

      this.strikeTrails.push({
        x: v.x + v.facing * (move.rangeMax * 0.7),
        z: (move.zMin + move.zMax) * 0.5,
        facing: v.facing,
        moveId: move.id,
        life: 10,
        maxLife: 10,
        color: move.id === 'EX' ? '#ff3cac' : isSlipCounter ? '#ffaa4c' : '#ff5a36'
      });

      this.hitstopFrames = isSlipCounter ? Math.min(12, move.hitstop + 2) : move.hitstop;
      this._triggerCameraShake(move.id === 'EX' ? 11 : move.id === 'HEAVY' ? 7 : 3.5);
      this._spawnSparks(
        c.x - v.facing * 24,
        (move.zMin + move.zMax) * 0.5,
        move.id === 'EX' ? 28 : 13,
        move.id === 'EX' ? '#ff3cac' : isSlipCounter ? '#ffd166' : '#ff7b54'
      );

      const dmgColor = move.id === 'EX' ? '#ff3cac' : isSlipCounter ? '#ffd166' : '#f8fafc';
      this._addFloatingText(
        c.x + (Math.random() - 0.5) * 30,
        215 + (v.comboHits % 3) * 18,
        `${isSlipCounter && v.comboHits === 1 ? 'COUNTER ' : ''}${Math.round(finalDmg)}`,
        dmgColor,
        move.id === 'EX' ? 1.25 : 1.0
      );

      RS.Audio.playImpact({
        weight: move.id === 'EX' ? 1.65 : move.id === 'HEAVY' ? 1.25 : 0.78,
        isCounter: isSlipCounter
      });

      if (!this.isTakeover) {
        this.telemetry.onViperHitColossus(this, finalDmg, v.comboHits, isSlipCounter, false, false);
      }
    }

    // Reciprocal Corner Pushback Transfer (Blueprint Section 3!)
    _applyPushbackWithCornerTransfer(defender, attacker, pushDeltaX) {
      const C = this.C;
      const halfDef = defender.id === 'viper' ? C.STATS.PUSHBOX_HALF_VIPER : C.STATS.PUSHBOX_HALF_COLOSSUS;
      const minX = C.ARENA.MIN_X + halfDef;
      const maxX = C.ARENA.MAX_X - halfDef;

      const intendedX = defender.x + pushDeltaX * 0.45;
      const clampedX = Math.max(minX, Math.min(maxX, intendedX));
      const leftover = intendedX - clampedX;

      defender.x = clampedX;
      defender.vx = pushDeltaX * 0.085;

      // If defender is pinned against arena wall (±550 cm), transfer unresolved pushback onto attacker!
      if (Math.abs(leftover) > 0.5) {
        attacker.x -= leftover * 0.92;
      }
    }

    _checkRoundEnd() {
      const v = this.viper;
      const c = this.colossus;
      const timeout = !this.isTakeover && this.roundTimerFrames <= 0;

      if (v.hp <= 0 || c.hp <= 0 || timeout) {
        if (this.isTakeover) {
          // In Replay Takeover, finish cleanly with celebratory feedback & auto-option to retry!
          this.stepPaused = true;
          const success = c.hp <= 0;
          this._addFloatingText(
            (v.x + c.x) * 0.5,
            210,
            success ? 'TAKEOVER KO!' : 'PRESS R TO RETRY MOMENT',
            success ? '#22c55e' : '#f59e0b',
            1.35
          );
          if (this.onCallout) {
            this.onCallout(
              success ? 'TAKEOVER COMPLETE' : 'TRY AGAIN',
              'Press R to retry moment or exit to analysis',
              success ? '#22c55e' : '#f59e0b'
            );
          }
          return;
        }

        this.telemetry.flushRound(this);

        let viperWonRound = false;
        if (c.hp <= 0 && v.hp > 0) viperWonRound = true;
        else if (v.hp <= 0) viperWonRound = false;
        else viperWonRound = (v.hp / v.maxHp) >= (c.hp / c.maxHp);

        if (viperWonRound) {
          this.viperWins++;
          c.state = 'KO';
          this.bannerText = c.hp <= 0 ? 'K.O. — VIPER WINS' : 'TIME OVER — VIPER WINS';
          this.bannerSub = `ROUND ${this.round} SECURED`;
        } else {
          this.colossusWins++;
          v.state = 'KO';
          this.bannerText = v.hp <= 0 ? 'K.O. — COLOSSUS WINS' : 'TIME OVER — COLOSSUS WINS';
          this.bannerSub = `COLOSSUS CLAIMS ROUND ${this.round}`;
        }

        this.mode = 'ROUND_END';
        this.bannerTimer = 115;
        this.globalTimeDilation = 0.35;
        this.dilationFrames = 32;
        if (this.onRoundBanner) this.onRoundBanner(this.bannerText, this.bannerSub, this.round >= 3);
        if (this.onModeChange) this.onModeChange(this.mode);
      }
    }

    // Exact 52.0° Midpoint Dolly Camera Math (Blueprint Subagent 7!)
    _updateCamera() {
      const C = this.C;
      const cam = this.camera;
      const sep = Math.abs(this.colossus.x - this.viper.x);
      const midX = (this.viper.x + this.colossus.x) * 0.5;

      // Map fighter separation [130..600 cm] -> camera Y [360..740 cm]
      const t = Math.max(0, Math.min(1, (sep - 135) / (C.ARENA.MAX_SEPARATION - 135)));
      let desiredY = C.CAMERA.Y_MIN_MELEE + t * (C.CAMERA.Y_MAX_TETHER - C.CAMERA.Y_MIN_MELEE);

      // Round 3 Redline tightens framing by 12% inside 420 cm (316.8 cm at melee contact!)
      if (this.round >= 3 && sep <= C.CAMERA.Y_REDLINE_THRESHOLD) {
        desiredY *= C.CAMERA.Y_REDLINE_MULT;
      }

      // Close-range Guided Slip (<= 220 cm) dollies smoothly to 259.2 cm!
      if (cam.slipZoomTimer > 0) {
        cam.slipZoomTimer--;
        if (sep <= C.CAMERA.SLIP_ZOOM_MAX_SEP) {
          desiredY = Math.min(desiredY, C.CAMERA.Y_SLIP_ZOOM);
        }
      }

      // Clamp camera X so frustum stays framed cleanly over the 11m rooftop
      const visHalfW = desiredY * C.CAMERA.TAN_HALF_HFOV;
      const maxCamX = Math.max(0, 620 - visHalfW);
      cam.targetX = Math.max(-maxCamX, Math.min(maxCamX, midX));
      cam.targetY = desiredY;

      const lerpRate = cam.slipZoomTimer > 0 ? 0.16 : 0.11;
      cam.x += (cam.targetX - cam.x) * lerpRate;
      cam.y += (cam.targetY - cam.y) * lerpRate;
      cam.z += (C.CAMERA.BASE_Z - cam.z) * 0.12;

      // Directional Camera Shake decay
      if (cam.shakePower > 0.15) {
        cam.shakeX = (Math.random() - 0.5) * 2 * cam.shakePower;
        cam.shakeZ = (Math.random() - 0.5) * 1.6 * cam.shakePower;
        cam.shakePower *= 0.80;
      } else {
        cam.shakeX = 0;
        cam.shakeZ = 0;
        cam.shakePower = 0;
      }
    }

    _triggerCameraShake(power) {
      this.camera.shakePower = Math.max(this.camera.shakePower, power);
    }

    // 7-node Verlet cloth waist sash simulation for Viper
    _updateSash(v) {
      const nodes = v.sashNodes;
      if (!nodes || nodes.length === 0) return;

      const duckOffset = v.state === 'SLIP_DUCK' ? -36 : 0;
      const anchorX = v.x - v.facing * 12;
      const anchorZ = v.z + 94 + duckOffset;
      nodes[0].x = anchorX;
      nodes[0].z = anchorZ;

      const segLen = 10.5;
      const windX = -v.facing * 0.45 + Math.sin(this.matchFrame * 0.08) * 0.35;

      for (let i = 1; i < nodes.length; i++) {
        const n = nodes[i];
        const vx = (n.x - n.px) * 0.88 + windX;
        const vz = (n.z - n.pz) * 0.88 - 0.72; // gravity
        n.px = n.x;
        n.pz = n.z;
        n.x += vx;
        n.z = Math.max(4, n.z + vz);
      }

      // Distance constraints (3 relaxation iterations)
      for (let iter = 0; iter < 3; iter++) {
        nodes[0].x = anchorX;
        nodes[0].z = anchorZ;
        for (let i = 1; i < nodes.length; i++) {
          const a = nodes[i - 1];
          const b = nodes[i];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const dist = Math.hypot(dx, dz) || 0.001;
          const diff = (dist - segLen) / dist;
          b.x -= dx * diff;
          b.z = Math.max(4, b.z - dz * diff);
        }
      }
    }

    _updateVFX(timeScale) {
      // Particles
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * timeScale;
        p.z += p.vz * timeScale;
        p.vz -= 0.45 * timeScale;
        if (p.z < 0) {
          p.z = 0;
          p.vz *= -0.3;
          p.vx *= 0.6;
        }
        p.life -= timeScale;
        if (p.life <= 0) this.particles.splice(i, 1);
      }

      // Afterimages
      for (let i = this.afterimages.length - 1; i >= 0; i--) {
        this.afterimages[i].alpha -= 0.042;
        if (this.afterimages[i].alpha <= 0) this.afterimages.splice(i, 1);
      }

      // Strike fluid ribbons
      for (let i = this.strikeTrails.length - 1; i >= 0; i--) {
        this.strikeTrails[i].life -= 1;
        if (this.strikeTrails[i].life <= 0) this.strikeTrails.splice(i, 1);
      }

      // Eroding Overdrive impact cracks (clean mask erosion rather than ugly alpha fade)
      for (let i = this.impactCracks.length - 1; i >= 0; i--) {
        this.impactCracks[i].age += timeScale;
        if (this.impactCracks[i].age >= this.impactCracks[i].maxAge) {
          this.impactCracks.splice(i, 1);
        }
      }

      // Floating damage/callout texts
      for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
        const ft = this.floatingTexts[i];
        ft.z += 0.9;
        ft.life--;
        if (ft.life <= 0) this.floatingTexts.splice(i, 1);
      }

      // Puddle ripples
      for (let i = this.puddleRipples.length - 1; i >= 0; i--) {
        const r = this.puddleRipples[i];
        r.radius += 1.9 * timeScale;
        r.alpha -= 0.025 * timeScale;
        if (r.alpha <= 0) this.puddleRipples.splice(i, 1);
      }
      if (Math.random() < 0.45 * timeScale) {
        const p = this.C.ARENA.PUDDLES[Math.floor(Math.random() * this.C.ARENA.PUDDLES.length)];
        this.puddleRipples.push({
          x: p.x1 + Math.random() * (p.x2 - p.x1),
          yOffset: (Math.random() - 0.5) * 46,
          radius: 2,
          alpha: 0.48
        });
      }
    }

    _getFloorSurface(x) {
      const puddles = this.C.ARENA.PUDDLES;
      for (let i = 0; i < puddles.length; i++) {
        if (x >= puddles[i].x1 && x <= puddles[i].x2) return 'PUDDLE';
      }
      return 'CONCRETE';
    }

    _spawnSparks(x, z, count, color) {
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 2.5 + Math.random() * 8.5;
        this.particles.push({
          x,
          z,
          vx: Math.cos(ang) * spd,
          vz: Math.sin(ang) * spd + 2.5,
          size: 2 + Math.random() * 3.5,
          color,
          life: 14 + Math.random() * 14,
          maxLife: 28
        });
      }
    }

    _spawnDebris(x, z, count, color) {
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: x + (Math.random() - 0.5) * 40,
          z: z + Math.random() * 12,
          vx: (Math.random() - 0.5) * 10,
          vz: 4 + Math.random() * 9,
          size: 3 + Math.random() * 4.5,
          color,
          life: 24 + Math.random() * 20,
          maxLife: 44
        });
      }
    }

    _spawnPuddleSplash(x, count) {
      this.puddleRipples.push({ x, yOffset: 0, radius: 5, alpha: 0.85 });
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: x + (Math.random() - 0.5) * 20,
          z: 3,
          vx: (Math.random() - 0.5) * 5.2,
          vz: 3.0 + Math.random() * 5.5,
          size: 1.8 + Math.random() * 2.2,
          color: '#bae6fd',
          life: 14 + Math.random() * 10,
          maxLife: 24
        });
      }
    }

    _addFloatingText(x, z, text, color, scale = 1.0) {
      this.floatingTexts.push({ x, z, text, color, scale, life: 48, maxLife: 48 });
    }

    // === REPLAY TAKEOVER SNAPSHOT ENGINE ===
    exportSnapshot() {
      return JSON.stringify({
        round: this.round,
        viperWins: this.viperWins,
        colossusWins: this.colossusWins,
        matchFrame: this.matchFrame,
        roundTimerFrames: this.roundTimerFrames,
        viper: this.viper,
        colossus: this.colossus,
        camera: this.camera,
        aiState: this.ai.exportState()
      });
    }

    importSnapshot(blob) {
      const data = JSON.parse(blob);
      this.round = data.round;
      this.viperWins = data.viperWins;
      this.colossusWins = data.colossusWins;
      this.matchFrame = data.matchFrame;
      this.roundTimerFrames = data.roundTimerFrames;
      this.viper = data.viper;
      this.colossus = data.colossus;
      this.camera = data.camera;
      this.ai.importState(data.aiState);

      this.hitstopFrames = 0;
      this.globalTimeDilation = 1.0;
      this.dilationFrames = 0;
      this.worldTickAccum = 0;
      this.sceneFringe = 0;
      this.afterimages = [];
      this.strikeTrails = [];
      this.floatingTexts = [];
    }

    launchReplayTakeover(targetEventFrame) {
      if (!this.isTakeover) {
        this.preTakeoverSnapshot = this.exportSnapshot();
        this.preTakeoverMode = this.mode;
      }
      const idx = this.telemetry.findSnapshotIndexBefore(targetEventFrame, 84);
      if (idx < 0 || !this.telemetry.snapshots[idx]) return false;

      this.isTakeover = true;
      this.takeoverOriginIndex = idx;
      this.takeoverScrubIndex = idx;
      this.stepPaused = false;
      this.importSnapshot(this.telemetry.snapshots[idx].blob);

      // Guard against edge case where snapshot had KO HP
      if (this.viper.hp <= 0) this.viper.hp = Math.round(this.viper.maxHp * 0.4);
      if (this.colossus.hp <= 0) this.colossus.hp = Math.round(this.colossus.maxHp * 0.4);

      this.mode = 'TAKEOVER_READY';
      this.takeoverCountdown = 36; // ~0.6s ready beat so player sees incoming stance!
      RS.Audio.setCombatMode(true, this.round);
      if (this.onModeChange) this.onModeChange(this.mode);
      return true;
    }

    exitTakeover() {
      if (!this.isTakeover) return;
      this.isTakeover = false;
      this.stepPaused = false;
      if (this.preTakeoverSnapshot) {
        this.importSnapshot(this.preTakeoverSnapshot);
        this.mode = this.preTakeoverMode || 'MATCH_END';
        this.preTakeoverSnapshot = null;
      }
      if (this.mode === 'MATCH_END') {
        RS.Audio.setCombatMode(false, this.round);
      }
      if (this.onModeChange) this.onModeChange(this.mode);
    }

    scrubTakeover(deltaSnapshots) {
      if (!this.isTakeover || this.telemetry.snapshots.length === 0) return;
      const nextIdx = Math.max(
        0,
        Math.min(this.telemetry.snapshots.length - 1, this.takeoverScrubIndex + deltaSnapshots)
      );
      this.takeoverScrubIndex = nextIdx;
      this.takeoverOriginIndex = nextIdx;
      this.importSnapshot(this.telemetry.snapshots[nextIdx].blob);
      this.mode = 'TAKEOVER_READY';
      this.takeoverCountdown = 0; // Hold paused while scrubbing until player clicks Take Control or presses key!
      if (this.onModeChange) this.onModeChange(this.mode);
    }

    resumeTakeoverLive() {
      if (!this.isTakeover) return;
      this.stepPaused = false;
      this.mode = 'TAKEOVER_LIVE';
      if (this.onModeChange) this.onModeChange(this.mode);
    }

    retryTakeoverMoment() {
      if (!this.isTakeover || this.takeoverOriginIndex < 0) return;
      const snap = this.telemetry.snapshots[this.takeoverOriginIndex];
      if (!snap) return;
      this.stepPaused = false;
      this.importSnapshot(snap.blob);
      this.mode = 'TAKEOVER_READY';
      this.takeoverCountdown = 32;
      if (this.onModeChange) this.onModeChange(this.mode);
    }
  }

  RS.CombatEngine = CombatEngine;
})(window);
