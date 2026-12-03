(function (global) {
  'use strict';

  const RS = (global.RivalScript = global.RivalScript || {});

  class RooftopRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.C = RS.Constants;
      this.width = 1280;
      this.height = 720;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      // Customizable colorblind-safe telegraph colors
      this.telegraphColors = Object.assign({}, this.C.CVD_PRESETS.STANDARD);

      // Procedural cached textures & environmental geometry
      this.textures = {};
      this.rainDrops = [];
      this.skyline = [];
      this.crackWeeds = [];
      this.time = 0;

      this._bakeProceduralAssets();
      this._initEnvironmentProps();
      this.resize();
    }

    setTelegraphColors(palette) {
      this.telegraphColors = Object.assign({}, this.telegraphColors, palette);
    }

    resize() {
      const rect = this.canvas.parentElement
        ? this.canvas.parentElement.getBoundingClientRect()
        : { width: window.innerWidth, height: window.innerHeight };
      this.width = Math.max(320, Math.floor(rect.width));
      this.height = Math.max(240, Math.floor(rect.height));
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    // Bake procedural concrete grain, chain-link tile, and bolted steel curb once at boot
    _bakeProceduralAssets() {
      // 1. Cracked Wet Concrete Grain Tile
      const cCanvas = document.createElement('canvas');
      cCanvas.width = 256;
      cCanvas.height = 256;
      const cCtx = cCanvas.getContext('2d');
      cCtx.fillStyle = '#1d232b';
      cCtx.fillRect(0, 0, 256, 256);
      // Aggregate speckle (strict PBR dark concrete range 30-55 sRGB)
      for (let i = 0; i < 2400; i++) {
        const x = Math.random() * 256;
        const y = Math.random() * 256;
        const v = 22 + Math.floor(Math.random() * 28);
        cCtx.fillStyle = `rgba(${v},${v + 4},${v + 9},0.45)`;
        cCtx.fillRect(x, y, 1 + Math.random() * 2, 1 + Math.random() * 2);
      }
      // Subtle hairline cracks
      cCtx.strokeStyle = 'rgba(8,10,14,0.65)';
      cCtx.lineWidth = 1;
      for (let k = 0; k < 5; k++) {
        let cx = Math.random() * 256;
        let cy = Math.random() * 256;
        cCtx.beginPath();
        cCtx.moveTo(cx, cy);
        for (let s = 0; s < 6; s++) {
          cx += (Math.random() - 0.5) * 42;
          cy += (Math.random() - 0.5) * 42;
          cCtx.lineTo(cx, cy);
        }
        cCtx.stroke();
      }
      this.textures.concrete = cCanvas;

      // 2. Masked Chain-Link Fence Diamond Pattern (distance-crisp)
      const fCanvas = document.createElement('canvas');
      fCanvas.width = 24;
      fCanvas.height = 24;
      const fCtx = fCanvas.getContext('2d');
      fCtx.strokeStyle = 'rgba(130, 148, 168, 0.36)';
      fCtx.lineWidth = 1.35;
      fCtx.beginPath();
      fCtx.moveTo(0, 12);
      fCtx.lineTo(12, 0);
      fCtx.lineTo(24, 12);
      fCtx.lineTo(12, 24);
      fCtx.closePath();
      fCtx.stroke();
      this.textures.fence = fCanvas;
    }

    _initEnvironmentProps() {
      // Rain particles across 3 parallax layers
      this.rainDrops = [];
      for (let i = 0; i < 145; i++) {
        const layer = i < 45 ? 0 : i < 110 ? 1 : 2; // 0: bg, 1: combat plane, 2: foreground
        this.rainDrops.push({
          x: Math.random(),
          y: Math.random(),
          len: layer === 2 ? 26 + Math.random() * 18 : layer === 1 ? 15 + Math.random() * 11 : 9 + Math.random() * 6,
          speed: layer === 2 ? 0.045 : layer === 1 ? 0.032 : 0.020,
          alpha: layer === 2 ? 0.36 : layer === 1 ? 0.24 : 0.14,
          layer
        });
      }

      // Deterministic nocturnal industrial skyline
      let seed = 42;
      const sRand = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      this.skyline = [];
      for (let bx = -1350; bx <= 1350; bx += 95) {
        const w = 65 + sRand() * 90;
        const h = 150 + sRand() * 340;
        const windows = [];
        for (let wy = 24; wy < h - 24; wy += 24) {
          for (let wx = 10; wx < w - 12; wx += 18) {
            if (sRand() < 0.24) {
              windows.push({
                x: wx,
                y: wy,
                warm: sRand() < 0.72
              });
            }
          }
        }
        this.skyline.push({
          x: bx,
          w,
          h,
          hasBeacon: h > 360 && sRand() < 0.55,
          windows
        });
      }

      // Sprouting concrete-fissure weed tufts along playable deck (-520..+520)
      this.crackWeeds = [];
      const weedXs = [-495, -455, -310, -225, -165, -45, 72, 148, 215, 325, 452, 505];
      weedXs.forEach((wx, idx) => {
        const blades = [];
        const count = 4 + (idx % 3);
        for (let b = 0; b < count; b++) {
          blades.push({
            dx: (b - count / 2) * 3.8,
            h: 11 + ((idx * 7 + b * 5) % 13),
            lean: ((b - count / 2) * 0.22)
          });
        }
        this.crackWeeds.push({ x: wx, yOff: (idx % 2 === 0 ? -18 : 22), blades });
      });
    }

    // 52.0° Horizontal FOV 2.5D Perspective Projection (calibrated for 16:9 & responsive viewports)
    project(wx, wy, wz, cam) {
      const depth = Math.max(40, wy + cam.y);
      const focal =
        (Math.min(this.width * 0.46, this.height * 0.78) / this.C.CAMERA.TAN_HALF_HFOV) * 0.56;
      const scale = focal / depth;
      const horizonY = this.height * (cam.z < 65 ? 0.54 : 0.59);
      return {
        x: this.width * 0.5 + (wx - cam.x + cam.shakeX) * scale,
        y: horizonY - (wz - cam.z + cam.shakeZ) * scale,
        scale
      };
    }

    render(engine, dtSec) {
      this.time += dtSec * engine.globalTimeDilation;
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      const cam = engine.camera;

      if (engine.mode === 'VOID') {
        this._renderChiaroscuroVoid(engine, cam);
        return;
      }

      const isRedline = engine.round >= 3;
      const beat = RS.Audio.beatPulse || 0;

      // 1. Stormy Overcast Sky & Distant Skyline
      this._renderSkyAndSkyline(ctx, cam, isRedline, beat);

      // 2. Background Rain Streaks (Layer 0)
      this._updateAndRenderRain(ctx, 0, engine.globalTimeDilation, isRedline);

      // 3. Midground Industrial Rooftop Props (Shed, HVAC, Chain-Link Fence, Walls)
      this._renderMidgroundRooftop(ctx, cam, isRedline, beat);

      // 4. Playable Wet Concrete Deck + Real-Time Puddle Mirror Reflections + Ripples + Cracks
      this._renderCombatDeck(ctx, engine, cam, isRedline, beat);

      // 5. Crack Weeds (Wind sway + Radial Boot Bend!)
      this._renderCrackWeeds(ctx, engine, cam);

      // 6. Combat Plane Entities: Afterimages, Fighters, Strike Ribbons, Telegraphs
      this._renderAfterimages(ctx, engine, cam);
      this._renderColossus(ctx, engine, cam, false);
      this._renderViper(ctx, engine, cam, false);
      this._renderStrikeTrails(ctx, engine, cam);
      this._renderDoubleCodedTelegraphs(ctx, engine, cam);

      // 7. Particles & Floating Combat Callouts
      this._renderParticles(ctx, engine, cam);
      this._renderFloatingTexts(ctx, engine, cam);

      // 8. Combat Plane & Foreground Rain + Blurred Foreground Guardrail Lip
      this._updateAndRenderRain(ctx, 1, engine.globalTimeDilation, isRedline);
      this._renderForegroundParallax(ctx, cam);
      this._updateAndRenderRain(ctx, 2, engine.globalTimeDilation, isRedline);

      // 9. Training Mode 2D Virtual AABBs Overlay (Pushbox / Hurtbox / Active Hitbox)
      if (engine.trainingMode) {
        this._renderTrainingBoxes(ctx, engine, cam);
      }

      // 10. Post-Processing: Guided Slip Dilation Tint, Vignette, Impact Flash, Strict Scene Fringe
      this._renderPostProcess(ctx, engine, isRedline, w, h);
    }

    // === CHIAROSCURO VOID FACE-OFF (Pre-Match Live 60 FPS Rig!) ===
    _renderChiaroscuroVoid(engine, cam) {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;

      // Deep noir obsidian gradient
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, '#05070a');
      bg.addColorStop(0.62, '#0b0f15');
      bg.addColorStop(1, '#040507');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Twin Creed-III Chiaroscuro Top-Lit Volumetric Cones (Warm Crimson left / Steel Blue right)
      const vPos = this.project(engine.viper.x, 0, 0, cam);
      const cPos = this.project(engine.colossus.x, 0, 0, cam);

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const gV = ctx.createRadialGradient(vPos.x, h * 0.25, 10, vPos.x, h * 0.55, w * 0.34);
      gV.addColorStop(0, 'rgba(255, 96, 56, 0.22)');
      gV.addColorStop(0.6, 'rgba(255, 72, 42, 0.06)');
      gV.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gV;
      ctx.fillRect(0, 0, w, h);

      const gC = ctx.createRadialGradient(cPos.x, h * 0.22, 12, cPos.x, h * 0.54, w * 0.36);
      gC.addColorStop(0, 'rgba(116, 192, 252, 0.22)');
      gC.addColorStop(0.6, 'rgba(59, 130, 246, 0.06)');
      gC.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = gC;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();

      // Subtle glossy wet void floor line
      const floorY = vPos.y;
      const fGrad = ctx.createLinearGradient(0, floorY, 0, h);
      fGrad.addColorStop(0, '#141a23');
      fGrad.addColorStop(0.18, '#090d12');
      fGrad.addColorStop(1, '#040507');
      ctx.fillStyle = fGrad;
      ctx.fillRect(0, floorY, w, h - floorY);

      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, floorY);
      ctx.lineTo(w, floorY);
      ctx.stroke();

      // Reflections on void wet floor
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, floorY, w, h - floorY);
      ctx.clip();
      ctx.globalAlpha = 0.24;
      this._renderColossus(ctx, engine, cam, true);
      this._renderViper(ctx, engine, cam, true);
      ctx.restore();

      // Live 60 FPS standing fighters in Chiaroscuro Void
      this._renderColossus(ctx, engine, cam, false);
      this._renderViper(ctx, engine, cam, false);

      // Slow misty rain particles catching the twin spotlights
      this._updateAndRenderRain(ctx, 1, 0.4, false);
    }

    _renderSkyAndSkyline(ctx, cam, isRedline, beat) {
      const w = this.width;
      const h = this.height;
      const horizonY = h * 0.59;

      const sky = ctx.createLinearGradient(0, 0, 0, horizonY + 50);
      if (isRedline) {
        sky.addColorStop(0, '#120a0d');
        sky.addColorStop(0.45, '#261419');
        sky.addColorStop(1, '#361d1e');
      } else {
        sky.addColorStop(0, '#090e16');
        sky.addColorStop(0.5, '#131d2a');
        sky.addColorStop(1, '#202d3c');
      }
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h);

      // Volumetric distant floodlights cutting through rain mist
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const fl1 = this.project(-420, 750, 260, cam);
      const fl2 = this.project(460, 750, 290, cam);
      [
        { p: fl1, col: isRedline ? 'rgba(255,95,60,0.12)' : 'rgba(186,216,245,0.11)', ang: 0.45 },
        { p: fl2, col: isRedline ? 'rgba(255,130,70,0.11)' : 'rgba(255,214,153,0.09)', ang: -0.4 }
      ].forEach((beam) => {
        const grad = ctx.createRadialGradient(beam.p.x, beam.p.y, 4, beam.p.x, beam.p.y, 340);
        grad.addColorStop(0, beam.col);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(beam.p.x, beam.p.y);
        ctx.lineTo(beam.p.x + Math.sin(beam.ang - 0.35) * 440, beam.p.y + 390);
        ctx.lineTo(beam.p.x + Math.sin(beam.ang + 0.35) * 440, beam.p.y + 390);
        ctx.closePath();
        ctx.fill();
      });
      ctx.restore();

      // Distant city towers (wy = 950 parallax)
      const blink = Math.sin(this.time * 3.2) > 0.4;
      for (let i = 0; i < this.skyline.length; i++) {
        const b = this.skyline[i];
        const pBL = this.project(b.x, 950, 0, cam);
        const pTR = this.project(b.x + b.w, 950, b.h, cam);
        const bw = pTR.x - pBL.x;
        const bh = pBL.y - pTR.y;
        if (pTR.x < -50 || pBL.x > w + 50) continue;

        ctx.fillStyle = isRedline ? '#140d11' : '#0d141d';
        ctx.fillRect(pBL.x, pTR.y, bw, bh + 40);

        // Lit distant windows
        for (let j = 0; j < b.windows.length; j++) {
          const win = b.windows[j];
          const wx = pBL.x + (win.x / b.w) * bw;
          const wy = pTR.y + (win.y / b.h) * bh;
          ctx.fillStyle = win.warm
            ? (isRedline ? 'rgba(255,140,85,0.28)' : 'rgba(255,198,125,0.24)')
            : 'rgba(150,200,245,0.18)';
          ctx.fillRect(wx, wy, Math.max(2, bw * 0.08), Math.max(2, bh * 0.025));
        }

        if (b.hasBeacon && blink) {
          ctx.fillStyle = '#ef4444';
          ctx.beginPath();
          ctx.arc(pBL.x + bw * 0.5, pTR.y - 4, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Beat-synced rooftop neon signage (driven by Quartz beatPulse!)
      const signP = this.project(-310, 560, 210, cam);
      const signP2 = this.project(340, 540, 225, cam);
      const neonAlpha = 0.45 + beat * 0.45;
      ctx.save();
      ctx.font = `700 ${Math.max(10, Math.round(28 * signP.scale))}px ui-monospace, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.fillStyle = isRedline
        ? `rgba(255, 78, 56, ${neonAlpha})`
        : `rgba(255, 168, 76, ${neonAlpha})`;
      ctx.fillText('DECK // 09', signP.x, signP.y);
      ctx.fillStyle = isRedline
        ? `rgba(255, 60, 172, ${neonAlpha})`
        : `rgba(88, 196, 246, ${neonAlpha})`;
      ctx.fillText('SECTOR IV', signP2.x, signP2.y);
      ctx.restore();
    }

    _renderMidgroundRooftop(ctx, cam, isRedline, beat) {
      // Rusted Corrugated Maintenance Shed (wy = 285, x = -560..-230)
      const sL = this.project(-560, 285, 0, cam);
      const sR = this.project(-230, 285, 195, cam);
      ctx.fillStyle = '#1f1b1a';
      ctx.fillRect(sL.x, sR.y, sR.x - sL.x, sL.y - sR.y);
      // Corrugated vertical ribs & subtle oxide rust tint
      ctx.strokeStyle = 'rgba(92, 54, 42, 0.35)';
      ctx.lineWidth = 2;
      const ribStep = Math.max(5, (sR.x - sL.x) / 24);
      for (let rx = sL.x + 4; rx < sR.x; rx += ribStep) {
        ctx.beginPath();
        ctx.moveTo(rx, sR.y);
        ctx.lineTo(rx, sL.y);
        ctx.stroke();
      }
      // Roof overhang & warm practical wall lamp
      ctx.fillStyle = '#14171c';
      ctx.fillRect(sL.x - 6, sR.y - 6, sR.x - sL.x + 12, 10);
      const lamp = this.project(-275, 280, 155, cam);
      const lg = ctx.createRadialGradient(lamp.x, lamp.y, 2, lamp.x, lamp.y, 52 * lamp.scale + 18);
      lg.addColorStop(0, `rgba(255, 190, 110, ${0.75 + beat * 0.2})`);
      lg.addColorStop(1, 'rgba(255, 140, 60, 0)');
      ctx.fillStyle = lg;
      ctx.beginPath();
      ctx.arc(lamp.x, lamp.y, 52 * lamp.scale + 18, 0, Math.PI * 2);
      ctx.fill();

      // Rooftop HVAC Housing (wy = 270, x = 230..490)
      const hL = this.project(240, 270, 0, cam);
      const hR = this.project(495, 270, 128, cam);
      ctx.fillStyle = '#1c232c';
      ctx.fillRect(hL.x, hR.y, hR.x - hL.x, hL.y - hR.y);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hL.x, hR.y, hR.x - hL.x, hL.y - hR.y);
      // Spinning industrial fan grille
      const fanC = this.project(330, 268, 66, cam);
      const fanR = Math.max(8, 34 * fanC.scale);
      ctx.fillStyle = '#0d1117';
      ctx.beginPath();
      ctx.arc(fanC.x, fanC.y, fanR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#475569';
      for (let b = 0; b < 4; b++) {
        const ang = this.time * 2.2 + (b * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(fanC.x, fanC.y);
        ctx.lineTo(fanC.x + Math.cos(ang) * fanR * 0.85, fanC.y + Math.sin(ang) * fanR * 0.85);
        ctx.stroke();
      }

      // Modular Chain-Link Perimeter Fence (wy = 195, 180 x 120 cm bays)
      const fBL = this.project(-640, 195, 0, cam);
      const fTR = this.project(640, 195, 138, cam);
      ctx.save();
      ctx.fillStyle = ctx.createPattern(this.textures.fence, 'repeat');
      ctx.fillRect(fBL.x, fTR.y, fTR.x - fBL.x, fBL.y - fTR.y);
      // Steel fence posts & top rail
      ctx.strokeStyle = '#3c4755';
      ctx.lineWidth = Math.max(2, 4 * fBL.scale);
      ctx.beginPath();
      ctx.moveTo(fBL.x, fTR.y);
      ctx.lineTo(fTR.x, fTR.y);
      ctx.stroke();
      for (let px = -550; px <= 550; px += 183.33) {
        const pB = this.project(px, 195, 0, cam);
        const pT = this.project(px, 195, 144, cam);
        ctx.beginPath();
        ctx.moveTo(pB.x, pB.y);
        ctx.lineTo(pT.x, pT.y);
        ctx.stroke();
      }
      ctx.restore();

      // Playable Arena Hard Perimeter Wall Markers (±550 cm)
      [-550, 550].forEach((wallX) => {
        const wBot = this.project(wallX, 0, 0, cam);
        const wTop = this.project(wallX, 0, 160, cam);
        const wBack = this.project(wallX, 175, 0, cam);
        const wBackTop = this.project(wallX, 175, 160, cam);
        ctx.fillStyle = '#181e26';
        ctx.beginPath();
        ctx.moveTo(wBot.x, wBot.y);
        ctx.lineTo(wTop.x, wTop.y);
        ctx.lineTo(wBackTop.x, wBackTop.y);
        ctx.lineTo(wBack.x, wBack.y);
        ctx.closePath();
        ctx.fill();
        // Industrial yellow/amber safety hazard stripe
        ctx.strokeStyle = isRedline ? 'rgba(239,68,68,0.65)' : 'rgba(245,158,11,0.55)';
        ctx.lineWidth = Math.max(2, 5 * wBot.scale);
        ctx.beginPath();
        ctx.moveTo(wBot.x, wBot.y);
        ctx.lineTo(wTop.x, wTop.y);
        ctx.stroke();
      });
    }

    _renderCombatDeck(ctx, engine, cam, isRedline, beat) {
      // Concrete slab quad from wy = 195 (back wall) to wy = -135 (foreground curb)
      const bL = this.project(-660, 195, 0, cam);
      const bR = this.project(660, 195, 0, cam);
      const fR = this.project(660, -135, 0, cam);
      const fL = this.project(-660, -135, 0, cam);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(bL.x, bL.y);
      ctx.lineTo(bR.x, bR.y);
      ctx.lineTo(fR.x, fR.y);
      ctx.lineTo(fL.x, fL.y);
      ctx.closePath();
      ctx.clip();

      // Base rain-darkened concrete gradient + procedural grain overlay
      const deckGrad = ctx.createLinearGradient(0, bL.y, 0, fL.y);
      deckGrad.addColorStop(0, '#11161d'); // Contact darkening along back wall
      deckGrad.addColorStop(0.25, '#1b222b');
      deckGrad.addColorStop(0.85, '#151b22');
      deckGrad.addColorStop(1, '#0e1218');
      ctx.fillStyle = deckGrad;
      ctx.fillRect(0, bL.y, this.width, fL.y - bL.y + 80);

      ctx.globalAlpha = 0.34;
      ctx.fillStyle = ctx.createPattern(this.textures.concrete, 'repeat');
      ctx.fillRect(0, bL.y, this.width, fL.y - bL.y + 80);
      ctx.globalAlpha = 1.0;

      // Perspective Concrete Expansion Joints (every 150 cm)
      ctx.strokeStyle = 'rgba(7, 10, 14, 0.72)';
      ctx.lineWidth = 1.5;
      for (let jx = -600; jx <= 600; jx += 150) {
        const p1 = this.project(jx, 195, 0, cam);
        const p2 = this.project(jx, -135, 0, cam);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
      // Center combat plane seam line (subtle)
      const sL = this.project(-620, 0, 0, cam);
      const sR = this.project(620, 0, 0, cam);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      ctx.beginPath();
      ctx.moveTo(sL.x, sL.y);
      ctx.lineTo(sR.x, sR.y);
      ctx.stroke();

      // Drainage grates along back edge
      [-340, 0, 340].forEach((gx) => {
        const g1 = this.project(gx - 38, 130, 0, cam);
        const g2 = this.project(gx + 38, 95, 0, cam);
        ctx.fillStyle = '#090c10';
        ctx.fillRect(g1.x, g1.y, g2.x - g1.x, g2.y - g1.y);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        for (let k = 0; k < 6; k++) {
          const sx = g1.x + ((g2.x - g1.x) * k) / 6;
          ctx.beginPath();
          ctx.moveTo(sx, g1.y);
          ctx.lineTo(sx, g2.y);
          ctx.stroke();
        }
      });

      // === RAIN PUDDLES WITH REAL-TIME MIRROR REFLECTIONS + RIPPLES ===
      const puddles = this.C.ARENA.PUDDLES;
      for (let i = 0; i < puddles.length; i++) {
        const pud = puddles[i];
        const midX = (pud.x1 + pud.x2) * 0.5;
        const halfW = (pud.x2 - pud.x1) * 0.5;
        const pc = this.project(midX, -8, 0, cam);
        const pEdge = this.project(midX + halfW, -8, 0, cam);
        const pFront = this.project(midX, -58, 0, cam);
        const rx = Math.max(20, Math.abs(pEdge.x - pc.x));
        const ry = Math.max(8, Math.abs(pFront.y - pc.y));

        ctx.save();
        ctx.beginPath();
        ctx.ellipse(pc.x, pc.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.clip();

        // Wet mirror sky reflection sheen
        const pGrad = ctx.createLinearGradient(pc.x, pc.y - ry, pc.x, pc.y + ry);
        pGrad.addColorStop(0, isRedline ? 'rgba(62, 26, 30, 0.78)' : 'rgba(26, 40, 56, 0.80)');
        pGrad.addColorStop(0.5, isRedline ? 'rgba(95, 40, 42, 0.55)' : 'rgba(42, 65, 88, 0.56)');
        pGrad.addColorStop(1, 'rgba(12, 18, 25, 0.88)');
        ctx.fillStyle = pGrad;
        ctx.fillRect(pc.x - rx, pc.y - ry, rx * 2, ry * 2);

        // Beat-pulsing neon reflection shimmer inside puddle
        ctx.fillStyle =
          i === 0
            ? `rgba(255, 168, 76, ${0.08 + beat * 0.12})`
            : i === 2
            ? `rgba(88, 196, 246, ${0.08 + beat * 0.12})`
            : `rgba(255, 110, 80, ${0.05 + beat * 0.08})`;
        ctx.fillRect(pc.x - rx * 0.6, pc.y - ry * 0.8, rx * 1.2, ry * 1.6);

        // Real-time flipped mirror reflections of both fighters!
        ctx.globalAlpha = 0.28;
        this._renderColossus(ctx, engine, cam, true);
        this._renderViper(ctx, engine, cam, true);
        ctx.globalAlpha = 1.0;

        // Concentric animated raindrop ripple ellipses
        for (let r = 0; r < engine.puddleRipples.length; r++) {
          const rip = engine.puddleRipples[r];
          if (rip.x < pud.x1 || rip.x > pud.x2) continue;
          const rp = this.project(rip.x, rip.yOffset, 0, cam);
          ctx.strokeStyle = `rgba(186, 224, 255, ${rip.alpha * 0.55})`;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.ellipse(rp.x, rp.y, rip.radius * rp.scale, rip.radius * rp.scale * 0.32, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();

        // Crisp puddle meniscus highlight rim
        ctx.strokeStyle = 'rgba(165, 200, 232, 0.16)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(pc.x, pc.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // === ERODING OVERDRIVE RADIAL IMPACT CRACK DECALS ===
      for (let i = 0; i < engine.impactCracks.length; i++) {
        const cr = engine.impactCracks[i];
        const cp = this.project(cr.x, 0, 0, cam);
        // Erode outer crack radius smoothly from 1.0 -> 0.0 instead of ugly alpha fade!
        const erodeProgress = Math.max(0, (cr.age - cr.maxAge * 0.45) / (cr.maxAge * 0.55));
        const reach = (1 - erodeProgress) * 72 * cp.scale;
        if (reach <= 2) continue;

        ctx.save();
        ctx.translate(cp.x, cp.y);
        // Dark crushed epicenter
        ctx.fillStyle = '#07090d';
        ctx.beginPath();
        ctx.ellipse(0, 0, reach * 0.34, reach * 0.12, 0, 0, Math.PI * 2);
        ctx.fill();

        // Radial jagged fissures with recessed shadow edge
        for (let ray = 0; ray < 9; ray++) {
          const ang = (ray / 9) * Math.PI * 2 + (cr.seed % 10) * 0.1;
          const rLen = reach * (0.65 + ((ray * 17 + cr.seed) % 35) / 100);
          ctx.strokeStyle = '#06080c';
          ctx.lineWidth = Math.max(1.5, 3.2 * cp.scale * (1 - erodeProgress * 0.5));
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(ang + 0.09) * rLen * 0.5, Math.sin(ang + 0.09) * rLen * 0.17);
          ctx.lineTo(Math.cos(ang) * rLen, Math.sin(ang) * rLen * 0.32);
          ctx.stroke();
        }
        ctx.restore();
      }

      // === POM-STYLE RECESSED HEX-BOLTED STEEL CURB TRIM ALONG FRONT LIP ===
      const cL = this.project(-650, -82, 0, cam);
      const cR = this.project(650, -82, 0, cam);
      ctx.fillStyle = '#222933';
      ctx.fillRect(cL.x, cL.y, cR.x - cL.x, Math.max(8, 15 * cL.scale));
      ctx.strokeStyle = '#3b4656';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cL.x, cL.y);
      ctx.lineTo(cR.x, cR.y);
      ctx.stroke();
      // Recessed countersunk hex bolts along steel trim sheet
      for (let bx = -540; bx <= 540; bx += 55) {
        const bp = this.project(bx, -86, 0, cam);
        const br = Math.max(2, 3.8 * bp.scale);
        ctx.fillStyle = '#0d1117';
        ctx.beginPath();
        ctx.arc(bp.x, bp.y + br * 1.1, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.arc(bp.x - 0.5, bp.y + br * 1.1 - 0.5, br * 0.65, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    }

    // Sprouting Concrete-Fissure Weeds with Wind Sway & Radial Boot Bending!
    _renderCrackWeeds(ctx, engine, cam) {
      const vx = engine.viper.x;
      const cx = engine.colossus.x;

      for (let i = 0; i < this.crackWeeds.length; i++) {
        const tuft = this.crackWeeds[i];
        const base = this.project(tuft.x, tuft.yOff, 0, cam);
        const wind = Math.sin(this.time * 2.6 + tuft.x * 0.04) * 3.5;

        // Radial character boot bend when either fighter steps within 52 cm!
        let bend = 0;
        const dV = tuft.x - vx;
        const dC = tuft.x - cx;
        if (Math.abs(dV) < 50 && engine.viper.z < 20) {
          bend += Math.sign(dV || 1) * (1 - Math.abs(dV) / 50) * 16;
        }
        if (Math.abs(dC) < 62) {
          bend += Math.sign(dC || 1) * (1 - Math.abs(dC) / 62) * 20;
        }

        ctx.strokeStyle = '#475c3e';
        ctx.lineWidth = Math.max(1.1, 1.8 * base.scale);
        for (let b = 0; b < tuft.blades.length; b++) {
          const bl = tuft.blades[b];
          const sx = base.x + bl.dx * base.scale;
          const bh = bl.h * base.scale;
          const tipX = sx + (bl.lean * 12 + wind + bend) * base.scale;
          const tipY = base.y - bh * Math.max(0.35, 1 - Math.abs(bend) * 0.03);
          ctx.beginPath();
          ctx.moveTo(sx, base.y);
          ctx.quadraticCurveTo(sx + bend * 0.4 * base.scale, base.y - bh * 0.5, tipX, tipY);
          ctx.stroke();
        }
      }
    }

    _renderAfterimages(ctx, engine, cam) {
      for (let i = 0; i < engine.afterimages.length; i++) {
        const g = engine.afterimages[i];
        ctx.save();
        ctx.globalAlpha = g.alpha;
        const fakeViper = Object.assign({}, engine.viper, {
          x: g.x,
          z: g.z,
          facing: g.facing,
          state: g.state,
          stateFrame: g.stateFrame,
          hitshakeX: 0,
          hitshakeZ: 0
        });
        this._drawViperFigure(ctx, fakeViper, engine, cam, false, g.confirmed ? '#38e8ff' : '#ff5a36');
        ctx.restore();
      }
    }

    // === ARTICULATED 2.5D FIGHTER: THE VIPER (Channel 1 Warm Crimson/Amber Rim Light) ===
    _renderViper(ctx, engine, cam, isReflection) {
      this._drawViperFigure(ctx, engine.viper, engine, cam, isReflection, null);
    }

    _drawViperFigure(ctx, v, engine, cam, isReflection, ghostTint) {
      const f = v.facing;
      const rootX = v.x + (isReflection ? 0 : v.hitshakeX);
      const rootZ = v.z + (isReflection ? 0 : v.hitshakeZ);
      const base = this.project(rootX, 0, 0, cam);
      const sc = base.scale;

      // Ground contact shadow
      if (!isReflection && !ghostTint) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.54)';
        ctx.beginPath();
        ctx.ellipse(base.x, base.y + 2, 34 * sc, 9 * sc, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Compute keyframed anatomical joints in local cm (x along facing, z upward)
      const t = this.time;
      const breathe = Math.sin(t * 5.2) * 2.5;
      let hip = { x: 0, z: 86 + breathe };
      let chest = { x: 6, z: 132 + breathe };
      let head = { x: 10, z: 158 + breathe };
      let lFoot = { x: -24, z: 0 };
      let rFoot = { x: 24, z: 0 };
      let lHand = { x: 26, z: 122 + breathe };
      let rHand = { x: 38, z: 134 + breathe };
      let fistScale = 1.0;

      if (v.state === 'WALK') {
        const stride = Math.sin(v.stateFrame * 0.32);
        lFoot = { x: -16 + stride * 24, z: Math.max(0, -stride * 12) };
        rFoot = { x: 16 - stride * 24, z: Math.max(0, stride * 12) };
        hip.z = 84 + Math.abs(stride) * 4;
        chest.x = 12;
      } else if (v.state === 'GUARD') {
        hip = { x: -6, z: 80 };
        chest = { x: 2, z: 124 };
        head = { x: 4, z: 148 };
        lHand = { x: 24, z: 136 };
        rHand = { x: 28, z: 120 };
      } else if (v.state === 'SLIP_DUCK') {
        // Sifu deep side-weave ducking cleanly under High/Mid swings!
        hip = { x: -14, z: 54 };
        chest = { x: 16, z: 76 };
        head = { x: 26, z: 88 };
        lFoot = { x: -34, z: 0 };
        rFoot = { x: 30, z: 0 };
        lHand = { x: -10, z: 74 };
        rHand = { x: 36, z: 68 };
      } else if (v.state === 'SLIP_HOP') {
        // Crisp elevated crane-hop clearing Low sweeps!
        hip = { x: 4, z: 82 };
        chest = { x: 12, z: 126 };
        head = { x: 16, z: 152 };
        lFoot = { x: -14, z: 22 };
        rFoot = { x: 22, z: 34 };
        lHand = { x: -16, z: 118 };
        rHand = { x: 34, z: 138 };
      } else if (v.state === 'ATTACK' && v.moveId) {
        const m = this.C.VIPER_MOVES[v.moveId];
        const inAct = v.stateFrame >= m.startup && v.stateFrame < m.startup + m.active + 3;
        const p = Math.min(1, v.stateFrame / Math.max(1, m.startup));
        if (v.moveId === 'JAB') {
          chest = { x: inAct ? 22 : 4, z: 130 };
          head = { x: inAct ? 24 : 8, z: 154 };
          rHand = { x: inAct ? 104 : 18 + p * 25, z: 134 };
          lHand = { x: 10, z: 122 };
          fistScale = inAct ? 1.55 : 1.05; // Capcom silhouette exaggeration!
        } else if (v.moveId === 'HOOK') {
          hip = { x: inAct ? 14 : -4, z: 84 };
          chest = { x: inAct ? 28 : -2, z: 128 };
          head = { x: inAct ? 26 : 4, z: 152 };
          rHand = { x: inAct ? 116 : -20, z: 126 };
          lHand = { x: -14, z: 116 };
          fistScale = inAct ? 1.75 : 1.1;
        } else if (v.moveId === 'SWEEP') {
          hip = { x: 8, z: 42 };
          chest = { x: -6, z: 74 };
          head = { x: -8, z: 98 };
          lFoot = { x: -20, z: 0 };
          rFoot = { x: inAct ? 124 : 10, z: inAct ? 16 : 6 };
          lHand = { x: -24, z: 34 };
          rHand = { x: 22, z: 66 };
        } else if (v.moveId === 'HEAVY') {
          hip = { x: inAct ? 20 : -12, z: 82 };
          chest = { x: inAct ? 36 : -10, z: 126 };
          head = { x: inAct ? 34 : -4, z: 150 };
          rHand = { x: inAct ? 128 : -28, z: 132 };
          lHand = { x: inAct ? 58 : -16, z: 112 };
          fistScale = inAct ? 1.9 : 1.15;
        } else if (v.moveId === 'EX') {
          hip = { x: inAct ? 28 : -16, z: 84 };
          chest = { x: inAct ? 46 : -14, z: 128 };
          head = { x: inAct ? 44 : -6, z: 152 };
          rHand = { x: inAct ? 148 : -24, z: 136 };
          lHand = { x: inAct ? 132 : -18, z: 114 };
          fistScale = inAct ? 2.15 : 1.2;
        }
      } else if (v.state === 'HITSTUN' || v.state === 'GUARD_CRACK') {
        hip = { x: -14, z: 80 };
        chest = { x: -28, z: 124 };
        head = { x: -34, z: 150 };
        lHand = { x: -6, z: 144 };
        rHand = { x: 18, z: 108 };
      } else if (v.state === 'KO') {
        hip = { x: -32, z: 16 };
        chest = { x: -66, z: 14 };
        head = { x: -88, z: 16 };
        lFoot = { x: 12, z: 6 };
        rFoot = { x: 28, z: 10 };
        lHand = { x: -45, z: 8 };
        rHand = { x: -75, z: 6 };
      }

      // Project helper (supports flipped Y mirror reflections on wet puddles!)
      const toPt = (j) => {
        const wz = isReflection ? -(rootZ + j.z) * 0.72 : rootZ + j.z;
        return this.project(rootX + j.x * f, 0, wz, cam);
      };

      const pHip = toPt(hip);
      const pChest = toPt(chest);
      const pHead = toPt(head);
      const pLF = toPt(lFoot);
      const pRF = toPt(rFoot);
      const pLH = toPt(lHand);
      const pRH = toPt(rHand);
      const pLK = toPt({ x: (hip.x + lFoot.x) * 0.5 + 8, z: (hip.z + lFoot.z) * 0.5 + 4 });
      const pRK = toPt({ x: (hip.x + rFoot.x) * 0.5 + 10, z: (hip.z + rFoot.z) * 0.5 + 4 });
      const pLE = toPt({ x: (chest.x + lHand.x) * 0.5 - 8, z: (chest.z + lHand.z) * 0.5 - 10 });
      const pRE = toPt({ x: (chest.x + rHand.x) * 0.5 - 6, z: (chest.z + rHand.z) * 0.5 - 10 });

      const bodyDark = ghostTint || '#141922';
      const clothTone = ghostTint || '#1f2836';
      const rimColor = ghostTint || (engine.round >= 3 ? '#ff7a45' : '#ff6b4a'); // Channel 1 Warm Crimson/Amber Rim!
      const wrapColor = ghostTint || '#f1f5f9';

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Flowing 7-segment Verlet Crimson Waist Sash (behind body)
      if (!ghostTint && v.sashNodes && v.sashNodes.length > 1) {
        ctx.beginPath();
        for (let i = 0; i < v.sashNodes.length; i++) {
          const sn = v.sashNodes[i];
          const wz = isReflection ? -sn.z * 0.72 : sn.z;
          const sp = this.project(sn.x, 0, wz, cam);
          if (i === 0) ctx.moveTo(sp.x, sp.y);
          else ctx.lineTo(sp.x, sp.y);
        }
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = Math.max(3, 8 * sc);
        ctx.stroke();
        ctx.strokeStyle = '#ff926b';
        ctx.lineWidth = Math.max(1, 2 * sc);
        ctx.stroke();
      }

      // Rear Leg & Rear Arm
      this._drawLimb(ctx, pHip, pLK, pLF, 12 * sc, 9 * sc, bodyDark, rimColor, false);
      this._drawLimb(ctx, pChest, pLE, pLH, 9.5 * sc, 8.5 * sc, bodyDark, rimColor, false);

      // Front Leg (athletic dark trouser + boot)
      this._drawLimb(ctx, pHip, pRK, pRF, 13 * sc, 9.5 * sc, clothTone, rimColor, true);

      // Sculpted Coiled Torso Vest
      ctx.fillStyle = clothTone;
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = Math.max(1.5, 2.4 * sc);
      ctx.beginPath();
      ctx.moveTo(pHip.x - 10 * sc * f, pHip.y);
      ctx.lineTo(pHip.x + 12 * sc * f, pHip.y);
      ctx.lineTo(pChest.x + 16 * sc * f, pChest.y);
      ctx.lineTo(pChest.x - 14 * sc * f, pChest.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Crimson waist sash belt wrap
      if (!ghostTint) {
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = Math.max(3, 6.5 * sc);
        ctx.beginPath();
        ctx.moveTo(pHip.x - 11 * sc, pHip.y - 2 * sc);
        ctx.lineTo(pHip.x + 11 * sc, pHip.y - 2 * sc);
        ctx.stroke();
      }

      // Head + Angular Martial Hair / Collar Silhouette + Rim Highlight
      ctx.fillStyle = ghostTint || '#242c38';
      ctx.beginPath();
      ctx.arc(pHead.x, pHead.y, 12.5 * sc, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = Math.max(1.5, 2.5 * sc);
      ctx.beginPath();
      ctx.arc(pHead.x, pHead.y, 12.5 * sc, f > 0 ? -Math.PI * 0.75 : -Math.PI * 0.25, f > 0 ? Math.PI * 0.25 : Math.PI * 1.25);
      ctx.stroke();

      // Crimson headband / visor accent
      if (!ghostTint) {
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = Math.max(2, 3.6 * sc);
        ctx.beginPath();
        ctx.moveTo(pHead.x - 10 * sc * f, pHead.y - 3 * sc);
        ctx.lineTo(pHead.x + 11 * sc * f, pHead.y - 3 * sc);
        ctx.stroke();
      }

      // Front Attacking Arm + High-Contrast Wrapped Fists (Capcom Silhouette Exaggeration!)
      this._drawLimb(ctx, pChest, pRE, pRH, 10 * sc, 10.5 * sc * Math.min(1.4, fistScale), clothTone, rimColor, true);

      // High-contrast taped boxing wraps on both hands!
      [pLH, pRH].forEach((handPt, idx) => {
        const r = (idx === 1 ? 8.5 * fistScale : 7.0) * sc;
        ctx.fillStyle = wrapColor;
        ctx.beginPath();
        ctx.arc(handPt.x, handPt.y, r, 0, Math.PI * 2);
        ctx.fill();
        if (!ghostTint) {
          ctx.strokeStyle = v.moveId === 'EX' ? '#ff3cac' : '#ff6b4a';
          ctx.lineWidth = Math.max(1.4, 2.2 * sc);
          ctx.stroke();
        }
      });

      // Active Guard Shield Arc
      if (!isReflection && !ghostTint && v.state === 'GUARD') {
        const stress = 1 - v.guard / Math.max(1, v.maxGuard);
        ctx.strokeStyle = stress > 0.65 ? 'rgba(251, 191, 36, 0.85)' : 'rgba(147, 197, 253, 0.72)';
        ctx.lineWidth = Math.max(2.5, 4.5 * sc);
        ctx.beginPath();
        ctx.arc(pChest.x + 14 * sc * f, pChest.y, 44 * sc, f > 0 ? -0.95 : Math.PI - 0.95, f > 0 ? 0.95 : Math.PI + 0.95);
        ctx.stroke();
      }

      // Dynamic Sweat Specular Sheen (intensifies in Round 2–3!)
      if (!isReflection && !ghostTint && engine.round >= 2) {
        ctx.fillStyle = `rgba(255, 224, 180, ${engine.round === 3 ? 0.42 : 0.24})`;
        ctx.beginPath();
        ctx.arc(pChest.x + 8 * sc * f, pChest.y - 4 * sc, 3.2 * sc, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    // === ARTICULATED 2.5D FIGHTER: THE COLOSSUS (Channel 2 Crisp Steel-Blue Rim Light) ===
    _renderColossus(ctx, engine, cam, isReflection) {
      const c = engine.colossus;
      const f = c.facing;
      const rootX = c.x + (isReflection ? 0 : c.hitshakeX);
      const rootZ = c.z + (isReflection ? 0 : c.hitshakeZ);
      const base = this.project(rootX, 0, 0, cam);
      const sc = base.scale;

      // Ground heavy contact shadow
      if (!isReflection) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.beginPath();
        ctx.ellipse(base.x, base.y + 3, 56 * sc, 13 * sc, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      const t = this.time;
      const breathe = Math.sin(t * 2.8) * 3.0;
      let hip = { x: 0, z: 106 + breathe };
      let chest = { x: 8, z: 174 + breathe };
      let head = { x: 14, z: 212 + breathe };
      let lFoot = { x: -34, z: 0 };
      let rFoot = { x: 34, z: 0 };
      let lHand = { x: 30, z: 145 + breathe };
      let rHand = { x: 48, z: 158 + breathe };
      let gauntletScale = 1.0;
      let overdriveGlow = 0;

      if (c.state === 'WALK') {
        const stride = Math.sin(c.stateFrame * 0.19);
        lFoot = { x: -24 + stride * 26, z: Math.max(0, -stride * 10) };
        rFoot = { x: 24 - stride * 26, z: Math.max(0, stride * 10) };
        chest.z = 172 + Math.abs(stride) * 5;
      } else if (c.state === 'OFF_BALANCE') {
        // Visibly lunges off-axis, arms flung wide open, huge punish window!
        const wobble = Math.sin(c.stateFrame * 0.35) * 6;
        hip = { x: 18, z: 96 };
        chest = { x: 46 + wobble, z: 148 };
        head = { x: 58 + wobble, z: 178 };
        lFoot = { x: -38, z: 0 };
        rFoot = { x: 42, z: 0 };
        lHand = { x: -22, z: 168 };
        rHand = { x: 86, z: 102 };
      } else if (c.state === 'HITSTUN') {
        hip = { x: -12, z: 104 };
        chest = { x: -26, z: 170 };
        head = { x: -30, z: 208 };
        lHand = { x: 10, z: 184 };
        rHand = { x: 22, z: 146 };
      } else if (c.state === 'KO') {
        hip = { x: -42, z: 24 };
        chest = { x: -94, z: 22 };
        head = { x: -128, z: 24 };
        lFoot = { x: 18, z: 10 };
        rFoot = { x: 36, z: 12 };
        lHand = { x: -75, z: 16 };
        rHand = { x: -115, z: 14 };
      } else if (c.state === 'ATTACK' && c.moveId) {
        const m = this.C.COLOSSUS_MOVES[c.moveId];
        const windP = Math.min(1, c.stateFrame / Math.max(1, m.startup));
        const inAct = c.stateFrame >= m.startup && c.stateFrame < m.startup + m.active + 5;
        const inRec = c.stateFrame >= m.startup + m.active + 5;

        if (c.moveId === 'BACKHAND') {
          // Wide horizontal torso coil -> sweeping mid backhand
          if (!inAct && !inRec) {
            chest = { x: -18 * windP, z: 170 };
            rHand = { x: -46 * windP, z: 142 };
            lHand = { x: 24, z: 152 };
          } else if (inAct) {
            chest = { x: 32, z: 166 };
            rHand = { x: 176, z: 132 };
            lHand = { x: -24, z: 144 };
            gauntletScale = 1.45;
          } else {
            chest = { x: 22, z: 166 };
            rHand = { x: 125, z: 126 };
          }
        } else if (c.moveId === 'HAYMAKER') {
          // Colossal HIGH overhead shoulder windup -> roaring high hook
          if (!inAct && !inRec) {
            hip = { x: -14 * windP, z: 104 };
            chest = { x: -26 * windP, z: 178 + windP * 10 };
            rHand = { x: -62 * windP, z: 196 + windP * 32 };
            lHand = { x: 42, z: 168 };
            gauntletScale = 1.15 + windP * 0.2;
          } else if (inAct) {
            chest = { x: 42, z: 168 };
            head = { x: 46, z: 204 };
            rHand = { x: 192, z: 166 };
            lHand = { x: -28, z: 148 };
            gauntletScale = 1.65;
          } else {
            chest = { x: 30, z: 162 };
            rHand = { x: 140, z: 148 };
          }
        } else if (c.moveId === 'SWEEP') {
          // Drops deep into wide low sweep scraping concrete!
          if (!inAct && !inRec) {
            hip = { x: -12, z: 74 };
            chest = { x: -8, z: 126 };
            head = { x: 4, z: 162 };
            rHand = { x: -58 * windP, z: 32 };
            lHand = { x: 26, z: 98 };
          } else if (inAct) {
            hip = { x: 18, z: 70 };
            chest = { x: 38, z: 118 };
            head = { x: 44, z: 152 };
            rHand = { x: 196, z: 28 };
            lHand = { x: -24, z: 110 };
            gauntletScale = 1.55;
          } else {
            hip = { x: 12, z: 80 };
            chest = { x: 24, z: 132 };
            rHand = { x: 138, z: 38 };
          }
        } else if (c.moveId === 'OVERDRIVE') {
          // Double-fisted skyward raise with blazing magma-magenta reactor vents -> concrete slam!
          overdriveGlow = !inRec ? 0.5 + windP * 0.5 : 0.2;
          if (!inAct && !inRec) {
            hip = { x: -10, z: 110 };
            chest = { x: -14 * windP, z: 186 + windP * 14 };
            head = { x: -6 * windP, z: 222 + windP * 10 };
            lHand = { x: -18 * windP, z: 245 + windP * 44 };
            rHand = { x: 18 * windP, z: 252 + windP * 46 };
            gauntletScale = 1.35 + windP * 0.35;
          } else if (inAct) {
            hip = { x: 28, z: 72 };
            chest = { x: 56, z: 112 };
            head = { x: 64, z: 144 };
            lHand = { x: 168, z: 18 };
            rHand = { x: 188, z: 14 };
            gauntletScale = 1.75;
          } else {
            hip = { x: 22, z: 78 };
            chest = { x: 46, z: 120 };
            lHand = { x: 148, z: 22 };
            rHand = { x: 162, z: 20 };
          }
        } else if (c.moveId === 'FEINT_LOW') {
          // 16f FAKE HIGH Haymaker pose -> SNAPS down into 24f LOW Sweep on Frame 16!
          if (c.stateFrame < m.feintSwitchFrame) {
            const fp = c.stateFrame / m.feintSwitchFrame;
            chest = { x: -24 * fp, z: 182 + fp * 10 };
            rHand = { x: -56 * fp, z: 205 + fp * 25 };
            lHand = { x: 40, z: 170 };
          } else if (!inAct && !inRec) {
            const lp = (c.stateFrame - m.feintSwitchFrame) / (m.startup - m.feintSwitchFrame);
            hip = { x: -10, z: 72 };
            chest = { x: -6, z: 122 };
            head = { x: 6, z: 158 };
            rHand = { x: -56 * lp, z: 28 };
            lHand = { x: 22, z: 96 };
          } else if (inAct) {
            hip = { x: 18, z: 68 };
            chest = { x: 40, z: 116 };
            rHand = { x: 198, z: 26 };
            lHand = { x: -26, z: 108 };
            gauntletScale = 1.55;
          } else {
            hip = { x: 12, z: 80 };
            chest = { x: 24, z: 132 };
            rHand = { x: 138, z: 38 };
          }
        }
      }

      const toPt = (j) => {
        const wz = isReflection ? -(rootZ + j.z) * 0.72 : rootZ + j.z;
        return this.project(rootX + j.x * f, 0, wz, cam);
      };

      const pHip = toPt(hip);
      const pChest = toPt(chest);
      const pHead = toPt(head);
      const pLF = toPt(lFoot);
      const pRF = toPt(rFoot);
      const pLH = toPt(lHand);
      const pRH = toPt(rHand);
      const pLK = toPt({ x: (hip.x + lFoot.x) * 0.5 + 10, z: (hip.z + lFoot.z) * 0.5 + 4 });
      const pRK = toPt({ x: (hip.x + rFoot.x) * 0.5 + 12, z: (hip.z + rFoot.z) * 0.5 + 4 });
      const pLE = toPt({ x: (chest.x + lHand.x) * 0.5 - 12, z: (chest.z + lHand.z) * 0.5 - 10 });
      const pRE = toPt({ x: (chest.x + rHand.x) * 0.5 - 10, z: (chest.z + rHand.z) * 0.5 - 12 });

      const armorDark = '#151b24';
      const armorMid = '#222c3a';
      const rimColor = c.armorFlashFrames > 0 ? '#ffffff' : '#74c0fc'; // Channel 2 Cool Steel-Blue Rim!

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Rear Leg & Rear Arm
      this._drawLimb(ctx, pHip, pLK, pLF, 22 * sc, 18 * sc, armorDark, rimColor, false);
      this._drawLimb(ctx, pChest, pLE, pLH, 18 * sc, 21 * sc, armorDark, rimColor, false);

      // Front Leg & Heavy Armored Boot
      this._drawLimb(ctx, pHip, pRK, pRF, 24 * sc, 20 * sc, armorMid, rimColor, true);

      // Massive Top-Heavy Trapezoidal Armored Cuirass (1.57x EHP dominance reads instantly!)
      ctx.fillStyle = armorMid;
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = Math.max(1.8, 3.0 * sc);
      ctx.beginPath();
      ctx.moveTo(pHip.x - 24 * sc * f, pHip.y);
      ctx.lineTo(pHip.x + 24 * sc * f, pHip.y);
      ctx.lineTo(pChest.x + 38 * sc * f, pChest.y - 6 * sc);
      ctx.lineTo(pChest.x - 36 * sc * f, pChest.y - 6 * sc);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Chest reactor / armor seam lines
      ctx.strokeStyle = overdriveGlow > 0 ? `rgba(255, 60, 172, ${0.7 + overdriveGlow * 0.3})` : 'rgba(116, 192, 252, 0.35)';
      ctx.lineWidth = Math.max(1.5, 2.8 * sc);
      ctx.beginPath();
      ctx.moveTo(pChest.x - 16 * sc, pChest.y + 8 * sc);
      ctx.lineTo(pChest.x + 16 * sc, pChest.y + 8 * sc);
      ctx.moveTo(pChest.x, pChest.y + 8 * sc);
      ctx.lineTo(pHip.x, pHip.y - 8 * sc);
      ctx.stroke();

      // Oversized Riveted Shoulder Pauldron
      ctx.fillStyle = '#2a3647';
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = Math.max(1.6, 2.6 * sc);
      ctx.beginPath();
      ctx.ellipse(pChest.x - 12 * sc * f, pChest.y - 8 * sc, 24 * sc, 16 * sc, -0.2 * f, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Armored Juggernaut Helmet Head
      ctx.fillStyle = '#1b2430';
      ctx.beginPath();
      ctx.arc(pHead.x, pHead.y, 16.5 * sc, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = Math.max(1.6, 2.6 * sc);
      ctx.stroke();
      // Visor slit
      ctx.fillStyle = overdriveGlow > 0 ? '#ff3cac' : c.state === 'OFF_BALANCE' ? '#fbbf24' : '#74c0fc';
      ctx.fillRect(pHead.x + (f > 0 ? 3 : -13) * sc, pHead.y - 3 * sc, 10 * sc, 3.5 * sc);

      // Front Arm + Massive Industrial Hydraulic Piston Gauntlets!
      this._drawLimb(ctx, pChest, pRE, pRH, 20 * sc, 24 * sc * Math.min(1.3, gauntletScale), armorMid, rimColor, true);

      [pLH, pRH].forEach((gp, idx) => {
        const r = (idx === 1 ? 18.5 * gauntletScale : 15.5) * sc;
        ctx.fillStyle = overdriveGlow > 0 ? '#3b152c' : '#2a3647';
        ctx.strokeStyle = overdriveGlow > 0 ? '#ff3cac' : rimColor;
        ctx.lineWidth = Math.max(2, 3.2 * sc);
        ctx.beginPath();
        ctx.arc(gp.x, gp.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Heated piston vent core inside gauntlet
        ctx.fillStyle = overdriveGlow > 0 ? '#ffffff' : 'rgba(116, 192, 252, 0.55)';
        ctx.beginPath();
        ctx.arc(gp.x, gp.y, r * 0.34, 0, Math.PI * 2);
        ctx.fill();
      });

      // Hyper-Armor Hex Shimmer Aura when absorbing jabs or winding up armored swing
      if (!isReflection && c.armorFlashFrames > 0) {
        ctx.strokeStyle = `rgba(255, 255, 255, ${c.armorFlashFrames / 10})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(pChest.x, pChest.y + 10 * sc, 66 * sc, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Off-Balance Stagger Vulnerability Ring (shows exact punish window ticking down!)
      if (!isReflection && c.offBalanceFrames > 0) {
        const ringP = this.project(c.x, 0, 232, cam);
        const frac = Math.min(1, c.offBalanceFrames / 66);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(ringP.x, ringP.y, 18 * sc, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();
        ctx.font = `800 ${Math.max(10, Math.round(11 * sc + 3))}px ui-monospace, Menlo, monospace`;
        ctx.fillStyle = '#ffd166';
        ctx.textAlign = 'center';
        ctx.fillText(`STAGGER ${c.offBalanceFrames}f`, ringP.x, ringP.y - 24 * sc);
      }

      ctx.restore();
    }

    _drawLimb(ctx, p0, p1, p2, w1, w2, fill, rim, drawRim) {
      ctx.strokeStyle = fill;
      ctx.lineWidth = Math.max(2, w1);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();

      ctx.lineWidth = Math.max(2, w2);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      if (drawRim) {
        ctx.strokeStyle = rim;
        ctx.lineWidth = Math.max(1, w2 * 0.18);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
      }
    }

    // Skinned-style Fluid Strike Arcs (Street Fighter V inspired!)
    _renderStrikeTrails(ctx, engine, cam) {
      for (let i = 0; i < engine.strikeTrails.length; i++) {
        const tr = engine.strikeTrails[i];
        const alpha = tr.life / tr.maxLife;
        const p = this.project(tr.x, 0, tr.z, cam);
        const rad = (tr.moveId === 'EX' ? 76 : tr.moveId === 'HEAVY' ? 56 : 40) * p.scale;

        ctx.save();
        ctx.globalAlpha = alpha * 0.85;
        ctx.strokeStyle = tr.color;
        ctx.lineWidth = (tr.moveId === 'EX' ? 14 : 8) * p.scale * alpha;
        ctx.lineCap = 'round';
        ctx.beginPath();
        if (tr.facing > 0) {
          ctx.arc(p.x - 24 * p.scale, p.y, rad, -0.85, 0.75);
        } else {
          ctx.arc(p.x + 24 * p.scale, p.y, rad, Math.PI - 0.75, Math.PI + 0.85);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // === DOUBLE-CODED COLORBLIND-SAFE ATTACK TELEGRAPHS (Shape + Trajectory + Luminance + Label!) ===
    _renderDoubleCodedTelegraphs(ctx, engine, cam) {
      const c = engine.colossus;
      if (c.state !== 'ATTACK' || !c.moveId) return;
      const m = this.C.COLOSSUS_MOVES[c.moveId];
      if (c.stateFrame < m.telegraphFrame || c.stateFrame >= m.startup + m.active) return;

      // Determine displayed telegraph height (Round 2 Feint shows fake HIGH for f4..f15, then snaps LOW at f16!)
      const isFakePhase = m.feintSwitchFrame && c.stateFrame < m.feintSwitchFrame;
      const displayHeight = isFakePhase ? m.fakeHeight : m.height;
      const color = this.telegraphColors[displayHeight] || '#ffd166';
      const progress = Math.min(1, c.stateFrame / m.startup);
      const urgency = progress > 0.78 ? 1.0 : 0.75 + progress * 0.25;

      ctx.save();
      ctx.globalAlpha = urgency;

      if (displayHeight === 'HIGH') {
        // Overhead DIAMOND CRESCENT FLARE + Downward Duck Chevron
        const tp = this.project(c.x + c.facing * 52, 0, 226, cam);
        const r = (24 + progress * 14) * tp.scale;
        ctx.translate(tp.x, tp.y);

        // Glow halo
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 1.9);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.9, 0, Math.PI * 2);
        ctx.fill();

        // Crisp 4-point Diamond Flare
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.55, 0);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.55, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Overhead Crescent Arc
        ctx.strokeStyle = color;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.25, -Math.PI * 0.85, -Math.PI * 0.15);
        ctx.stroke();

        this._drawTelegraphTag(ctx, 0, -r - 12, 'HIGH · DUCK (S)', color);
      } else if (displayHeight === 'MID') {
        // Chest-level HORIZONTAL TWIN BRACKETS
        const tp = this.project(c.x + c.facing * 68, 0, 140, cam);
        const r = (24 + progress * 12) * tp.scale;
        ctx.translate(tp.x, tp.y);

        ctx.strokeStyle = color;
        ctx.lineWidth = 4;
        // Left & Right brackets closing inward as impact nears
        const spread = r * (1.45 - progress * 0.65);
        [-1, 1].forEach((side) => {
          ctx.beginPath();
          ctx.moveTo(side * (spread + 8), -r * 0.7);
          ctx.lineTo(side * spread, -r * 0.7);
          ctx.lineTo(side * spread, r * 0.7);
          ctx.lineTo(side * (spread + 8), r * 0.7);
          ctx.stroke();
        });
        // Bright center horizontal flash bar
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-spread * 0.65, -2.5, spread * 1.3, 5);

        this._drawTelegraphTag(ctx, 0, -r - 14, 'MID · WEAVE (S)', color);
      } else if (displayHeight === 'LOW') {
        // Ground-level PERSPECTIVE CHEVRON RING + Upward Hop Cue
        const tp = this.project(c.x + c.facing * 95, 0, 12, cam);
        const rx = (56 + progress * 34) * tp.scale;
        const ry = rx * 0.30;
        ctx.translate(tp.x, tp.y);

        ctx.strokeStyle = color;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Inner bright white sweep ring
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * progress, ry * progress, 0, 0, Math.PI * 2);
        ctx.stroke();

        // Twin upward hop chevrons
        ctx.strokeStyle = color;
        ctx.lineWidth = 3.5;
        [-14, -26].forEach((cy) => {
          ctx.beginPath();
          ctx.moveTo(-14, cy + 8);
          ctx.lineTo(0, cy);
          ctx.lineTo(14, cy + 8);
          ctx.stroke();
        });

        this._drawTelegraphTag(ctx, 0, -40, m.feintSwitchFrame ? 'FEINT → LOW · HOP (W)!' : 'LOW · HOP (W)', color);
      } else if (displayHeight === 'UNBLOCKABLE') {
        // Expanding JAGGED FRACTURE RETICLE with white-hot core!
        const tp = this.project(c.x + c.facing * 54, 0, 195, cam);
        const r = (30 + progress * 22) * tp.scale;
        ctx.translate(tp.x, tp.y);

        // White-hot core + magenta aura
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 1.8);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.3, color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.8, 0, Math.PI * 2);
        ctx.fill();

        // Jagged 8-spike fracture star
        ctx.strokeStyle = color;
        ctx.fillStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
          const ang = (i * Math.PI) / 8 + this.time * 3.5;
          const rad = i % 2 === 0 ? r * 1.2 : r * 0.45;
          const px = Math.cos(ang) * rad;
          const py = Math.sin(ang) * rad;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        this._drawTelegraphTag(ctx, 0, -r * 1.3 - 10, 'UNBLOCKABLE · EVADE (W/S)!', color);
      }

      ctx.restore();
    }

    _drawTelegraphTag(ctx, x, y, text, color) {
      ctx.font = '800 12px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      const tw = ctx.measureText(text).width + 14;
      ctx.fillStyle = 'rgba(7, 10, 15, 0.86)';
      ctx.fillRect(x - tw * 0.5, y - 13, tw, 18);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(x - tw * 0.5, y - 13, tw, 18);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(text, x, y);
    }

    _renderParticles(ctx, engine, cam) {
      for (let i = 0; i < engine.particles.length; i++) {
        const p = engine.particles[i];
        const pt = this.project(p.x, 0, p.z, cam);
        const alpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = alpha;
        ctx.fillRect(pt.x - p.size * 0.5, pt.y - p.size * 0.5, p.size, p.size);
      }
      ctx.globalAlpha = 1.0;
    }

    _renderFloatingTexts(ctx, engine, cam) {
      ctx.save();
      ctx.textAlign = 'center';
      for (let i = 0; i < engine.floatingTexts.length; i++) {
        const ft = engine.floatingTexts[i];
        const pt = this.project(ft.x, 0, ft.z, cam);
        const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.8);
        ctx.globalAlpha = alpha;
        const size = Math.round(15 * ft.scale);
        ctx.font = `900 ${size}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = 'rgba(0,0,0,0.8)';
        ctx.fillText(ft.text, pt.x + 1.5, pt.y + 1.5);
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, pt.x, pt.y);
      }
      ctx.restore();
    }

    _updateAndRenderRain(ctx, targetLayer, timeDilation, isRedline) {
      const w = this.width;
      const h = this.height;
      const slant = 0.14;

      ctx.save();
      ctx.strokeStyle = isRedline ? '#ffd0c7' : '#cbdcf0';
      ctx.lineWidth = targetLayer === 2 ? 1.5 : 1.0;
      ctx.beginPath();

      for (let i = 0; i < this.rainDrops.length; i++) {
        const d = this.rainDrops[i];
        if (d.layer !== targetLayer) continue;

        d.y += d.speed * timeDilation * (isRedline ? 1.25 : 1.0);
        d.x -= d.speed * slant * timeDilation;
        if (d.y > 1.05) {
          d.y = -0.05;
          d.x = Math.random() * 1.15;
        }
        if (d.x < -0.05) d.x += 1.1;

        const sx = d.x * w;
        const sy = d.y * h;
        ctx.globalAlpha = d.alpha * (timeDilation < 0.5 ? 1.45 : 1.0);
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - d.len * slant, sy + d.len);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Foreground out-of-focus curb & guardrail framing (wy < -120 cm)
    _renderForegroundParallax(ctx, cam) {
      const h = this.height;
      const w = this.width;
      const pL = this.project(-700, -145, 0, cam);
      const pR = this.project(700, -145, 0, cam);
      const railY = Math.min(h - 14, pL.y + 26);

      ctx.save();
      ctx.fillStyle = 'rgba(5, 7, 11, 0.82)';
      ctx.fillRect(0, railY, w, h - railY);
      // Silhouetted blurred steel rail bars at extreme left/right corners
      ctx.strokeStyle = 'rgba(18, 24, 34, 0.85)';
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.moveTo(pL.x, railY - 12);
      ctx.lineTo(pR.x, railY - 12);
      ctx.stroke();
      ctx.restore();
    }

    // Interactive Training Mode Overlay: 2D Virtual AABBs (Pushbox / Hurtbox / Active Hitbox)
    _renderTrainingBoxes(ctx, engine, cam) {
      const boxes = engine.getBoxes();
      const drawBox = (b, fill, stroke, label, dashed = false) => {
        if (!b) return;
        const pBL = this.project(b.minX, 0, b.minZ, cam);
        const pTR = this.project(b.maxX, 0, b.maxZ, cam);
        const x = Math.min(pBL.x, pTR.x);
        const y = Math.min(pBL.y, pTR.y);
        const bw = Math.abs(pTR.x - pBL.x);
        const bh = Math.abs(pTR.y - pBL.y);

        ctx.save();
        if (dashed) ctx.setLineDash([5, 4]);
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2;
        ctx.fillRect(x, y, bw, bh);
        ctx.strokeRect(x, y, bw, bh);
        if (label) {
          ctx.font = '700 11px ui-monospace, Menlo, monospace';
          ctx.fillStyle = stroke;
          ctx.fillText(label, x + 4, y + 13);
        }
        ctx.restore();
      };

      drawBox(boxes.vPush, 'rgba(251, 191, 36, 0.08)', '#fbbf24', 'PUSH', true);
      drawBox(boxes.cPush, 'rgba(251, 191, 36, 0.08)', '#fbbf24', 'PUSH', true);
      drawBox(boxes.vHurt, 'rgba(34, 211, 238, 0.14)', '#22d3ee', 'HURT');
      drawBox(boxes.cHurt, 'rgba(52, 211, 153, 0.14)', '#34d399', 'HURT');
      drawBox(boxes.vHit, 'rgba(239, 68, 68, 0.30)', '#ef4444', 'ACTIVE HIT');
      drawBox(boxes.cHit, 'rgba(255, 60, 172, 0.30)', '#ff3cac', 'ACTIVE HIT');
    }

    _renderPostProcess(ctx, engine, isRedline, w, h) {
      // Compensated Slow-Motion peripheral cinema tint
      if (engine.globalTimeDilation < 0.85) {
        const strength = (1 - engine.globalTimeDilation) * 0.28;
        const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.2, w * 0.5, h * 0.5, w * 0.65);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(1, `rgba(18, 92, 130, ${strength})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }

      // Subtle ACES-inspired cinema vignette
      const vig = ctx.createRadialGradient(w * 0.5, h * 0.48, w * 0.28, w * 0.5, h * 0.5, w * 0.72);
      vig.addColorStop(0, 'rgba(0,0,0,0)');
      vig.addColorStop(1, isRedline ? 'rgba(24, 4, 8, 0.48)' : 'rgba(4, 7, 12, 0.42)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      // Impact Flash
      if (engine.screenFlash > 0.01) {
        ctx.save();
        ctx.globalAlpha = engine.screenFlash * 0.35;
        ctx.fillStyle = engine.screenFlashColor;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }

      // Chromatic Aberration (Scene Fringe): STRICTLY 0 in neutral; pulses on Guard Crack / Overdrive!
      if (engine.sceneFringe > 0.04) {
        const shift = Math.round(engine.sceneFringe * 9);
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = engine.sceneFringe * 0.24;
        ctx.fillStyle = '#ff0044';
        ctx.fillRect(-shift, 0, w, 10);
        ctx.fillRect(0, 0, shift * 1.4, h);
        ctx.fillStyle = '#00e5ff';
        ctx.fillRect(w - shift * 1.4, 0, shift * 1.4, h);
        ctx.fillRect(shift, h - 10, w, 10);
        ctx.restore();
      }
    }
  }

  RS.RooftopRenderer = RooftopRenderer;
})(window);
