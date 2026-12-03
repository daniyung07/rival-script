(function (global) {
  'use strict';

  const RS = (global.RivalScript = global.RivalScript || {});

  function initApp() {
    const C = RS.Constants;
    const canvas = document.getElementById('game-canvas');
    const engine = new RS.CombatEngine();
    const renderer = new RS.RooftopRenderer(canvas);

    // Expose cleanly for debugging / inspection
    RS.app = { engine, renderer };

    // === DOM REFERENCES ===
    const bootLoader = document.getElementById('boot-loader');
    const bootFill = document.getElementById('boot-bar-fill');
    const bootStatus = document.getElementById('boot-status');

    const voidOverlay = document.getElementById('void-overlay');
    const artifactGrid = document.getElementById('artifact-grid');
    const artifactCompactDesc = document.getElementById('artifact-compact-desc');
    const difficultySelect = document.getElementById('difficulty-select');
    const cvdQuickSelect = document.getElementById('cvd-quick-select');
    const viperSpecText = document.getElementById('vs-viper-spec');

    const battleHud = document.getElementById('battle-hud');
    const hudToolbar = document.getElementById('hud-toolbar');
    const btnHudMenuToggle = document.getElementById('btn-hud-menu-toggle');
    const vHpFill = document.getElementById('viper-hp-fill');
    const vHpGhost = document.getElementById('viper-hp-ghost');
    const vHpNum = document.getElementById('viper-hp-num');
    const cHpFill = document.getElementById('colossus-hp-fill');
    const cHpGhost = document.getElementById('colossus-hp-ghost');
    const cHpNum = document.getElementById('colossus-hp-num');
    const vGuardFill = document.getElementById('viper-guard-fill');
    const vGuardWarn = document.getElementById('viper-guard-warn');
    const vGuardLabel = document.getElementById('viper-guard-label');
    const vFocusFill = document.getElementById('viper-focus-fill');
    const vFocusTag = document.getElementById('viper-focus-tag');
    const cStrategyTag = document.getElementById('colossus-strategy-tag');
    const roundBadge = document.getElementById('round-badge');
    const timerBox = document.getElementById('timer-box');
    const epMiniFill = document.getElementById('ep-mini-fill');
    const epMiniLabel = document.getElementById('ep-mini-label');
    const comboCounter = document.getElementById('combo-counter');
    const comboHitsEl = document.getElementById('combo-hits');
    const comboMetaEl = document.getElementById('combo-meta');
    const roundBanner = document.getElementById('round-banner');
    const bannerMain = document.getElementById('banner-main');
    const bannerSub = document.getElementById('banner-sub');

    const trainingPanel = document.getElementById('training-panel');
    const btnTrainingToggle = document.getElementById('btn-training-toggle');
    const btnMute = document.getElementById('btn-mute');
    const takeoverBar = document.getElementById('takeover-bar');
    const takeoverStatus = document.getElementById('takeover-status');

    const analysisModal = document.getElementById('analysis-modal');
    const settingsModal = document.getElementById('settings-modal');

    let selectedArtifact = 'STANDARD';
    let selectedCvd = 'STANDARD';
    let bannerHideTimeout = null;

    // === 1. ANIMATED SLATE-STYLE BOOT LOADER ===
    const bootSteps = [
      [25, 'BAKING WET CONCRETE & CHAIN-LINK PBR MATERIALS...'],
      [58, 'INITIALIZING 60 HZ 2.5D WEBGL & VIRTUAL AABB ENGINE...'],
      [85, 'PRIMING MULTI-MARKOV AI & EXPECTED POINTS ENGINE...'],
      [100, 'STREAMING CHIAROSCURO VOID FACE-OFF RIG...']
    ];
    let stepIdx = 0;
    const bootInterval = setInterval(() => {
      if (stepIdx < bootSteps.length) {
        bootFill.style.width = `${bootSteps[stepIdx][0]}%`;
        bootStatus.textContent = bootSteps[stepIdx][1];
        stepIdx++;
      } else {
        clearInterval(bootInterval);
        bootLoader.classList.add('hidden');
      }
    }, 110);

    // === 2. POPULATE PRE-MATCH ARTIFACT CARDS ===
    function renderArtifactCards() {
      artifactGrid.innerHTML = '';
      Object.keys(C.ARTIFACTS).forEach((key) => {
        const art = C.ARTIFACTS[key];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `artifact-card${selectedArtifact === key ? ' selected' : ''}`;
        btn.dataset.artifact = key;
        btn.innerHTML = `
          <div class="art-name" style="color:${art.accent}">${art.name}</div>
          <div class="art-up">+ ${art.upside}</div>
          <div class="art-down">− ${art.downside}</div>
        `;
        btn.addEventListener('click', () => {
          RS.Audio.unlock();
          RS.Audio.playUiClick(true);
          selectedArtifact = key;
          engine.configure({ artifactId: key });
          renderArtifactCards();
          updateVoidSpec();
        });
        artifactGrid.appendChild(btn);
      });
    }

    function updateVoidSpec() {
      const art = C.ARTIFACTS[selectedArtifact];
      const hp = Math.round(C.STATS.VIPER_BASE_HP * art.hpMult);
      const slipMs = Math.round((art.slipFrames / C.FPS) * 1000);
      const counter5 = (387.3 * art.slipCounterMult * art.comboDamageMult).toFixed(1);
      viperSpecText.textContent = `${hp} HP · ${art.slipFrames}f (${slipMs}ms) Slip · ${counter5} 5-Hit Counter`;
      if (artifactCompactDesc) {
        artifactCompactDesc.innerHTML =
          `<strong style="color:${art.accent}">${art.name}:</strong> ` +
          `<span style="color:#86efac">+ ${art.upside}</span> · ` +
          `<span style="color:#fca5a5">− ${art.downside}</span>`;
      }
    }

    renderArtifactCards();
    updateVoidSpec();

    // === 3. CVD & AUDIO SETTINGS ===
    function applyCvdPreset(presetId) {
      const preset = C.CVD_PRESETS[presetId];
      if (!preset) return;
      selectedCvd = presetId;
      renderer.setTelegraphColors(preset);
      cvdQuickSelect.value = presetId;
      document.getElementById('settings-cvd-select').value = presetId;
      document.getElementById('col-high').value = preset.HIGH;
      document.getElementById('col-mid').value = preset.MID;
      document.getElementById('col-low').value = preset.LOW;
      document.getElementById('col-unblockable').value = preset.UNBLOCKABLE;
    }

    cvdQuickSelect.addEventListener('change', (e) => applyCvdPreset(e.target.value));
    document.getElementById('settings-cvd-select').addEventListener('change', (e) => applyCvdPreset(e.target.value));
    ['high', 'mid', 'low', 'unblockable'].forEach((k) => {
      document.getElementById(`col-${k}`).addEventListener('input', (e) => {
        renderer.setTelegraphColors({ [k.toUpperCase()]: e.target.value });
      });
    });

    document.getElementById('volume-slider').addEventListener('input', (e) => {
      RS.Audio.unlock();
      RS.Audio.setVolume(parseFloat(e.target.value));
    });

    function toggleMute() {
      RS.Audio.unlock();
      RS.Audio.setMuted(!RS.Audio.muted);
      btnMute.textContent = RS.Audio.muted ? 'SFX: OFF' : 'SFX: ON';
      document.getElementById('btn-void-mute').textContent = RS.Audio.muted ? 'AUDIO: MUTED' : 'AUDIO: ON';
    }

    btnMute.addEventListener('click', toggleMute);
    document.getElementById('btn-void-mute').addEventListener('click', toggleMute);

    function openSettings() {
      RS.Audio.unlock();
      RS.Audio.playUiClick();
      settingsModal.classList.add('visible');
    }
    document.getElementById('btn-void-settings').addEventListener('click', openSettings);
    document.getElementById('btn-hud-settings').addEventListener('click', openSettings);
    document.getElementById('btn-close-settings').addEventListener('click', () => {
      settingsModal.classList.remove('visible');
    });

    function setHudMenuOpen(open) {
      if (!hudToolbar || !btnHudMenuToggle) return;
      hudToolbar.classList.toggle('open', !!open);
      btnHudMenuToggle.classList.toggle('active', !!open);
      btnHudMenuToggle.textContent = open ? '✕ CLOSE' : '☰ MENU';
    }

    if (btnHudMenuToggle && hudToolbar) {
      btnHudMenuToggle.addEventListener('click', (ev) => {
        ev.stopPropagation();
        RS.Audio.unlock();
        RS.Audio.playUiClick();
        setHudMenuOpen(!hudToolbar.classList.contains('open'));
      });
      hudToolbar.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => setHudMenuOpen(false));
      });
    }

    // === 4. START MATCH / TRAINING / RETURN TO VOID ===
    function launchArena(training) {
      RS.Audio.unlock();
      RS.Audio.playUiClick(true);
      setHudMenuOpen(false);
      voidOverlay.classList.add('hidden');
      analysisModal.classList.remove('visible');
      battleHud.classList.add('visible');

      engine.startNewMatch({
        artifactId: selectedArtifact,
        difficulty: difficultySelect.value,
        trainingMode: !!training,
        gameSpeed: 1.0
      });
      syncTrainingUI();
    }

    document.getElementById('btn-enter-rooftop').addEventListener('click', () => launchArena(false));
    document.getElementById('btn-enter-training').addEventListener('click', () => launchArena(true));

    document.getElementById('btn-back-void').addEventListener('click', () => {
      RS.Audio.playUiClick();
      setHudMenuOpen(false);
      analysisModal.classList.remove('visible');
      battleHud.classList.remove('visible');
      takeoverBar.classList.remove('visible');
      voidOverlay.classList.remove('hidden');
      engine.returnToVoid();
    });

    // === 5. TRAINING MODE CONTROLS ===
    function syncTrainingUI() {
      trainingPanel.classList.toggle('visible', engine.trainingMode);
      btnTrainingToggle.classList.toggle('active', engine.trainingMode);
      btnTrainingToggle.textContent = engine.trainingMode ? 'HITBOXES: ON (T)' : 'HITBOXES (T)';
      document.getElementById('tr-pause-btn').textContent = engine.stepPaused ? 'RESUME (P)' : 'PAUSE (P)';
      document.querySelectorAll('.speed-btn').forEach((b) => {
        b.classList.toggle('active', parseFloat(b.dataset.speed) === engine.gameSpeed);
      });
    }

    btnTrainingToggle.addEventListener('click', () => {
      engine.configure({ trainingMode: !engine.trainingMode });
      if (!engine.trainingMode) {
        engine.stepPaused = false;
        engine.gameSpeed = 1.0;
      }
      syncTrainingUI();
    });

    document.getElementById('tr-pause-btn').addEventListener('click', () => {
      engine.stepPaused = !engine.stepPaused;
      syncTrainingUI();
    });

    document.getElementById('tr-step-btn').addEventListener('click', () => {
      engine.stepPaused = true;
      engine.singleStepRequested = true;
      syncTrainingUI();
    });

    document.querySelectorAll('.speed-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        engine.configure({ gameSpeed: parseFloat(btn.dataset.speed) });
        syncTrainingUI();
      });
    });

    // === 6. ENGINE CALLBACKS ===
    engine.onRoundBanner = (main, sub, isRedline) => {
      bannerMain.textContent = main;
      bannerMain.classList.toggle('redline', !!isRedline);
      bannerSub.textContent = sub || '';
      roundBanner.classList.add('visible');
      if (bannerHideTimeout) clearTimeout(bannerHideTimeout);
      bannerHideTimeout = setTimeout(() => {
        roundBanner.classList.remove('visible');
      }, main === 'FIGHT' ? 750 : 1450);
    };

    engine.onModeChange = (mode) => {
      const showTakeover = mode === 'TAKEOVER_READY' || mode === 'TAKEOVER_LIVE';
      takeoverBar.classList.toggle('visible', showTakeover);
      if (mode === 'TAKEOVER_READY') {
        takeoverStatus.textContent =
          engine.takeoverCountdown > 0
            ? 'REPLAY TAKEOVER — GET READY...'
            : `PAUSED SCRUB · SNAP ${engine.takeoverScrubIndex + 1}/${engine.telemetry.snapshots.length}`;
      } else if (mode === 'TAKEOVER_LIVE') {
        takeoverStatus.textContent = 'REPLAY TAKEOVER LIVE — NAIL THE READ!';
      }
    };

    engine.onMatchComplete = (result) => {
      openPostMatchAnalysis(result);
    };

    // === 7. POST-MATCH CHESS.COM V2 EXPECTED POINTS ANALYSIS & REPLAY TAKEOVER ===
    function openPostMatchAnalysis(result) {
      const tel = engine.telemetry;
      const accuracy = tel.computeAccuracyScore();
      const winnerTitle = result
        ? result.winner === 'VIPER'
          ? `VIPER VICTORY (${result.viperWins}–${result.colossusWins})`
          : `COLOSSUS VICTORY (${result.viperWins}–${result.colossusWins})`
        : 'LIVE MATCH TELEMETRY REVIEW';

      document.getElementById('analysis-title').textContent = winnerTitle;
      document.getElementById('kpi-accuracy').textContent = `${accuracy}%`;
      document.getElementById('kpi-slips').textContent = `${tel.stats.slipsConfirmed} (${tel.stats.slipsPunished} Punished)`;
      document.getElementById('kpi-max-combo').textContent = `${Math.round(tel.stats.maxComboDamage)} dmg`;
      const bb = engine.ai.blackboard;
      document.getElementById('kpi-ai-read').textContent = `${bb.dominantHabit} (${Math.round(
        Math.max(
          bb.playerDuckHabitWeight,
          bb.playerHopHabitWeight,
          bb.playerBlockHabitWeight,
          bb.playerJabHabitWeight
        ) * 100
      )}%)`;

      // Render Key Moments list
      const listEl = document.getElementById('analysis-events-list');
      listEl.innerHTML = '';
      if (tel.events.length === 0) {
        listEl.innerHTML =
          '<div class="event-row"><div class="grade-badge" style="background:#94a3b8">—</div><div><div class="ev-title">No major exchanges recorded yet</div><div class="ev-detail">Engage Colossus on the rooftop to generate Expected Points classifications and Replay Takeover drills.</div></div><div></div></div>';
      } else {
        // Show most impactful events (or chronological order with clear round timestamps)
        tel.events.forEach((ev) => {
          const row = document.createElement('div');
          row.className = 'event-row';
          const deltaStr = `${ev.epDelta >= 0 ? '+' : ''}${ev.epDelta.toFixed(2)} EP`;
          const deltaColor = ev.epDelta >= 0 ? '#4ade80' : '#f87171';
          row.innerHTML = `
            <div class="grade-badge" style="background:${ev.grade.color}">${ev.grade.symbol}</div>
            <div>
              <div class="ev-title">
                <span>${ev.title}</span>
                <span class="ev-delta" style="color:${deltaColor}">${deltaStr}</span>
                <span style="font-family:var(--font-mono);font-size:10px;color:var(--text-muted)">RD ${ev.round} · ${ev.timeSec}s · ${ev.grade.label}</span>
              </div>
              <div class="ev-detail">${ev.detail}</div>
            </div>
            <button type="button" class="retry-btn">RETRY MOMENT</button>
          `;
          row.querySelector('.retry-btn').addEventListener('click', () => {
            RS.Audio.playUiClick(true);
            analysisModal.classList.remove('visible');
            engine.launchReplayTakeover(ev.frame);
          });
          listEl.appendChild(row);
        });
      }

      analysisModal.classList.add('visible');
      requestAnimationFrame(() => drawEpChart());
    }

    function drawEpChart() {
      const epCanvas = document.getElementById('ep-chart-canvas');
      if (!epCanvas) return;
      const rect = epCanvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(260, Math.floor(rect.width));
      const ch = Math.max(120, Math.floor(rect.height));
      epCanvas.width = cw * dpr;
      epCanvas.height = ch * dpr;
      const g = epCanvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);

      g.fillStyle = '#080c12';
      g.fillRect(0, 0, cw, ch);

      const padL = 34;
      const padR = 14;
      const padT = 14;
      const padB = 20;
      const pw = cw - padL - padR;
      const ph = ch - padT - padB;

      // 50% even line + 0%/100% bounds
      g.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      g.setLineDash([4, 4]);
      g.beginPath();
      g.moveTo(padL, padT + ph * 0.5);
      g.lineTo(padL + pw, padT + ph * 0.5);
      g.stroke();
      g.setLineDash([]);

      g.fillStyle = '#64748b';
      g.font = '10px ui-monospace, Menlo, monospace';
      g.textAlign = 'right';
      g.fillText('100%', padL - 6, padT + 8);
      g.fillText('50%', padL - 6, padT + ph * 0.5 + 3);
      g.fillText('0%', padL - 6, padT + ph);

      const curve = engine.telemetry.epCurve;
      if (curve.length < 2) {
        g.fillStyle = '#64748b';
        g.textAlign = 'center';
        g.fillText('Fight a round to populate Expected Points EP(t) win probability curve', cw * 0.5, ch * 0.5);
        return;
      }

      const maxFrame = Math.max(60, curve[curve.length - 1].frame);
      const xOf = (f) => padL + (f / maxFrame) * pw;
      const yOf = (ep) => padT + (1 - ep) * ph;

      // Filled advantage area above/below 50%
      g.beginPath();
      g.moveTo(xOf(curve[0].frame), padT + ph * 0.5);
      for (let i = 0; i < curve.length; i++) {
        g.lineTo(xOf(curve[i].frame), yOf(curve[i].ep));
      }
      g.lineTo(xOf(curve[curve.length - 1].frame), padT + ph * 0.5);
      g.closePath();
      g.fillStyle = 'rgba(255, 123, 84, 0.16)';
      g.fill();

      // Main EP(t) line
      g.strokeStyle = '#ff7b54';
      g.lineWidth = 2.2;
      g.beginPath();
      for (let i = 0; i < curve.length; i++) {
        const px = xOf(curve[i].frame);
        const py = yOf(curve[i].ep);
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.stroke();

      // Plot clickable event pins
      const events = engine.telemetry.events;
      epCanvas._pins = [];
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        const px = xOf(ev.frame);
        const py = yOf(ev.epAtEvent);
        g.fillStyle = ev.grade.color;
        g.beginPath();
        g.arc(px, py, 5.2, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = '#070a0f';
        g.lineWidth = 1.5;
        g.stroke();
        epCanvas._pins.push({ px, py, frame: ev.frame });
      }
    }

    document.getElementById('ep-chart-canvas').addEventListener('click', (e) => {
      const c = e.currentTarget;
      if (!c._pins || c._pins.length === 0) return;
      const rect = c.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      let nearest = null;
      let bestDist = 18;
      for (let i = 0; i < c._pins.length; i++) {
        const d = Math.hypot(c._pins[i].px - mx, c._pins[i].py - my);
        if (d < bestDist) {
          bestDist = d;
          nearest = c._pins[i];
        }
      }
      if (nearest) {
        analysisModal.classList.remove('visible');
        engine.launchReplayTakeover(nearest.frame);
      }
    });

    document.getElementById('btn-hud-review').addEventListener('click', () => {
      RS.Audio.playUiClick();
      engine.stepPaused = true;
      openPostMatchAnalysis(null);
    });

    document.getElementById('btn-analysis-rematch').addEventListener('click', () => {
      launchArena(engine.trainingMode);
    });

    document.getElementById('btn-analysis-void').addEventListener('click', () => {
      analysisModal.classList.remove('visible');
      battleHud.classList.remove('visible');
      takeoverBar.classList.remove('visible');
      voidOverlay.classList.remove('hidden');
      engine.returnToVoid();
    });

    document.getElementById('btn-analysis-close').addEventListener('click', () => {
      analysisModal.classList.remove('visible');
      if (engine.mode === 'FIGHT' || engine.mode === 'TAKEOVER_LIVE') engine.stepPaused = false;
    });

    // Replay Takeover Bar buttons
    document.getElementById('tk-back-15').addEventListener('click', () => engine.scrubTakeover(-5));
    document.getElementById('tk-back-3').addEventListener('click', () => engine.scrubTakeover(-1));
    document.getElementById('tk-fwd-3').addEventListener('click', () => engine.scrubTakeover(1));
    document.getElementById('tk-fwd-15').addEventListener('click', () => engine.scrubTakeover(5));
    document.getElementById('tk-live').addEventListener('click', () => engine.resumeTakeoverLive());
    document.getElementById('tk-retry').addEventListener('click', () => engine.retryTakeoverMoment());
    document.getElementById('tk-exit').addEventListener('click', () => {
      engine.exitTakeover();
      takeoverBar.classList.remove('visible');
      openPostMatchAnalysis(
        engine.mode === 'MATCH_END'
          ? {
              winner: engine.viperWins >= 2 ? 'VIPER' : 'COLOSSUS',
              viperWins: engine.viperWins,
              colossusWins: engine.colossusWins
            }
          : null
      );
    });

    // === 8. INPUT HANDLING (Keyboard + Sifu Guard+Direction Ergonomics + Touch + Gamepad API) ===
    const keysDown = new Set();

    function handleCombatKeyDown(code) {
      RS.Audio.unlock();

      // If paused in Takeover Scrub, pressing any combat key seamlessly resumes live control!
      if (engine.mode === 'TAKEOVER_READY' && engine.takeoverCountdown === 0) {
        engine.resumeTakeoverLive();
      }

      if (code === 'KeyT') {
        engine.configure({ trainingMode: !engine.trainingMode });
        syncTrainingUI();
        return;
      }
      if (code === 'KeyP' && engine.trainingMode) {
        engine.stepPaused = !engine.stepPaused;
        syncTrainingUI();
        return;
      }
      if (code === 'Period' && engine.trainingMode) {
        engine.stepPaused = true;
        engine.singleStepRequested = true;
        syncTrainingUI();
        return;
      }
      if (code === 'KeyR' && engine.isTakeover) {
        engine.retryTakeoverMoment();
        return;
      }

      if (engine.mode !== 'FIGHT' && engine.mode !== 'TAKEOVER_LIVE') return;

      // Sifu-inspired Guard + Left/Right flick -> Weave Slip!
      const holdingGuard = engine.input.guard;

      if (code === 'KeyA' || code === 'ArrowLeft') {
        if (holdingGuard && !keysDown.has(code)) engine.queueAction('SLIP_DUCK');
        engine.input.left = true;
      } else if (code === 'KeyD' || code === 'ArrowRight') {
        if (holdingGuard && !keysDown.has(code)) engine.queueAction('SLIP_DUCK');
        engine.input.right = true;
      } else if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'Space') {
        engine.input.guard = true;
      } else if (code === 'KeyS' || code === 'ArrowDown') {
        if (!keysDown.has(code)) engine.queueAction('SLIP_DUCK');
      } else if (code === 'KeyW' || code === 'ArrowUp') {
        if (!keysDown.has(code)) engine.queueAction('SLIP_HOP');
      } else if (code === 'KeyJ' || code === 'KeyZ') {
        if (!keysDown.has(code)) engine.queueAction('JAB');
      } else if (code === 'KeyK' || code === 'KeyX') {
        if (!keysDown.has(code)) {
          // 2M Low Sweep if holding Down, otherwise Mid Hook (M)
          engine.queueAction(keysDown.has('KeyS') || keysDown.has('ArrowDown') ? 'SWEEP' : 'HOOK');
        }
      } else if (code === 'KeyU') {
        if (!keysDown.has(code)) engine.queueAction('SWEEP');
      } else if (code === 'KeyL' || code === 'KeyC') {
        if (!keysDown.has(code)) engine.queueAction('HEAVY');
      } else if (code === 'KeyI' || code === 'KeyV' || code === 'KeyE') {
        if (!keysDown.has(code)) engine.queueAction('EX');
      }
    }

    function handleCombatKeyUp(code) {
      if (code === 'KeyA' || code === 'ArrowLeft') engine.input.left = false;
      if (code === 'KeyD' || code === 'ArrowRight') engine.input.right = false;
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'Space') engine.input.guard = false;
    }

    window.addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
      handleCombatKeyDown(e.code);
      keysDown.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      keysDown.delete(e.code);
      handleCombatKeyUp(e.code);
    });

    // === MULTI-TOUCH MOBILE ARCADE PAD, 4-WAY FIGHTING D-PAD & CLICKABLE CHIPS ===
    const gameShell = document.getElementById('game-shell');
    const btnTouchToggle = document.getElementById('btn-touch-toggle');
    const touchExBtn = document.getElementById('touch-ex-btn');
    const dpadCross = document.getElementById('dpad-cross');
    const dpadArms = dpadCross
      ? {
          UP: dpadCross.querySelector('[data-dpad="UP"]'),
          DOWN: dpadCross.querySelector('[data-dpad="DOWN"]'),
          LEFT: dpadCross.querySelector('[data-dpad="LEFT"]'),
          RIGHT: dpadCross.querySelector('[data-dpad="RIGHT"]')
        }
      : {};

    function setTouchMode(enabled) {
      gameShell.classList.toggle('touch-mode', !!enabled);
      if (btnTouchToggle) {
        btnTouchToggle.classList.toggle('active', !!enabled);
        btnTouchToggle.textContent = enabled ? 'TOUCH: ON' : 'TOUCH PAD';
      }
    }

    const isTouchDevice =
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
      'ontouchstart' in window ||
      (navigator.maxTouchPoints || 0) > 0;
    setTouchMode(isTouchDevice);

    if (btnTouchToggle) {
      btnTouchToggle.addEventListener('click', () => {
        RS.Audio.unlock();
        RS.Audio.playUiClick();
        setTouchMode(!gameShell.classList.contains('touch-mode'));
      });
    }

    // Track active pointer IDs per hold-action + 4-Way D-Pad state so multi-touch never sticks!
    const holdPointers = { LEFT: new Set(), RIGHT: new Set(), GUARD: new Set() };
    const dpad = {
      pointerId: null,
      activeDir: null,
      left: false,
      right: false
    };

    function syncHoldInputs() {
      engine.input.left =
        dpad.left || holdPointers.LEFT.size > 0 || keysDown.has('KeyA') || keysDown.has('ArrowLeft');
      engine.input.right =
        dpad.right || holdPointers.RIGHT.size > 0 || keysDown.has('KeyD') || keysDown.has('ArrowRight');
      engine.input.guard =
        holdPointers.GUARD.size > 0 ||
        keysDown.has('ShiftLeft') ||
        keysDown.has('ShiftRight') ||
        keysDown.has('Space');
    }

    function setDpadDirection(dir) {
      const prev = dpad.activeDir;
      dpad.activeDir = dir;
      dpad.left = dir === 'LEFT';
      dpad.right = dir === 'RIGHT';

      for (const key of ['UP', 'DOWN', 'LEFT', 'RIGHT']) {
        if (dpadArms[key]) {
          dpadArms[key].classList.toggle('pressed', key === dir);
        }
      }

      if (dir !== prev) {
        if (dir === 'UP') {
          engine.queueAction('SLIP_HOP');
        } else if (dir === 'DOWN') {
          engine.queueAction('SLIP_DUCK');
        }
      }
      syncHoldInputs();
    }

    function resetDpad() {
      dpad.pointerId = null;
      if (dpadCross) dpadCross.classList.remove('active');
      setDpadDirection(null);
    }

    function computeDpadDirection(clientX, clientY, targetEl) {
      if (targetEl && targetEl.closest) {
        const directArm = targetEl.closest('[data-dpad]');
        if (directArm && directArm.dataset.dpad) {
          return directArm.dataset.dpad;
        }
      }
      if (!dpadCross) return null;
      const rect = dpadCross.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const deadzone = Math.max(10, rect.width * 0.08);
      if (Math.hypot(dx, dy) < deadzone) return null;
      if (Math.abs(dx) >= Math.abs(dy)) {
        return dx < 0 ? 'LEFT' : 'RIGHT';
      }
      return dy < 0 ? 'UP' : 'DOWN';
    }

    if (dpadCross) {
      dpadCross.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        RS.Audio.unlock();
        if (engine.mode === 'TAKEOVER_READY' && engine.takeoverCountdown === 0) {
          engine.resumeTakeoverLive();
        }
        dpad.pointerId = ev.pointerId;
        dpadCross.classList.add('active');
        try {
          dpadCross.setPointerCapture(ev.pointerId);
        } catch (_e) {}
        setDpadDirection(computeDpadDirection(ev.clientX, ev.clientY, ev.target));
      });

      dpadCross.addEventListener('pointermove', (ev) => {
        if (dpad.pointerId !== ev.pointerId) return;
        ev.preventDefault();
        // Use geometric vector on slide so thumb-rolling across arms works smoothly even outside arm edges
        setDpadDirection(computeDpadDirection(ev.clientX, ev.clientY, null));
      });

      const endDpad = (ev) => {
        if (dpad.pointerId !== ev.pointerId) return;
        resetDpad();
      };
      dpadCross.addEventListener('pointerup', endDpad);
      dpadCross.addEventListener('pointercancel', endDpad);
      dpadCross.addEventListener('lostpointercapture', endDpad);
    }

    window.addEventListener('blur', () => {
      keysDown.clear();
      holdPointers.LEFT.clear();
      holdPointers.RIGHT.clear();
      holdPointers.GUARD.clear();
      resetDpad();
    });

    document.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.dataset.act;
      const down = (ev) => {
        ev.preventDefault();
        RS.Audio.unlock();
        if (engine.mode === 'TAKEOVER_READY' && engine.takeoverCountdown === 0) {
          engine.resumeTakeoverLive();
        }
        el.classList.add('pressed');
        try {
          el.setPointerCapture(ev.pointerId);
        } catch (_e) {}
        if (holdPointers[act]) {
          holdPointers[act].add(ev.pointerId);
          syncHoldInputs();
        } else {
          engine.queueAction(act);
        }
      };
      const up = (ev) => {
        el.classList.remove('pressed');
        if (holdPointers[act]) {
          holdPointers[act].delete(ev.pointerId);
          syncHoldInputs();
        }
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
    });

    // Chrome Gamepad API polling (Xbox / DualSense standard layout)
    const prevPadButtons = {};
    function pollGamepad() {
      if (!navigator.getGamepads) return;
      const pads = navigator.getGamepads();
      const pad = pads && pads[0];
      if (!pad || (engine.mode !== 'FIGHT' && engine.mode !== 'TAKEOVER_LIVE')) return;

      const axX = pad.axes[0] || 0;
      const axY = pad.axes[1] || 0;
      engine.input.left = axX < -0.35 || (pad.buttons[14] && pad.buttons[14].pressed);
      engine.input.right = axX > 0.35 || (pad.buttons[15] && pad.buttons[15].pressed);
      engine.input.guard = !!(pad.buttons[4]?.pressed || pad.buttons[6]?.pressed);

      const justPressed = (idx) => {
        const now = !!(pad.buttons[idx] && pad.buttons[idx].pressed);
        const was = !!prevPadButtons[idx];
        prevPadButtons[idx] = now;
        return now && !was;
      };

      if (justPressed(0)) engine.queueAction('JAB');
      if (justPressed(2)) engine.queueAction('HOOK');
      if (justPressed(1)) engine.queueAction('HEAVY');
      if (justPressed(3)) engine.queueAction('SWEEP');
      if (justPressed(5) || justPressed(7)) engine.queueAction('EX');
      if (justPressed(12) || (axY < -0.65 && !prevPadButtons.up)) {
        engine.queueAction('SLIP_HOP');
      }
      prevPadButtons.up = axY < -0.65;
      if (justPressed(13) || (axY > 0.65 && !prevPadButtons.down)) {
        engine.queueAction('SLIP_DUCK');
      }
      prevPadButtons.down = axY > 0.65;
    }

    // === 9. LIVE HUD SYNC ===
    function updateHud() {
      if (engine.mode === 'VOID') return;
      const v = engine.viper;
      const c = engine.colossus;

      const vPct = Math.max(0, (v.hp / v.maxHp) * 100);
      const vGhostPct = Math.max(vPct, (v.ghostHp / v.maxHp) * 100);
      vHpFill.style.width = `${vPct.toFixed(2)}%`;
      vHpGhost.style.width = `${vGhostPct.toFixed(2)}%`;
      vHpNum.textContent = `${Math.ceil(v.hp)} / ${v.maxHp}`;

      const cPct = Math.max(0, (c.hp / c.maxHp) * 100);
      const cGhostPct = Math.max(cPct, (c.ghostHp / c.maxHp) * 100);
      cHpFill.style.width = `${cPct.toFixed(2)}%`;
      cHpGhost.style.width = `${cGhostPct.toFixed(2)}%`;
      cHpNum.textContent = `${Math.ceil(c.hp)} / ${c.maxHp}`;

      // Round Pips
      document.getElementById('v-pip-1').className = `round-pip${engine.viperWins >= 1 ? ' won viper' : ''}`;
      document.getElementById('v-pip-2').className = `round-pip${engine.viperWins >= 2 ? ' won viper' : ''}`;
      document.getElementById('c-pip-1').className = `round-pip${engine.colossusWins >= 1 ? ' won colossus' : ''}`;
      document.getElementById('c-pip-2').className = `round-pip${engine.colossusWins >= 2 ? ' won colossus' : ''}`;

      // Guard Stability Meter (brightens above 50% stress; '!' icon ONLY near break <25%)
      if (!v.guardEnabled) {
        vGuardFill.style.width = '0%';
        vGuardFill.className = 'guard-fill';
        vGuardLabel.textContent = 'LOCKED';
        vGuardWarn.classList.remove('active');
      } else {
        const gPct = Math.max(0, (v.guard / Math.max(1, v.maxGuard)) * 100);
        const stress = 100 - gPct;
        vGuardFill.style.width = `${gPct.toFixed(1)}%`;
        vGuardFill.className =
          'guard-fill' + (gPct < 25 ? ' critical' : stress > 50 ? ' stressed' : '');
        vGuardLabel.textContent = `GUARD ${Math.round(gPct)}%`;
        vGuardWarn.classList.toggle('active', gPct < 25);
      }

      // Focus Gauge & Negative Penalty
      vFocusFill.style.width = `${v.focus.toFixed(1)}%`;
      if (v.negativePenaltyFrames > 0) {
        vFocusFill.className = 'focus-fill negative';
        vFocusTag.className = 'status-tag neg';
        vFocusTag.textContent = 'NEGATIVE PENALTY';
      } else if (v.focus >= 50) {
        vFocusFill.className = 'focus-fill ex-ready';
        vFocusTag.className = 'status-tag ex';
        vFocusTag.textContent = `EX READY (${Math.floor(v.focus)})`;
      } else {
        vFocusFill.className = 'focus-fill';
        vFocusTag.className = 'status-tag';
        vFocusTag.textContent = `FOCUS ${Math.floor(v.focus)}`;
      }
      if (touchExBtn) touchExBtn.classList.toggle('ready', v.focus >= 50);

      // Round Badge & Timer
      const sec = Math.ceil(engine.roundTimerFrames / C.FPS);
      timerBox.textContent = String(Math.max(0, sec)).padStart(2, '0');
      if (engine.round >= 3) {
        roundBadge.textContent = 'RD 3 · REDLINE +20%';
        roundBadge.className = 'round-badge redline';
      } else {
        roundBadge.textContent = `ROUND ${engine.round}`;
        roundBadge.className = 'round-badge';
      }

      // Live Expected Points EP(t) Mini-Bar
      const ep = RS.Telemetry.computeExpectedPoints(engine);
      epMiniFill.style.width = `${(ep * 100).toFixed(1)}%`;
      epMiniLabel.textContent = `EP ${(ep * 100).toFixed(0)}%`;

      // Colossus AI Live Strategy Badge
      cStrategyTag.textContent = `AI: ${engine.ai.blackboard.activeStrategy}`;

      // Combo Counter
      if (v.comboHits >= 2 && v.comboDisplayTimer > 0) {
        comboCounter.classList.add('visible');
        comboHitsEl.textContent = `${v.comboHits} HIT${v.comboHits > 1 ? 'S' : ''}`;
        comboMetaEl.textContent = `${Math.round(v.comboDamage)} DMG${v.slipCounterActive ? ' · SLIP COUNTER' : ''}`;
      } else {
        comboCounter.classList.remove('visible');
      }

      // Training Mode Telemetry Panel
      if (engine.trainingMode) {
        const sep = Math.round(Math.abs(c.x - v.x));
        const adv = v.lastFrameAdvantage;
        document.getElementById('tr-sep').textContent = `${sep} cm`;
        document.getElementById('tr-cam').textContent = `${engine.camera.y.toFixed(1)} cm`;
        document.getElementById('tr-adv').textContent = `${adv >= 0 ? '+' : ''}${adv}f`;

        const bb = engine.ai.blackboard;
        const map = [
          ['duck', bb.playerDuckHabitWeight],
          ['hop', bb.playerHopHabitWeight],
          ['block', bb.playerBlockHabitWeight],
          ['jab', bb.playerJabHabitWeight]
        ];
        map.forEach(([key, val]) => {
          const pct = Math.round(val * 100);
          document.getElementById(`mk-${key}-bar`).style.width = `${pct}%`;
          document.getElementById(`mk-${key}-val`).textContent = `${pct}%`;
        });
      }
    }

    // === 10. FIXED 60 HZ SIMULATION ACCUMULATOR & RENDER LOOP ===
    let lastTs = performance.now();
    let accumMs = 0;

    function frameLoop(now) {
      const elapsed = Math.min(50, now - lastTs);
      lastTs = now;
      accumMs += elapsed;

      pollGamepad();

      // Step strictly at 60 Hz (16.6667 ms/frame) for deterministic frame data
      let steps = 0;
      while (accumMs >= C.FRAME_MS && steps < 4) {
        engine.stepFrame();
        accumMs -= C.FRAME_MS;
        steps++;
      }

      renderer.render(engine, elapsed / 1000);
      updateHud();
      requestAnimationFrame(frameLoop);
    }

    window.addEventListener('resize', () => {
      renderer.resize();
      if (analysisModal.classList.contains('visible')) drawEpChart();
    });

    requestAnimationFrame(frameLoop);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})(window);
