// Canvas renderer: terrain, entities, effects, fog of war, minimap. All art is procedural.
(function () {
  'use strict';
  const R = window.RTS, T = R.TILE;

  const PALETTES = {
    grass: { ground: [98, 31, 27], hueVar: 22, litVar: 9, water: [207, 50, 27], shore: 'rgba(214,201,150,.55)', glint: 'rgba(255,255,255,.07)',
      speckA: 'rgba(255,255,200,.07)', speckB: 'rgba(0,0,0,.09)', tree: [118, 38, 15], rock: [30, 6, 38],
      road: 'rgba(96,78,50,.55)', roadLite: 'rgba(150,125,85,.45)', rut: 'rgba(60,45,25,.35)' },
    desert: { ground: [38, 42, 50], hueVar: 10, litVar: 12, water: [188, 48, 31], shore: 'rgba(110,90,55,.5)', glint: 'rgba(255,255,255,.1)',
      speckA: 'rgba(255,245,210,.12)', speckB: 'rgba(90,60,20,.12)', tree: [95, 40, 24], rock: [22, 30, 36],
      road: 'rgba(120,92,58,.5)', roadLite: 'rgba(205,180,130,.35)', rut: 'rgba(80,58,30,.35)' },
    islands: { ground: [104, 38, 31], hueVar: 20, litVar: 9, water: [194, 62, 32], shore: 'rgba(240,226,176,.8)', glint: 'rgba(255,255,255,.12)', sand: [44, 48, 62],
      speckA: 'rgba(255,255,210,.09)', speckB: 'rgba(0,0,0,.08)', tree: [100, 42, 22], rock: [30, 10, 40],
      road: 'rgba(120,100,60,.5)', roadLite: 'rgba(170,145,95,.4)', rut: 'rgba(60,45,25,.35)' },
    snow: { ground: [208, 16, 76], hueVar: 8, litVar: 10, water: [212, 42, 30], shore: 'rgba(225,240,255,.75)', glint: 'rgba(255,255,255,.14)',
      speckA: 'rgba(255,255,255,.3)', speckB: 'rgba(90,110,140,.1)', tree: [150, 28, 15], rock: [215, 8, 42],
      road: 'rgba(110,100,92,.5)', roadLite: 'rgba(150,140,128,.4)', rut: 'rgba(70,62,55,.35)' }
  };

  // how much each battle sound heats up the music (music.js)
  const HEAT = { shot: 0.012, cannon: 0.04, rocket: 0.035, arty: 0.05, flame: 0.02, boom: 0.06, die: 0.03, bigboom: 0.25, nuke: 1, jet: 0.3 };

  R.Renderer = class {
    constructor(canvas, mm, sim, me) {
      this.cv = canvas; this.g = canvas.getContext('2d');
      this.mm = mm; this.mg = mm.getContext('2d');
      this.sim = sim; this.me = me;
      this.cam = { x: 0, y: 0 }; this.fx = []; this.fxTop = []; this.pings = []; this.beacons = []; this.marks = []; this.bombers = []; this.guide = null; this.simT = 0; this.time = 0; this.fogV = -1; this.frame = 0;
      this.pt = new R.Particles(sim.theme);   // debris, smoke and light (particles.js)
      this.wx = new R.Weather(sim);           // rain, snow, sandstorms, day and night (weather.js)
      this.trauma = 0;   // screen shake, 0..1: added by explosions, decays every frame. Cosmetic only, the sim never sees it.
      this.calm = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      this.buildTerrain();
      this.fogCv = document.createElement('canvas'); this.fogCv.width = sim.W; this.fogCv.height = sim.H;
      this.fogG = this.fogCv.getContext('2d'); this.fogImg = this.fogG.createImageData(sim.W, sim.H);
      this.mmTerrain = document.createElement('canvas'); this.mmTerrain.width = mm.width; this.mmTerrain.height = mm.height;
      this.mmTerrain.getContext('2d').drawImage(this.terrain, 0, 0, mm.width, mm.height);
      this.resize();
    }
    resize() {
      const d = window.devicePixelRatio || 1;
      this.vw = window.innerWidth; this.vh = window.innerHeight; this.dpr = d;
      this.cv.width = Math.round(this.vw * d); this.cv.height = Math.round(this.vh * d);
      // vignette: corners a little darker, drawn once per size and stamped over the battlefield each frame
      const v = this.vig = document.createElement('canvas'); v.width = this.vw; v.height = this.vh;
      const vg = v.getContext('2d'), cx = this.vw / 2, cy = (this.vh - 200) / 2, rr = Math.hypot(this.vw, this.vh) * 0.62;
      const gr = vg.createRadialGradient(cx, cy, rr * 0.45, cx, cy, rr);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,.42)');
      vg.fillStyle = gr; vg.fillRect(0, 0, this.vw, this.vh);
      this.clampCam();
    }
    clampCam() {
      const s = this.sim, c = this.cam;
      c.x = Math.max(0, Math.min(s.W * T - this.vw, c.x));
      c.y = Math.max(-44, Math.min(s.H * T - this.vh + 244, c.y));
    }
    center(x, y) { this.cam.x = x * T - this.vw / 2; this.cam.y = y * T - (this.vh - 200) / 2; this.clampCam(); }
    // how far (px) a world point is outside the view; 0 when on screen
    offBy(x, y) {
      const sx = x * T - this.cam.x, sy = y * T - this.cam.y;
      const dx = sx < 0 ? -sx : sx > this.vw ? sx - this.vw : 0, dy = sy < 0 ? -sy : sy > this.vh ? sy - this.vh : 0;
      return Math.hypot(dx, dy);
    }
    // a battlefield sound at a world point: panned by screen position, quieter and muffled the farther off screen it is
    sfx(n, x, y, reach) {
      reach = reach || 450;
      const d = this.offBy(x, y);
      if (d > reach) return;
      const sx = x * T - this.cam.x, pan = Math.max(-1, Math.min(1, sx / this.vw * 2 - 1)) * 0.7;
      R.Snd.play(n, { pan, vol: d ? 0.75 * (1 - d / reach) : 1, muffle: d > 0 });
      if (R.Music) R.Music.add((HEAT[n] || 0) * (d ? 0.5 : 1));   // what you can hear drives the music
    }
    // shake the camera; amt 0..1, fading with distance from the view
    shake(x, y, amt) {
      if (this.calm) return;
      const d = this.offBy(x, y);
      if (d < 700) this.trauma = Math.min(1, this.trauma + amt * (1 - d / 700));
    }
    dispose() { this.wx.dispose(); }
    onScreen(x, y, m) {
      const c = this.cam; m = m || 64;
      return x * T > c.x - m && x * T < c.x + this.vw + m && y * T > c.y - m && y * T < c.y + this.vh + m;
    }

    buildTerrain() {
      const s = this.sim, W = s.W, H = s.H, c = document.createElement('canvas');
      c.width = W * T; c.height = H * T;
      const g = c.getContext('2d'), rnd = R.rng32(s.seed + 99), ter = s.terrain;
      const P = PALETTES[s.theme] || PALETTES.grass;
      const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? 0 : ter[y * W + x];
      const big = R.noiseGrid(rnd, W, 7), fine = R.noiseGrid(rnd, W, 2.2);
      // ground: smooth large patches + fine variation, drawn in half-tile blocks so no checkerboard
      const h2 = T / 2;
      for (let y = 0; y < H * 2; y++) for (let x = 0; x < W * 2; x++) {
        const tx = x >> 1, ty = y >> 1, n = big(x / 2, y / 2) * 0.7 + fine(x / 2, y / 2) * 0.3;
        // a sandy beach wherever land meets the sea
        const beach = P.sand && ter[ty * W + tx] !== 1 && (at(tx - 1, ty) === 1 || at(tx + 1, ty) === 1 || at(tx, ty - 1) === 1 || at(tx, ty + 1) === 1);
        if (beach) g.fillStyle = `hsl(${P.sand[0]},${P.sand[1]}%,${P.sand[2] + (n - 0.5) * 9}%)`;
        else if (ter[ty * W + tx] === 1) g.fillStyle = `hsl(${P.water[0]},${P.water[1]}%,${P.water[2] + (n - 0.5) * 7}%)`;
        else g.fillStyle = `hsl(${P.ground[0] + (n - 0.5) * P.hueVar},${P.ground[1] + (n - 0.5) * 10}%,${P.ground[2] + (n - 0.5) * P.litVar + (rnd() - 0.5) * 1.5}%)`;
        g.fillRect(x * h2, y * h2, h2, h2);
      }
      const onLand = (x, y) => at((x / T) | 0, (y / T) | 0) !== 1;
      for (let i = 0; i < W * H * 3; i++) {   // speckle
        const x = rnd() * W * T, y = rnd() * H * T;
        if (!onLand(x, y)) continue;
        g.fillStyle = rnd() < 0.5 ? P.speckA : P.speckB;
        g.fillRect(x, y, 2 + rnd() * 3, 1.5 + rnd() * 2);
      }
      for (let i = 0; i < W * H * 0.7; i++) {   // theme detail
        const x = rnd() * W * T, y = rnd() * H * T;
        if (!onLand(x, y)) continue;
        if (s.theme === 'desert') {          // dune ripples
          g.strokeStyle = rnd() < 0.5 ? 'rgba(255,240,200,.16)' : 'rgba(90,60,20,.13)'; g.lineWidth = 1.5;
          const len = 14 + rnd() * 26;
          g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + len / 2, y - 4 - rnd() * 4, x + len, y + rnd() * 3); g.stroke();
        } else if (s.theme === 'snow') {     // drifts
          g.fillStyle = rnd() < 0.6 ? 'rgba(255,255,255,.22)' : 'rgba(110,140,180,.13)';
          g.beginPath(); g.ellipse(x, y, 8 + rnd() * 16, 3 + rnd() * 4, rnd() * 0.6 - 0.3, 0, 7); g.fill();
        } else {                             // grass tufts
          g.strokeStyle = rnd() < 0.5 ? 'rgba(20,50,10,.3)' : 'rgba(190,220,120,.16)'; g.lineWidth = 1;
          g.beginPath();
          for (let k = -1; k <= 1; k++) { g.moveTo(x + k * 2, y); g.lineTo(x + k * 3.5, y - 4 - rnd() * 3); }
          g.stroke();
        }
      }
      // supply road between the two bases
      if (s.road && s.road.length > 1) {
        g.lineCap = 'round'; g.lineJoin = 'round';
        const line = () => { g.beginPath(); g.moveTo(s.roadFrom.x * T, s.roadFrom.y * T); for (const p of s.road) g.lineTo(p.x * T, p.y * T); g.stroke(); };
        g.strokeStyle = P.road; g.lineWidth = 24; line();
        g.strokeStyle = P.roadLite; g.lineWidth = 15; line();
        g.strokeStyle = P.rut; g.lineWidth = 1.5; g.setLineDash([9, 7]);
        g.save(); g.translate(-4, -4); line(); g.translate(8, 8); line(); g.restore();
        g.setLineDash([]); g.lineCap = 'butt'; g.lineJoin = 'miter';
      }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {   // shorelines
        if (ter[y * W + x] !== 1) continue;
        g.fillStyle = P.shore;
        if (at(x, y - 1) !== 1) g.fillRect(x * T, y * T, T, 4);
        if (at(x, y + 1) !== 1) g.fillRect(x * T, y * T + T - 4, T, 4);
        if (at(x - 1, y) !== 1) g.fillRect(x * T, y * T, 4, T);
        if (at(x + 1, y) !== 1) g.fillRect(x * T + T - 4, y * T, 4, T);
        g.fillStyle = P.glint;
        g.fillRect(x * T + rnd() * 16, y * T + 6 + rnd() * 18, 10 + rnd() * 8, 2);
      }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const t = ter[y * W + x], px = x * T, py = y * T;
        if (t === 2) {
          for (let k = 0; k < 3; k++) {
            const cx = px + 8 + rnd() * 16, cy = py + 8 + rnd() * 16, r = 9 + rnd() * 6;
            g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.arc(cx + 3, cy + 4, r, 0, 7); g.fill();
            const col = `hsl(${P.tree[0] + rnd() * 20},${P.tree[1] + rnd() * 10}%,${P.tree[2] + rnd() * 7}%)`;
            if (s.theme === 'desert' || s.theme === 'islands') {        // palm: radiating fronds
              g.strokeStyle = col; g.lineWidth = 3.5; g.lineCap = 'round';
              for (let a = 0; a < 6; a++) { const an = a * 1.047 + rnd(); g.beginPath(); g.moveTo(cx, cy); g.quadraticCurveTo(cx + Math.cos(an) * r * 0.7, cy + Math.sin(an) * r * 0.7 - 2, cx + Math.cos(an) * r, cy + Math.sin(an) * r); g.stroke(); }
              g.lineCap = 'butt'; g.fillStyle = '#5a4020'; g.beginPath(); g.arc(cx, cy, 2.5, 0, 7); g.fill();
            } else if (s.theme === 'snow') {   // pine with snow cap
              g.fillStyle = col; g.beginPath();
              for (let a = 0; a < 8; a++) { const an = a * 0.785, rr = a % 2 ? r * 0.55 : r; g.lineTo(cx + Math.cos(an) * rr, cy + Math.sin(an) * rr); }
              g.closePath(); g.fill();
              g.fillStyle = 'rgba(245,250,255,.85)'; g.beginPath(); g.arc(cx - 1, cy - 1, r * 0.42, 0, 7); g.fill();
            } else {
              g.fillStyle = col; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill();
              g.fillStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.arc(cx - r * 0.3, cy - r * 0.3, r * 0.45, 0, 7); g.fill();
            }
          }
        } else if (t === 3) {
          g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(px + 18, py + 20, 13, 9, 0, 0, 7); g.fill();
          g.fillStyle = `hsl(${P.rock[0]},${P.rock[1]}%,${P.rock[2] + rnd() * 10}%)`;
          g.beginPath(); g.moveTo(px + 4, py + 22); g.lineTo(px + 9, py + 8); g.lineTo(px + 20, py + 4); g.lineTo(px + 28, py + 14); g.lineTo(px + 25, py + 26); g.lineTo(px + 10, py + 28); g.closePath(); g.fill();
          g.fillStyle = s.theme === 'snow' ? 'rgba(255,255,255,.7)' : 'rgba(255,255,255,.14)';
          g.beginPath(); g.moveTo(px + 9, py + 8); g.lineTo(px + 20, py + 4); g.lineTo(px + 17, py + 14); g.closePath(); g.fill();
        }
      }
      this.terrain = c; this.tg = g;
    }
    // permanent battle scar painted into the ground
    scorch(x, y, size) {
      const g = this.tg, px = x * T, py = y * T, r = Math.max(10, size * T * 0.8);
      const gr = g.createRadialGradient(px, py, r * 0.15, px, py, r);
      gr.addColorStop(0, 'rgba(15,12,10,.6)'); gr.addColorStop(0.6, 'rgba(30,24,18,.3)'); gr.addColorStop(1, 'rgba(30,24,18,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(px, py, r, 0, 7); g.fill();
      g.fillStyle = 'rgba(10,8,6,.5)';
      for (let k = 0; k < 6; k++) { const a = k * 1.1 + x * 7 + y * 3, d = r * (0.3 + 0.5 * ((k * 37 % 10) / 10)); g.fillRect(px + Math.cos(a) * d, py + Math.sin(a) * d, 2.5, 2.5); }
    }

    // ----- sim events -> effects -----
    onEvent(ev) {
      const s = this.sim, me = s.players[this.me];
      const seen = (x, y) => me.visible[(y | 0) * s.W + (x | 0)] === 1;
      switch (ev.type) {
        case 'bullet': if (seen(ev.x, ev.y) || seen(ev.tx, ev.ty)) { this.fx.push({ k: 'tracer', x: ev.x, y: ev.y, tx: ev.tx, ty: ev.ty, t: 0, life: 0.09 }); this.sfx('shot', ev.x, ev.y, 250);
          if (this.onScreen(ev.x, ev.y)) { this.pt.light(ev.x * T, ev.y * T, 26, R.LIGHT.flash, 0.45, 0.06); if (Math.random() < 0.45) this.pt.sparks(ev.tx * T, ev.ty * T, 2, 110); } } break;
        case 'beam': if (seen(ev.x, ev.y) || seen(ev.tx, ev.ty)) { this.fx.push({ k: 'beam', x: ev.x, y: ev.y, tx: ev.tx, ty: ev.ty, t: 0, life: 0.3 });
          this.pt.light(ev.tx * T, ev.ty * T, 46, R.LIGHT.cyan, 0.7, 0.3); this.pt.sparks(ev.tx * T, ev.ty * T, 4, 140); } break;
        case 'fire':
          if (seen(ev.x, ev.y)) {
            if (ev.look === 'flame') { this.sfx('flame', ev.x, ev.y); break; }
            this.fx.push({ k: 'flash', x: ev.x, y: ev.y, t: 0, life: 0.1 }); this.sfx(ev.dtype === 'rocket' ? 'rocket' : ev.dtype === 'explosive' ? 'arty' : 'cannon', ev.x, ev.y);
            if (this.onScreen(ev.x, ev.y)) {   // muzzle blast: a flash of light and a puff of gun smoke
              const big = ev.dtype !== 'rocket';
              this.pt.light(ev.x * T, ev.y * T, big ? 70 : 44, R.LIGHT.flash, 0.75, 0.12);
              this.pt.smoke(ev.x * T, ev.y * T, big ? 3 : 1, big ? 8 : 6, 120, 1.1);
            }
          }
          break;
        case 'boom': if (ev.look === 'flame') { if (seen(ev.x, ev.y)) { this.fx.push({ k: 'burn', x: ev.x, y: ev.y, size: ev.size, t: 0, life: 0.6 }); this.pt.light(ev.x * T, ev.y * T, ev.size * T * 2 + 30, R.LIGHT.fire, 0.6, 0.5); if (Math.random() < 0.5) this.pt.embers(ev.x * T, ev.y * T, 2, ev.size * T * 0.4); } break; }
          if (seen(ev.x, ev.y)) { this.fx.push({ k: 'boom', x: ev.x, y: ev.y, size: ev.size, t: 0, life: 0.35 });
            if (this.onScreen(ev.x, ev.y)) { if (ev.size > 0.5) this.pt.explode(ev.x * T, ev.y * T, ev.size, T); else { this.pt.light(ev.x * T, ev.y * T, 40, R.LIGHT.flash, 0.55, 0.15); this.pt.smoke(ev.x * T, ev.y * T, 1, 6, 80, 0.9); this.pt.sparks(ev.x * T, ev.y * T, 3, 120); } } if (ev.size > 0.5) { this.scorch(ev.x, ev.y, ev.size * 0.6); this.sfx('boom', ev.x, ev.y, 600); this.shake(ev.x, ev.y, 0.1 * ev.size); } } break;
        case 'strike': {    // superweapon inbound: everyone sees where it will land
          // timed in sim ticks, so the countdown and the bomber keep pace with the game at any speed or paused
          const t0 = s.tick, line = ev.line || 0;
          this.marks.push({ x: ev.x, y: ev.y, r: line ? ev.radius - line / 2 : ev.radius, len: line, dx: ev.dx || 1, dy: ev.dy || 0, t0, end: t0 + R.STRIKE_WARN, col: s.players[ev.owner].color });
          if (ev.look === 'bomb') {
            // the bomber crosses the aim point as the middle bomb falls; tiles per tick from the bomb spacing
            const mid = R.STRIKE_WARN + ev.gap * (ev.n - 1) / 2, speed = line / Math.max(1, ev.n - 1) / ev.gap;
            this.bombers.push({ x: ev.x, y: ev.y, dx: ev.dx, dy: ev.dy, t0, mid, speed });
            this.sfx('jet', ev.x, ev.y, 2500);
          }
          break;
        }
        case 'blast': {     // superweapon impact: drawn above the fog, so the attacker sees it land too
          const big = ev.look === 'nuke' || ev.look === 'beam';
          this.fxTop.push({ k: ev.look === 'flame' ? 'burn' : 'boom', x: ev.x, y: ev.y, size: ev.size * (big ? 1.25 : 1), t: 0, life: big ? 1.4 : ev.look === 'flame' ? 0.9 : 0.55 });
          if (ev.look === 'beam') this.fxTop.push({ k: 'lance', x: ev.x, y: ev.y, t: 0, life: 0.7 });
          if (big) this.fxTop.push({ k: 'ring', x: ev.x, y: ev.y, size: ev.size * 1.6, t: 0, life: 0.9 });
          this.scorch(ev.x, ev.y, ev.size * (ev.look === 'flame' ? 0.5 : 0.9));
          if (big) this.pt.nuke(ev.x * T, ev.y * T, ev.size, T);
          else if (ev.look === 'flame') { this.pt.light(ev.x * T, ev.y * T, ev.size * T * 2.2, R.LIGHT.fire, 0.8, 0.9, true); this.pt.embers(ev.x * T, ev.y * T, 6, ev.size * T * 0.6, true); this.pt.smoke(ev.x * T, ev.y * T, 2, ev.size * T * 0.25, 45, 2.5, true); }
          else this.pt.explode(ev.x * T, ev.y * T, ev.size * 0.6, T, false, true);
          this.sfx(big ? 'nuke' : ev.look === 'flame' ? 'flame' : 'boom', ev.x, ev.y, big ? 2500 : 1000);
          this.shake(ev.x, ev.y, big ? 0.95 : ev.look === 'flame' ? 0.08 : ev.look === 'bomb' ? 0.32 : 0.28);
          break;
        }
        case 'power': {
          const mine = !s.hostile(this.me, ev.owner);
          if (!mine && !(ev.key !== 'spy' && seen(ev.x, ev.y))) break;
          this.fxTop.push({ k: 'ring', x: ev.x, y: ev.y, size: (ev.r || 2) * 1.05, t: 0, life: 0.9 });
          if (ev.key === 'spy') { const mid = 40; this.bombers.push({ x: ev.x, y: ev.y, dx: 1, dy: 0, t0: s.tick, mid, speed: 0.45, small: 1 }); }
          if (ev.key !== 'repair') this.sfx('jet', ev.x, ev.y, 1500);
          break;
        }
        case 'promote':
          if (ev.owner === this.me) { this.fx.push({ k: 'promo', x: ev.x, y: ev.y, t: 0, life: 1.6, label: R.RANKS[ev.rank] + '!' }); if (this.onScreen(ev.x, ev.y)) R.Snd.play('promo'); }
          break;
        case 'death':
          if (seen(ev.x, ev.y)) {
            this.fx.push({ k: 'boom', x: ev.x, y: ev.y, size: ev.size, t: 0, life: ev.bld ? 0.8 : 0.5 });
            if (ev.bld || ev.size > 0.7) this.scorch(ev.x, ev.y, ev.size);
            if (this.offBy(ev.x, ev.y) < 150) {
              this.pt.explode(ev.x * T, ev.y * T, ev.size, T, ev.bld);
              if (!ev.bld && ev.size > 0.85) this.pt.smoulder(ev.x * T, ev.y * T, ev.size * T * 0.35, 7);   // vehicle wreck smokes a while
            }
            this.sfx(ev.bld ? 'bigboom' : ev.size > 0.7 ? 'boom' : 'die', ev.x, ev.y, ev.bld ? 900 : 400);
            if (ev.bld) this.shake(ev.x, ev.y, 0.4); else if (ev.size > 0.7) this.shake(ev.x, ev.y, 0.12);
          }
          break;
      }
    }
    ping(x, y, col) { this.pings.push({ x, y, col, t: 0 }); }
    beacon(x, y, col) { this.beacons.push({ x, y, col, t: 0 }); }     // a teammate's map ping: lingers, and shows on the minimap

    // ----- drawing helpers -----
    // pl = { color (team), hull (faction camo), emblem }
    drawUnit(g, u, x, y, pl) {
      const r = u.def.r * T, col = pl.color, hull = pl.hull || '#4a4f57';
      g.save(); g.translate(x, y);
      if (u.def.air) {
        g.fillStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.ellipse(9, 16, r * 1.2, r * 0.6, 0, 0, 7); g.fill();
        g.translate(0, -7 + Math.sin(this.time * 3 + u.id) * 1.5);
      } else {
        g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(2, 3, r * 1.1, r * 0.9, 0, 0, 7); g.fill();
      }
      if (u.def.nav) { this.drawShip(g, u, r, col, hull); g.restore(); return; }
      if (u.chute > 0) {            // descending under a canopy
        const k = u.chute / 40, sway = Math.sin(this.time * 4 + u.id) * 3 * k;
        g.translate(sway, -k * 46);
        g.strokeStyle = 'rgba(20,22,26,.8)'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(-13, -17); g.lineTo(0, -2); g.lineTo(13, -17); g.moveTo(-5, -20); g.lineTo(0, -2); g.lineTo(5, -20); g.stroke();
        g.fillStyle = '#e9ecef'; g.strokeStyle = '#0c0e11'; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(-14, -17); g.quadraticCurveTo(0, -40, 14, -17); g.quadraticCurveTo(7, -21, 0, -18); g.quadraticCurveTo(-7, -21, -14, -17); g.closePath(); g.fill(); g.stroke();
        g.fillStyle = col; g.beginPath(); g.moveTo(-5, -20.5); g.quadraticCurveTo(0, -36, 5, -20.5); g.quadraticCurveTo(0, -19, -5, -20.5); g.fill();
      }
      g.rotate(u.facing);
      g.lineWidth = 1.5; g.strokeStyle = '#0c0e11';
      const dark = 'rgba(0,0,0,.35)', gun = '#16181b';
      const tracks = (len, wid) => {
        g.fillStyle = '#1e2126'; g.fillRect(-len, -wid, len * 2, wid * 2);
        g.fillStyle = '#34383e';
        for (let k = -len + 3; k < len - 2; k += 5) { g.fillRect(k, -wid, 2, 3); g.fillRect(k, wid - 3, 2, 3); }
      };
      switch (u.type) {
        case 'worker':
          g.fillStyle = col; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.stroke();
          g.fillStyle = '#f2c230'; g.beginPath(); g.arc(0, 0, r * 0.55, 0, 7); g.fill();
          g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(-r * 0.55, -1, r * 1.1, 2);
          if (u.carry) { g.fillStyle = '#ffd84a'; g.fillRect(-r - 4, -3, 6, 6); g.strokeRect(-r - 4, -3, 6, 6); }
          if (u.order && u.order.type === 'build' && !u.path) {
            const ph = this.time * 9 + u.id;
            g.fillStyle = '#3a3f46'; g.fillRect(r * 0.6, -1.5, r * 0.9, 3);
            g.fillStyle = `rgba(255,${200 + 55 * Math.sin(ph * 3) | 0},120,.95)`; g.beginPath(); g.arc(r * 1.6, 0, 2.5 + 1.5 * Math.abs(Math.sin(ph)), 0, 7); g.fill();
            g.fillStyle = '#fff6c8';
            for (let k = 0; k < 4; k++) { const a = ph * 1.7 + k * 1.9, d = 3 + ((ph * 2 + k * 2.3) % 6); g.fillRect(r * 1.6 + Math.cos(a) * d, Math.sin(a) * d, 1.5, 1.5); }
          }
          break;
        case 'sniper':      // prone marksman: long rifle, ghillie hood
          g.fillStyle = gun; g.fillRect(r * 0.1, -1, r * 2.3, 2); g.fillRect(r * 0.9, -2.2, r * 0.5, 4.4);
          g.fillStyle = col; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.stroke();
          g.fillStyle = '#4d5a38'; g.beginPath(); g.arc(-r * 0.1, 0, r * 0.62, 0, 7); g.fill();
          g.fillStyle = '#6f7f4a'; for (let k = 0; k < 5; k++) g.fillRect(Math.cos(k * 1.3) * r * 0.4 - 1.5, Math.sin(k * 1.3) * r * 0.4 - 1.5, 3, 3);
          break;
        case 'mortar':      // crew with a stubby tube on a base plate
          g.fillStyle = col; g.beginPath(); g.arc(-r * 0.3, 0, r, 0, 7); g.fill(); g.stroke();
          g.fillStyle = hull; g.beginPath(); g.arc(-r * 0.4, 0, r * 0.5, 0, 7); g.fill();
          g.fillStyle = '#2a2d31'; g.beginPath(); g.arc(r * 0.9, 0, r * 0.62, 0, 7); g.fill(); g.stroke();
          g.fillStyle = gun; g.fillRect(r * 0.7, -2.5, r * 1.1, 5); g.fillStyle = '#0a0a0a'; g.beginPath(); g.arc(r * 1.8, 0, 2, 0, 7); g.fill();
          break;
        case 'gatling':     // light tracked hull, twin rotary cannons
          tracks(r * 1.2, r * 0.95);
          g.fillStyle = hull; g.fillRect(-r * 1.1, -r * 0.66, r * 2.2, r * 1.32); g.strokeRect(-r * 1.1, -r * 0.66, r * 2.2, r * 1.32);
          g.fillStyle = gun;
          for (const sy of [-1, 1]) { g.fillRect(0, sy * r * 0.34 - 2.5, r * 1.5, 5); g.fillStyle = '#5d636b'; g.fillRect(r * 1.5 - 3, sy * r * 0.34 - 3, 3, 6); g.fillStyle = gun; }
          g.fillStyle = col; g.fillRect(-r * 0.7, -r * 0.5, r * 0.95, r); g.strokeRect(-r * 0.7, -r * 0.5, r * 0.95, r);
          break;
        case 'gunship': {   // attack helicopter: narrow body, stub wings with pods, chin gun
          g.fillStyle = hull; g.beginPath(); g.moveTo(-r * 0.4, -2.5); g.lineTo(-r * 2.0, -1.2); g.lineTo(-r * 2.0, 1.2); g.lineTo(-r * 0.4, 2.5); g.closePath(); g.fill(); g.stroke();
          g.fillRect(-r * 2.1, -r * 0.45, 3, r * 0.9); g.strokeRect(-r * 2.1, -r * 0.45, 3, r * 0.9);
          g.fillStyle = col; g.fillRect(-r * 0.35, -r * 1.0, r * 0.55, r * 2.0); g.strokeRect(-r * 0.35, -r * 1.0, r * 0.55, r * 2.0);
          g.fillStyle = '#2a2d31'; for (const sy of [-1, 1]) g.fillRect(-r * 0.25, sy * r * 0.95 - 2.5, r * 0.7, 5);
          g.fillStyle = hull; g.beginPath(); g.ellipse(r * 0.2, 0, r * 1.2, r * 0.42, 0, 0, 7); g.fill(); g.stroke();
          g.fillStyle = 'rgba(170,215,255,.75)'; g.beginPath(); g.ellipse(r * 0.7, 0, r * 0.4, r * 0.26, 0, 0, 7); g.fill();
          g.fillStyle = gun; g.fillRect(r * 1.2, -1.2, r * 0.6, 2.4);
          g.save(); g.rotate(this.time * 24 + u.id);
          g.fillStyle = 'rgba(20,22,26,.16)'; g.beginPath(); g.arc(0, 0, r * 1.75, 0, 7); g.fill();
          g.strokeStyle = 'rgba(20,22,26,.8)'; g.lineWidth = 2; g.beginPath();
          for (let k = 0; k < 5; k++) { g.moveTo(0, 0); g.lineTo(Math.cos(k * 1.2566) * r * 1.75, Math.sin(k * 1.2566) * r * 1.75); }
          g.stroke(); g.restore();
          g.fillStyle = '#16181b'; g.beginPath(); g.arc(0, 0, 2.5, 0, 7); g.fill();
          break;
        }
        case 'rifle':
          g.fillStyle = gun; g.fillRect(r * 0.2, -1.5, r * 1.4, 3);
          g.fillStyle = col; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.stroke();
          g.fillStyle = hull; g.beginPath(); g.arc(-r * 0.1, 0, r * 0.55, 0, 7); g.fill();
          g.strokeStyle = dark; g.lineWidth = 1; g.stroke();
          break;
        case 'rocket':
          g.fillStyle = col; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.stroke();
          g.fillStyle = hull; g.beginPath(); g.arc(-r * 0.1, 0, r * 0.5, 0, 7); g.fill();
          g.fillStyle = '#3a4a2e'; g.fillRect(-r * 0.8, r * 0.25, r * 2.4, 5); g.strokeRect(-r * 0.8, r * 0.25, r * 2.4, 5);
          g.fillStyle = '#d24a2a'; g.fillRect(r * 1.6 - 3, r * 0.25, 3, 5);
          break;
        case 'buggy':
          g.fillStyle = '#121416';
          for (const [wx, wy] of [[-0.75, -1], [0.75, -1], [-0.75, 1], [0.75, 1]]) g.fillRect(wx * r - r * 0.32, wy * r - 2.5, r * 0.64, 5);
          g.fillStyle = hull; g.fillRect(-r * 1.25, -r * 0.8, r * 2.5, r * 1.6); g.strokeRect(-r * 1.25, -r * 0.8, r * 2.5, r * 1.6);
          g.fillStyle = col; g.fillRect(-r * 0.35, -r * 0.6, r * 0.95, r * 1.2);
          g.fillStyle = 'rgba(170,215,255,.6)'; g.fillRect(r * 0.6, -r * 0.6, r * 0.25, r * 1.2);
          g.fillStyle = gun; g.beginPath(); g.arc(-r * 0.6, 0, r * 0.3, 0, 7); g.fill(); g.fillRect(-r * 0.6, -1.5, r * 1.5, 3);
          break;
        case 'tank': case 'juggernaut': {
          const big = u.type === 'juggernaut';
          tracks(r * 1.25, r);
          g.fillStyle = hull; g.fillRect(-r * 1.12, -r * 0.7, r * 2.24, r * 1.4); g.strokeRect(-r * 1.12, -r * 0.7, r * 2.24, r * 1.4);
          g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(-r * 1.12, r * 0.25, r * 2.24, r * 0.45);
          g.fillStyle = gun;
          if (big) { g.fillRect(0, -r * 0.36, r * 1.8, 4); g.fillRect(0, r * 0.36 - 4, r * 1.8, 4); } else g.fillRect(0, -2, r * 1.75, 4);
          g.fillStyle = col; g.beginPath();
          if (big) g.rect(-r * 0.75, -r * 0.55, r * 1.25, r * 1.1); else g.arc(-r * 0.1, 0, r * 0.56, 0, 7);
          g.fill(); g.stroke();
          g.fillStyle = 'rgba(255,255,255,.16)'; g.beginPath(); g.arc(-r * 0.25, -r * 0.18, r * 0.2, 0, 7); g.fill();
          break;
        }
        case 'transport': {
          g.fillStyle = hull; g.beginPath(); g.moveTo(-r * 0.5, -3); g.lineTo(-r * 1.9, -1.5); g.lineTo(-r * 1.9, 1.5); g.lineTo(-r * 0.5, 3); g.closePath(); g.fill(); g.stroke();
          g.fillRect(-r * 2.0, -r * 0.5, 3.5, r); g.strokeRect(-r * 2.0, -r * 0.5, 3.5, r);
          g.beginPath(); g.ellipse(r * 0.1, 0, r * 1.15, r * 0.62, 0, 0, 7); g.fill(); g.stroke();
          g.fillStyle = col; g.fillRect(-r * 0.45, -r * 0.6, r * 0.5, r * 1.2);
          g.fillStyle = 'rgba(170,215,255,.75)'; g.beginPath(); g.ellipse(r * 0.75, 0, r * 0.34, r * 0.42, 0, 0, 7); g.fill();
          g.save(); g.rotate(this.time * 22 + u.id);
          g.fillStyle = 'rgba(20,22,26,.18)'; g.beginPath(); g.arc(0, 0, r * 1.7, 0, 7); g.fill();
          g.strokeStyle = 'rgba(20,22,26,.8)'; g.lineWidth = 2.2; g.beginPath(); g.moveTo(-r * 1.7, 0); g.lineTo(r * 1.7, 0); g.moveTo(0, -r * 1.7); g.lineTo(0, r * 1.7); g.stroke();
          g.restore();
          g.fillStyle = '#16181b'; g.beginPath(); g.arc(0, 0, 2.5, 0, 7); g.fill();
          break;
        }
        case 'flame':
          tracks(r * 1.25, r);
          g.fillStyle = hull; g.fillRect(-r * 1.12, -r * 0.7, r * 2.24, r * 1.4); g.strokeRect(-r * 1.12, -r * 0.7, r * 2.24, r * 1.4);
          g.fillStyle = '#b5372a'; for (const sy of [-1, 1]) { g.beginPath(); g.ellipse(-r * 0.7, sy * r * 0.36, r * 0.36, r * 0.24, 0, 0, 7); g.fill(); g.stroke(); }
          g.fillStyle = gun; g.fillRect(0, -3, r * 1.25, 6); g.fillStyle = '#e8892a'; g.fillRect(r * 1.25, -4, 4, 8);
          g.fillStyle = col; g.beginPath(); g.arc(0, 0, r * 0.5, 0, 7); g.fill(); g.stroke();
          break;
        case 'artillery':
          tracks(r * 1.2, r * 0.95);
          g.fillStyle = hull; g.fillRect(-r * 1.1, -r * 0.68, r * 2.0, r * 1.36); g.strokeRect(-r * 1.1, -r * 0.68, r * 2.0, r * 1.36);
          g.fillStyle = col; g.fillRect(-r * 1.0, -r * 0.5, r * 1.0, r);  g.strokeRect(-r * 1.0, -r * 0.5, r * 1.0, r);
          g.fillStyle = gun; g.fillRect(-r * 0.3, -2.5, r * 2.5, 5); g.fillRect(r * 2.0, -3.5, 4, 7);
          break;
        case 'drone':
          g.fillStyle = col; g.beginPath();
          g.moveTo(r * 0.25, -r * 1.7); g.lineTo(r * 0.55, -r * 1.7); g.lineTo(r * 0.3, 0); g.lineTo(r * 0.55, r * 1.7); g.lineTo(r * 0.25, r * 1.7); g.lineTo(-r * 0.15, 0);
          g.closePath(); g.fill(); g.stroke();
          g.fillStyle = '#c9ced4'; g.beginPath();
          g.moveTo(r * 1.3, 0); g.quadraticCurveTo(r * 1.1, -r * 0.3, r * 0.2, -r * 0.24); g.lineTo(-r * 1.2, -r * 0.12); g.lineTo(-r * 1.2, r * 0.12); g.lineTo(r * 0.2, r * 0.24); g.quadraticCurveTo(r * 1.1, r * 0.3, r * 1.3, 0);
          g.closePath(); g.fill(); g.stroke();
          g.fillStyle = col; g.beginPath(); g.moveTo(-r * 0.95, 0); g.lineTo(-r * 1.4, -r * 0.6); g.lineTo(-r * 1.25, 0); g.lineTo(-r * 1.4, r * 0.6); g.closePath(); g.fill(); g.stroke();
          g.fillStyle = '#eee'; g.fillRect(r * 0.15, -r * 1.05, r * 0.4, 3); g.fillRect(r * 0.15, r * 1.05 - 3, r * 0.4, 3);
          break;
        case 'barrage':
          g.fillStyle = '#121416';
          for (const wx of [-0.85, -0.25, 0.75]) { g.fillRect(wx * r - r * 0.25, -r - 2, r * 0.5, 4); g.fillRect(wx * r - r * 0.25, r - 2, r * 0.5, 4); }
          g.fillStyle = hull; g.fillRect(-r * 1.3, -r * 0.75, r * 2.6, r * 1.5); g.strokeRect(-r * 1.3, -r * 0.75, r * 2.6, r * 1.5);
          g.fillStyle = col; g.fillRect(r * 0.55, -r * 0.7, r * 0.7, r * 1.4); g.strokeRect(r * 0.55, -r * 0.7, r * 0.7, r * 1.4);
          g.fillStyle = 'rgba(170,215,255,.6)'; g.fillRect(r * 1.05, -r * 0.55, r * 0.15, r * 1.1);
          g.fillStyle = '#2a2d31'; g.fillRect(-r * 1.15, -r * 0.6, r * 1.5, r * 1.2); g.strokeRect(-r * 1.15, -r * 0.6, r * 1.5, r * 1.2);
          g.fillStyle = '#0a0a0a';
          for (let a = 0; a < 3; a++) for (let b = 0; b < 2; b++) { g.beginPath(); g.arc(-r * 0.9 + a * r * 0.5, -r * 0.28 + b * r * 0.56, r * 0.16, 0, 7); g.fill(); }
          break;
      }
      g.restore();
    }
    emblem(g, kind, cx, cy, s) {
      const star = (x, y, ro, ri) => {
        g.beginPath();
        for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? ri : ro; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
        g.closePath(); g.fill();
      };
      g.save(); g.lineWidth = Math.max(1, s * 0.08); g.strokeStyle = '#0e1013';
      if (kind === 'star') {
        g.fillStyle = '#1d3a78'; g.beginPath(); g.arc(cx, cy, s, 0, 7); g.fill(); g.stroke();
        g.fillStyle = '#f4f6f8'; star(cx, cy, s * 0.82, s * 0.33);
      } else if (kind === 'goldstar') {
        g.fillStyle = '#c8202a'; g.beginPath(); g.arc(cx, cy, s, 0, 7); g.fill(); g.strokeStyle = '#f2c230'; g.lineWidth = Math.max(1.2, s * 0.14); g.stroke();
        g.fillStyle = '#f7d038'; star(cx - s * 0.12, cy + s * 0.05, s * 0.62, s * 0.25);
        for (let k = 0; k < 3; k++) { const a = -1.15 + k * 0.75; star(cx + Math.cos(a) * s * 0.66, cy + Math.sin(a) * s * 0.66, s * 0.17, s * 0.07); }
      } else if (kind === 'redstar') {
        g.fillStyle = '#f4f6f8'; g.beginPath(); g.arc(cx, cy, s, 0, 7); g.fill(); g.stroke();
        g.fillStyle = '#d8262c'; star(cx, cy, s * 0.85, s * 0.34);
      } else {
        const sh = () => { g.beginPath(); g.moveTo(cx - s * 0.85, cy - s); g.lineTo(cx + s * 0.85, cy - s); g.lineTo(cx + s * 0.85, cy + s * 0.1); g.quadraticCurveTo(cx + s * 0.8, cy + s * 0.75, cx, cy + s * 1.05); g.quadraticCurveTo(cx - s * 0.8, cy + s * 0.75, cx - s * 0.85, cy + s * 0.1); g.closePath(); };
        g.save(); sh(); g.clip();
        g.fillStyle = '#f4f6f8'; g.fillRect(cx - s, cy - s, s * 2, s * 0.7);
        g.fillStyle = '#2550b0'; g.fillRect(cx - s, cy - s * 0.3, s * 2, s * 0.7);
        g.fillStyle = '#d8262c'; g.fillRect(cx - s, cy + s * 0.4, s * 2, s * 0.8);
        g.restore();
        sh(); g.strokeStyle = '#e0b040'; g.lineWidth = Math.max(1.5, s * 0.14); g.stroke();
      }
      g.restore();
    }
    // Ships from above, bow along +x. Drawn like the tanks: hull in faction camo, details in the player's colour.
    drawShip(g, u, r, col, hull) {
      const L = r * 1.55, B = r * 0.62, big = u.type === 'destroyer';
      g.rotate(u.facing);
      if (u.path) {                      // wake
        g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 2; const w = 4 + Math.sin(this.time * 9 + u.id) * 2;
        for (const k of [-1, 1]) { g.beginPath(); g.moveTo(-L * 0.7, k * B * 0.8); g.lineTo(-L * 1.5 - w, k * B * 1.9); g.stroke(); }
      }
      g.strokeStyle = '#0e1013'; g.lineWidth = 1.5; g.fillStyle = hull;
      g.beginPath();
      if (u.type === 'lander') { g.rect(-L * 0.8, -B * 1.1, L * 1.6, B * 2.2); }
      else { g.moveTo(L, 0); g.quadraticCurveTo(L * 0.6, -B, L * 0.15, -B); g.lineTo(-L * 0.85, -B * 0.85); g.lineTo(-L * 0.85, B * 0.85); g.lineTo(L * 0.15, B); g.quadraticCurveTo(L * 0.6, B, L, 0); g.closePath(); }
      g.fill(); g.stroke();
      if (u.type === 'lander') {         // open well deck with a ramp at the bow
        g.fillStyle = '#23262b'; g.fillRect(-L * 0.35, -B * 0.75, L * 0.95, B * 1.5);
        g.fillStyle = '#8a8f96'; g.fillRect(L * 0.62, -B * 0.8, 4, B * 1.6);
        g.fillStyle = col; g.fillRect(-L * 0.72, -B * 0.7, L * 0.3, B * 1.4); g.strokeRect(-L * 0.72, -B * 0.7, L * 0.3, B * 1.4);
        if (u.cargo) u.cargo.slice(0, 9).forEach((v, k) => { g.fillStyle = v.def.armor === 'inf' ? '#cdb58a' : col; g.beginPath(); g.arc(-L * 0.2 + (k / 3 | 0) * 8, (k % 3 - 1) * 6, 2.6, 0, 7); g.fill(); });
        return;
      }
      g.fillStyle = 'rgba(0,0,0,.22)'; g.beginPath(); g.moveTo(L * 0.7, 0); g.lineTo(L * 0.1, -B * 0.65); g.lineTo(-L * 0.7, -B * 0.55); g.lineTo(-L * 0.7, B * 0.55); g.lineTo(L * 0.1, B * 0.65); g.closePath(); g.fill();
      g.fillStyle = col; g.fillRect(-L * 0.4, -B * 0.5, L * 0.45, B); g.strokeRect(-L * 0.4, -B * 0.5, L * 0.45, B);
      g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(-L * 0.02, -B * 0.4, 3, B * 0.8);
      const gun = (x, s) => {
        g.fillStyle = '#16181b'; if (big) { g.fillRect(x, -s * 0.55, s * 2.6, 2.4); g.fillRect(x, s * 0.25, s * 2.6, 2.4); } else g.fillRect(x, -1.3, s * 2.4, 2.6);
        g.fillStyle = '#6a7078'; g.beginPath(); g.arc(x, 0, s, 0, 7); g.fill(); g.stroke();
      };
      gun(L * 0.38, big ? 6 : 4);
      if (big) { g.fillStyle = '#16181b'; g.beginPath(); g.arc(-L * 0.18, 0, 4, 0, 7); g.fill(); g.save(); g.translate(-L * 0.62, 0); gun(0, 4.5); g.restore(); }
    }
    // a wall segment joins up with its neighbours; a gate slides open when a friend is close
    drawWall(g, b, x, y, w, col, hull) {
      const cx = x + w / 2, cy = y + w / 2, s = this.sim, gate = b.def.gate;
      const joins = (dx, dy) => {
        if (!s || !this.walls) return dx !== 0;
        return this.walls.has((b.ty + dy) * s.W + b.tx + dx);
      };
      const n = joins(0, -1), so = joins(0, 1), we = joins(-1, 0), ea = joins(1, 0);
      const arm = (ax, ay, aw, ah) => { g.fillStyle = hull; g.fillRect(ax, ay, aw, ah); g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(ax, ay, aw, Math.min(4, ah)); g.strokeStyle = '#0e1013'; g.lineWidth = 1.5; g.strokeRect(ax, ay, aw, ah); };
      g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x + 7, y + 9, w - 8, w - 8);
      if (gate) {
        const ns = (n || so) && !(we || ea);
        g.save(); g.translate(cx, cy); if (ns) g.rotate(Math.PI / 2);
        const open = b.built && s && s.ents.some(u => u.kind === 'unit' && !u.dead && !u.def.air && !s.hostile(b.owner, u.owner) && Math.abs(u.x - b.x) < 1.8 && Math.abs(u.y - b.y) < 1.8);
        b._open = (b._open || 0) + ((open ? 1 : 0) - (b._open || 0)) * 0.15;
        const g2 = 12 * (1 - b._open * 0.8);
        g.strokeStyle = '#0e1013'; g.lineWidth = 1.5;
        g.fillStyle = '#8a8f96'; g.fillRect(-13, -4, g2, 8); g.strokeRect(-13, -4, g2, 8); g.fillRect(13 - g2, -4, g2, 8); g.strokeRect(13 - g2, -4, g2, 8);
        g.fillStyle = col; for (const k of [-1, 1]) { g.fillRect(k * 13 - 3.5, -8, 7, 16); g.strokeRect(k * 13 - 3.5, -8, 7, 16); }
        g.restore();
        return;
      }
      if (n) arm(cx - 6, y, 12, w / 2); if (so) arm(cx - 6, cy, 12, w / 2); if (we) arm(x, cy - 6, w / 2, 12); if (ea) arm(cx, cy - 6, w / 2, 12);
      arm(cx - 9, cy - 9, 18, 18);
      g.fillStyle = col; g.fillRect(cx - 4, cy - 4, 8, 8); g.strokeRect(cx - 4, cy - 4, 8, 8);
    }
    drawBuilding(g, b, pl) {
      const x = b.tx * T, y = b.ty * T, w = b.w * T, h = b.h * T, cx = x + w / 2, cy = y + h / 2, col = pl.color, hull = pl.hull || '#4a4f57';
      g.save();
      if (!b.built) g.globalAlpha = 0.45 + 0.4 * b.progress;
      if (b.def.wall) { this.drawWall(g, b, x, y, w, col, hull); g.restore(); return; }
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x + 5, y + 7, w - 4, h - 4);
      g.fillStyle = '#33373d'; g.fillRect(x + 2, y + 2, w - 4, h - 4);
      g.fillStyle = hull; g.globalAlpha *= 0.55; g.fillRect(x + 2, y + 2, w - 4, h - 4); g.globalAlpha = b.built ? 1 : 0.45 + 0.4 * b.progress;
      g.strokeStyle = '#0e1013'; g.lineWidth = 2; g.strokeRect(x + 2, y + 2, w - 4, h - 4);
      g.lineWidth = 1.5;
      const dark = 'rgba(0,0,0,.3)', lite = 'rgba(255,255,255,.18)';
      switch (b.type) {
        case 'hq':
          g.fillStyle = col; g.fillRect(x + 9, y + 9, w - 18, h - 18); g.strokeRect(x + 9, y + 9, w - 18, h - 18);
          g.fillStyle = dark; g.fillRect(x + 18, y + 18, w - 36, h - 36);
          this.emblem(g, pl.emblem, cx, cy, 17);
          g.fillStyle = '#16181b'; for (const [ox, oy] of [[6, 6], [w - 10, 6], [6, h - 10], [w - 10, h - 10]]) g.fillRect(x + ox, y + oy, 4, 4);
          break;
        case 'shipyard':   // slipways with a hull taking shape, and a crane
          g.fillStyle = '#6a5a42'; g.fillRect(x + 5, y + 5, w - 10, h - 10);
          g.strokeStyle = 'rgba(0,0,0,.3)'; for (let k = 1; k < 6; k++) { g.beginPath(); g.moveTo(x + 5, y + 5 + k * 9); g.lineTo(x + w - 5, y + 5 + k * 9); g.stroke(); }
          g.strokeStyle = '#0e1013'; g.fillStyle = '#8a9098'; g.beginPath(); g.moveTo(x + w - 12, cy + 8); g.quadraticCurveTo(x + w - 26, cy - 4, x + w - 38, cy - 4); g.lineTo(x + 40, cy - 2); g.lineTo(x + 40, cy + 18); g.lineTo(x + w - 38, cy + 20); g.quadraticCurveTo(x + w - 26, cy + 20, x + w - 12, cy + 8); g.closePath(); g.fill(); g.stroke();
          g.fillStyle = col; g.fillRect(x + 9, y + 9, 26, h - 18); g.strokeRect(x + 9, y + 9, 26, h - 18); g.fillStyle = lite; g.fillRect(x + 9, y + 9, 26, 9);
          this.emblem(g, pl.emblem, x + 22, cy + 6, 8);
          g.strokeStyle = '#f2c230'; g.lineWidth = 3; { const a = b.built ? Math.sin(this.time * 0.6 + b.id) * 0.35 : 0; g.beginPath(); g.moveTo(x + 44, y + 14); g.lineTo(x + 44 + Math.cos(a) * 34, y + 14 + Math.sin(a) * 34); g.stroke(); }
          g.fillStyle = '#16181b'; g.beginPath(); g.arc(x + 44, y + 14, 5, 0, 7); g.fill();
          break;
        case 'farm':
          g.fillStyle = '#6a5730'; g.fillRect(x + 5, y + 5, w - 10, h - 10);
          g.strokeStyle = '#9dbb45'; g.lineWidth = 3;
          for (let k = 0; k < 5; k++) { g.beginPath(); g.moveTo(x + 9, y + 11 + k * 10.5); g.lineTo(x + w - 9, y + 11 + k * 10.5); g.stroke(); }
          g.lineWidth = 1.5; g.strokeStyle = '#0e1013';
          g.fillStyle = col; g.fillRect(x + w - 26, y + 6, 20, 18); g.strokeRect(x + w - 26, y + 6, 20, 18);
          g.fillStyle = lite; g.fillRect(x + w - 26, y + 6, 20, 5);
          break;
        case 'barracks':
          g.fillStyle = col; g.fillRect(x + 7, y + 7, w - 14, h - 14); g.strokeRect(x + 7, y + 7, w - 14, h - 14);
          g.fillStyle = lite; g.fillRect(x + 7, y + 7, w - 14, (h - 14) / 2);
          g.fillStyle = '#16181b'; g.fillRect(cx - 1, y + 7, 2, h - 14); g.fillRect(cx - 8, y + h - 19, 16, 12);
          this.emblem(g, pl.emblem, x + 20, y + 20, 7);
          break;
        case 'derrick':
          g.fillStyle = '#23262b'; g.fillRect(x + 8, y + 8, w - 16, h - 16);
          g.strokeStyle = col; g.lineWidth = 3; g.beginPath();
          g.moveTo(x + 10, y + h - 10); g.lineTo(cx, y + 10); g.lineTo(x + w - 10, y + h - 10);
          g.moveTo(x + 17, y + h - 24); g.lineTo(x + w - 17, y + h - 24); g.moveTo(x + 13, y + h - 14); g.lineTo(x + w - 13, y + h - 14); g.stroke();
          {   // the pump head bobs only while a crew works it, faster with more hands
            const n = b.crew ? b.crew.length : (b.built ? 1 : 0);
            g.fillStyle = '#0a0a0a'; g.beginPath(); g.arc(cx, cy + 8 + (b.built && n ? Math.sin(this.time * (2 + n * 1.5) + b.id) * 5 : 0), 5, 0, 7); g.fill();
          }
          break;
        case 'factory':
          g.fillStyle = col; g.fillRect(x + 8, y + 8, w - 16, h - 16); g.strokeStyle = '#0e1013'; g.strokeRect(x + 8, y + 8, w - 16, h - 16);
          for (let k = 0; k < 4; k++) { g.fillStyle = k % 2 ? dark : lite; g.fillRect(x + 8 + k * (w - 16) / 4, y + 8, (w - 16) / 4, h - 42); }
          g.fillStyle = '#16181b'; g.fillRect(cx - 16, y + h - 30, 32, 22);
          g.fillStyle = '#555b63'; for (let k = 0; k < 4; k++) g.fillRect(cx - 14, y + h - 28 + k * 5, 28, 2);
          g.fillStyle = '#16181b'; g.beginPath(); g.arc(x + w - 18, y + 18, 6, 0, 7); g.fill();
          this.emblem(g, pl.emblem, x + 20, y + 20, 8);
          break;
        case 'airfield':
          g.fillStyle = '#2b2f35'; g.fillRect(x + 6, y + 6, w - 12, h - 12); g.strokeRect(x + 6, y + 6, w - 12, h - 12);
          g.fillStyle = '#e8eaee'; for (let k = 0; k < 5; k++) g.fillRect(x + 44 + k * 17, y + h - 21, 9, 3);
          g.fillStyle = '#f2c230'; g.fillRect(x + 40, y + h - 30, w - 50, 1.5); g.fillRect(x + 40, y + h - 11, w - 50, 1.5);
          g.strokeStyle = '#e8eaee'; g.lineWidth = 2; g.beginPath(); g.arc(x + w - 30, y + 24, 12, 0, 7); g.stroke();
          g.fillStyle = '#e8eaee'; g.fillRect(x + w - 35, y + 17, 2.5, 14); g.fillRect(x + w - 27.5, y + 17, 2.5, 14); g.fillRect(x + w - 35, y + 23, 10, 2.5);
          g.strokeStyle = '#0e1013'; g.lineWidth = 1.5;
          g.fillStyle = col; g.fillRect(x + 9, y + 9, 28, 30); g.strokeRect(x + 9, y + 9, 28, 30); g.fillStyle = lite; g.fillRect(x + 9, y + 9, 28, 9);
          g.fillStyle = '#16181b'; g.fillRect(x + 14, y + 26, 18, 13);
          g.fillStyle = '#c9ced4'; g.fillRect(x + 21, y + 40, 3, 13); g.fillStyle = `rgba(255,80,60,${0.5 + 0.5 * Math.sin(this.time * 5 + b.id)})`; g.beginPath(); g.arc(x + 22.5, y + 55, 3, 0, 7); g.fill();
          this.emblem(g, pl.emblem, x + 52, y + 21, 8);
          break;
        case 'techlab':
          g.fillStyle = col; g.fillRect(x + 7, y + 7, w - 14, h - 14); g.strokeRect(x + 7, y + 7, w - 14, h - 14);
          g.fillStyle = '#16181b'; g.beginPath(); g.arc(cx, cy, 17, 0, 7); g.fill();
          g.fillStyle = `rgba(160,235,255,${b.built ? 0.65 + 0.3 * Math.sin(this.time * 3 + b.id) : 0.3})`; g.beginPath(); g.arc(cx, cy, 13, 0, 7); g.fill();
          g.fillStyle = 'rgba(255,255,255,.5)'; g.beginPath(); g.arc(cx - 4, cy - 4, 4, 0, 7); g.fill();
          break;
        case 'silo': {      // blast doors around a launch shaft; hazard stripes; the core glows as it charges
          const ch = b.built && b.def.charge ? Math.min(1, (b.charge || 0) / (b.def.charge * R.TPS)) : 0, ready = ch >= 1;
          g.fillStyle = '#2b2f35'; g.fillRect(x + 6, y + 6, w - 12, h - 12); g.strokeRect(x + 6, y + 6, w - 12, h - 12);
          g.fillStyle = '#f2c230'; for (let k = 0; k < 7; k++) { g.fillRect(x + 9 + k * 12, y + 8, 6, 4); g.fillRect(x + 9 + k * 12, y + h - 12, 6, 4); }
          g.fillStyle = col; g.beginPath(); g.arc(cx, cy, 30, 0, 7); g.fill(); g.stroke();
          g.fillStyle = '#16181b'; g.beginPath(); g.arc(cx, cy, 23, 0, 7); g.fill();
          g.fillStyle = '#3a3f46'; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, 23, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ch); g.closePath(); g.fill();
          const pulse = ready ? 0.65 + 0.35 * Math.sin(this.time * 7 + b.id) : 0.25 + 0.5 * ch;
          g.fillStyle = `rgba(255,${ready ? 90 : 190},60,${pulse})`; g.beginPath(); g.arc(cx, cy, 13, 0, 7); g.fill();
          g.fillStyle = '#e8eaee'; g.beginPath(); g.moveTo(cx, cy - 9); g.lineTo(cx + 5, cy + 6); g.lineTo(cx - 5, cy + 6); g.closePath(); g.fill(); g.stroke();
          this.emblem(g, pl.emblem, x + 17, y + 17, 7);
          break;
        }
        case 'bunker':     // sandbagged mortar pit: a ring of bags round a short, fat tube that turns to its target
          g.fillStyle = '#2b2f35'; g.beginPath(); g.arc(cx, cy, 27, 0, 7); g.fill(); g.stroke();
          for (let k = 0; k < 12; k++) {
            const a = k * Math.PI / 6;
            g.fillStyle = k % 2 ? '#a08a5c' : '#8c774c';
            g.beginPath(); g.ellipse(cx + Math.cos(a) * 23, cy + Math.sin(a) * 23, 7, 4.5, a + Math.PI / 2, 0, 7); g.fill(); g.stroke();
          }
          g.fillStyle = col; g.beginPath(); g.arc(cx, cy, 13, 0, 7); g.fill(); g.stroke();
          g.translate(cx, cy); g.rotate(b.facing);
          g.fillStyle = '#16181b'; g.fillRect(-2, -6, 18, 12); g.strokeRect(-2, -6, 18, 12);
          g.fillStyle = '#3a3f46'; g.beginPath(); g.arc(16, 0, 6, 0, 7); g.fill(); g.stroke();
          g.fillStyle = '#050505'; g.beginPath(); g.arc(16, 0, 3.5, 0, 7); g.fill();
          break;
        case 'turret':
          g.fillStyle = '#22252a'; g.beginPath(); g.arc(cx, cy, 13, 0, 7); g.fill();
          g.translate(cx, cy); g.rotate(b.facing);
          g.fillStyle = '#16181b'; g.fillRect(0, -3, 20, 6);
          g.fillStyle = col; g.beginPath(); g.arc(0, 0, 9, 0, 7); g.fill(); g.stroke();
          g.rotate(-b.facing);
          // one helmet per soldier inside
          if (b.garrison) b.garrison.forEach((v, k) => { g.fillStyle = '#3a4430'; g.beginPath(); g.arc(-7 + k * 7, 11, 3.2, 0, 7); g.fill(); g.stroke(); });
          break;
      }
      g.restore();
      if (!b.built) {
        g.strokeStyle = 'rgba(255,214,90,.8)'; g.lineWidth = 1; g.setLineDash([5, 4]); g.strokeRect(x + 2.5, y + 2.5, w - 5, h - 5); g.setLineDash([]);
        this.bar(g, x + 4, y + h - 9, w - 8, b.progress, '#ffd65a');
      }
    }
    // Outpost: a radio mast on a concrete pad, the capture circle around it, a flag in the holder's colours and
    // an arc showing how far the current claim has got.
    drawPost(g, e) {
      const s = this.sim, px = e.x * T, py = e.y * T, R0 = R.POST.radius * T, t = this.time;
      const teamCol = tm => { const p = s.players.find(q => q.team === tm); return p ? p.color : '#e8eaee'; };
      const hold = e.holder >= 0 ? s.players[e.holder].color : null;
      g.save();
      g.strokeStyle = hold || 'rgba(232,234,238,.55)'; g.globalAlpha = 0.55; g.lineWidth = 2; g.setLineDash([10, 8]);
      g.beginPath(); g.arc(px, py, R0, 0, 7); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      if (e.prog > 0 && e.prog < 1 && e.capTeam >= 0) {
        g.strokeStyle = teamCol(e.capTeam); g.lineWidth = 5;
        g.beginPath(); g.arc(px, py, R0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * e.prog); g.stroke();
      }
      if (e.contested) { g.strokeStyle = `rgba(255,90,90,${0.5 + 0.5 * Math.sin(t * 8)})`; g.lineWidth = 3; g.beginPath(); g.arc(px, py, R0 + 4, 0, 7); g.stroke(); }
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(px - 26, py - 22, 56, 54);
      g.fillStyle = '#6b6f75'; g.fillRect(px - 29, py - 29, 58, 58); g.strokeStyle = '#0e1013'; g.lineWidth = 2; g.strokeRect(px - 29, py - 29, 58, 58);
      g.fillStyle = '#7d8187'; g.fillRect(px - 23, py - 23, 46, 46);
      g.strokeStyle = '#2a2d31'; g.lineWidth = 2.5;           // lattice mast
      g.beginPath(); g.moveTo(px - 9, py + 16); g.lineTo(px, py - 22); g.lineTo(px + 9, py + 16);
      g.moveTo(px - 6, py + 4); g.lineTo(px + 6, py + 4); g.moveTo(px - 3, py - 8); g.lineTo(px + 3, py - 8); g.stroke();
      g.fillStyle = `rgba(255,80,60,${0.5 + 0.5 * Math.sin(t * 3 + e.id)})`; g.beginPath(); g.arc(px, py - 23, 3, 0, 7); g.fill();
      g.fillStyle = hold || '#e8eaee'; g.strokeStyle = '#0e1013'; g.lineWidth = 1.5;
      const wave = Math.sin(t * 5 + e.id) * 2;
      g.beginPath(); g.moveTo(px + 14, py - 2); g.lineTo(px + 30, py + 2 + wave); g.lineTo(px + 14, py + 8); g.closePath(); g.fill(); g.stroke();
      g.strokeStyle = '#e8eaee'; g.beginPath(); g.moveTo(px + 14, py + 22); g.lineTo(px + 14, py - 4); g.stroke();
      g.restore();
    }
    // Damage shows as fire: the lower the building's health, the more and the bigger the flames.
    drawFire(g, b) {
      const f = b.hp / b.maxHp;
      if (!b.built || f >= 0.8) return;
      const hurt = Math.min(1, (0.8 - f) / 0.7), area = b.w * b.h;          // 0 = just damaged, 1 = about to fall
      const n = Math.max(1, Math.round((0.6 + hurt * 2.4) * Math.sqrt(area)));
      const rnd = R.rng32(b.id * 7919 + 13), x0 = b.tx * T, y0 = b.ty * T, w = b.w * T, h = b.h * T, t = this.time;
      const spots = [];
      for (let k = 0; k < n; k++) spots.push({ x: x0 + w * (0.18 + 0.64 * rnd()), y: y0 + h * (0.3 + 0.55 * rnd()), ph: rnd() * 6.3, k: 0.75 + 0.5 * rnd() });
      spots.sort((a, c) => a.y - c.y);
      for (const sp of spots) {
        const size = (7 + 15 * hurt) * sp.k * Math.min(1.5, 0.75 + 0.2 * Math.sqrt(area));
        // smoke column
        for (let k = 0; k < 4; k++) {
          const u = (t * 0.45 + sp.ph + k * 0.25) % 1, r = size * (0.45 + 0.9 * u);
          g.fillStyle = `rgba(28,26,24,${(0.42 + 0.2 * hurt) * (1 - u)})`;
          g.beginPath(); g.arc(sp.x + Math.sin(t * 1.3 + sp.ph + k) * 3 + u * size * 0.9, sp.y - size * 0.9 - u * size * 3.2, r, 0, 7); g.fill();
        }
        // ground glow, then three nested flickering tongues
        g.fillStyle = `rgba(255,120,30,${0.18 + 0.12 * Math.sin(t * 9 + sp.ph)})`; g.beginPath(); g.ellipse(sp.x, sp.y, size * 1.3, size * 0.7, 0, 0, 7); g.fill();
        const layers = [['#d8351c', 1], ['#ff8a1e', 0.72], ['#ffe27a', 0.42]];
        for (let i = 0; i < 3; i++) {
          const s2 = size * layers[i][1], fl = Math.sin(t * (11 + i * 3) + sp.ph * (i + 1)), sway = Math.sin(t * 6 + sp.ph + i) * s2 * 0.22;
          const hh = s2 * (1.9 + 0.35 * fl);
          g.fillStyle = layers[i][0]; g.beginPath();
          g.moveTo(sp.x - s2 * 0.62, sp.y);
          g.quadraticCurveTo(sp.x - s2 * 0.75, sp.y - hh * 0.45, sp.x + sway, sp.y - hh);
          g.quadraticCurveTo(sp.x + s2 * 0.75, sp.y - hh * 0.45, sp.x + s2 * 0.62, sp.y);
          g.quadraticCurveTo(sp.x, sp.y + s2 * 0.35, sp.x - s2 * 0.62, sp.y);
          g.fill();
        }
        // embers
        g.fillStyle = '#ffd27a';
        for (let k = 0; k < 2; k++) { const u = (t * 0.9 + sp.ph * 2 + k * 0.5) % 1; g.globalAlpha = 1 - u; g.fillRect(sp.x + Math.sin(sp.ph + k * 3 + u * 5) * size * 0.6, sp.y - size - u * size * 2.5, 2, 2); }
        g.globalAlpha = 1;
        this.pt.light(sp.x, sp.y - size * 0.6, size * 4.5, R.LIGHT.fire, 0.42 + 0.12 * Math.sin(t * 13 + sp.ph * 3));   // the fire lights its surroundings
      }
    }
    flag(g, x, y, col) {
      g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(x + 1, y + 1, 6, 3, 0, 0, 7); g.fill();
      g.strokeStyle = '#0e1013'; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 24); g.stroke();
      g.strokeStyle = '#e8eaee'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 24); g.stroke();
      const wv = Math.sin(this.time * 5) * 2;
      g.fillStyle = col; g.strokeStyle = '#0e1013'; g.lineWidth = 1.2; g.beginPath();
      g.moveTo(x + 1, y - 24); g.quadraticCurveTo(x + 8, y - 26 + wv, x + 15, y - 21 - wv); g.lineTo(x + 15, y - 12 - wv); g.quadraticCurveTo(x + 8, y - 16 + wv, x + 1, y - 14); g.closePath(); g.fill(); g.stroke();
    }
    bar(g, x, y, w, f, col) {
      g.fillStyle = '#0b0d0f'; g.fillRect(x - 1, y - 1, w + 2, 6);
      g.fillStyle = col || (f > 0.6 ? '#4fd165' : f > 0.3 ? '#f0c33c' : '#ee4b4b');
      g.fillRect(x, y, Math.max(0, w * f), 4);
    }

    // draw a list of timed effects and drop the finished ones
    drawFx(g, list, dt) {
      let n = 0;
      for (const f of list) {
        f.t += dt;
        if (f.t >= f.life) continue;
        list[n++] = f;
        const k = f.t / f.life;
        if (f.k === 'tracer') {
          g.strokeStyle = `rgba(255,236,160,${0.9 * (1 - k)})`; g.lineWidth = 1.5;
          g.beginPath(); g.moveTo(f.x * T, f.y * T); g.lineTo(f.tx * T, f.ty * T); g.stroke();
        } else if (f.k === 'beam') {
          g.strokeStyle = `rgba(140,230,255,${0.5 * (1 - k)})`; g.lineWidth = 7; g.beginPath(); g.moveTo(f.x * T, f.y * T); g.lineTo(f.tx * T, f.ty * T); g.stroke();
          g.strokeStyle = `rgba(255,255,255,${1 - k})`; g.lineWidth = 2; g.stroke();
        } else if (f.k === 'burn') {
          const r = f.size * T * (0.55 + 0.45 * k);
          g.fillStyle = `rgba(255,${150 - 70 * k | 0},40,${0.5 * (1 - k)})`; g.beginPath(); g.arc(f.x * T, f.y * T, r, 0, 7); g.fill();
          g.fillStyle = `rgba(255,226,122,${0.55 * (1 - k)})`; g.beginPath(); g.arc(f.x * T, f.y * T - 5 * k, r * 0.45, 0, 7); g.fill();
        } else if (f.k === 'ring') {          // shockwave
          g.strokeStyle = `rgba(255,240,200,${0.8 * (1 - k)})`; g.lineWidth = 6 * (1 - k) + 1;
          g.beginPath(); g.arc(f.x * T, f.y * T, f.size * T * (0.2 + 0.8 * k), 0, 7); g.stroke();
        } else if (f.k === 'lance') {         // beam from the sky
          g.fillStyle = `rgba(150,225,255,${0.55 * (1 - k)})`; g.fillRect(f.x * T - 22 * (1 - k), f.y * T - 2400, 44 * (1 - k), 2400);
          g.fillStyle = `rgba(255,255,255,${0.9 * (1 - k)})`; g.fillRect(f.x * T - 7 * (1 - k), f.y * T - 2400, 14 * (1 - k), 2400);
        } else if (f.k === 'promo') {         // promotion: rising gold chevrons
          g.strokeStyle = `rgba(247,208,56,${1 - k})`; g.lineWidth = 2.5;
          for (let i = 0; i < 2; i++) { const y = f.y * T - 18 - 26 * k - i * 7; g.beginPath(); g.moveTo(f.x * T - 7, y); g.lineTo(f.x * T, y - 6); g.lineTo(f.x * T + 7, y); g.stroke(); }
          if (f.label) {
            g.globalAlpha = Math.min(1, 3 * (1 - k)); g.font = '800 14px sans-serif'; g.textAlign = 'center';
            g.strokeStyle = '#0e1013'; g.lineWidth = 3; g.strokeText(f.label, f.x * T, f.y * T - 46 - 20 * k);
            g.fillStyle = '#f7d038'; g.fillText(f.label, f.x * T, f.y * T - 46 - 20 * k); g.globalAlpha = 1;
          }
        } else if (f.k === 'flash') {
          g.fillStyle = `rgba(255,220,130,${1 - k})`; g.beginPath(); g.arc(f.x * T, f.y * T, 9, 0, 7); g.fill();
        } else {
          const r = f.size * T * (0.4 + 0.8 * k);
          g.fillStyle = `rgba(255,${200 - 120 * k | 0},${90 - 80 * k | 0},${0.85 * (1 - k)})`; g.beginPath(); g.arc(f.x * T, f.y * T, r, 0, 7); g.fill();
          g.fillStyle = `rgba(40,36,32,${0.5 * (1 - k)})`; g.beginPath(); g.arc(f.x * T + 3, f.y * T - 4 - 14 * k, r * 0.7, 0, 7); g.fill();
        }
      }
      list.length = n;
    }

    draw(alpha, ui, dt) {
      const g = this.g, s = this.sim, me = s.players[this.me], W = s.W, cam = this.cam;
      this.time += dt; this.frame++; this.simT = s.tick + alpha;
      // shake: offset grows with trauma squared, so small hits barely nudge and superweapons rattle the screen
      let sx = 0, sy = 0;
      if (this.trauma > 0) {
        const a = this.trauma * this.trauma * 16, t = this.time;
        sx = a * (Math.sin(t * 71) * 0.6 + Math.sin(t * 113 + 1.3) * 0.4); sy = a * (Math.sin(t * 89 + 2.1) * 0.6 + Math.sin(t * 127) * 0.4);
        this.trauma = Math.max(0, this.trauma - dt * 1.5);
      }
      const cx = Math.round(cam.x + sx), cy = Math.round(cam.y + sy);
      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      g.fillStyle = '#000'; g.fillRect(0, 0, this.vw, this.vh);
      g.translate(-cx, -cy);
      g.drawImage(this.terrain, 0, 0);
      const vis = (x, y) => me.visible[(y | 0) * W + (x | 0)] === 1;
      const exp = (x, y) => me.explored[(y | 0) * W + (x | 0)] === 1;
      const sel = ui.sel;
      const units = [], blds = [];

      for (const e of s.ents) {
        if (e.dead || !this.onScreen(e.x, e.y, 110)) continue;
        if (e.kind === 'seep') {
          if (e.covered || !exp(e.x, e.y)) continue;
          const px = e.x * T, py = e.y * T;
          g.fillStyle = 'rgba(8,8,10,.8)';
          g.beginPath(); g.ellipse(px, py, 26, 20, 0.3, 0, 7); g.fill();
          g.beginPath(); g.ellipse(px - 14, py + 12, 12, 8, 0, 0, 7); g.fill();
          g.beginPath(); g.ellipse(px + 16, py - 12, 10, 7, 0, 0, 7); g.fill();
          g.fillStyle = 'rgba(120,110,160,.35)'; g.beginPath(); g.ellipse(px - 6, py - 5, 9, 4, 0.3, 0, 7); g.fill();
          const bub = (this.time * 0.7 + e.id * 0.37) % 1;
          g.strokeStyle = `rgba(190,190,210,${0.6 * (1 - bub)})`; g.lineWidth = 1.5; g.beginPath(); g.arc(px + 6, py + 4, 2 + bub * 7, 0, 7); g.stroke();
        } else if (e.kind === 'ore') {
          if (!exp(e.x, e.y)) continue;
          const rnd = R.rng32(e.id * 977);
          g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(e.x * T + 3, e.y * T + 6, 30, 24, 0, 0, 7); g.fill();
          for (let k = 0; k < 9; k++) {
            const px = e.tx * T + 10 + rnd() * 44, py = e.ty * T + 10 + rnd() * 44, r = 7 + rnd() * 7;
            g.fillStyle = `hsl(${42 + rnd() * 8},${70 + rnd() * 20}%,${42 + rnd() * 16}%)`;
            g.beginPath(); g.moveTo(px, py - r); g.lineTo(px + r, py); g.lineTo(px, py + r * 0.8); g.lineTo(px - r, py); g.closePath(); g.fill();
            g.fillStyle = 'rgba(255,255,255,.3)'; g.beginPath(); g.moveTo(px, py - r); g.lineTo(px + r * 0.4, py - r * 0.2); g.lineTo(px - r * 0.5, py - r * 0.1); g.closePath(); g.fill();
          }
        } else if (e.kind === 'crate') {   // supply crate, swinging down on its parachute for the first two seconds
          if (!exp(e.x, e.y)) continue;
          const fall = Math.max(0, 1 - (this.simT - e.born) / 40), px = e.x * T, py = e.y * T, ty = py - fall * 90, bob = fall ? 0 : Math.sin(this.time * 3 + e.id) * 1.5;
          g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(px + 3, py + 9, 15, 7, 0, 0, 7); g.fill();
          if (fall) { g.strokeStyle = '#e8eaee'; g.lineWidth = 1; g.beginPath(); g.moveTo(px - 20, ty - 34); g.lineTo(px, ty - 8); g.lineTo(px + 20, ty - 34); g.stroke(); g.fillStyle = '#e8eaee'; g.beginPath(); g.arc(px, ty - 34, 22, Math.PI, 0); g.fill(); g.strokeStyle = '#0e1013'; g.stroke(); }
          g.fillStyle = '#b98a4a'; g.strokeStyle = '#0e1013'; g.lineWidth = 1.8; g.fillRect(px - 12, ty - 11 + bob, 24, 20); g.strokeRect(px - 12, ty - 11 + bob, 24, 20);
          g.strokeStyle = '#6f4d22'; g.beginPath(); g.moveTo(px - 12, ty - 4 + bob); g.lineTo(px + 12, ty - 4 + bob); g.moveTo(px - 12, ty + 3 + bob); g.lineTo(px + 12, ty + 3 + bob); g.stroke();
          g.fillStyle = '#ffd84a'; g.font = '800 14px sans-serif'; g.textAlign = 'center'; g.strokeStyle = '#0e1013'; g.lineWidth = 3; g.strokeText('$', px, ty + 4 + bob); g.fillText('$', px, ty + 4 + bob);
        } else if (e.kind === 'post') this.drawPost(g, e);
        else if (e.kind === 'building') { if (e.owner === this.me || exp(e.x, e.y)) blds.push(e); }
        else if (e.owner === this.me || vis(e.x, e.y)) units.push(e);
      }
      if (blds.some(b => b.def.wall)) { this.walls = new Set(); for (const b of blds) if (b.def.wall) this.walls.add(b.ty * W + b.tx); } else this.walls = null;
      for (const b of blds) this.drawBuilding(g, b, s.players[b.owner]);
      for (const u of units) {
        u._x = (u.px + (u.x - u.px) * alpha) * T; u._y = (u.py + (u.y - u.py) * alpha) * T;
        if (sel.has(u.id)) {
          g.strokeStyle = u.owner === this.me ? '#6dff8a' : s.hostile(this.me, u.owner) ? '#ff5a5a' : '#6cb6ff'; g.lineWidth = 1.5;
          g.beginPath(); g.ellipse(u._x, u._y + 2, u.def.r * T + 5, u.def.r * T + 3, 0, 0, 7); g.stroke();
        }
      }
      units.sort((a, b) => (a.def.air | 0) - (b.def.air | 0));   // aircraft on top
      for (const u of units) {
        this.drawUnit(g, u, u._x, u._y, s.players[u.owner]);
        // ground vehicles on the move kick up dust behind them
        if (u.def.veh && !u.def.air && !u.def.nav && (u.x !== u.px || u.y !== u.py) && Math.random() < dt * 14) {
          const a = Math.atan2(u.y - u.py, u.x - u.px), back = u.def.r * T;
          this.pt.dust(u._x - Math.cos(a) * back, u._y - Math.sin(a) * back + 3, 5 + u.def.r * 8);
        }
      }
      for (const b of blds) if (b.owner === this.me || vis(b.x, b.y)) this.drawFire(g, b);
      const night = this.wx.night;
      if (night > 0.05) {                         // at night buildings show their lights and units carry a small glow
        for (const b of blds) if (b.built && (b.owner === this.me || vis(b.x, b.y))) this.pt.light(b.x * T, b.y * T, Math.max(b.w, b.h) * T * 0.95, '255,214,150', 0.3 * night);
        for (const u of units) this.pt.light(u._x, u._y, 30 + u.def.r * T, R.LIGHT.white, (u.owner === this.me ? 0.16 : 0.1) * night);
      }

      for (const p of s.proj) {
        if (p.delay > 0 || !vis(p.x, p.y)) continue;
        const x = (p.px + (p.x - p.px) * alpha) * T, y = (p.py + (p.y - p.py) * alpha) * T, a = Math.atan2(p.ty - p.y, p.tx - p.x);
        g.save(); g.translate(x, y); g.rotate(a);
        if (p.look === 'flame') this.pt.light(x, y, 54, R.LIGHT.fire, 0.55);
        else if (p.look === 'rocket') { this.pt.light(x, y, 30, R.LIGHT.flash, 0.5); if (Math.random() < dt * 30) this.pt.smoke(x - Math.cos(a) * 12, y - Math.sin(a) * 12, 1, 4, 150, 0.8, false, 6); }
        if (p.look === 'flame') {
          const fl = 0.75 + 0.25 * Math.sin(this.time * 40 + p.x * 9);
          g.fillStyle = 'rgba(216,53,28,.75)'; g.beginPath(); g.ellipse(-4, 0, 13 * fl, 6.5, 0, 0, 7); g.fill();
          g.fillStyle = 'rgba(255,138,30,.9)'; g.beginPath(); g.ellipse(-1, 0, 9 * fl, 4.5, 0, 0, 7); g.fill();
          g.fillStyle = '#ffe27a'; g.beginPath(); g.ellipse(2, 0, 4.5, 2.5, 0, 0, 7); g.fill();
        }
        else if (p.look === 'rocket') { g.fillStyle = 'rgba(255,200,120,.5)'; g.fillRect(-16, -1.5, 12, 3); g.fillStyle = '#eee'; g.fillRect(-5, -2, 9, 4); }
        else if (p.dtype === 'explosive') { g.fillStyle = '#222'; g.beginPath(); g.arc(0, 0, 4, 0, 7); g.fill(); g.fillStyle = 'rgba(255,170,60,.6)'; g.fillRect(-12, -1.5, 9, 3); }
        else { g.fillStyle = '#ffe9a8'; g.fillRect(-6, -1.5, 10, 3); }
        g.restore();
      }

      // effects seen only where you have vision; superweapon blasts are drawn later, above the fog
      this.drawFx(g, this.fx, dt);
      this.pt.update(dt);
      this.pt.draw(g);
      this.wx.update(dt, cam, this.vw, this.vh, this.pt);
      this.wx.drawNight(g, cx, cy, this.dpr, this.pt);   // darkness first, so the lights below punch through it
      this.pt.drawLights(g, dt, false);
      let n = 0;

      // fog of war
      if (this.fogV !== s.fogV) {
        this.fogV = s.fogV;
        const d = this.fogImg.data;
        for (let i = 0, j = 3; i < W * s.H; i++, j += 4) d[j] = me.visible[i] ? 0 : me.explored[i] ? 125 : 255;
        this.fogG.putImageData(this.fogImg, 0, 0);
      }
      g.imageSmoothingEnabled = true;
      g.drawImage(this.fogCv, 0, 0, W * T, s.H * T);

      // overlays above the fog
      for (const b of blds) {
        const selected = sel.has(b.id);
        if (selected) {
          g.strokeStyle = b.owner === this.me ? '#6dff8a' : s.hostile(this.me, b.owner) ? '#ff5a5a' : '#6cb6ff'; g.lineWidth = 2; g.strokeRect(b.tx * T, b.ty * T, b.w * T, b.h * T);
          if (b.rally && b.owner === this.me) {
            g.strokeStyle = 'rgba(109,255,138,.7)'; g.lineWidth = 1.5; g.setLineDash([6, 5]);
            g.beginPath(); g.moveTo(b.x * T, b.y * T); g.lineTo(b.rally.x * T, b.rally.y * T); g.stroke(); g.setLineDash([]);
            this.flag(g, b.rally.x * T, b.rally.y * T, me.color);
          }
        }
        if (b.built && (selected || b.hp < b.maxHp) && (b.owner === this.me || vis(b.x, b.y))) this.bar(g, b.tx * T + 4, b.ty * T - 8, b.w * T - 8, b.hp / b.maxHp);
      }
      for (const u of units) if (u.cargo && u.cargo.length && u.owner === this.me) {   // passenger count
        const n = u.cargo.length, x0 = u._x - n * 2.5, y = u._y + u.def.r * T + 4;
        for (let k = 0; k < n; k++) { g.fillStyle = '#0e1013'; g.fillRect(x0 + k * 5 - 0.5, y - 0.5, 5, 5); g.fillStyle = '#7fd0ff'; g.fillRect(x0 + k * 5 + 0.5, y + 0.5, 3, 3); }
      }
      for (const u of units) if (u.massed) {      // gold chevron: this unit has the massed bonus
        const x = u._x, y = u._y - u.def.r * T - 13;
        g.strokeStyle = '#0e1013'; g.lineWidth = 3.5; g.beginPath(); g.moveTo(x - 4, y); g.lineTo(x, y - 4); g.lineTo(x + 4, y); g.stroke();
        g.strokeStyle = '#f7d038'; g.lineWidth = 1.8; g.stroke();
      }
      for (const e of units.concat(blds)) if (e.def.hero && (e.kind === 'unit' || e.built)) {   // one of a kind: its name floats above it
        const many = e.def.hp < 200 && !sel.has(e.id);       // a crowd of small ones is only named when selected
        if (many || !(e.owner === this.me || (e.kind === 'unit' ? vis(e.x, e.y) : exp(e.x, e.y)))) continue;
        const x = e.kind === 'unit' ? e._x : e.x * T, y = e.kind === 'unit' ? e._y - e.def.r * T - 15 : e.ty * T - 13;
        g.font = '700 12px sans-serif'; g.textAlign = 'center'; g.strokeStyle = '#0e1013'; g.lineWidth = 3; g.fillStyle = s.hostile(this.me, e.owner) ? '#ffb4ae' : '#ffe9a8';
        g.strokeText(e.def.name, x, y); g.fillText(e.def.name, x, y);
      }
      for (const u of units) if (u.rank) {        // veterancy: one silver chevron for Veteran, two gold for Elite
        const x = u._x + u.def.r * T + 2, y0 = u._y - u.def.r * T + 2;
        for (let i = 0; i < u.rank; i++) {
          const y = y0 + i * 4.5;
          g.strokeStyle = '#0e1013'; g.lineWidth = 3; g.beginPath(); g.moveTo(x - 3.5, y + 3); g.lineTo(x, y); g.lineTo(x + 3.5, y + 3); g.stroke();
          g.strokeStyle = u.rank === 2 ? '#f7d038' : '#dfe5ea'; g.lineWidth = 1.5; g.stroke();
        }
      }
      for (const u of units) if (sel.has(u.id) || u.hp < u.maxHp) { const w = u.def.r * T * 2 + 6; this.bar(g, u._x - w / 2, u._y - u.def.r * T - 10, w, u.hp / u.maxHp); }
      for (const id of sel) {
        const e = s.byId.get(id);
        if (e && (e.kind === 'ore' || e.kind === 'seep' || e.kind === 'post')) { g.strokeStyle = '#ffe27a'; g.lineWidth = 2; g.strokeRect(e.tx * T, e.ty * T, 2 * T, 2 * T); }
      }
      // Shift-queued orders: the route each selected unit will take
      for (const u of units) if (u.owner === this.me && u.next && u.next.length && sel.has(u.id)) {
        let px = u._x, py = u._y;
        g.strokeStyle = 'rgba(109,255,138,.5)'; g.fillStyle = 'rgba(109,255,138,.8)'; g.lineWidth = 1.5; g.setLineDash([5, 5]); g.beginPath(); g.moveTo(px, py);
        const stops = [];
        if (Number.isFinite(u.order.x)) stops.push([u.order.x, u.order.y]);
        else { const t = s.byId.get(u.order.target || u.order.b || u.order.t); if (t) stops.push([t.x, t.y]); }
        for (const q of u.next) { const t = q.target !== undefined && s.byId.get(q.target); if (t) stops.push([t.x, t.y]); else if (Number.isFinite(q.x)) stops.push([q.x, q.y]); }
        for (const q of stops) g.lineTo(q[0] * T, q[1] * T);
        g.stroke(); g.setLineDash([]);
        for (const q of stops) { g.beginPath(); g.arc(q[0] * T, q[1] * T, 3, 0, 7); g.fill(); }
      }
      if (ui.line) for (const q of ui.line) {        // a wall being dragged out
        g.fillStyle = q.ok ? 'rgba(90,255,130,.4)' : 'rgba(255,70,70,.4)'; g.fillRect(q.tx * T + 1, q.ty * T + 1, T - 2, T - 2);
      } else if (ui.ghost) {
        const gh = ui.ghost, d = me.defs.buildings[gh.type];
        g.fillStyle = gh.ok ? 'rgba(90,255,130,.35)' : 'rgba(255,70,70,.4)';
        g.fillRect(gh.tx * T, gh.ty * T, d.w * T, d.h * T);
        g.strokeStyle = gh.ok ? '#6dff8a' : '#ff5a5a'; g.lineWidth = 2; g.strokeRect(gh.tx * T, gh.ty * T, d.w * T, d.h * T);
        if (d.range) { g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1; g.beginPath(); g.arc((gh.tx + d.w / 2) * T, (gh.ty + d.h / 2) * T, d.range * T, 0, 7); g.stroke(); }
      }
      this.drawFx(g, this.fxTop, dt);             // superweapon blasts: everyone sees them, fog or not
      this.pt.drawTop(g);
      this.pt.drawLights(g, dt, true);
      n = 0;
      for (const m of this.marks) {               // superweapon target: closing reticle and countdown
        if (this.simT >= m.end + 6) continue; this.marks[n++] = m;
        const k = Math.min(1, (this.simT - m.t0) / (m.end - m.t0)), px = m.x * T, py = m.y * T, rr = m.r * T, fl = 0.55 + 0.45 * Math.sin(this.time * 14);
        const top = this.strikeZone(g, m, fl, k);
        g.fillStyle = m.col; g.strokeStyle = '#0e1013'; g.lineWidth = 3; g.font = '700 15px sans-serif'; g.textAlign = 'center';
        const left = Math.max(0, (m.end - this.simT) / R.TPS).toFixed(1);
        g.strokeText(left, px, py - top - 8); g.fillText(left, px, py - top - 8);
        void rr;
      }
      this.marks.length = n;
      n = 0;
      for (const b of this.beacons) {             // teammates' map pings
        b.t += dt; if (b.t >= 4) continue; this.beacons[n++] = b;
        const px = b.x * T, py = b.y * T, k = (b.t * 1.4) % 1;
        g.globalAlpha = Math.min(1, 4 - b.t);
        g.strokeStyle = '#0e1013'; g.lineWidth = 5; g.beginPath(); g.arc(px, py, 8 + 30 * k, 0, 7); g.stroke();
        g.strokeStyle = b.col; g.lineWidth = 2.5; g.stroke();
        g.fillStyle = b.col; g.strokeStyle = '#0e1013'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(px, py); g.lineTo(px - 7, py - 20); g.lineTo(px + 7, py - 20); g.closePath(); g.fill(); g.stroke();
        g.globalAlpha = 1;
      }
      this.beacons.length = n;
      n = 0;
      for (const b of this.bombers) {             // stealth bomber on its run: above the fog, like the blasts
        const e = this.simT - b.t0 - b.mid;
        if (e > 140) continue; this.bombers[n++] = b;
        this.drawBomber(g, b.x + b.dx * b.speed * e, b.y + b.dy * b.speed * e, Math.atan2(b.dy, b.dx), b.small ? 0.5 : 1);
      }
      this.bombers.length = n;
      if (ui.aim) {                               // choosing where to launch
        const a = ui.aim;
        if (a.len) this.strikeZone(g, { x: a.x, y: a.y, r: a.r, len: a.len, dx: a.dx, dy: a.dy }, 0, -1);
        else {
          g.fillStyle = 'rgba(255,60,40,.14)'; g.strokeStyle = '#ff5a4a'; g.lineWidth = 2;
          g.beginPath(); g.arc(a.x * T, a.y * T, a.r * T, 0, 7); g.fill(); g.stroke();
        }
      }
      if (ui.power) {                             // choosing where to use a commander power
        const a = ui.power, r = (a.r || 1.6) * T;
        g.fillStyle = a.ok ? 'rgba(90,200,255,.14)' : 'rgba(255,60,40,.14)'; g.strokeStyle = a.ok ? '#7fd0ff' : '#ff5a4a'; g.lineWidth = 2;
        g.beginPath(); g.arc(a.x * T, a.y * T, r, 0, 7); g.fill(); g.stroke();
      }
      if (this.guide) this.drawGuide(g, this.guide);
      n = 0;
      for (const p of this.pings) {
        p.t += dt; if (p.t >= 0.45) continue; this.pings[n++] = p;
        g.strokeStyle = p.col; g.globalAlpha = 1 - p.t / 0.45; g.lineWidth = 2;
        g.beginPath(); g.arc(p.x * T, p.y * T, 14 - 24 * p.t, 0, 7); g.stroke(); g.globalAlpha = 1;
      }
      this.pings.length = n;

      g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.wx.draw(g);
      if (this.pt.on) g.drawImage(this.vig, 0, 0);
      if (ui.box) {
        const b = ui.box;
        g.fillStyle = 'rgba(109,255,138,.12)'; g.strokeStyle = '#6dff8a'; g.lineWidth = 1;
        g.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); g.strokeRect(b.x0 + 0.5, b.y0 + 0.5, b.x1 - b.x0, b.y1 - b.y0);
      }
      if (this.guide) this.drawGuideEdge(g, this.guide);
      if (this.frame % 4 === 0) this.drawMinimap(ui);
    }

    // A superweapon's target zone: a circle, or for a bombing run a long capsule along the flight path.
    // k is how far the countdown has run (a reticle closes in), or -1 while aiming. Returns the height above the centre for a label.
    strikeZone(g, m, fl, k) {
      const px = m.x * T, py = m.y * T, rr = m.r * T, aiming = k < 0;
      g.save(); g.translate(px, py);
      if (m.len) g.rotate(Math.atan2(m.dy, m.dx));
      const hl = (m.len || 0) * T / 2;
      const zone = () => { g.beginPath(); if (hl) { g.arc(-hl, 0, rr, Math.PI / 2, Math.PI * 1.5); g.arc(hl, 0, rr, -Math.PI / 2, Math.PI / 2); g.closePath(); } else g.arc(0, 0, rr, 0, 7); };
      if (aiming) { g.fillStyle = 'rgba(255,60,40,.14)'; g.strokeStyle = '#ff5a4a'; g.lineWidth = 2; zone(); g.fill(); g.stroke(); }
      else {
        g.fillStyle = `rgba(255,40,30,${0.10 + 0.12 * fl})`; zone(); g.fill();
        g.strokeStyle = `rgba(255,70,50,${0.6 + 0.4 * fl})`; g.lineWidth = 3; g.setLineDash([14, 9]); zone(); g.stroke(); g.setLineDash([]);
        g.lineWidth = 2;
        if (hl) { const x = -hl - rr + (2 * hl + 2 * rr) * k; g.beginPath(); g.moveTo(x, -rr); g.lineTo(x, rr); g.stroke(); }
        else { g.beginPath(); g.arc(0, 0, rr * (1 - k) + 6, 0, 7); g.stroke(); }
      }
      // arrows along a bombing run show which way the bomber flies
      if (hl) {
        g.fillStyle = 'rgba(255,90,74,.8)';
        for (let i = -1; i <= 1; i++) { const x = i * hl * 0.6; g.beginPath(); g.moveTo(x + 9, 0); g.lineTo(x - 5, -7); g.lineTo(x - 5, 7); g.closePath(); g.fill(); }
      } else if (!aiming) { g.beginPath(); g.moveTo(-rr, 0); g.lineTo(rr, 0); g.moveTo(0, -rr); g.lineTo(0, rr); g.globalAlpha = 0.35; g.stroke(); g.globalAlpha = 1; }
      g.restore();
      return hl ? Math.max(rr, Math.abs(Math.sin(Math.atan2(m.dy, m.dx))) * hl + rr * 0.6) : rr;
    }
    // Black flying-wing bomber seen from above, nose along +x after rotation, with its shadow on the ground below.
    drawBomber(g, x, y, ang, k) {
      const px = x * T, py = y * T;
      if (!this.onScreen(x, y, 200)) return;
      const wing = () => {
        // swept leading edges, sawtooth trailing edge: wide and short, like the real thing
        g.beginPath(); g.moveTo(30, 0);
        g.lineTo(-16, 64); g.lineTo(-30, 46); g.lineTo(-18, 30); g.lineTo(-32, 13); g.lineTo(-22, 0);
        g.lineTo(-32, -13); g.lineTo(-18, -30); g.lineTo(-30, -46); g.lineTo(-16, -64); g.closePath();
      };
      g.save(); g.translate(px + 34, py + 56); g.rotate(ang); g.scale(k, k); g.fillStyle = 'rgba(0,0,0,.28)'; wing(); g.fill(); g.restore();   // shadow
      g.save(); g.translate(px, py); g.rotate(ang); g.scale(k, k);
      g.fillStyle = '#16181c'; wing(); g.fill();
      g.strokeStyle = '#59626e'; g.lineWidth = 2; g.stroke();
      g.fillStyle = '#272b32'; g.beginPath(); g.moveTo(28, 0); g.lineTo(2, 15); g.lineTo(-16, 8); g.lineTo(-16, -8); g.lineTo(2, -15); g.closePath(); g.fill();   // raised centre body
      g.fillStyle = '#21252b'; for (const k of [-1, 1]) { g.beginPath(); g.ellipse(-8, k * 20, 6, 3, 0, 0, 7); g.fill(); }                                         // engine intakes
      g.fillStyle = '#4b5d72'; g.beginPath(); g.moveTo(22, 0); g.lineTo(14, 6); g.lineTo(12, -6); g.closePath(); g.fill();                                       // cockpit glass
      g.fillStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.moveTo(30, 0); g.lineTo(-16, 64); g.lineTo(-12, 50); g.closePath(); g.fill();
      g.restore();
    }
    // Pointer for the training mission: a bouncing arrow over the target, and an arrow at the screen edge while it is off screen.
    drawGuide(g, gd) {
      if (!this.onScreen(gd.x, gd.y, -40)) return;
      const px = gd.x * T, py = gd.y * T - 34 - 8 * Math.abs(Math.sin(this.time * 4));
      g.fillStyle = '#ffd84a'; g.strokeStyle = '#0e1013'; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(px, py + 18); g.lineTo(px - 13, py); g.lineTo(px - 5, py); g.lineTo(px - 5, py - 16); g.lineTo(px + 5, py - 16); g.lineTo(px + 5, py); g.lineTo(px + 13, py); g.closePath(); g.stroke(); g.fill();
      if (gd.label) { g.font = '700 13px sans-serif'; g.textAlign = 'center'; g.lineWidth = 3; g.strokeText(gd.label, px, py - 24); g.fillText(gd.label, px, py - 24); }
    }
    drawGuideEdge(g, gd) {
      if (this.onScreen(gd.x, gd.y, -40)) return;
      const cx = this.vw / 2, cy = (this.vh - 240) / 2 + 40, dx = gd.x * T - this.cam.x - cx, dy = gd.y * T - this.cam.y - cy;
      const a = Math.atan2(dy, dx), sx = Math.min((cx - 40) / Math.abs(Math.cos(a) || 1e-6), (cy - 70) / Math.abs(Math.sin(a) || 1e-6));
      const x = cx + Math.cos(a) * sx, y = cy + Math.sin(a) * sx, pulse = 1 + 0.12 * Math.sin(this.time * 6);
      g.save(); g.translate(x, y); g.rotate(a); g.scale(pulse, pulse);
      g.fillStyle = '#ffd84a'; g.strokeStyle = '#0e1013'; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(22, 0); g.lineTo(-6, -15); g.lineTo(-6, 15); g.closePath(); g.stroke(); g.fill();
      g.restore();
    }

    drawMinimap(ui) {
      const g = this.mg, s = this.sim, me = s.players[this.me], W = s.W, mw = this.mm.width, k = mw / W;
      g.drawImage(this.mmTerrain, 0, 0);
      for (const e of s.ents) {
        if (e.dead) continue;
        const i = (e.y | 0) * W + (e.x | 0);
        if (e.kind === 'ore') { if (me.explored[i]) { g.fillStyle = '#ffd84a'; g.fillRect(e.tx * k, e.ty * k, 2 * k, 2 * k); } }
        else if (e.kind === 'crate') { if (me.explored[i]) { g.fillStyle = '#ffd84a'; g.strokeStyle = '#0e1013'; g.lineWidth = 1; const q = 4 + Math.sin(this.time * 6); g.fillRect(e.x * k - q / 2, e.y * k - q / 2, q, q); g.strokeRect(e.x * k - q / 2, e.y * k - q / 2, q, q); } }
        else if (e.kind === 'seep') { if (me.explored[i] && !e.covered) { g.fillStyle = '#0a0a0a'; g.fillRect(e.tx * k, e.ty * k, 2 * k, 2 * k); } }
        else if (e.kind === 'post') {   // outposts are always marked: everyone knows where they are and who holds them
          g.fillStyle = e.holder >= 0 ? s.players[e.holder].color : '#e8eaee'; g.strokeStyle = '#0e1013'; g.lineWidth = 1;
          g.beginPath(); g.moveTo(e.x * k, e.y * k - 4); g.lineTo(e.x * k + 4, e.y * k); g.lineTo(e.x * k, e.y * k + 4); g.lineTo(e.x * k - 4, e.y * k); g.closePath(); g.fill(); g.stroke();
        }
        else if (e.kind === 'building') { if (e.owner === this.me || me.explored[i]) { g.fillStyle = s.players[e.owner].color; g.fillRect(e.tx * k, e.ty * k, e.w * k, e.h * k); } }
        else if (e.owner === this.me || me.visible[i]) { g.fillStyle = s.players[e.owner].color; g.fillRect(e.x * k - 1.5, e.y * k - 1.5, 3, 3); }
      }
      g.imageSmoothingEnabled = true;
      g.drawImage(this.fogCv, 0, 0, mw, mw);
      if (ui.alert && ui.alert.t > 0) {
        g.strokeStyle = '#ff4b4b'; g.lineWidth = 2;
        g.beginPath(); g.arc(ui.alert.x * k, ui.alert.y * k, 4 + (this.time * 20) % 12, 0, 7); g.stroke();
      }
      for (const m of this.marks) { g.strokeStyle = '#ff4b4b'; g.lineWidth = 2; g.beginPath(); g.arc(m.x * k, m.y * k, Math.max(4, m.r * k), 0, 7); g.stroke(); }
      for (const b of this.beacons) {
        g.strokeStyle = '#0e1013'; g.lineWidth = 4; g.beginPath(); g.arc(b.x * k, b.y * k, 3 + (this.time * 14) % 9, 0, 7); g.stroke();
        g.strokeStyle = b.col; g.lineWidth = 2; g.stroke();
      }
      g.strokeStyle = '#fff'; g.lineWidth = 1;
      g.strokeRect(this.cam.x / T * k + 0.5, this.cam.y / T * k + 0.5, this.vw / T * k, (this.vh - 200) / T * k);
    }
  };

  // ----- icons: the same procedural art, rendered small, cached as data URLs -----
  const iconCache = new Map(), defsCache = {};
  let fake = null;
  function iconCanvas(fn) {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    if (!fake) { fake = Object.create(R.Renderer.prototype); fake.time = 0.4; }
    fn(g, fake);
    return c.toDataURL();
  }
  R.icon = function (fid, type, color) {
    const f = R.FACTIONS[fid], key = fid + ':' + type + ':' + (color || '');
    if (iconCache.has(key)) return iconCache.get(key);
    const d = defsCache[fid] || (defsCache[fid] = R.makeDefs(fid));
    const pl = { color: color || f.color, hull: f.hull, emblem: f.emblem };
    const url = iconCanvas((g, rd) => {
      if (d.units[type]) {
        const u = { type, def: d.units[type], facing: -Math.PI / 4, id: 0, carry: 0 }, r = u.def.r * T, sc = Math.min(2.8, 64 / (r * (u.def.nav ? 3 : 2.8)));
        g.translate(32, 33); g.scale(sc, sc); rd.drawUnit(g, u, 0, 0, pl);
      } else {
        const bd = d.buildings[type], sc = 60 / (Math.max(bd.w, bd.h) * T);
        g.translate(2 + (60 - bd.w * T * sc) / 2, 1 + (60 - bd.h * T * sc) / 2); g.scale(sc, sc);
        rd.drawBuilding(g, { type, def: bd, tx: 0, ty: 0, w: bd.w, h: bd.h, built: true, progress: 1, facing: -0.6, id: 1, charge: 1e9 }, pl);
      }
    });
    iconCache.set(key, url);
    return url;
  };
  R.emblemIcon = function (fid) {
    const key = 'emblem:' + fid;
    if (!iconCache.has(key)) iconCache.set(key, iconCanvas((g, rd) => rd.emblem(g, R.FACTIONS[fid].emblem, 32, 31, 28)));
    return iconCache.get(key);
  };
})();
