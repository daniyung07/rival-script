(function (global) {
  'use strict';

  const RS = (global.RivalScript = global.RivalScript || {});

  class AdaptiveAudioEngine {
    constructor() {
      this.ctx = null;
      this.initialized = false;
      this.muted = false;
      this.masterVolume = 0.72;

      // Submix nodes
      this.masterGain = null;
      this.compressor = null;
      this.musicBus = null;
      this.musicLPF = null;
      this.musicSidechain = null;
      this.ambienceBus = null;
      this.ambienceLPF = null;
      this.ambienceSidechain = null;
      this.combatSfxBus = null;
      this.telegraphBus = null;

      // Noise buffers
      this.whiteBuffer = null;
      this.pinkBuffer = null;

      // Quartz-style lookahead beat scheduler
      this.bpm = 124;
      this.stepDuration = 60 / this.bpm / 4; // 16th note
      this.currentStep = 0;
      this.nextNoteTime = 0;
      this.schedulerTimer = null;
      this.musicPlaying = false;
      this.activeRound = 1; // 1: Drums+Pad, 2: +Bass, 3: +Lead
      this.inCombat = false;
      this.beatPulse = 0;
      this.lastBeatTime = 0;

      // Dynamic state
      this.timeDilation = 1.0;
      this.lowHpFactor = 0.0;

      // Rain / wind nodes
      this.rainGain = null;
      this.rainFilter = null;
      this.thunderTimer = 0;
    }

    unlock() {
      if (this.initialized) {
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        return;
      }
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;

      try {
        this.ctx = new AudioCtx();
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.value = -10;
        this.compressor.knee.value = 18;
        this.compressor.ratio.value = 4;
        this.compressor.attack.value = 0.004;
        this.compressor.release.value = 0.14;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
        this.masterGain.connect(this.compressor);
        this.compressor.connect(this.ctx.destination);

        // Music submix: Bus -> LPF -> Sidechain -> Master
        this.musicBus = this.ctx.createGain();
        this.musicBus.gain.value = 0.42;
        this.musicLPF = this.ctx.createBiquadFilter();
        this.musicLPF.type = 'lowpass';
        this.musicLPF.frequency.value = 16000;
        this.musicLPF.Q.value = 1.2;
        this.musicSidechain = this.ctx.createGain();
        this.musicSidechain.gain.value = 1.0;
        this.musicBus.connect(this.musicLPF);
        this.musicLPF.connect(this.musicSidechain);
        this.musicSidechain.connect(this.masterGain);

        // Ambience submix: Bus -> LPF -> Sidechain -> Master
        this.ambienceBus = this.ctx.createGain();
        this.ambienceBus.gain.value = 0.24;
        this.ambienceLPF = this.ctx.createBiquadFilter();
        this.ambienceLPF.type = 'lowpass';
        this.ambienceLPF.frequency.value = 9500;
        this.ambienceSidechain = this.ctx.createGain();
        this.ambienceSidechain.gain.value = 1.0;
        this.ambienceBus.connect(this.ambienceLPF);
        this.ambienceLPF.connect(this.ambienceSidechain);
        this.ambienceSidechain.connect(this.masterGain);

        // Combat SFX & Telegraph buses (direct to master so they slice through mix)
        this.combatSfxBus = this.ctx.createGain();
        this.combatSfxBus.gain.value = 0.88;
        this.combatSfxBus.connect(this.masterGain);

        this.telegraphBus = this.ctx.createGain();
        this.telegraphBus.gain.value = 0.92;
        this.telegraphBus.connect(this.masterGain);

        this._buildNoiseBuffers();
        this._startRainBed();

        this.initialized = true;
        this._startScheduler();
      } catch (_e) {
        // Ignore audio init errors in restricted environments
      }
    }

    setMuted(muted) {
      this.muted = !!muted;
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(
          this.muted ? 0 : this.masterVolume,
          this.ctx.currentTime,
          0.03
        );
      }
    }

    setVolume(vol) {
      this.masterVolume = Math.max(0, Math.min(1, vol));
      if (this.masterGain && this.ctx && !this.muted) {
        this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.03);
      }
    }

    setCombatMode(inCombat, roundNumber) {
      this.inCombat = !!inCombat;
      this.activeRound = Math.max(1, Math.min(3, roundNumber || 1));
      if (this.rainGain && this.ctx) {
        // Rain subtle in chiaroscuro void, fuller on rooftop
        const target = inCombat ? (this.activeRound === 3 ? 0.34 : 0.24) : 0.09;
        this.rainGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
      }
    }

    updateDynamicMix(timeDilation, viperHpRatio, dtSec) {
      this.timeDilation = timeDilation;
      this.lowHpFactor = viperHpRatio < 0.28 ? (0.28 - viperHpRatio) / 0.28 : 0;

      // Decay neon beat pulse smoothly
      this.beatPulse = Math.max(0, this.beatPulse - dtSec * 3.8);

      if (!this.initialized || !this.ctx) return;
      const now = this.ctx.currentTime;

      // Submix LPF modulation during Guided Slip slow-mo & low-HP concussion
      const dilationCut = timeDilation < 0.9 ? 390 + timeDilation * 1200 : 16000;
      const hpCut = 16000 - this.lowHpFactor * 11500;
      const targetMusicCut = Math.min(dilationCut, hpCut);
      const targetAmbCut = timeDilation < 0.9 ? 460 : 9200;

      this.musicLPF.frequency.setTargetAtTime(targetMusicCut, now, 0.045);
      this.ambienceLPF.frequency.setTargetAtTime(targetAmbCut, now, 0.05);

      // Periodic subtle rooftop corrugated rain ping & distant thunder
      if (this.inCombat && !this.muted) {
        this.thunderTimer -= dtSec;
        if (this.thunderTimer <= 0) {
          this.thunderTimer = 11 + Math.random() * 14;
          if (Math.random() < 0.72) this._playDistantThunder();
        }
        if (Math.random() < dtSec * 3.5) {
          this._playMetalRainPing();
        }
      }
    }

    triggerSidechainDuck(depth = 0.28, holdSec = 0.09, releaseSec = 0.24) {
      if (!this.initialized || !this.ctx) return;
      const now = this.ctx.currentTime;
      const g1 = this.musicSidechain.gain;
      const g2 = this.ambienceSidechain.gain;
      g1.cancelScheduledValues(now);
      g2.cancelScheduledValues(now);
      g1.setValueAtTime(g1.value, now);
      g2.setValueAtTime(g2.value, now);
      g1.linearRampToValueAtTime(depth, now + 0.012);
      g2.linearRampToValueAtTime(Math.max(0.2, depth), now + 0.012);
      g1.setValueAtTime(depth, now + 0.012 + holdSec);
      g2.setValueAtTime(Math.max(0.2, depth), now + 0.012 + holdSec);
      g1.linearRampToValueAtTime(1.0, now + 0.012 + holdSec + releaseSec);
      g2.linearRampToValueAtTime(1.0, now + 0.012 + holdSec + releaseSec);
    }

    // Brief pocket of silence right before Overdrive Ground Smash lands
    triggerSilencePocket(durationSec = 0.07) {
      this.triggerSidechainDuck(0.05, durationSec, 0.16);
    }

    _buildNoiseBuffers() {
      const sr = this.ctx.sampleRate;
      const len = sr * 2;
      this.whiteBuffer = this.ctx.createBuffer(1, len, sr);
      const wData = this.whiteBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) wData[i] = Math.random() * 2 - 1;

      // Pink noise (Paul Kellet filter) — warm rain bed without bacon-frying hiss
      this.pinkBuffer = this.ctx.createBuffer(1, len, sr);
      const pData = this.pinkBuffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        pData[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.045;
        b6 = w * 0.115926;
      }
    }

    _startRainBed() {
      // Layer 1: Concrete rain pad (sculpted bandpass pink noise)
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkBuffer;
      src.loop = true;

      this.rainFilter = this.ctx.createBiquadFilter();
      this.rainFilter.type = 'bandpass';
      this.rainFilter.frequency.value = 1150;
      this.rainFilter.Q.value = 0.65;

      // Slow wind-gust LFO modulating filter frequency
      const lfo = this.ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.11;
      const lfoGain = this.ctx.createGain();
      lfoGain.gain.value = 340;
      lfo.connect(lfoGain);
      lfoGain.connect(this.rainFilter.frequency);
      lfo.start();

      this.rainGain = this.ctx.createGain();
      this.rainGain.gain.value = 0.10;

      src.connect(this.rainFilter);
      this.rainFilter.connect(this.rainGain);
      this.rainGain.connect(this.ambienceBus);
      src.start();
    }

    _playMetalRainPing() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1600 + Math.random() * 1400, now);
      gain.gain.setValueAtTime(0.016, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
      osc.connect(gain);
      gain.connect(this.ambienceBus);
      osc.start(now);
      osc.stop(now + 0.04);
    }

    _playDistantThunder() {
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.pinkBuffer;
      const lpf = this.ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(145, now);
      lpf.frequency.exponentialRampToValueAtTime(48, now + 2.4);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.28, now + 0.25);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 2.6);

      src.connect(lpf);
      lpf.connect(gain);
      gain.connect(this.ambienceBus);
      src.start(now);
      src.stop(now + 2.65);
    }

    // Quartz-style lookahead 16th-note scheduler
    _startScheduler() {
      if (this.schedulerTimer) return;
      this.nextNoteTime = this.ctx.currentTime + 0.05;
      this.schedulerTimer = setInterval(() => {
        if (!this.ctx || this.ctx.state !== 'running') return;
        while (this.nextNoteTime < this.ctx.currentTime + 0.11) {
          this._scheduleStep(this.currentStep, this.nextNoteTime);
          const dilationScale = this.timeDilation < 0.9 ? 1.55 : 1.0;
          this.nextNoteTime += this.stepDuration * dilationScale;
          this.currentStep = (this.currentStep + 1) % 32;
        }
      }, 28);
    }

    _scheduleStep(step, time) {
      // Quarter-note beat pulse for rooftop neon signage sync
      if (step % 4 === 0) {
        const delayMs = Math.max(0, (time - this.ctx.currentTime) * 1000);
        setTimeout(() => {
          this.beatPulse = 1.0;
        }, delayMs);
      }

      if (!this.inCombat) {
        // Chiaroscuro Void tense ambient pulse (Pad only)
        if (step === 0 || step === 16) {
          this._playPadChord(time, step === 0 ? [55, 82.41, 98] : [58.27, 87.31, 103.83], 1.85, 0.08);
        }
        return;
      }

      const round = this.activeRound;
      const pitchMult = this.timeDilation < 0.9 ? 0.72 : 1.0;

      // STEM 1: Industrial Drums (Rounds 1-3)
      const kickPattern = [1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 0, 0];
      const snarePattern = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1];
      const s16 = step % 16;

      if (kickPattern[s16]) this._playKick(time, pitchMult, round === 3 ? 0.44 : 0.36);
      if (snarePattern[s16]) this._playSnare(time, pitchMult, s16 === 15 ? 0.12 : 0.24);
      if (s16 % 2 === 0 || round === 3) {
        this._playHat(time, s16 % 4 === 2 ? 0.11 : 0.055);
      }

      // STEM 2: Dark Tension Pad (Rounds 1-3)
      if (step === 0) {
        this._playPadChord(time, [55, 110, 130.81], 1.9, 0.075);
      } else if (step === 16) {
        this._playPadChord(time, [58.27, 116.54, 138.59], 1.9, 0.075);
      }

      // STEM 3: Syncopated Dark Bass (Enters Round 2+ on downbeat!)
      if (round >= 2) {
        const bassNotes = [
          55, 0, 55, 0, 65.41, 0, 55, 58.27,
          55, 0, 55, 73.42, 65.41, 0, 58.27, 0
        ];
        const freq = bassNotes[s16];
        if (freq > 0) this._playBass(time, freq * pitchMult, 0.16, round === 3 ? 0.24 : 0.19);
      }

      // STEM 4: Redline Glitch/Lead Arp (Unleashes in Round 3!)
      if (round >= 3) {
        const leadNotes = [
          220, 0, 261.63, 233.08, 0, 220, 329.63, 0,
          293.66, 0, 261.63, 233.08, 220, 0, 196, 233.08
        ];
        const lf = leadNotes[s16];
        if (lf > 0) this._playLead(time, lf * pitchMult, 0.11, 0.12);
      }
    }

    _playKick(time, pitchMult, vol) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(132 * pitchMult, time);
      osc.frequency.exponentialRampToValueAtTime(38 * pitchMult, time + 0.12);
      gain.gain.setValueAtTime(vol, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
      osc.connect(gain);
      gain.connect(this.musicBus);
      osc.start(time);
      osc.stop(time + 0.19);
    }

    _playSnare(time, pitchMult, vol) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.whiteBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1850 * pitchMult;
      bp.Q.value = 1.1;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(vol, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.musicBus);
      src.start(time);
      src.stop(time + 0.12);
    }

    _playHat(time, vol) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.whiteBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 6800;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(vol, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.032);
      src.connect(hp);
      hp.connect(gain);
      gain.connect(this.musicBus);
      src.start(time);
      src.stop(time + 0.04);
    }

    _playPadChord(time, freqs, dur, vol) {
      freqs.forEach((f) => {
        const osc = this.ctx.createOscillator();
        const lpf = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, time);
        lpf.type = 'lowpass';
        lpf.frequency.value = 420;
        gain.gain.setValueAtTime(0.001, time);
        gain.gain.linearRampToValueAtTime(vol, time + 0.25);
        gain.gain.linearRampToValueAtTime(0.001, time + dur);
        osc.connect(lpf);
        lpf.connect(gain);
        gain.connect(this.musicBus);
        osc.start(time);
        osc.stop(time + dur + 0.04);
      });
    }

    _playBass(time, freq, dur, vol) {
      const osc = this.ctx.createOscillator();
      const lpf = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, time);
      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(680, time);
      lpf.frequency.exponentialRampToValueAtTime(170, time + dur);
      gain.gain.setValueAtTime(vol, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
      osc.connect(lpf);
      lpf.connect(gain);
      gain.connect(this.musicBus);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }

    _playLead(time, freq, dur, vol) {
      const osc = this.ctx.createOscillator();
      const bp = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, time);
      bp.type = 'bandpass';
      bp.frequency.value = 1400;
      bp.Q.value = 2.2;
      gain.gain.setValueAtTime(vol, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
      osc.connect(bp);
      bp.connect(gain);
      gain.connect(this.musicBus);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }

    // Response-based Telegraph Audio Cue Families (sidechain-ducks music!)
    playTelegraph(height) {
      if (!this.initialized || !this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      this.triggerSidechainDuck(0.35, 0.14, 0.25);

      if (height === 'HIGH') {
        // Rising crystalline metallic shimmer (points forward in time)
        const osc = this.ctx.createOscillator();
        const osc2 = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc2.type = 'sine';
        osc.frequency.setValueAtTime(640, now);
        osc.frequency.exponentialRampToValueAtTime(1420, now + 0.24);
        osc2.frequency.setValueAtTime(960, now);
        osc2.frequency.exponentialRampToValueAtTime(2130, now + 0.24);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.24, now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        osc.connect(gain);
        osc2.connect(gain);
        gain.connect(this.telegraphBus);
        osc.start(now);
        osc2.start(now);
        osc.stop(now + 0.27);
        osc2.stop(now + 0.27);
      } else if (height === 'LOW') {
        // Sharp upward whip-tick + low concrete scrape
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(190, now);
        osc.frequency.exponentialRampToValueAtTime(760, now + 0.14);
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 920;
        gain.gain.setValueAtTime(0.28, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
        osc.connect(bp);
        bp.connect(gain);
        gain.connect(this.telegraphBus);
        osc.start(now);
        osc.stop(now + 0.18);
      } else if (height === 'MID') {
        // Taut percussive double-tick tension swell
        [0, 0.075].forEach((offset, idx) => {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(idx === 0 ? 440 : 620, now + offset);
          osc.frequency.exponentialRampToValueAtTime(idx === 0 ? 520 : 880, now + offset + 0.06);
          gain.gain.setValueAtTime(0.22, now + offset);
          gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.08);
          osc.connect(gain);
          gain.connect(this.telegraphBus);
          osc.start(now + offset);
          osc.stop(now + offset + 0.09);
        });
      } else if (height === 'UNBLOCKABLE') {
        // Distinct resonant two-tone harmonic alarm rising in brightness
        const o1 = this.ctx.createOscillator();
        const o2 = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        o1.type = 'sawtooth';
        o2.type = 'square';
        o1.frequency.setValueAtTime(280, now);
        o1.frequency.exponentialRampToValueAtTime(640, now + 0.36);
        o2.frequency.setValueAtTime(420, now);
        o2.frequency.exponentialRampToValueAtTime(960, now + 0.36);
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1100;
        bp.Q.value = 1.6;
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.32, now + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.39);
        o1.connect(bp);
        o2.connect(bp);
        bp.connect(gain);
        gain.connect(this.telegraphBus);
        o1.start(now);
        o2.start(now);
        o1.stop(now + 0.40);
        o2.stop(now + 0.40);
      }
    }

    // Pre-impact swing whoosh
    playWhoosh(heavy = false) {
      if (!this.initialized || !this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.whiteBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(heavy ? 320 : 880, now);
      bp.frequency.exponentialRampToValueAtTime(heavy ? 120 : 280, now + (heavy ? 0.16 : 0.08));
      bp.Q.value = 1.4;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(heavy ? 0.26 : 0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.17 : 0.09));
      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.combatSfxBus);
      src.start(now);
      src.stop(now + 0.18);
    }

    // 4-Layer Psychoacoustic Impact Foley (ICAD 2023 full-spectrum brightness + thud + crack + tail)
    playImpact(opts = {}) {
      if (!this.initialized || !this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const weight = opts.weight || 1.0; // 0.6 light .. 2.0 overdrive
      const isBlock = !!opts.isBlock;
      const isArmor = !!opts.isArmor;
      const isGuardCrack = !!opts.isGuardCrack;
      const isOverdrive = !!opts.isOverdrive;
      const isCounter = !!opts.isCounter;

      if (weight >= 1.2 || isOverdrive || isGuardCrack) {
        this.triggerSidechainDuck(0.20, 0.10, 0.25);
      }

      // Layer 1: Low-end body thud (detuned bass boom for Overdrive)
      const sub = this.ctx.createOscillator();
      const subGain = this.ctx.createGain();
      sub.type = isOverdrive ? 'sawtooth' : 'sine';
      sub.frequency.setValueAtTime(isArmor ? 260 : (isOverdrive ? 115 : 155), now);
      sub.frequency.exponentialRampToValueAtTime(isOverdrive ? 26 : 38, now + (isOverdrive ? 0.34 : 0.14));
      subGain.gain.setValueAtTime(Math.min(0.68, 0.32 * weight), now);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + (isOverdrive ? 0.38 : 0.17));
      if (isOverdrive) {
        const subLpf = this.ctx.createBiquadFilter();
        subLpf.type = 'lowpass';
        subLpf.frequency.value = 210;
        sub.connect(subLpf);
        subLpf.connect(subGain);
      } else {
        sub.connect(subGain);
      }
      subGain.connect(this.combatSfxBus);
      sub.start(now);
      sub.stop(now + 0.40);

      // Layer 2: Bright transient slap / bone-crack sweetener (2.4–5.5 kHz spectral brightness)
      const crack = this.ctx.createBufferSource();
      crack.buffer = this.whiteBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = isArmor ? 3600 : (isBlock ? 1600 : (isCounter ? 4200 : 3000));
      hp.Q.value = isArmor ? 3.5 : 0.9;
      const crackGain = this.ctx.createGain();
      crackGain.gain.setValueAtTime(Math.min(0.62, (isBlock ? 0.26 : 0.38) * weight), now);
      crackGain.gain.exponentialRampToValueAtTime(0.001, now + (isArmor ? 0.08 : 0.055));
      crack.connect(hp);
      hp.connect(crackGain);
      crackGain.connect(this.combatSfxBus);
      crack.start(now);
      crack.stop(now + 0.09);

      // Layer 3: Metallic clang on Hyper-Armor absorb OR glass-shatter on Guard Crack
      if (isArmor || isGuardCrack) {
        const freqs = isGuardCrack ? [1180, 1790, 2650, 3420] : [520, 810, 1290];
        freqs.forEach((f, idx) => {
          const m = this.ctx.createOscillator();
          const mg = this.ctx.createGain();
          m.type = isGuardCrack ? 'sawtooth' : 'triangle';
          m.frequency.setValueAtTime(f, now + idx * 0.012);
          m.frequency.exponentialRampToValueAtTime(f * 0.65, now + (isGuardCrack ? 0.36 : 0.16));
          mg.gain.setValueAtTime(isGuardCrack ? 0.16 : 0.14, now + idx * 0.012);
          mg.gain.exponentialRampToValueAtTime(0.001, now + (isGuardCrack ? 0.38 : 0.18));
          m.connect(mg);
          mg.connect(this.combatSfxBus);
          m.start(now + idx * 0.012);
          m.stop(now + 0.40);
        });
      }

      // Layer 4: Cloth/armor debris decay tail
      const tail = this.ctx.createBufferSource();
      tail.buffer = this.pinkBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 720;
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.16 * weight, now + 0.02);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      tail.connect(bp);
      bp.connect(tg);
      tg.connect(this.combatSfxBus);
      tail.start(now + 0.02);
      tail.stop(now + 0.24);
    }

    playGuidedSlip() {
      if (!this.initialized || !this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      this.triggerSidechainDuck(0.16, 0.28, 0.35);

      // Sharp inward time-dilation vacuum + crystalline focus chime
      const o1 = this.ctx.createOscillator();
      const o2 = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o1.type = 'sine';
      o2.type = 'triangle';
      o1.frequency.setValueAtTime(520, now);
      o1.frequency.exponentialRampToValueAtTime(140, now + 0.28);
      o2.frequency.setValueAtTime(880, now);
      o2.frequency.exponentialRampToValueAtTime(1760, now + 0.12);
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      o1.connect(g);
      o2.connect(g);
      g.connect(this.combatSfxBus);
      o1.start(now);
      o2.start(now);
      o1.stop(now + 0.34);
      o2.stop(now + 0.16);
    }

    playFootstep(surface = 'CONCRETE') {
      if (!this.initialized || !this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      if (surface === 'PUDDLE') {
        const src = this.ctx.createBufferSource();
        src.buffer = this.whiteBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(2400, now);
        bp.frequency.exponentialRampToValueAtTime(900, now + 0.09);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.11, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.combatSfxBus);
        src.start(now);
        src.stop(now + 0.11);
      } else if (surface === 'HEAVY_BOOT') {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(92, now);
        osc.frequency.exponentialRampToValueAtTime(34, now + 0.08);
        g.gain.setValueAtTime(0.16, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.connect(g);
        g.connect(this.combatSfxBus);
        osc.start(now);
        osc.stop(now + 0.10);
      } else {
        const src = this.ctx.createBufferSource();
        src.buffer = this.pinkBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 650;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.08, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.combatSfxBus);
        src.start(now);
        src.stop(now + 0.05);
      }
    }

    playUiClick(accent = false) {
      if (!this.initialized || !this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(accent ? 740 : 480, now);
      osc.frequency.exponentialRampToValueAtTime(accent ? 1120 : 600, now + 0.05);
      g.gain.setValueAtTime(0.12, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + 0.07);
    }

    playRoundHorn(isRedline = false) {
      if (!this.initialized || !this.ctx || this.muted) return;
      const now = this.ctx.currentTime;
      const freqs = isRedline ? [110, 164.81, 233.08] : [130.81, 196.0];
      freqs.forEach((f) => {
        const osc = this.ctx.createOscillator();
        const lpf = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, now);
        lpf.type = 'lowpass';
        lpf.frequency.setValueAtTime(isRedline ? 1400 : 900, now);
        lpf.frequency.exponentialRampToValueAtTime(220, now + 0.65);
        g.gain.setValueAtTime(0.16, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.70);
        osc.connect(lpf);
        lpf.connect(g);
        g.connect(this.combatSfxBus);
        osc.start(now);
        osc.stop(now + 0.72);
      });
    }
  }

  RS.Audio = new AdaptiveAudioEngine();
})(window);
