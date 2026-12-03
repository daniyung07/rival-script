(function (global) {
  'use strict';

  const RS = (global.RivalScript = global.RivalScript || {});

  // Smooth angle/value interpolation helper
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  class RooftopRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.overlay = document.getElementById('overlay-canvas');
      this.octx = this.overlay ? this.overlay.getContext('2d') : null;
      this.C = RS.Constants;
      this.width = 1280;
      this.height = 720;
      this.dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      this.telegraphColors = Object.assign({}, this.C.CVD_PRESETS.STANDARD);
      this.time = 0;

      // Smooth 3D camera cinematography state
      this.camCur = { x: 0, y: 1.55, z: 4.9, lx: 0, ly: 1.1, lz: 0, roll: 0, orbitYaw: 0 };

      this._initThree();
      this._bakeTextures();
      this._buildLighting();
      this._buildVoidStage();
      this._buildRooftopArena();
      this.viperRig = this._buildViperRig();
      this.colossusRig = this._buildColossusRig();
      this.scene.add(this.viperRig.root);
      this.scene.add(this.colossusRig.root);
      this._buildDynamicVFXPools();
      this.resize();
    }

    setTelegraphColors(palette) {
      this.telegraphColors = Object.assign({}, this.telegraphColors, palette);
    }

    _initThree() {
      const T = global.THREE;
      this.renderer = new T.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false
      });
      this.renderer.setPixelRatio(Math.min(this.dpr, 1.5));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = T.PCFSoftShadowMap;
      this.renderer.toneMapping = T.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.32;

      this.scene = new T.Scene();
      this.scene.background = new T.Color(0x070b12);
      this.scene.fog = new T.FogExp2(0x0b121c, 0.036);

      this.camera = new T.PerspectiveCamera(34, 16 / 9, 0.2, 75);
      this.camera.position.set(0, 1.55, 5.4);
      this._tmpVec = new T.Vector3();

      // Bake procedural Night-Rooftop + Dual-Neon PBR Reflection Map so metallic armor & wet puddles gleam!
      this._bakeEnvMap();
    }

    _bakeEnvMap() {
      const T = global.THREE;
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 256;
      const g = c.getContext('2d');

      // Base moody blue-slate night sky -> dark wet street bounce
      const sky = g.createLinearGradient(0, 0, 0, 256);
      sky.addColorStop(0.0, '#1e3556');
      sky.addColorStop(0.32, '#2d4b73');
      sky.addColorStop(0.49, '#39577d');
      sky.addColorStop(0.54, '#152030');
      sky.addColorStop(1.0, '#090e16');
      g.fillStyle = sky;
      g.fillRect(0, 0, 512, 256);

      // Left warm crimson/amber rooftop floodlight + neon reflection lobe
      const warmL = g.createRadialGradient(115, 110, 8, 115, 110, 120);
      warmL.addColorStop(0, 'rgba(255, 175, 105, 0.95)');
      warmL.addColorStop(0.45, 'rgba(235, 78, 56, 0.45)');
      warmL.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = warmL;
      g.fillRect(0, 0, 512, 256);

      // Right cool electric-cyan/steel reflection lobe
      const coolR = g.createRadialGradient(395, 102, 8, 395, 102, 130);
      coolR.addColorStop(0, 'rgba(175, 228, 255, 0.98)');
      coolR.addColorStop(0.45, 'rgba(64, 152, 255, 0.48)');
      coolR.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = coolR;
      g.fillRect(0, 0, 512, 256);

      // Overhead crisp stadium floodlight strip for sharp metallic armor specular edges
      const topStrip = g.createLinearGradient(0, 18, 0, 68);
      topStrip.addColorStop(0, 'rgba(215, 236, 255, 0.85)');
      topStrip.addColorStop(1, 'rgba(215, 236, 255, 0)');
      g.fillStyle = topStrip;
      g.fillRect(70, 18, 372, 50);

      const eqTex = new T.CanvasTexture(c);
      eqTex.mapping = T.EquirectangularReflectionMapping;
      eqTex.colorSpace = T.SRGBColorSpace;
      try {
        const pmrem = new T.PMREMGenerator(this.renderer);
        pmrem.compileEquirectangularShader();
        const envRT = pmrem.fromEquirectangular(eqTex);
        this.scene.environment = envRT.texture;
        eqTex.dispose();
        pmrem.dispose();
      } catch (_e) {
        this.scene.environment = eqTex;
      }
    }

    resize() {
      const rect = this.canvas.parentElement
        ? this.canvas.parentElement.getBoundingClientRect()
        : { width: window.innerWidth, height: window.innerHeight };
      this.width = Math.max(320, Math.floor(rect.width));
      this.height = Math.max(240, Math.floor(rect.height));
      this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);

      this.renderer.setPixelRatio(this.dpr);
      this.renderer.setSize(this.width, this.height, false);

      // Compute vertical FOV cleanly for widescreen desktop, phone landscape, AND tall portrait!
      const aspect = this.width / this.height;
      const tanHalfH = this.C.CAMERA.TAN_HALF_HFOV;
      let vFov = (2 * Math.atan(tanHalfH / Math.max(0.78, aspect)) * 180) / Math.PI;
      vFov = Math.max(30, Math.min(54, vFov));
      this.camera.fov = vFov;
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();

      if (this.overlay && this.octx) {
        this.overlay.width = Math.floor(this.width * this.dpr);
        this.overlay.height = Math.floor(this.height * this.dpr);
        this.octx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      }
    }

    // === PROCEDURAL PBR TEXTURES (Zero external assets, 100% offline!) ===
    _bakeTextures() {
      const T = global.THREE;
      this.tex = {};

      // 1. Wet Cracked Concrete Albedo + Bump with Industrial Expansion Seams
      const cC = document.createElement('canvas');
      cC.width = 512;
      cC.height = 512;
      const ctx = cC.getContext('2d');
      ctx.fillStyle = '#2b3544';
      ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 6500; i++) {
        const x = Math.random() * 512;
        const y = Math.random() * 512;
        const v = 30 + Math.floor(Math.random() * 38);
        ctx.fillStyle = `rgba(${v},${v + 7},${v + 15},0.42)`;
        ctx.fillRect(x, y, 1 + Math.random() * 2.5, 1 + Math.random() * 2.5);
      }
      // Subtle weathered rain stains
      for (let i = 0; i < 18; i++) {
        const rx = Math.random() * 512, ry = Math.random() * 512, rr = 28 + Math.random() * 55;
        const rg = ctx.createRadialGradient(rx, ry, 2, rx, ry, rr);
        rg.addColorStop(0, 'rgba(14, 20, 29, 0.34)');
        rg.addColorStop(1, 'rgba(14, 20, 29, 0)');
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.arc(rx, ry, rr, 0, Math.PI * 2); ctx.fill();
      }
      // Slab expansion grid lines
      ctx.strokeStyle = 'rgba(8, 12, 18, 0.82)';
      ctx.lineWidth = 3.5;
      ctx.strokeRect(2, 2, 508, 508);
      ctx.beginPath();
      ctx.moveTo(256, 0); ctx.lineTo(256, 512);
      ctx.moveTo(0, 256); ctx.lineTo(512, 256);
      ctx.stroke();
      // Subtle weathered white/amber industrial floor safety dash along slab border
      ctx.fillStyle = 'rgba(217, 155, 65, 0.16)';
      ctx.fillRect(10, 246, 76, 6);
      ctx.fillRect(268, 246, 76, 6);
      // Organic hairline concrete cracks
      ctx.strokeStyle = 'rgba(6, 9, 13, 0.72)';
      ctx.lineWidth = 1.5;
      for (let k = 0; k < 10; k++) {
        let cx = Math.random() * 512, cy = Math.random() * 512;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        for (let s = 0; s < 8; s++) {
          cx += (Math.random() - 0.5) * 65;
          cy += (Math.random() - 0.5) * 65;
          ctx.lineTo(cx, cy);
        }
        ctx.stroke();
      }
      const concTex = new T.CanvasTexture(cC);
      concTex.wrapS = concTex.wrapT = T.RepeatWrapping;
      concTex.repeat.set(5, 3);
      concTex.colorSpace = T.SRGBColorSpace;
      this.tex.concrete = concTex;

      // 2. Alpha-Masked Chain-Link Fence Diamond Wire
      const fC = document.createElement('canvas');
      fC.width = 64;
      fC.height = 64;
      const fctx = fC.getContext('2d');
      fctx.clearRect(0, 0, 64, 64);
      fctx.strokeStyle = '#9db3cc';
      fctx.lineWidth = 3.2;
      fctx.beginPath();
      fctx.moveTo(0, 32); fctx.lineTo(32, 0); fctx.lineTo(64, 32); fctx.lineTo(32, 64); fctx.closePath();
      fctx.stroke();
      const fenceTex = new T.CanvasTexture(fC);
      fenceTex.wrapS = fenceTex.wrapT = T.RepeatWrapping;
      fenceTex.repeat.set(44, 6);
      this.tex.fence = fenceTex;

      // 3. Corrugated Rusted Steel Texture
      const mC = document.createElement('canvas');
      mC.width = 256;
      mC.height = 256;
      const mctx = mC.getContext('2d');
      for (let x = 0; x < 256; x += 16) {
        const g = mctx.createLinearGradient(x, 0, x + 16, 0);
        g.addColorStop(0, '#1d2228');
        g.addColorStop(0.5, '#3b424c');
        g.addColorStop(1, '#181c21');
        mctx.fillStyle = g;
        mctx.fillRect(x, 0, 16, 256);
      }
      for (let i = 0; i < 45; i++) {
        mctx.fillStyle = `rgba(115, 56, 36, ${0.14 + Math.random() * 0.22})`;
        mctx.fillRect(Math.random() * 256, Math.random() * 256, 14 + Math.random() * 34, 8 + Math.random() * 26);
      }
      const metalTex = new T.CanvasTexture(mC);
      metalTex.wrapS = metalTex.wrapT = T.RepeatWrapping;
      metalTex.repeat.set(3, 1);
      metalTex.colorSpace = T.SRGBColorSpace;
      this.tex.corrugated = metalTex;

      // 4. Industrial Hazard Barrier Stripes
      const hC = document.createElement('canvas');
      hC.width = 128;
      hC.height = 128;
      const hctx = hC.getContext('2d');
      hctx.fillStyle = '#1b2028';
      hctx.fillRect(0, 0, 128, 128);
      hctx.fillStyle = '#d97706';
      for (let i = -128; i < 256; i += 36) {
        hctx.beginPath();
        hctx.moveTo(i, 128); hctx.lineTo(i + 18, 128);
        hctx.lineTo(i + 82, 0); hctx.lineTo(i + 64, 0);
        hctx.closePath();
        hctx.fill();
      }
      const hazTex = new T.CanvasTexture(hC);
      hazTex.wrapS = hazTex.wrapT = T.RepeatWrapping;
      hazTex.repeat.set(1, 2);
      hazTex.colorSpace = T.SRGBColorSpace;
      this.tex.hazard = hazTex;

      // 5. Skyscraper Lit Windows
      const wC = document.createElement('canvas');
      wC.width = 128;
      wC.height = 256;
      const wctx = wC.getContext('2d');
      wctx.fillStyle = '#0c121b';
      wctx.fillRect(0, 0, 128, 256);
      for (let y = 12; y < 248; y += 16) {
        for (let x = 8; x < 120; x += 14) {
          if (Math.random() < 0.28) {
            wctx.fillStyle = Math.random() < 0.72 ? 'rgba(255, 198, 120, 0.78)' : 'rgba(130, 196, 255, 0.65)';
            wctx.fillRect(x, y, 8, 7);
          }
        }
      }
      const winTex = new T.CanvasTexture(wC);
      winTex.colorSpace = T.SRGBColorSpace;
      this.tex.windows = winTex;

      // 6. Glowing Neon Signs
      this.tex.neonDeck = this._makeNeonTex('DECK // 09', '#ffaa4c', '#ff6b35');
      this.tex.neonSector = this._makeNeonTex('SECTOR IV', '#56ccf2', '#2f80ed');

      // 7. Cracked Scorched Concrete Crater Decal with Radial Molten Fissures
      const crC = document.createElement('canvas');
      crC.width = 256;
      crC.height = 256;
      const crx = crC.getContext('2d');
      crx.clearRect(0, 0, 256, 256);
      const scorch = crx.createRadialGradient(128, 128, 14, 128, 128, 118);
      scorch.addColorStop(0, 'rgba(6, 8, 12, 0.96)');
      scorch.addColorStop(0.55, 'rgba(12, 16, 24, 0.78)');
      scorch.addColorStop(0.85, 'rgba(15, 20, 28, 0.25)');
      scorch.addColorStop(1, 'rgba(0, 0, 0, 0)');
      crx.fillStyle = scorch;
      crx.beginPath(); crx.arc(128, 128, 118, 0, Math.PI * 2); crx.fill();

      // Jagged cracked radial fissures with hot magenta-amber core glow
      for (let i = 0; i < 11; i++) {
        const ang = (i / 11) * Math.PI * 2 + (i % 3) * 0.12;
        const len = 68 + (i % 4) * 14;
        crx.save();
        crx.strokeStyle = 'rgba(255, 68, 160, 0.82)';
        crx.shadowColor = '#ff3cac';
        crx.shadowBlur = 10;
        crx.lineWidth = 2.6;
        crx.beginPath();
        crx.moveTo(128, 128);
        let r = 18;
        while (r < len) {
          r += 16;
          const jit = ((i * 7 + r) % 9 - 4) * 0.04;
          crx.lineTo(128 + Math.cos(ang + jit) * r, 128 + Math.sin(ang + jit) * r);
        }
        crx.stroke();
        crx.restore();
      }
      const crTex = new T.CanvasTexture(crC);
      crTex.colorSpace = T.SRGBColorSpace;
      this.tex.crater = crTex;
    }

    _makeNeonTex(label, color, glow) {
      const T = global.THREE;
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 128;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#090d14';
      ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = glow;
      ctx.lineWidth = 6;
      ctx.strokeRect(8, 8, 496, 112);
      ctx.font = '900 58px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = glow;
      ctx.shadowBlur = 22;
      ctx.fillStyle = color;
      ctx.fillText(label, 256, 66);
      const tex = new T.CanvasTexture(c);
      tex.colorSpace = T.SRGBColorSpace;
      return tex;
    }

    // === 3-CHANNEL CINEMATIC LIGHTING (Channel 0 Rooftop, Channel 1 Viper Warm Rim, Channel 2 Colossus Steel Rim) ===
    _buildLighting() {
      const T = global.THREE;

      // Ambient / Hemisphere overcast sky fill
      this.hemiLight = new T.HemisphereLight(0x7aa2d4, 0x1e2634, 1.15);
      this.scene.add(this.hemiLight);

      // Main cool rooftop moon/flood directional light casting crisp real-time 3D shadows!
      this.keyLight = new T.DirectionalLight(0xd6e8ff, 1.85);
      this.keyLight.position.set(2.8, 9.2, 5.8);
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.width = 1024;
      this.keyLight.shadow.mapSize.height = 1024;
      this.keyLight.shadow.camera.near = 1;
      this.keyLight.shadow.camera.far = 24;
      this.keyLight.shadow.camera.left = -7.2;
      this.keyLight.shadow.camera.right = 7.2;
      this.keyLight.shadow.camera.top = 4.6;
      this.keyLight.shadow.camera.bottom = -2.2;
      this.keyLight.shadow.bias = -0.0005;
      this.scene.add(this.keyLight);

      // Soft cinema front fill so sculpted character armor, jacket seams & faces always pop!
      this.frontFill = new T.DirectionalLight(0xaac4e4, 0.72);
      this.frontFill.position.set(-1.2, 2.8, 7.0);
      this.scene.add(this.frontFill);

      // Back rim directional light separating fighters sharply from the dark city skyline
      this.backRim = new T.DirectionalLight(0x9ac8ff, 1.35);
      this.backRim.position.set(-1.5, 5.2, -6.2);
      this.scene.add(this.backRim);

      // Channel 1: Dedicated Warm Crimson/Amber Rim Light tracking The Viper!
      this.viperRimLight = new T.PointLight(0xff6b45, 5.6, 5.4, 1.45);
      this.scene.add(this.viperRimLight);

      // Channel 2: Dedicated Crisp Cool Steel-Blue Rim Light tracking The Colossus!
      this.colossusRimLight = new T.PointLight(0x68c4ff, 6.4, 6.2, 1.35);
      this.scene.add(this.colossusRimLight);

      // Warm industrial shed practical lamp
      this.shedLampLight = new T.PointLight(0xffa44a, 3.8, 8.8, 1.5);
      this.shedLampLight.position.set(-3.2, 2.35, -1.9);
      this.scene.add(this.shedLampLight);
    }

    // === CHIAROSCURO VOID FACE-OFF STAGE ===
    _buildVoidStage() {
      const T = global.THREE;
      this.voidGroup = new T.Group();

      // Glossy black obsidian mirror deck
      const floorMat = new T.MeshStandardMaterial({
        color: 0x06090f,
        roughness: 0.16,
        metalness: 0.65,
        envMapIntensity: 0.20
      });
      const floor = new T.Mesh(new T.PlaneGeometry(24, 16), floorMat);
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      this.voidGroup.add(floor);

      // Subtle glowing center arena ring on obsidian floor
      const ring = new T.Mesh(
        new T.RingGeometry(2.35, 2.42, 64),
        new T.MeshBasicMaterial({ color: 0x334155, transparent: true, opacity: 0.4, side: T.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.005;
      this.voidGroup.add(ring);

      // Twin Creed-III Chiaroscuro Volumetric Spotlight Cones (Warm Left / Steel-Blue Right)
      const coneGeo = new T.ConeGeometry(2.1, 7.2, 32, 1, true);
      const coneV = new T.Mesh(
        coneGeo,
        new T.MeshBasicMaterial({
          color: 0xff5a36,
          transparent: true,
          opacity: 0.085,
          side: T.DoubleSide,
          depthWrite: false,
          blending: T.AdditiveBlending
        })
      );
      coneV.position.set(-1.65, 3.6, 0);
      this.voidGroup.add(coneV);

      const coneC = new T.Mesh(
        coneGeo,
        new T.MeshBasicMaterial({
          color: 0x60b6ff,
          transparent: true,
          opacity: 0.085,
          side: T.DoubleSide,
          depthWrite: false,
          blending: T.AdditiveBlending
        })
      );
      coneC.position.set(1.65, 3.6, 0);
      this.voidGroup.add(coneC);

      this.scene.add(this.voidGroup);
    }

    // === TRUE 3D RAIN-SLICKED INDUSTRIAL ROOFTOP ARENA ===
    _buildRooftopArena() {
      const T = global.THREE;
      this.rooftopGroup = new T.Group();

      // 1. Playable Wet Concrete Rooftop Deck (13.4m x 7.0m)
      const deckMat = new T.MeshStandardMaterial({
        map: this.tex.concrete,
        bumpMap: this.tex.concrete,
        bumpScale: 0.035,
        roughness: 0.42,
        metalness: 0.14
      });
      const deck = new T.Mesh(new T.BoxGeometry(13.6, 0.4, 7.2), deckMat);
      deck.position.set(0, -0.2, -0.4);
      deck.receiveShadow = true;
      this.rooftopGroup.add(deck);

      // 2. Sculpted Glossy Rain Puddles (dark wet-asphalt sheen with subtle sky/neon reflection!)
      const puddleMat = new T.MeshStandardMaterial({
        color: 0x0b1524,
        roughness: 0.11,
        metalness: 0.62,
        envMapIntensity: 0.42,
        transparent: true,
        opacity: 0.72
      });
      this.C.ARENA.PUDDLES.forEach((p) => {
        const cx = ((p.x1 + p.x2) * 0.5) / 100;
        const rx = ((p.x2 - p.x1) * 0.5) / 100;
        const pud = new T.Mesh(new T.CircleGeometry(1, 32), puddleMat);
        pud.rotation.x = -Math.PI / 2;
        pud.scale.set(rx, 0.72, 1);
        pud.position.set(cx, 0.008, 0.06);
        pud.receiveShadow = true;
        this.rooftopGroup.add(pud);
      });

      // 3. Recessed Bolted Steel Front Edge Girder & 3D Countersunk Hex Bolts!
      const steelMat = new T.MeshStandardMaterial({ color: 0x2a3340, roughness: 0.34, metalness: 0.78 });
      const frontCurb = new T.Mesh(new T.BoxGeometry(13.6, 0.18, 0.34), steelMat);
      frontCurb.position.set(0, 0.06, 1.38);
      frontCurb.receiveShadow = true;
      this.rooftopGroup.add(frontCurb);

      const boltGeo = new T.CylinderGeometry(0.032, 0.032, 0.04, 6);
      const boltMat = new T.MeshStandardMaterial({ color: 0x64748b, roughness: 0.28, metalness: 0.92 });
      for (let bx = -5.8; bx <= 5.8; bx += 0.55) {
        const bolt = new T.Mesh(boltGeo, boltMat);
        bolt.position.set(bx, 0.16, 1.38);
        this.rooftopGroup.add(bolt);
      }

      // 4. Hard Perimeter Arena Wall Barriers at ±5.65m with Hazard Stripes
      const wallMat = new T.MeshStandardMaterial({ color: 0x1b222c, roughness: 0.65, metalness: 0.35 });
      const hazMat = new T.MeshStandardMaterial({ map: this.tex.hazard, roughness: 0.45, metalness: 0.25 });
      [-5.78, 5.78].forEach((wx) => {
        const block = new T.Mesh(new T.BoxGeometry(0.45, 1.65, 3.6), wallMat);
        block.position.set(wx, 0.82, -0.3);
        block.castShadow = true;
        block.receiveShadow = true;
        this.rooftopGroup.add(block);

        const stripe = new T.Mesh(new T.BoxGeometry(0.48, 0.38, 2.2), hazMat);
        stripe.position.set(wx, 0.34, 0.2);
        this.rooftopGroup.add(stripe);
      });

      // 5. Drainage Grates along Back Seam
      const grateMat = new T.MeshStandardMaterial({ color: 0x0d1218, roughness: 0.45, metalness: 0.8 });
      [-3.4, 0, 3.4].forEach((gx) => {
        const grate = new T.Mesh(new T.BoxGeometry(0.85, 0.02, 0.35), grateMat);
        grate.position.set(gx, 0.01, -1.35);
        this.rooftopGroup.add(grate);
      });

      // 6. 3D Modular Chain-Link Perimeter Fence (z = -2.1m)
      const fenceMat = new T.MeshStandardMaterial({
        map: this.tex.fence,
        transparent: true,
        alphaTest: 0.25,
        side: T.DoubleSide,
        roughness: 0.38,
        metalness: 0.72
      });
      const fenceMesh = new T.Mesh(new T.PlaneGeometry(13.2, 1.75), fenceMat);
      fenceMesh.position.set(0, 0.88, -2.1);
      this.rooftopGroup.add(fenceMesh);

      const postGeo = new T.CylinderGeometry(0.036, 0.036, 1.85, 8);
      for (let px = -5.5; px <= 5.5; px += 1.83) {
        const post = new T.Mesh(postGeo, steelMat);
        post.position.set(px, 0.92, -2.1);
        this.rooftopGroup.add(post);
      }
      const topRail = new T.Mesh(new T.CylinderGeometry(0.03, 0.03, 13.2, 8), steelMat);
      topRail.rotation.z = Math.PI / 2;
      topRail.position.set(0, 1.80, -2.1);
      this.rooftopGroup.add(topRail);

      // 7. 3D Rusted Corrugated Maintenance Shed (Left Midground)
      const shedMat = new T.MeshStandardMaterial({
        map: this.tex.corrugated,
        roughness: 0.62,
        metalness: 0.42
      });
      const shed = new T.Mesh(new T.BoxGeometry(3.8, 2.5, 2.2), shedMat);
      shed.position.set(-4.2, 1.25, -3.5);
      shed.castShadow = true;
      shed.receiveShadow = true;
      this.rooftopGroup.add(shed);

      const shedRoof = new T.Mesh(new T.BoxGeometry(4.1, 0.14, 2.55), steelMat);
      shedRoof.position.set(-4.2, 2.55, -3.45);
      shedRoof.rotation.x = 0.06;
      this.rooftopGroup.add(shedRoof);

      // Glowing amber cage wall lamp on shed
      const lampBulb = new T.Mesh(
        new T.SphereGeometry(0.11, 12, 12),
        new T.MeshBasicMaterial({ color: 0xffc670 })
      );
      lampBulb.position.set(-2.95, 2.15, -2.36);
      this.rooftopGroup.add(lampBulb);

      // 8. 3D Rooftop HVAC Unit with Real Spinning 3D Fan Blades (Right Midground)
      const hvacMat = new T.MeshStandardMaterial({ color: 0x263140, roughness: 0.48, metalness: 0.56 });
      const hvac = new T.Mesh(new T.BoxGeometry(2.8, 1.6, 1.8), hvacMat);
      hvac.position.set(3.8, 0.8, -3.3);
      hvac.castShadow = true;
      this.rooftopGroup.add(hvac);

      const fanCavity = new T.Mesh(
        new T.CylinderGeometry(0.46, 0.46, 0.08, 20),
        new T.MeshStandardMaterial({ color: 0x090d12, roughness: 0.9 })
      );
      fanCavity.rotation.x = Math.PI / 2;
      fanCavity.position.set(3.4, 0.85, -2.38);
      this.rooftopGroup.add(fanCavity);

      this.hvacFan = new T.Group();
      this.hvacFan.position.set(3.4, 0.85, -2.33);
      const bladeGeo = new T.BoxGeometry(0.78, 0.11, 0.02);
      const bladeMat = new T.MeshStandardMaterial({ color: 0x64748b, roughness: 0.3, metalness: 0.8 });
      for (let b = 0; b < 3; b++) {
        const blade = new T.Mesh(bladeGeo, bladeMat);
        blade.rotation.z = (b * Math.PI) / 3;
        this.hvacFan.add(blade);
      }
      this.rooftopGroup.add(this.hvacFan);

      // 9. Beat-Synced 3D Neon Rooftop Signs
      this.neonDeckMat = new T.MeshBasicMaterial({ map: this.tex.neonDeck });
      const sign1 = new T.Mesh(new T.PlaneGeometry(2.3, 0.58), this.neonDeckMat);
      sign1.position.set(-3.9, 3.15, -3.1);
      this.rooftopGroup.add(sign1);

      this.neonSectorMat = new T.MeshBasicMaterial({ map: this.tex.neonSector });
      const sign2 = new T.Mesh(new T.PlaneGeometry(2.3, 0.58), this.neonSectorMat);
      sign2.position.set(3.8, 2.35, -3.2);
      this.rooftopGroup.add(sign2);

      // 10. Volumetric Rooftop Floodlight Cones
      const flGeo = new T.ConeGeometry(2.6, 8.5, 24, 1, true);
      const fl1 = new T.Mesh(
        flGeo,
        new T.MeshBasicMaterial({
          color: 0xaad4ff,
          transparent: true,
          opacity: 0.045,
          side: T.DoubleSide,
          depthWrite: false,
          blending: T.AdditiveBlending
        })
      );
      fl1.position.set(-5.8, 4.4, -5.5);
      fl1.rotation.z = -0.45;
      this.rooftopGroup.add(fl1);

      const fl2 = new T.Mesh(
        flGeo,
        new T.MeshBasicMaterial({
          color: 0xffd29d,
          transparent: true,
          opacity: 0.042,
          side: T.DoubleSide,
          depthWrite: false,
          blending: T.AdditiveBlending
        })
      );
      fl2.position.set(6.2, 4.6, -5.8);
      fl2.rotation.z = 0.42;
      this.rooftopGroup.add(fl2);

      // 11. Distant 3D Industrial City Skyline Towers & Blinking Beacons
      this.beacons = [];
      let seed = 109;
      const sRand = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      const towerMat = new T.MeshStandardMaterial({
        map: this.tex.windows,
        emissiveMap: this.tex.windows,
        emissive: new T.Color(0xffffff),
        emissiveIntensity: 0.35,
        roughness: 0.85
      });
      const beaconMat = new T.MeshBasicMaterial({ color: 0xff3b3b });
      for (let tx = -18; tx <= 18; tx += 2.4) {
        const bw = 1.5 + sRand() * 1.4;
        const bh = 3.2 + sRand() * 6.5;
        const tz = -9.5 - sRand() * 7.5;
        const tower = new T.Mesh(new T.BoxGeometry(bw, bh, bw * 0.8), towerMat);
        tower.position.set(tx, bh * 0.5 - 1.5, tz);
        this.rooftopGroup.add(tower);
        if (bh > 6.8) {
          const b = new T.Mesh(new T.SphereGeometry(0.08, 8, 8), beaconMat);
          b.position.set(tx, bh - 1.42, tz);
          this.rooftopGroup.add(b);
          this.beacons.push(b);
        }
      }

      // 12. Subtle Rain-Matted Curb Tufts tucked cleanly along the rear perimeter fence seam (z = -1.96m)
      this.weedTufts = [];
      const weedMat = new T.MeshStandardMaterial({ color: 0x2a3b2c, roughness: 0.92, side: T.DoubleSide });
      const bladeGeoW = new T.ConeGeometry(0.015, 0.14, 3);
      bladeGeoW.translate(0, 0.07, 0);
      [-4.9, -3.5, -2.1, -0.6, 0.9, 2.4, 3.9, 4.95].forEach((wx) => {
        const tuft = new T.Group();
        tuft.position.set(wx, 0.005, -1.96);
        for (let b = 0; b < 4; b++) {
          const bl = new T.Mesh(bladeGeoW, weedMat);
          bl.position.set((b - 1.5) * 0.026, 0, ((b % 2) - 0.5) * 0.03);
          bl.rotation.z = (b - 1.5) * 0.24;
          tuft.add(bl);
        }
        this.rooftopGroup.add(tuft);
        this.weedTufts.push({ group: tuft, wx });
      });

      // 13. Subtle Painted Rooftop Center Combat Lane Marking (reinforces 3D perspective depth!)
      const laneMat = new T.MeshBasicMaterial({
        color: 0xd99b41,
        transparent: true,
        opacity: 0.14,
        side: T.DoubleSide
      });
      const centerRing = new T.Mesh(new T.RingGeometry(1.42, 1.48, 48), laneMat);
      centerRing.rotation.x = -Math.PI / 2;
      centerRing.position.set(0, 0.004, 0);
      this.rooftopGroup.add(centerRing);

      // 14. Foreground Parallax Safety Guardrail (z = +2.38m)
      const fgRailMat = new T.MeshStandardMaterial({ color: 0x161d28, roughness: 0.42, metalness: 0.78 });
      const fgBar = new T.Mesh(new T.CylinderGeometry(0.032, 0.032, 14, 8), fgRailMat);
      fgBar.rotation.z = Math.PI / 2;
      fgBar.position.set(0, 0.36, 2.42);
      this.rooftopGroup.add(fgBar);

      this.scene.add(this.rooftopGroup);
    }

    // === SCULPTED 3D ARTICULATED FIGHTER RIG: THE VIPER (1.70m Agile Martial Counter-Striker) ===
    _buildViperRig() {
      const T = global.THREE;
      const root = new T.Group();

      // Tactile high-contrast PBR materials catching dual-neon reflections
      const jacketMat = new T.MeshStandardMaterial({ color: 0x2d3a4e, roughness: 0.44, metalness: 0.26 });
      const vestTrimMat = new T.MeshStandardMaterial({ color: 0x5c708a, roughness: 0.30, metalness: 0.72 });
      const trouserMat = new T.MeshStandardMaterial({ color: 0x1e2736, roughness: 0.62, metalness: 0.14 });
      const skinMat = new T.MeshStandardMaterial({ color: 0xd89f7b, roughness: 0.42, metalness: 0.04 });
      const crimsonMat = new T.MeshStandardMaterial({
        color: 0xf03e4d,
        emissive: 0x7a121b,
        emissiveIntensity: 0.68,
        roughness: 0.42
      });
      const wrapMat = new T.MeshStandardMaterial({
        color: 0xf1f5f9,
        emissive: 0x2e1a1a,
        emissiveIntensity: 0.28,
        roughness: 0.56
      });
      const eyeGlowMat = new T.MeshBasicMaterial({ color: 0xfff3d6 });
      const bootMat = new T.MeshStandardMaterial({ color: 0x181f2a, roughness: 0.38, metalness: 0.42 });
      const hairMat = new T.MeshStandardMaterial({ color: 0x121822, roughness: 0.48, metalness: 0.18 });

      const pelvis = new T.Group();
      pelvis.position.set(0, 0.92, 0);
      root.add(pelvis);

      // Sculpted Hip + Tactical Sash Belt + Side Coat Flap
      const hipMesh = new T.Mesh(new T.CylinderGeometry(0.142, 0.155, 0.18, 12), trouserMat);
      hipMesh.castShadow = true;
      pelvis.add(hipMesh);

      const belt = new T.Mesh(new T.CylinderGeometry(0.162, 0.162, 0.085, 14), crimsonMat);
      belt.position.y = 0.045;
      pelvis.add(belt);

      const beltBuckle = new T.Mesh(new T.BoxGeometry(0.06, 0.065, 0.09), vestTrimMat);
      beltBuckle.position.set(0.14, 0.045, 0);
      pelvis.add(beltBuckle);

      // Torso / Athletic V-Taper Martial Jacket
      const torso = new T.Group();
      torso.position.y = 0.08;
      pelvis.add(torso);

      const chestMesh = new T.Mesh(new T.CylinderGeometry(0.205, 0.132, 0.45, 12), jacketMat);
      chestMesh.position.y = 0.24;
      chestMesh.scale.set(0.96, 1.0, 1.24);
      chestMesh.castShadow = true;
      torso.add(chestMesh);

      // Sculpted Titanium-Trimmed Chest Harness & Diagonal Crimson Strap
      const chestPlate = new T.Mesh(new T.BoxGeometry(0.16, 0.22, 0.30), vestTrimMat);
      chestPlate.position.set(0.09, 0.30, 0);
      chestPlate.rotation.z = -0.10;
      torso.add(chestPlate);

      const chestStrap = new T.Mesh(new T.BoxGeometry(0.24, 0.042, 0.36), crimsonMat);
      chestStrap.position.set(0.05, 0.29, 0);
      chestStrap.rotation.x = 0.55;
      torso.add(chestStrap);

      // Popped Tactical High Collar
      const collar = new T.Mesh(new T.CylinderGeometry(0.125, 0.115, 0.08, 14, 1, true), crimsonMat);
      collar.position.y = 0.47;
      torso.add(collar);

      // Sculpted Martial-Arts Head + Expressive Eyes + Swept Spiked Hair + Fluttering 2-Tail Headband!
      const head = new T.Group();
      head.position.set(0.02, 0.54, 0);
      torso.add(head);

      const neck = new T.Mesh(new T.CylinderGeometry(0.054, 0.066, 0.11, 10), skinMat);
      neck.position.y = -0.04;
      head.add(neck);

      const cranium = new T.Mesh(new T.SphereGeometry(0.112, 16, 14), skinMat);
      cranium.scale.set(1.06, 1.15, 0.94);
      cranium.position.y = 0.075;
      cranium.castShadow = true;
      head.add(cranium);

      // Crisp Jawline & Brow Visor Ridge
      const jaw = new T.Mesh(new T.BoxGeometry(0.11, 0.065, 0.125), skinMat);
      jaw.position.set(0.04, 0.015, 0);
      head.add(jaw);

      // Focused Glowing Eyes under Crimson Headband
      [-0.042, 0.042].forEach((ez) => {
        const eye = new T.Mesh(new T.BoxGeometry(0.028, 0.018, 0.032), eyeGlowMat);
        eye.position.set(0.108, 0.088, ez);
        head.add(eye);
      });

      // Swept Dynamic Martial Hair Crown + Back Spikes
      const hairCap = new T.Mesh(new T.SphereGeometry(0.12, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
      hairCap.position.set(-0.015, 0.092, 0);
      head.add(hairCap);

      for (let hs = 0; hs < 3; hs++) {
        const spike = new T.Mesh(new T.ConeGeometry(0.045, 0.14, 5), hairMat);
        spike.position.set(-0.095, 0.14 - hs * 0.035, (hs - 1) * 0.045);
        spike.rotation.z = 1.15 + hs * 0.14;
        head.add(spike);
      }

      const band = new T.Mesh(new T.CylinderGeometry(0.122, 0.122, 0.038, 16), crimsonMat);
      band.position.y = 0.118;
      head.add(band);

      // Twin Dynamic Fluttering Crimson Headband Ribbons!
      const bandTailA = new T.Mesh(new T.BoxGeometry(0.32, 0.028, 0.014), crimsonMat);
      bandTailA.geometry.translate(-0.16, 0, 0);
      bandTailA.position.set(-0.11, 0.118, 0.03);
      head.add(bandTailA);

      const bandTailB = new T.Mesh(new T.BoxGeometry(0.26, 0.024, 0.014), crimsonMat);
      bandTailB.geometry.translate(-0.13, 0, 0);
      bandTailB.position.set(-0.11, 0.108, -0.03);
      head.add(bandTailB);

      // Articulated 3D Arms (Left = Rear Z-, Right = Lead Z+)
      const makeArm = (zSign) => {
        const sh = new T.Group();
        sh.position.set(0, 0.41, zSign * 0.23);
        torso.add(sh);

        // Sculpted Armor-Trimmed Deltoid Cap
        const deltoid = new T.Mesh(new T.SphereGeometry(0.082, 12, 10), jacketMat);
        deltoid.scale.set(1.08, 0.95, 1.05);
        sh.add(deltoid);

        const shTrim = new T.Mesh(new T.TorusGeometry(0.072, 0.015, 6, 14), crimsonMat);
        shTrim.rotation.x = Math.PI / 2;
        shTrim.position.y = -0.05;
        sh.add(shTrim);

        const upper = new T.Mesh(new T.CylinderGeometry(0.058, 0.050, 0.27, 10), jacketMat);
        upper.position.y = -0.14;
        upper.castShadow = true;
        sh.add(upper);

        const elbow = new T.Group();
        elbow.position.y = -0.27;
        sh.add(elbow);

        // Tapered Athletic Taped Forearm + Metallic Wrist Guard + Sculpted Fist!
        const fore = new T.Mesh(new T.CylinderGeometry(0.056, 0.044, 0.25, 10), wrapMat);
        fore.position.y = -0.125;
        fore.castShadow = true;
        elbow.add(fore);

        const bracer = new T.Mesh(new T.CylinderGeometry(0.060, 0.054, 0.09, 10), vestTrimMat);
        bracer.position.y = -0.10;
        elbow.add(bracer);

        const fist = new T.Mesh(new T.BoxGeometry(0.118, 0.11, 0.108), wrapMat);
        fist.position.y = -0.27;
        fist.castShadow = true;
        elbow.add(fist);

        const knuckleTape = new T.Mesh(new T.BoxGeometry(0.126, 0.044, 0.116), crimsonMat);
        knuckleTape.position.y = -0.285;
        elbow.add(knuckleTape);

        return { sh, elbow, fist };
      };
      const armL = makeArm(-1);
      const armR = makeArm(1);

      // Articulated 3D Legs with Metallic Knee Pads & Sculpted Combat Boots
      const makeLeg = (zSign) => {
        const hip = new T.Group();
        hip.position.set(0, -0.05, zSign * 0.115);
        pelvis.add(hip);

        const thigh = new T.Mesh(new T.CylinderGeometry(0.088, 0.066, 0.42, 10), trouserMat);
        thigh.position.y = -0.21;
        thigh.castShadow = true;
        hip.add(thigh);

        const knee = new T.Group();
        knee.position.y = -0.42;
        hip.add(knee);

        const kneePad = new T.Mesh(new T.BoxGeometry(0.085, 0.11, 0.095), vestTrimMat);
        kneePad.position.set(0.042, 0.0, 0);
        knee.add(kneePad);

        const shin = new T.Mesh(new T.CylinderGeometry(0.066, 0.048, 0.40, 10), trouserMat);
        shin.position.y = -0.20;
        shin.castShadow = true;
        knee.add(shin);

        const strap = new T.Mesh(new T.CylinderGeometry(0.058, 0.058, 0.052, 10), crimsonMat);
        strap.position.y = -0.29;
        knee.add(strap);

        const boot = new T.Mesh(new T.BoxGeometry(0.24, 0.10, 0.11), bootMat);
        boot.position.set(0.04, -0.41, 0);
        boot.castShadow = true;
        knee.add(boot);

        return { hip, knee };
      };
      const legL = makeLeg(-1);
      const legR = makeLeg(1);

      // 6-segment 3D Flowing Crimson Waist Sash
      const sashSegs = [];
      const sashGeo = new T.BoxGeometry(0.13, 0.036, 0.072);
      for (let i = 0; i < 6; i++) {
        const seg = new T.Mesh(sashGeo, crimsonMat);
        seg.scale.set(1, 1, 1 - i * 0.08);
        this.scene.add(seg);
        sashSegs.push(seg);
      }

      // Active Guard Hexagonal Energy Shield
      const guardShield = new T.Mesh(
        new T.SphereGeometry(0.55, 8, 6, -Math.PI * 0.35, Math.PI * 0.7, Math.PI * 0.2, Math.PI * 0.6),
        new T.MeshBasicMaterial({
          color: 0x7dd3fc,
          wireframe: true,
          transparent: true,
          opacity: 0.0
        })
      );
      guardShield.position.set(0.32, 1.15, 0);
      root.add(guardShield);

      // 3D Energy Strike Arc Mesh (attached to Viper root!)
      const slashArc = new T.Mesh(
        new T.TorusGeometry(0.68, 0.055, 8, 24, Math.PI * 0.72),
        new T.MeshBasicMaterial({
          color: 0xff5a36,
          transparent: true,
          opacity: 0.0,
          blending: T.AdditiveBlending,
          depthWrite: false
        })
      );
      slashArc.position.set(0.45, 1.25, 0.15);
      root.add(slashArc);

      return {
        root,
        pelvis,
        torso,
        head,
        bandTailA,
        bandTailB,
        armL,
        armR,
        legL,
        legR,
        sashSegs,
        guardShield,
        slashArc,
        skinMat
      };
    }

    // === SCULPTED 3D ARTICULATED FIGHTER RIG: THE COLOSSUS (2.28m Brushed-Steel Hyper-Armored Juggernaut) ===
    _buildColossusRig() {
      const T = global.THREE;
      const root = new T.Group();

      // Rich reflective PBR gunmetal + brushed titanium + carbon hydraulics catching the PMREM environment!
      const armorMain = new T.MeshStandardMaterial({ color: 0x4b627f, roughness: 0.28, metalness: 0.84 });
      const armorDark = new T.MeshStandardMaterial({ color: 0x263242, roughness: 0.48, metalness: 0.46 });
      const armorTrim = new T.MeshStandardMaterial({ color: 0x86a0bf, roughness: 0.20, metalness: 0.90 });
      const glowMat = new T.MeshStandardMaterial({
        color: 0x90d8ff,
        emissive: 0x38bdf8,
        emissiveIntensity: 1.85,
        roughness: 0.18
      });

      const pelvis = new T.Group();
      pelvis.position.set(0, 1.08, 0);
      root.add(pelvis);

      const hipBlock = new T.Mesh(new T.BoxGeometry(0.42, 0.24, 0.54), armorDark);
      hipBlock.castShadow = true;
      pelvis.add(hipBlock);

      const waistBelt = new T.Mesh(new T.BoxGeometry(0.46, 0.09, 0.58), armorTrim);
      waistBelt.position.y = 0.08;
      pelvis.add(waistBelt);

      const torso = new T.Group();
      torso.position.y = 0.12;
      pelvis.add(torso);

      // Massive Top-Heavy Trapezoidal Armored Cuirass + Layered Sternum Plates
      const chest = new T.Mesh(new T.CylinderGeometry(0.42, 0.25, 0.68, 8), armorMain);
      chest.position.y = 0.36;
      chest.scale.set(0.95, 1.0, 1.32);
      chest.castShadow = true;
      torso.add(chest);

      const sternumPlate = new T.Mesh(new T.BoxGeometry(0.24, 0.42, 0.52), armorTrim);
      sternumPlate.position.set(0.24, 0.43, 0);
      sternumPlate.rotation.z = -0.14;
      torso.add(sternumPlate);

      // Glowing Arc-Reactor Core + Collarbone Energy Vents
      const reactor = new T.Mesh(new T.CylinderGeometry(0.11, 0.11, 0.08, 12), glowMat);
      reactor.rotation.z = Math.PI / 2;
      reactor.position.set(0.34, 0.46, 0);
      torso.add(reactor);

      [-0.22, 0.22].forEach((vz) => {
        const ventStrip = new T.Mesh(new T.BoxGeometry(0.18, 0.045, 0.12), glowMat);
        ventStrip.position.set(0.26, 0.62, vz);
        torso.add(ventStrip);
      });

      // Armored Collar Yoke & Twin Dorsal Reactor Thrusters
      const collarYoke = new T.Mesh(new T.TorusGeometry(0.24, 0.06, 8, 14), armorTrim);
      collarYoke.rotation.x = Math.PI / 2;
      collarYoke.position.set(0.02, 0.70, 0);
      torso.add(collarYoke);

      const backPack = new T.Mesh(new T.BoxGeometry(0.28, 0.56, 0.50), armorDark);
      backPack.position.set(-0.24, 0.44, 0);
      torso.add(backPack);

      [-0.16, 0.16].forEach((tz) => {
        const thruster = new T.Mesh(new T.CylinderGeometry(0.085, 0.11, 0.34, 10), armorTrim);
        thruster.position.set(-0.34, 0.54, tz);
        thruster.rotation.z = 0.22;
        torso.add(thruster);
      });

      // Armored Juggernaut Helmet + Jaw Guard + Glowing Cyan Visor Slit
      const head = new T.Group();
      head.position.set(0.08, 0.78, 0);
      torso.add(head);

      const helmet = new T.Mesh(new T.DodecahedronGeometry(0.178, 1), armorMain);
      helmet.scale.set(1.06, 1.12, 0.98);
      helmet.position.y = 0.12;
      helmet.castShadow = true;
      head.add(helmet);

      const helmCrest = new T.Mesh(new T.BoxGeometry(0.24, 0.07, 0.07), armorTrim);
      helmCrest.position.set(0.01, 0.27, 0);
      head.add(helmCrest);

      const jawGuard = new T.Mesh(new T.BoxGeometry(0.14, 0.09, 0.22), armorTrim);
      jawGuard.position.set(0.11, 0.05, 0);
      head.add(jawGuard);

      const visor = new T.Mesh(new T.BoxGeometry(0.12, 0.048, 0.24), glowMat);
      visor.position.set(0.145, 0.138, 0);
      head.add(visor);

      // Massive Articulated Armored Arms + Layered Pauldrons + Plasma Knuckle Piston Gauntlets!
      const makeArm = (zSign) => {
        const sh = new T.Group();
        sh.position.set(0.02, 0.62, zSign * 0.49);
        torso.add(sh);

        const pauldron = new T.Mesh(new T.SphereGeometry(0.22, 14, 10), armorTrim);
        pauldron.scale.set(1.12, 0.95, 1.18);
        pauldron.position.y = 0.04;
        pauldron.castShadow = true;
        sh.add(pauldron);

        const shFin = new T.Mesh(new T.BoxGeometry(0.28, 0.07, 0.34), armorMain);
        shFin.position.set(0, 0.18, zSign * 0.06);
        shFin.rotation.x = zSign * -0.25;
        sh.add(shFin);

        const upper = new T.Mesh(new T.CylinderGeometry(0.125, 0.11, 0.40, 10), armorDark);
        upper.position.y = -0.20;
        upper.castShadow = true;
        sh.add(upper);

        const elbow = new T.Group();
        elbow.position.y = -0.40;
        sh.add(elbow);

        // Hydraulic Elbow Joint Ring
        const elbowRing = new T.Mesh(new T.CylinderGeometry(0.135, 0.135, 0.08, 10), armorTrim);
        elbow.add(elbowRing);

        // Giant Industrial Piston Forearm & Beveled Plasma Gauntlet
        const fore = new T.Mesh(new T.CylinderGeometry(0.158, 0.132, 0.40, 8), armorMain);
        fore.position.y = -0.20;
        fore.castShadow = true;
        elbow.add(fore);

        const gauntlet = new T.Mesh(new T.BoxGeometry(0.30, 0.28, 0.28), armorTrim);
        gauntlet.position.y = -0.42;
        gauntlet.castShadow = true;
        elbow.add(gauntlet);

        // Glowing Plasma Knuckle Bar & Piston Vent
        const knuckleGlow = new T.Mesh(new T.BoxGeometry(0.06, 0.14, 0.29), glowMat);
        knuckleGlow.position.set(0.13, -0.44, 0);
        elbow.add(knuckleGlow);

        const vent = new T.Mesh(new T.CylinderGeometry(0.075, 0.075, 0.32, 12), glowMat);
        vent.rotation.z = Math.PI / 2;
        vent.position.y = -0.42;
        elbow.add(vent);

        return { sh, elbow, gauntlet };
      };
      const armL = makeArm(-1);
      const armR = makeArm(1);

      // Heavy Armored Legs with Glowing Knee Stabilizers & Riveted War-Boots
      const makeLeg = (zSign) => {
        const hip = new T.Group();
        hip.position.set(0, -0.08, zSign * 0.21);
        pelvis.add(hip);

        const thigh = new T.Mesh(new T.CylinderGeometry(0.15, 0.122, 0.50, 10), armorDark);
        thigh.position.y = -0.25;
        thigh.castShadow = true;
        hip.add(thigh);

        const thighPlate = new T.Mesh(new T.BoxGeometry(0.14, 0.34, 0.22), armorMain);
        thighPlate.position.set(0.08, -0.24, 0);
        hip.add(thighPlate);

        const knee = new T.Group();
        knee.position.y = -0.50;
        hip.add(knee);

        const kneeCap = new T.Mesh(new T.BoxGeometry(0.20, 0.18, 0.20), armorTrim);
        kneeCap.position.set(0.07, 0, 0);
        knee.add(kneeCap);

        const kneeGlow = new T.Mesh(new T.BoxGeometry(0.04, 0.08, 0.16), glowMat);
        kneeGlow.position.set(0.165, 0, 0);
        knee.add(kneeGlow);

        const shin = new T.Mesh(new T.CylinderGeometry(0.14, 0.118, 0.48, 10), armorMain);
        shin.position.y = -0.24;
        shin.castShadow = true;
        knee.add(shin);

        const boot = new T.Mesh(new T.BoxGeometry(0.40, 0.16, 0.24), armorTrim);
        boot.position.set(0.07, -0.48, 0);
        boot.castShadow = true;
        knee.add(boot);

        return { hip, knee };
      };
      const legL = makeLeg(-1);
      const legR = makeLeg(1);

      // 3D Hyper-Armor Hexagonal Shimmer Dome
      const armorDome = new T.Mesh(
        new T.IcosahedronGeometry(1.06, 1),
        new T.MeshBasicMaterial({
          color: 0xe2e8f0,
          wireframe: true,
          transparent: true,
          opacity: 0.0
        })
      );
      armorDome.position.set(0, 1.35, 0);
      root.add(armorDome);

      return {
        root,
        pelvis,
        torso,
        head,
        armL,
        armR,
        legL,
        legR,
        glowMat,
        armorDome
      };
    }

    // === 3D RAIN STREAKS, RIPPLES, SPARKS & TEXTURED OVERDRIVE FISSURE CRATERS ===
    _buildDynamicVFXPools() {
      const T = global.THREE;

      // 1. 3D Slanted Rain Streaks (260 lines in 3D space!)
      this.rainCount = 260;
      this.rainData = [];
      const rainPositions = new Float32Array(this.rainCount * 6);
      for (let i = 0; i < this.rainCount; i++) {
        const drop = {
          x: (Math.random() - 0.5) * 16,
          y: Math.random() * 6.5,
          z: (Math.random() - 0.5) * 7.0,
          spd: 7.5 + Math.random() * 4.5,
          len: 0.28 + Math.random() * 0.22
        };
        this.rainData.push(drop);
      }
      const rainGeo = new T.BufferGeometry();
      rainGeo.setAttribute('position', new T.BufferAttribute(rainPositions, 3));
      this.rainLines = new T.LineSegments(
        rainGeo,
        new T.LineBasicMaterial({ color: 0xbcd4ec, transparent: true, opacity: 0.34 })
      );
      this.scene.add(this.rainLines);

      // 2. Pooled 3D Puddle Ripple Rings
      this.rippleMeshes = [];
      const ripGeo = new T.RingGeometry(0.08, 0.11, 24);
      ripGeo.rotateX(-Math.PI / 2);
      for (let i = 0; i < 20; i++) {
        const m = new T.Mesh(
          ripGeo,
          new T.MeshBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0, side: T.DoubleSide })
        );
        m.visible = false;
        this.scene.add(m);
        this.rippleMeshes.push(m);
      }

      // 3. Pooled 3D Spark / Debris Cubes
      this.sparkMeshes = [];
      const spGeo = new T.BoxGeometry(0.05, 0.05, 0.05);
      for (let i = 0; i < 64; i++) {
        const m = new T.Mesh(spGeo, new T.MeshBasicMaterial({ color: 0xffaa4c }));
        m.visible = false;
        this.scene.add(m);
        this.sparkMeshes.push(m);
      }

      // 4. Pooled 3D Eroding Overdrive Concrete Fissure Craters (cracked scorched concrete decal!)
      this.craterMeshes = [];
      const craterGeo = new T.PlaneGeometry(1.75, 1.75);
      craterGeo.rotateX(-Math.PI / 2);
      for (let i = 0; i < 5; i++) {
        const m = new T.Mesh(
          craterGeo,
          new T.MeshBasicMaterial({
            map: this.tex.crater,
            transparent: true,
            opacity: 0.92,
            depthWrite: false
          })
        );
        m.visible = false;
        this.scene.add(m);
        this.craterMeshes.push(m);
      }
    }

    // === MAIN RENDER PASS (60 FPS WebGL 3D + 2D Projected Tactical HUD/Telegraph Overlay) ===
    render(engine, dtSec) {
      this.time += dtSec * engine.globalTimeDilation;
      const isVoid = engine.mode === 'VOID';
      const isRedline = engine.round >= 3 && !isVoid;
      const beat = RS.Audio.beatPulse || 0;

      // Toggle Chiaroscuro Void vs Rooftop Arena cleanly
      this.voidGroup.visible = isVoid;
      this.rooftopGroup.visible = !isVoid;

      // Atmosphere & Redline Color Grading
      if (isVoid) {
        this.scene.background.setHex(0x05070c);
        this.scene.fog.color.setHex(0x05070c);
        this.scene.fog.density = 0.065;
        this.keyLight.intensity = 1.1;
        this.shedLampLight.intensity = 0;
      } else if (isRedline) {
        this.scene.background.setHex(0x160a0e);
        this.scene.fog.color.setHex(0x1e0e13);
        this.scene.fog.density = 0.044;
        this.keyLight.intensity = 1.65;
        this.shedLampLight.intensity = 4.2 + beat * 1.4;
      } else {
        this.scene.background.setHex(0x0b121c);
        this.scene.fog.color.setHex(0x101a28);
        this.scene.fog.density = 0.040;
        this.keyLight.intensity = 1.55;
        this.shedLampLight.intensity = 3.4 + beat * 1.0;
      }

      // Animate spinning HVAC fan, beacons, and beat-synced neon
      if (!isVoid) {
        this.hvacFan.rotation.z -= dtSec * 3.8 * engine.globalTimeDilation;
        const blink = Math.sin(this.time * 3.2) > 0.35;
        for (let i = 0; i < this.beacons.length; i++) this.beacons[i].visible = blink;
        this.neonDeckMat.color.setScalar(0.82 + beat * 0.35);
        this.neonSectorMat.color.setScalar(0.82 + beat * 0.35);

        // Bend 3D crack grass radially around fighter boots!
        const vx = engine.viper.x / 100;
        const cx = engine.colossus.x / 100;
        for (let i = 0; i < this.weedTufts.length; i++) {
          const wt = this.weedTufts[i];
          let bend = Math.sin(this.time * 2.8 + wt.wx * 3) * 0.14;
          if (Math.abs(wt.wx - vx) < 0.55 && engine.viper.z < 20) {
            bend += Math.sign(wt.wx - vx || 1) * (1 - Math.abs(wt.wx - vx) / 0.55) * 0.72;
          }
          if (Math.abs(wt.wx - cx) < 0.68) {
            bend += Math.sign(wt.wx - cx || 1) * (1 - Math.abs(wt.wx - cx) / 0.68) * 0.85;
          }
          wt.group.rotation.z = -bend;
        }
      }

      // Pose Both Sculpted 3D Fighters with Dynamic Kinematic Animations!
      this._animateViper3D(engine);
      this._animateColossus3D(engine);

      // Update Channel 1 & Channel 2 Dynamic 3/4 Rim-Key Lights (lights edges AND front armor/jacket!)
      this.viperRimLight.position.set(
        engine.viper.x / 100 - engine.viper.facing * 0.45,
        1.65 + (engine.viper.z * 0.50) / 100,
        0.95
      );
      this.colossusRimLight.position.set(
        engine.colossus.x / 100 - engine.colossus.facing * 0.55,
        2.15,
        1.15
      );

      // Update 3D Rain, Ripples, Sparks, Craters
      this._updateDynamicVFX3D(engine, dtSec, isVoid, isRedline);

      // Update True 2.5D Dynamic 3D Camera (Orbit, Dolly, Guided Slip Swoop, Impact Shake!)
      this._updateCamera3D(engine, isVoid);

      // Render WebGL 3D Scene!
      this.renderer.render(this.scene, this.camera);

      // Render Crisp Projected 2D Tactical Overlay (Double-Coded Telegraphs, Floating Damage, Hitboxes, Fringe!)
      if (this.octx) {
        this._renderOverlay2D(engine, isVoid, isRedline);
      }
    }

    // === DYNAMIC FULL-BODY 3D ANIMATION: THE VIPER ===
    _animateViper3D(engine) {
      const v = engine.viper;
      const rig = this.viperRig;
      const t = this.time;
      const f = v.facing; // +1 right, -1 left

      // Root world position (cm -> meters) + 3D Side-Step Weave on Duck Slip + crisp crane-hop height!
      const slipZ = v.state === 'SLIP_DUCK' ? 0.36 : 0;
      const targetX = (v.x + v.hitshakeX) / 100;
      const targetY = (v.z * 0.50 + v.hitshakeZ) / 100;
      rig.root.position.x = targetX;
      rig.root.position.y = targetY;
      rig.root.position.z = lerp(rig.root.position.z, slipZ, 0.35);

      // Smooth 2.5D camera-facing turnaround (angled subtly toward viewer so 3D form always reads!)
      const desiredRotY = f >= 0 ? -0.22 : Math.PI + 0.22;
      rig.root.rotation.y = lerp(rig.root.rotation.y, desiredRotY, 0.34);

      // Sweat specular sheen increases across Rounds 2 & 3
      rig.skinMat.roughness = engine.round >= 3 ? 0.20 : engine.round === 2 ? 0.30 : 0.42;

      // Dynamic fluttering twin headband ribbons driven by rooftop wind + movement momentum!
      if (rig.bandTailA && rig.bandTailB) {
        const velKick = Math.min(0.65, Math.abs(v.vx || 0) * 0.08 + (v.state === 'ATTACK' ? 0.45 : 0));
        rig.bandTailA.rotation.z = -0.28 + Math.sin(t * 9.5) * 0.22 + velKick * 0.45;
        rig.bandTailA.rotation.y = Math.cos(t * 6.2) * 0.24;
        rig.bandTailB.rotation.z = -0.46 + Math.sin(t * 11.2 + 1.3) * 0.26 + velKick * 0.38;
        rig.bandTailB.rotation.y = Math.sin(t * 7.1 + 0.8) * 0.28;
      }

      // Default coiled dynamic martial-arts stance (rhythmic weight shift + active guard bob)
      const idleBob = Math.sin(t * 6.0);
      let py = 0.89 + idleBob * 0.032;
      let tPitch = 0.16 + idleBob * 0.03;
      let tYaw = Math.sin(t * 3.0) * 0.14;
      let tRoll = 0;
      let lShZ = 0.72 + idleBob * 0.08, lElZ = 1.65;
      let rShZ = 0.96 - idleBob * 0.08, rElZ = 1.55;
      let lHipZ = -0.24 - idleBob * 0.05, lKneeZ = -0.28;
      let rHipZ = 0.30 + idleBob * 0.05, rKneeZ = -0.36;
      let slashAlpha = 0;
      let slashCol = 0xff5a36;

      if (v.state === 'WALK') {
        const s = Math.sin(v.stateFrame * 0.34);
        py = 0.88 + Math.abs(s) * 0.04;
        tPitch = 0.22;
        tYaw = s * 0.22;
        lHipZ = s * 0.55;
        rHipZ = -s * 0.55;
        lKneeZ = -Math.max(0.1, -s * 0.65);
        rKneeZ = -Math.max(0.1, s * 0.65);
        lShZ = 0.75 - s * 0.3;
        rShZ = 0.90 + s * 0.3;
      } else if (v.state === 'GUARD') {
        py = 0.82;
        tPitch = 0.26;
        lShZ = 1.45; lElZ = 1.85;
        rShZ = 1.55; rElZ = 1.85;
      } else if (v.state === 'SLIP_DUCK') {
        // Dynamic 3D diagonal duck-weave slipping beneath high/mid swings!
        py = 0.56;
        tPitch = 0.78;
        tYaw = -0.45;
        tRoll = 0.35;
        lHipZ = -0.55; lKneeZ = -0.85;
        rHipZ = 0.62; rKneeZ = -0.82;
        lShZ = 0.35; rShZ = 1.15;
      } else if (v.state === 'SLIP_HOP') {
        // Tucked aerial crane-hop clear above low sweeps!
        py = 0.96;
        tPitch = 0.24;
        lHipZ = 0.92; lKneeZ = -1.45;
        rHipZ = 1.12; rKneeZ = -1.55;
        lShZ = -0.45; rShZ = 1.35;
      } else if (v.state === 'ATTACK' && v.moveId) {
        const m = this.C.VIPER_MOVES[v.moveId];
        const inAct = v.stateFrame >= m.startup && v.stateFrame < m.startup + m.active + 4;
        if (v.moveId === 'JAB') {
          tPitch = inAct ? 0.28 : 0.14;
          tYaw = inAct ? 0.62 : -0.25;
          rShZ = inAct ? 1.62 : 0.55;
          rElZ = inAct ? 0.08 : 1.75;
          lShZ = 0.55; lElZ = 1.75;
          slashAlpha = inAct ? 0.75 : 0;
        } else if (v.moveId === 'HOOK') {
          tPitch = 0.25;
          tYaw = inAct ? -0.88 : 0.65;
          lShZ = inAct ? 1.58 : -0.35;
          lElZ = inAct ? 0.55 : 1.45;
          rShZ = 0.45;
          slashAlpha = inAct ? 0.85 : 0;
          slashCol = 0xffaa4c;
        } else if (v.moveId === 'SWEEP') {
          py = 0.54;
          tPitch = -0.38;
          tYaw = inAct ? 1.1 : -0.5;
          rHipZ = inAct ? 1.48 : 0.2;
          rKneeZ = inAct ? -0.05 : -0.7;
          lHipZ = -0.45; lKneeZ = -1.1;
          slashAlpha = inAct ? 0.8 : 0;
          slashCol = 0x38e8ff;
        } else if (v.moveId === 'HEAVY') {
          py = 0.82;
          tPitch = inAct ? 0.48 : -0.18;
          tYaw = inAct ? 0.95 : -0.75;
          rShZ = inAct ? 1.85 : -0.45;
          rElZ = inAct ? 0.05 : 1.55;
          lHipZ = -0.45; rHipZ = 0.55;
          slashAlpha = inAct ? 0.92 : 0;
          slashCol = 0xff7b54;
        } else if (v.moveId === 'EX') {
          py = 0.84;
          tPitch = inAct ? 0.54 : -0.25;
          tYaw = inAct ? 0.35 : -0.85;
          rShZ = inAct ? 1.78 : -0.55; rElZ = inAct ? 0.05 : 1.65;
          lShZ = inAct ? 1.68 : -0.45; lElZ = inAct ? 0.05 : 1.65;
          slashAlpha = inAct ? 1.0 : 0.35;
          slashCol = 0xff3cac;
        }
      } else if (v.state === 'HITSTUN' || v.state === 'GUARD_CRACK') {
        py = 0.86;
        tPitch = -0.48;
        tYaw = -0.35;
        lShZ = 1.65; rShZ = 1.45; lElZ = 0.5; rElZ = 0.4;
      } else if (v.state === 'KO') {
        py = 0.22;
        tPitch = -1.48;
        lHipZ = -0.2; rHipZ = 0.1; lKneeZ = -0.2; rKneeZ = -0.3;
        lShZ = 2.4; rShZ = 2.1; lElZ = 0.2; rElZ = 0.2;
      }

      const snap = v.state === 'ATTACK' ? 0.55 : 0.30;
      rig.pelvis.position.y = lerp(rig.pelvis.position.y, py, snap);
      rig.torso.rotation.z = lerp(rig.torso.rotation.z, -tPitch, snap);
      rig.torso.rotation.y = lerp(rig.torso.rotation.y, tYaw, snap);
      rig.torso.rotation.x = lerp(rig.torso.rotation.x, tRoll, snap);

      rig.armL.sh.rotation.z = lerp(rig.armL.sh.rotation.z, lShZ, snap);
      rig.armL.elbow.rotation.z = lerp(rig.armL.elbow.rotation.z, lElZ, snap);
      rig.armR.sh.rotation.z = lerp(rig.armR.sh.rotation.z, rShZ, snap);
      rig.armR.elbow.rotation.z = lerp(rig.armR.elbow.rotation.z, rElZ, snap);

      rig.legL.hip.rotation.z = lerp(rig.legL.hip.rotation.z, lHipZ, snap);
      rig.legL.knee.rotation.z = lerp(rig.legL.knee.rotation.z, lKneeZ, snap);
      rig.legR.hip.rotation.z = lerp(rig.legR.hip.rotation.z, rHipZ, snap);
      rig.legR.knee.rotation.z = lerp(rig.legR.knee.rotation.z, rKneeZ, snap);

      // Guard Energy Shield Dome
      const shieldAlpha = v.state === 'GUARD' ? 0.55 : 0;
      rig.guardShield.material.opacity = lerp(rig.guardShield.material.opacity, shieldAlpha, 0.35);
      rig.guardShield.visible = rig.guardShield.material.opacity > 0.02;
      const gStress = v.guardEnabled ? 1 - v.guard / Math.max(1, v.maxGuard) : 0;
      rig.guardShield.material.color.setHex(gStress > 0.65 ? 0xf59e0b : 0x7dd3fc);

      // 3D Swept Energy Strike Arc
      rig.slashArc.material.opacity = lerp(rig.slashArc.material.opacity, slashAlpha, 0.45);
      rig.slashArc.material.color.setHex(slashCol);
      rig.slashArc.visible = rig.slashArc.material.opacity > 0.03;
      rig.slashArc.rotation.z = (v.stateFrame * 0.25) % (Math.PI * 2);

      // Update 6-segment 3D Verlet Waist Sash directly from engine physics nodes!
      if (v.sashNodes && v.sashNodes.length >= 6) {
        for (let i = 0; i < 6; i++) {
          const a = v.sashNodes[i];
          const b = v.sashNodes[i + 1];
          const seg = rig.sashSegs[i];
          seg.position.set(
            ((a.x + b.x) * 0.5) / 100,
            ((a.z + b.z) * 0.5) / 100,
            rig.root.position.z - 0.14
          );
          seg.rotation.z = Math.atan2(b.z - a.z, b.x - a.x);
        }
      }
    }

    // === DYNAMIC FULL-BODY 3D ANIMATION: THE COLOSSUS ===
    _animateColossus3D(engine) {
      const c = engine.colossus;
      const rig = this.colossusRig;
      const t = this.time;
      const f = c.facing;

      rig.root.position.set((c.x + c.hitshakeX) / 100, (c.z + c.hitshakeZ) / 100, 0);
      const desiredRotY = f >= 0 ? -0.20 : Math.PI + 0.20;
      rig.root.rotation.y = lerp(rig.root.rotation.y, desiredRotY, 0.25);

      let py = 1.06 + Math.sin(t * 2.8) * 0.025;
      let tPitch = 0.08;
      let tYaw = Math.sin(t * 1.4) * 0.08;
      let tRoll = 0;
      let lShZ = 0.52, lElZ = 1.25;
      let rShZ = 0.72, rElZ = 1.18;
      let lHipZ = -0.18, lKneeZ = -0.18;
      let rHipZ = 0.22, rKneeZ = -0.22;
      let overdriveHot = false;

      if (c.state === 'WALK') {
        const s = Math.sin(c.stateFrame * 0.20);
        py = 1.04 + Math.abs(s) * 0.04;
        tPitch = 0.14;
        tYaw = s * 0.16;
        lHipZ = s * 0.42; rHipZ = -s * 0.42;
        lKneeZ = -Math.max(0.08, -s * 0.5);
        rKneeZ = -Math.max(0.08, s * 0.5);
      } else if (c.state === 'GUARD') {
        // Iron Guard fortress stance: both colossal gauntlets braced across chest!
        py = 0.98;
        tPitch = 0.18;
        lShZ = 1.28; lElZ = 1.62;
        rShZ = 1.35; rElZ = 1.65;
      } else if (c.state === 'OFF_BALANCE') {
        // Stumbles off-axis in 3D, arms thrown wide open!
        const wob = Math.sin(c.stateFrame * 0.35) * 0.16;
        py = 0.94;
        tPitch = 0.52 + wob;
        tYaw = 0.65;
        tRoll = -0.28;
        lShZ = -0.65; lElZ = 0.35;
        rShZ = 2.15; rElZ = 0.25;
      } else if (c.state === 'HITSTUN') {
        py = 1.02;
        tPitch = -0.32;
        tYaw = -0.28;
        lShZ = 1.1; rShZ = 1.3;
      } else if (c.state === 'KO') {
        py = 0.28;
        tPitch = -1.50;
        lShZ = 2.4; rShZ = 2.2; lElZ = 0.15; rElZ = 0.15;
      } else if (c.state === 'ATTACK' && c.moveId) {
        const m = this.C.COLOSSUS_MOVES[c.moveId];
        const windP = Math.min(1, c.stateFrame / Math.max(1, m.startup));
        const inAct = c.stateFrame >= m.startup && c.stateFrame < m.startup + m.active + 5;
        const inRec = c.stateFrame >= m.startup + m.active + 5;

        if (c.moveId === 'BACKHAND') {
          if (!inAct && !inRec) {
            tYaw = -1.1 * windP;
            rShZ = 1.25; rElZ = 1.4;
          } else if (inAct) {
            tPitch = 0.28; tYaw = 1.15;
            rShZ = 1.68; rElZ = 0.08;
            lShZ = -0.4;
          } else {
            tYaw = 0.6; rShZ = 1.1; rElZ = 0.4;
          }
        } else if (c.moveId === 'HAYMAKER') {
          if (!inAct && !inRec) {
            tPitch = -0.22 * windP;
            tYaw = -1.15 * windP;
            rShZ = 2.55 * windP + 0.5;
            rElZ = 0.95;
          } else if (inAct) {
            tPitch = 0.38; tYaw = 1.12;
            rShZ = 1.62; rElZ = 0.12;
            lShZ = -0.55;
          } else {
            tPitch = 0.22; tYaw = 0.55; rShZ = 1.05;
          }
        } else if (c.moveId === 'SWEEP') {
          if (!inAct && !inRec) {
            py = 0.74;
            tPitch = 0.45;
            tYaw = -1.05 * windP;
            lHipZ = -0.52; lKneeZ = -0.75;
            rHipZ = 0.55; rKneeZ = -0.75;
            rShZ = -0.45; rElZ = 0.35;
          } else if (inAct) {
            py = 0.72;
            tPitch = 0.62; tYaw = 1.15;
            rShZ = 1.15; rElZ = 0.05;
            lHipZ = -0.55; lKneeZ = -0.75;
            rHipZ = 0.58; rKneeZ = -0.75;
          } else {
            py = 0.84; tPitch = 0.35; rShZ = 0.7;
          }
        } else if (c.moveId === 'OVERDRIVE') {
          overdriveHot = !inRec;
          if (!inAct && !inRec) {
            py = 1.12 + windP * 0.14;
            tPitch = -0.35 * windP;
            lShZ = 2.85 * windP + 0.35; lElZ = 0.45;
            rShZ = 2.85 * windP + 0.35; rElZ = 0.45;
          } else if (inAct) {
            py = 0.72;
            tPitch = 0.95;
            lShZ = 1.35; lElZ = 0.1;
            rShZ = 1.35; rElZ = 0.1;
            lHipZ = -0.5; lKneeZ = -0.8;
            rHipZ = 0.55; rKneeZ = -0.8;
          } else {
            py = 0.80; tPitch = 0.75;
            lShZ = 1.05; rShZ = 1.05;
          }
        } else if (c.moveId === 'FEINT_LOW') {
          if (c.stateFrame < m.feintSwitchFrame) {
            const fp = c.stateFrame / m.feintSwitchFrame;
            tPitch = -0.22 * fp; tYaw = -1.1 * fp;
            rShZ = 2.5 * fp + 0.5; rElZ = 0.95;
          } else if (!inAct && !inRec) {
            const lp = (c.stateFrame - m.feintSwitchFrame) / (m.startup - m.feintSwitchFrame);
            py = 0.74; tPitch = 0.48; tYaw = -1.0 * lp;
            lHipZ = -0.52; lKneeZ = -0.75; rHipZ = 0.55; rKneeZ = -0.75;
            rShZ = -0.45; rElZ = 0.35;
          } else if (inAct) {
            py = 0.72; tPitch = 0.62; tYaw = 1.15;
            rShZ = 1.15; rElZ = 0.05;
            lHipZ = -0.55; lKneeZ = -0.75; rHipZ = 0.58; rKneeZ = -0.75;
          } else {
            py = 0.84; tPitch = 0.35; rShZ = 0.7;
          }
        }
      }

      const snap = c.state === 'ATTACK' ? 0.38 : 0.22;
      rig.pelvis.position.y = lerp(rig.pelvis.position.y, py, snap);
      rig.torso.rotation.z = lerp(rig.torso.rotation.z, -tPitch, snap);
      rig.torso.rotation.y = lerp(rig.torso.rotation.y, tYaw, snap);
      rig.torso.rotation.x = lerp(rig.torso.rotation.x, tRoll, snap);

      rig.armL.sh.rotation.z = lerp(rig.armL.sh.rotation.z, lShZ, snap);
      rig.armL.elbow.rotation.z = lerp(rig.armL.elbow.rotation.z, lElZ, snap);
      rig.armR.sh.rotation.z = lerp(rig.armR.sh.rotation.z, rShZ, snap);
      rig.armR.elbow.rotation.z = lerp(rig.armR.elbow.rotation.z, rElZ, snap);

      rig.legL.hip.rotation.z = lerp(rig.legL.hip.rotation.z, lHipZ, snap);
      rig.legL.knee.rotation.z = lerp(rig.legL.knee.rotation.z, lKneeZ, snap);
      rig.legR.hip.rotation.z = lerp(rig.legR.hip.rotation.z, rHipZ, snap);
      rig.legR.knee.rotation.z = lerp(rig.legR.knee.rotation.z, rKneeZ, snap);

      // Reactor & Gauntlet Core Glow (Blue idle -> Blazing Magenta-White Overdrive -> Gold Stagger!)
      if (overdriveHot) {
        rig.glowMat.color.setHex(0xff3cac);
        rig.glowMat.emissive.setHex(0xff2a85);
        rig.glowMat.emissiveIntensity = 2.8;
      } else if (c.state === 'OFF_BALANCE') {
        rig.glowMat.color.setHex(0xffd166);
        rig.glowMat.emissive.setHex(0xf59e0b);
        rig.glowMat.emissiveIntensity = 2.2;
      } else {
        rig.glowMat.color.setHex(0x74c0fc);
        rig.glowMat.emissive.setHex(0x3b82f6);
        rig.glowMat.emissiveIntensity = 1.4;
      }

      // Hyper-Armor / Iron Guard Hex Dome Flash
      const domeTarget = c.armorFlashFrames > 0 ? 0.55 : c.state === 'GUARD' ? 0.24 : 0;
      rig.armorDome.material.opacity = lerp(rig.armorDome.material.opacity, domeTarget, 0.35);
      rig.armorDome.visible = rig.armorDome.material.opacity > 0.02;
      rig.armorDome.material.color.setHex(c.state === 'GUARD' ? 0x93c5fd : 0xffffff);
      rig.armorDome.rotation.y += 0.04;
    }

    _updateDynamicVFX3D(engine, dtSec, isVoid, isRedline) {
      const td = isVoid ? 0.35 : engine.globalTimeDilation;
      const posAttr = this.rainLines.geometry.attributes.position;
      const arr = posAttr.array;
      const windX = isRedline ? -1.8 : -1.1;
      this.rainLines.material.color.setHex(isRedline ? 0xffcfc6 : 0xbcd4ec);
      this.rainLines.material.opacity = isVoid ? 0.16 : td < 0.6 ? 0.58 : 0.34;

      for (let i = 0; i < this.rainCount; i++) {
        const d = this.rainData[i];
        d.y -= d.spd * dtSec * td;
        d.x += windX * dtSec * td;
        if (d.y < 0) {
          d.y = 5.6 + Math.random() * 1.4;
          d.x = this.camCur.x + (Math.random() - 0.5) * 14;
        }
        const idx = i * 6;
        arr[idx] = d.x;
        arr[idx + 1] = d.y;
        arr[idx + 2] = d.z;
        arr[idx + 3] = d.x - windX * 0.035;
        arr[idx + 4] = d.y + d.len;
        arr[idx + 5] = d.z;
      }
      posAttr.needsUpdate = true;

      // Sync 3D Puddle Ripple Rings
      for (let i = 0; i < this.rippleMeshes.length; i++) {
        const m = this.rippleMeshes[i];
        const r = engine.puddleRipples[i];
        if (!isVoid && r) {
          m.visible = true;
          m.position.set(r.x / 100, 0.014, (r.yOffset || 0) / 100);
          const sc = Math.max(0.2, r.radius / 18);
          m.scale.set(sc, 1, sc);
          m.material.opacity = Math.max(0, r.alpha * 0.65);
        } else {
          m.visible = false;
        }
      }

      // Sync 3D Impact Sparks & Debris
      for (let i = 0; i < this.sparkMeshes.length; i++) {
        const m = this.sparkMeshes[i];
        const p = engine.particles[i];
        if (p) {
          m.visible = true;
          m.position.set(p.x / 100, Math.max(0.03, p.z / 100), (i % 5 - 2) * 0.08);
          const sc = Math.max(0.3, (p.life / p.maxLife) * (p.size / 2.2));
          m.scale.setScalar(sc);
          m.material.color.set(p.color);
          m.rotation.x += 0.25;
          m.rotation.y += 0.2;
        } else {
          m.visible = false;
        }
      }

      // Sync 3D Eroding Overdrive Concrete Craters
      for (let i = 0; i < this.craterMeshes.length; i++) {
        const g = this.craterMeshes[i];
        const cr = engine.impactCracks[i];
        if (!isVoid && cr) {
          const erode = Math.max(0, (cr.age - cr.maxAge * 0.45) / (cr.maxAge * 0.55));
          const sc = Math.max(0.01, 1 - erode);
          g.visible = true;
          g.position.set(cr.x / 100, 0.015, 0);
          g.scale.set(sc, 1, sc);
        } else {
          g.visible = false;
        }
      }
    }

    // === TRUE 2.5D DYNAMIC 3D CAMERA CINEMATOGRAPHY ===
    _updateCamera3D(engine, isVoid) {
      const cam = engine.camera;
      const cur = this.camCur;
      const aspect = this.width / Math.max(1, this.height);
      const isPortrait = aspect < 1.05;
      const isShort = this.height < 520;

      // Guarantee horizontal framing on narrow / portrait viewports so NEITHER fighter is ever cropped!
      const sepM = Math.abs(engine.colossus.x - engine.viper.x) / 100;
      const vFovRad = (this.camera.fov * Math.PI) / 180;
      const tanHalfH = Math.tan(vFovRad * 0.5) * Math.max(0.42, aspect);
      const reqHalfSpan = Math.max(2.35, sepM * 0.5 + 1.35);
      const minFitZ = reqHalfSpan / Math.max(0.22, tanHalfH);

      if (isVoid) {
        // Heroic Chiaroscuro Void orbit showing FULL 3D sculpted fighters cleanly ABOVE the bottom dock!
        const orbit = Math.sin(this.time * 0.42) * 0.50;
        const baseVoidZ = isShort ? 6.65 : 6.25;
        const targetVoidZ = Math.max(baseVoidZ, minFitZ * 1.06);
        cur.x = lerp(cur.x, orbit, 0.08);
        cur.y = lerp(cur.y, isShort ? 1.52 : 1.58, 0.08);
        cur.z = lerp(cur.z, targetVoidZ, 0.08);
        cur.lx = lerp(cur.lx, 0, 0.08);
        // Aiming slightly lower raises the fighters cleanly above .void-dock so boots & heads never clip!
        cur.ly = lerp(cur.ly, isPortrait ? 0.85 : isShort ? 0.56 : 0.68, 0.08);
        cur.lz = 0;
        cur.roll = lerp(cur.roll, 0, 0.1);
      } else {
        const midX = cam.x / 100;
        const baseDollyZ = Math.max(5.15, (cam.y / 100) * 1.24);
        const fittedZ = Math.max(baseDollyZ, minFitZ * (isPortrait ? 1.04 : 0.96));
        const slipActive = cam.slipZoomTimer > 0;

        // Subtle true-2.5D perspective parallax orbit + dramatic 15° Guided Slip camera swoop!
        const parallaxOffset = -midX * 0.13;
        const slipSwing = slipActive ? engine.viper.facing * 0.84 : 0;
        const targetX = midX + parallaxOffset + slipSwing + cam.shakeX * 0.018;
        const targetY = (slipActive ? 1.24 : isPortrait ? 1.62 : 1.58) + cam.shakeZ * 0.015;
        const targetZ = slipActive ? Math.max(3.85, fittedZ * 0.78) : fittedZ;

        const rate = slipActive ? 0.18 : 0.12;
        cur.x = lerp(cur.x, targetX, rate);
        cur.y = lerp(cur.y, targetY, rate);
        cur.z = lerp(cur.z, targetZ, rate);
        cur.lx = lerp(cur.lx, midX + (slipActive ? engine.viper.facing * 0.24 : 0), rate);
        // Slightly elevated lookAt pushes characters cleanly down away from top HP bars & toolbar!
        cur.ly = lerp(cur.ly, slipActive ? 1.12 : isPortrait ? 0.96 : 1.24, rate);
        cur.lz = 0;
        cur.roll = lerp(cur.roll, slipActive ? -0.045 * engine.viper.facing : 0, 0.15);
      }

      this.camera.position.set(cur.x, cur.y, cur.z);
      this.camera.lookAt(cur.lx, cur.ly, cur.lz);
      if (Math.abs(cur.roll) > 0.001) {
        this.camera.rotateZ(cur.roll);
      }
    }

    // Project 3D world cm (wx, wy, wz) -> exact 2D screen pixel on overlay canvas!
    worldCmToScreen(wx, wy, wz) {
      this._tmpVec.set(wx / 100, wz / 100, wy / 100);
      this._tmpVec.project(this.camera);
      return {
        x: (this._tmpVec.x * 0.5 + 0.5) * this.width,
        y: (-this._tmpVec.y * 0.5 + 0.5) * this.height
      };
    }

    // === 2D PROJECTED TACTICAL OVERLAY (Double-Coded Telegraphs, Floating Numbers, Hitboxes, Fringe) ===
    _renderOverlay2D(engine, isVoid, isRedline) {
      const ctx = this.octx;
      const w = this.width;
      const h = this.height;
      ctx.clearRect(0, 0, w, h);
      if (isVoid) return;

      // 1. Off-Balance Stagger Countdown Ring above Colossus
      const c = engine.colossus;
      if (c.offBalanceFrames > 0) {
        const rp = this.worldCmToScreen(c.x, 0, 245);
        const frac = Math.min(1, c.offBalanceFrames / 66);
        ctx.save();
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
        ctx.stroke();
        ctx.font = '800 12px ui-monospace, Menlo, monospace';
        ctx.fillStyle = '#ffd166';
        ctx.textAlign = 'center';
        ctx.fillText(`STAGGER ${c.offBalanceFrames}f`, rp.x, rp.y - 24);
        ctx.restore();
      }

      // 2. Double-Coded Colorblind-Safe Attack Telegraphs locked in 3D space!
      this._renderDoubleCodedTelegraphs(ctx, engine);

      // 3. Floating Damage & Combat Callouts
      ctx.save();
      ctx.textAlign = 'center';
      for (let i = 0; i < engine.floatingTexts.length; i++) {
        const ft = engine.floatingTexts[i];
        const pt = this.worldCmToScreen(ft.x, 0, ft.z);
        const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.8);
        ctx.globalAlpha = alpha;
        const size = Math.round(15 * ft.scale);
        ctx.font = `900 ${size}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = 'rgba(0,0,0,0.85)';
        ctx.fillText(ft.text, pt.x + 1.5, pt.y + 1.5);
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, pt.x, pt.y);
      }
      ctx.restore();

      // 4. Training Mode 2D Virtual AABBs projected cleanly onto the 3D combat plane!
      if (engine.trainingMode) {
        this._renderTrainingBoxes(ctx, engine);
      }

      // 5. Guided Slip Slow-Mo Vignette, Impact Flash & Strict Scene Fringe
      if (engine.globalTimeDilation < 0.85) {
        const str = (1 - engine.globalTimeDilation) * 0.30;
        const g = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.22, w * 0.5, h * 0.5, w * 0.65);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, `rgba(14, 116, 144, ${str})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
      if (engine.screenFlash > 0.01) {
        ctx.save();
        ctx.globalAlpha = engine.screenFlash * 0.30;
        ctx.fillStyle = engine.screenFlashColor;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      if (engine.sceneFringe > 0.04) {
        const shift = Math.round(engine.sceneFringe * 9);
        ctx.save();
        ctx.globalAlpha = engine.sceneFringe * 0.26;
        ctx.fillStyle = '#ff0044';
        ctx.fillRect(0, 0, shift * 1.5, h);
        ctx.fillStyle = '#00e5ff';
        ctx.fillRect(w - shift * 1.5, 0, shift * 1.5, h);
        ctx.restore();
      }
      void isRedline;
    }

    _renderDoubleCodedTelegraphs(ctx, engine) {
      const c = engine.colossus;
      if (c.state !== 'ATTACK' || !c.moveId) return;
      const m = this.C.COLOSSUS_MOVES[c.moveId];
      if (c.stateFrame < m.telegraphFrame || c.stateFrame >= m.startup + m.active) return;

      const isFakePhase = m.feintSwitchFrame && c.stateFrame < m.feintSwitchFrame;
      const displayHeight = isFakePhase ? m.fakeHeight : m.height;
      const color = this.telegraphColors[displayHeight] || '#ffd166';
      const progress = Math.min(1, c.stateFrame / m.startup);

      ctx.save();
      if (displayHeight === 'HIGH') {
        const tp = this.worldCmToScreen(c.x + c.facing * 50, 0, 238);
        const r = 20 + progress * 12;
        ctx.translate(tp.x, tp.y);
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 2.0);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(0, 0, r * 2.0, 0, Math.PI * 2); ctx.fill();

        ctx.fillStyle = '#ffffff'; ctx.strokeStyle = color; ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, -r); ctx.lineTo(r * 0.55, 0); ctx.lineTo(0, r); ctx.lineTo(-r * 0.55, 0);
        ctx.closePath(); ctx.fill(); ctx.stroke();

        ctx.strokeStyle = color; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.arc(0, 0, r * 1.25, -Math.PI * 0.85, -Math.PI * 0.15); ctx.stroke();
        this._drawTelegraphTag(ctx, 0, -r - 12, 'HIGH · DUCK', color);
      } else if (displayHeight === 'MID') {
        const tp = this.worldCmToScreen(c.x + c.facing * 68, 0, 142);
        const r = 22 + progress * 10;
        ctx.translate(tp.x, tp.y);
        const spread = r * (1.4 - progress * 0.6);
        ctx.strokeStyle = color; ctx.lineWidth = 4;
        [-1, 1].forEach((side) => {
          ctx.beginPath();
          ctx.moveTo(side * (spread + 8), -r * 0.7);
          ctx.lineTo(side * spread, -r * 0.7);
          ctx.lineTo(side * spread, r * 0.7);
          ctx.lineTo(side * (spread + 8), r * 0.7);
          ctx.stroke();
        });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-spread * 0.65, -2.5, spread * 1.3, 5);
        this._drawTelegraphTag(ctx, 0, -r - 12, 'MID · WEAVE', color);
      } else if (displayHeight === 'LOW') {
        const tp = this.worldCmToScreen(c.x + c.facing * 92, 0, 14);
        const rx = 48 + progress * 28;
        const ry = rx * 0.30;
        ctx.translate(tp.x, tp.y);
        ctx.strokeStyle = color; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(0, 0, rx * progress, ry * progress, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = color; ctx.lineWidth = 3.5;
        [-12, -24].forEach((cy) => {
          ctx.beginPath(); ctx.moveTo(-13, cy + 8); ctx.lineTo(0, cy); ctx.lineTo(13, cy + 8); ctx.stroke();
        });
        this._drawTelegraphTag(ctx, 0, -36, m.feintSwitchFrame ? 'FEINT → LOW · HOP!' : 'LOW · HOP', color);
      } else if (displayHeight === 'UNBLOCKABLE') {
        const tp = this.worldCmToScreen(c.x + c.facing * 52, 0, 206);
        const r = 26 + progress * 18;
        ctx.translate(tp.x, tp.y);
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, r * 1.9);
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.32, color); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(0, 0, r * 1.9, 0, Math.PI * 2); ctx.fill();

        ctx.strokeStyle = color; ctx.fillStyle = '#ffffff'; ctx.lineWidth = 3;
        ctx.beginPath();
        for (let i = 0; i < 16; i++) {
          const ang = (i * Math.PI) / 8 + this.time * 3.5;
          const rad = i % 2 === 0 ? r * 1.2 : r * 0.45;
          if (i === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        ctx.closePath(); ctx.fill(); ctx.stroke();
        this._drawTelegraphTag(ctx, 0, -r * 1.3 - 10, 'UNBLOCKABLE · SLIP!', color);
      }
      ctx.restore();
    }

    _drawTelegraphTag(ctx, x, y, text, color) {
      ctx.font = '800 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      const tw = ctx.measureText(text).width + 12;
      ctx.fillStyle = 'rgba(6, 10, 16, 0.88)';
      ctx.fillRect(x - tw * 0.5, y - 13, tw, 17);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(x - tw * 0.5, y - 13, tw, 17);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(text, x, y - 1);
    }

    _renderTrainingBoxes(ctx, engine) {
      const boxes = engine.getBoxes();
      const drawBox = (b, fill, stroke, label, dashed = false) => {
        if (!b) return;
        const pBL = this.worldCmToScreen(b.minX, 0, b.minZ);
        const pTR = this.worldCmToScreen(b.maxX, 0, b.maxZ);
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
          ctx.font = '700 10px ui-monospace, Menlo, monospace';
          ctx.fillStyle = stroke;
          ctx.fillText(label, x + 4, y + 12);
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
  }

  RS.RooftopRenderer = RooftopRenderer;
})(window);
