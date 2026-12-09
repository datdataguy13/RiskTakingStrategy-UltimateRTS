// Particles and light: debris, smoke, sparks, embers, dust, and an additive glow pass.
// Purely cosmetic. It uses Math.random freely and never touches the sim, so replays and multiplayer stay in step.
// Positions are world pixels. Particles have a height z above the ground (chunks fly, then land) and fade out.
(function () {
  'use strict';
  const R = window.RTS;
  const MAX = 1500, MAX_LIGHTS = 160;

  // Effects quality: 'high' (everything) or 'low' (no particles or glow). Remembered between visits.
  R.FX = {
    level: (() => { try { return localStorage.getItem('rts-fx') || 'high'; } catch (e) { return 'high'; } })(),
    toggle() {
      this.level = this.level === 'high' ? 'low' : 'high';
      try { localStorage.setItem('rts-fx', this.level); } catch (e) { /* private mode */ }
      return this.level;
    }
  };

  // light colours, as "r,g,b"
  const C = R.LIGHT = { fire: '255,128,40', flash: '255,206,120', white: '255,244,220', cyan: '130,215,255' };

  // one soft disc per colour, drawn once and stamped for every light of that colour
  const sprites = {};
  function glowSprite(col) {
    if (sprites[col]) return sprites[col];
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, `rgba(${col},1)`); gr.addColorStop(0.2, `rgba(${col},.6)`); gr.addColorStop(0.55, `rgba(${col},.16)`); gr.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    return (sprites[col] = c);
  }
  R.glowSprite = glowSprite;

  const rnd = (a, b) => a + Math.random() * (b - a);
  const DEBRIS = ['#2a2622', '#3a342d', '#4a443c', '#55504a', '#1c1a18'];

  R.Particles = class {
    constructor(theme) {
      this.low = []; this.high = []; this.top = [];       // ground layer (chunks, dust), air layer (smoke, sparks), above-fog layer
      this.lights = []; this.lightsTop = [];
      this.emit = [];                                      // smouldering wrecks: puff smoke for a while
      this.wind = { x: 9, y: -3 }; this.wt = Math.random() * 100;
      this.dustCol = theme === 'snow' ? '232,238,246' : theme === 'desert' ? '206,178,128' : '128,112,84';
    }
    get on() { return R.FX.level === 'high'; }
    count() { return this.low.length + this.high.length + this.top.length; }
    put(layer, p) { if (this.count() < MAX) layer.push(p); }

    // ----- lights -----
    // r: radius px, a: strength 0..1, life: seconds (0 = this frame only), top: draw above the fog
    light(x, y, r, col, a, life, top) {
      if (!this.on) return;
      const L = top ? this.lightsTop : this.lights;
      if (L.length < MAX_LIGHTS) L.push({ x, y, r, col, a, life: life || 0, t: 0 });
    }

    // ----- spawners -----
    smoke(x, y, n, size, shade, life, top, rise) {
      if (!this.on) return;
      for (let i = 0; i < n; i++) this.put(top ? this.top : this.high, {
        k: 'smoke', x: x + rnd(-size, size) * 0.6, y: y + rnd(-size, size) * 0.4, z: rnd(0, size * 0.5),
        vx: rnd(-14, 14), vy: rnd(-8, 8), vz: (rise || 22) * rnd(0.6, 1.3), r: size * rnd(0.5, 0.9), grow: size * rnd(1.2, 2.2),
        shade: shade + rnd(-12, 12) | 0, a: rnd(0.35, 0.55), life: (life || 2) * rnd(0.7, 1.3), t: 0 });
    }
    chunks(x, y, n, power, cols) {
      if (!this.on) return;
      for (let i = 0; i < n; i++) {
        const ang = rnd(0, 6.283), sp = power * rnd(0.3, 1);
        this.put(this.low, { k: 'chunk', x, y, z: rnd(2, 8), vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp * 0.7, vz: power * rnd(0.8, 1.8),
          s: rnd(1.5, 4), rot: rnd(0, 6.3), spin: rnd(-14, 14), col: cols[(Math.random() * cols.length) | 0], life: rnd(1.6, 3), t: 0, hops: 0 });
      }
    }
    sparks(x, y, n, speed, top) {
      if (!this.on) return;
      for (let i = 0; i < n; i++) {
        const ang = rnd(0, 6.283), sp = speed * rnd(0.4, 1);
        this.put(top ? this.top : this.high, { k: 'spark', x, y, z: rnd(2, 6), vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp * 0.7, vz: rnd(20, 120), life: rnd(0.15, 0.4), t: 0 });
      }
    }
    embers(x, y, n, spread, top) {
      if (!this.on) return;
      for (let i = 0; i < n; i++) this.put(top ? this.top : this.high, { k: 'ember', x: x + rnd(-spread, spread), y: y + rnd(-spread, spread) * 0.6, z: rnd(0, 10),
        vx: rnd(-10, 10), vy: rnd(-5, 5), vz: rnd(25, 70), ph: rnd(0, 6.3), life: rnd(0.8, 2.2), t: 0 });
    }
    dust(x, y, size) {
      if (!this.on) return;
      this.put(this.low, { k: 'dust', x: x + rnd(-3, 3), y: y + rnd(-3, 3), z: 0, vx: rnd(-6, 6), vy: rnd(-6, 6), vz: rnd(3, 9),
        r: size * rnd(0.6, 1), grow: size * rnd(1, 1.8), a: rnd(0.22, 0.34), life: rnd(0.6, 1.1), t: 0 });
    }
    // a smoking wreck or ruin: puffs every so often until it burns out
    smoulder(x, y, size, secs) {
      if (!this.on) return;
      if (this.emit.length < 60) this.emit.push({ x, y, size, left: secs, total: secs, acc: 0 });
    }

    // ----- composite effects for game events -----
    // an explosion on the ground; size in tiles. bld: a building came down, so more rubble and a fire that lingers
    explode(x, y, size, T, bld, top) {
      const r = size * T;
      this.light(x, y, r * 3.2 + 40, C.flash, 0.9, 0.35, top);
      this.light(x, y, r * 1.8 + 20, C.white, 0.6, 0.12, top);
      if (!this.on) return;
      if (!top) this.chunks(x, y, Math.min(26, Math.round((bld ? 14 : 4) + size * 5)), 90 + r * 2.2, DEBRIS);
      this.sparks(x, y, Math.min(16, 4 + Math.round(size * 4)), 160 + r * 3, top);
      this.smoke(x, y, Math.min(14, 2 + Math.round(size * 3)), Math.max(8, r * 0.5), 40, 2.2 + size * 0.4, top);
      if (size > 0.6) this.embers(x, y, Math.round(3 + size * 3), r * 0.5, top);
      if (bld) this.smoulder(x, y, r * 0.5, 14);
    }
    // the Tsar Missile / Orbital Lance: a fireball, a ring of dust, and a rising mushroom of smoke
    nuke(x, y, size, T) {
      const r = size * T;
      this.light(x, y, r * 4, C.white, 1, 1.4, true);
      this.light(x, y, r * 2.6, C.fire, 1, 3, true);
      if (!this.on) return;
      for (let i = 0; i < 26; i++) {                       // ground ring rolling outward
        const ang = i / 26 * 6.283;
        this.put(this.top, { k: 'smoke', x: x + Math.cos(ang) * r * 0.3, y: y + Math.sin(ang) * r * 0.2, z: 0, vx: Math.cos(ang) * r * 0.9, vy: Math.sin(ang) * r * 0.6, vz: 4,
          r: r * 0.18, grow: r * 0.35, shade: 90, a: 0.5, life: 2.6, t: 0, drag: 1.6 });
      }
      for (let i = 0; i < 22; i++) {                       // stem then cap
        const cap = i >= 10, z0 = cap ? r * 1.1 : i / 10 * r;
        this.put(this.top, { k: 'smoke', x: x + rnd(-r, r) * (cap ? 0.45 : 0.12), y: y + rnd(-r, r) * (cap ? 0.2 : 0.06), z: z0,
          vx: rnd(-10, 10), vy: 0, vz: cap ? rnd(30, 60) : rnd(45, 80), r: r * (cap ? 0.32 : 0.16), grow: r * (cap ? 0.5 : 0.18),
          shade: cap ? rnd(60, 110) | 0 : 70, a: 0.62, life: rnd(4, 6), t: 0, hot: 1 });
      }
      this.sparks(x, y, 30, 420, true);
      this.embers(x, y, 30, r * 0.7, true);
      this.smoulder(x, y, r * 0.35, 20);
    }

    // ----- update and draw -----
    update(dt) {
      if (!this.on) { this.low.length = this.high.length = this.top.length = this.emit.length = 0; return; }
      this.wt += dt * 0.07;
      this.wind.x = 9 + Math.sin(this.wt) * 7; this.wind.y = -3 + Math.sin(this.wt * 1.7) * 3;
      for (const e of this.emit) {
        e.left -= dt; e.acc += dt * (0.8 + 2.2 * (e.left / e.total));
        while (e.acc > 1) { e.acc -= 1; this.smoke(e.x + rnd(-e.size, e.size), e.y, 1, Math.max(6, e.size * 0.8), 32, 3, false, 26); if (Math.random() < 0.3) this.embers(e.x, e.y, 1, e.size); }
      }
      this.emit = this.emit.filter(e => e.left > 0);
      const w = this.wind;
      for (const L of [this.low, this.high, this.top]) {
        let n = 0;
        for (const p of L) {
          p.t += dt; if (p.t >= p.life) continue; L[n++] = p;
          if (p.k === 'chunk' || p.k === 'spark') {
            p.vz -= 520 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot = (p.rot || 0) + (p.spin || 0) * dt;
            if (p.z <= 0) { p.z = 0; if (p.k === 'spark') p.t = p.life; else if (p.hops++ < 2) { p.vz = -p.vz * 0.32; p.vx *= 0.5; p.vy *= 0.5; p.spin *= 0.5; } else { p.vx = p.vy = p.vz = p.spin = 0; } }
          } else {
            const d = Math.exp(-(p.drag || 0.6) * dt);
            p.vx *= d; p.vy *= d;
            p.x += (p.vx + w.x * (p.k === 'ember' ? 0.6 : 1)) * dt; p.y += (p.vy + w.y) * dt; p.z += p.vz * dt;
            if (p.k === 'smoke') p.vz *= Math.exp(-0.35 * dt);
          }
        }
        L.length = n;
      }
    }
    drawLayer(g, L) {
      for (const p of L) {
        const k = p.t / p.life;
        if (p.k === 'smoke' || p.k === 'dust') {
          const r = p.r + p.grow * Math.sqrt(k), fade = k < 0.12 ? k / 0.12 : 1 - (k - 0.12) / 0.88;
          if (p.k === 'dust') g.fillStyle = `rgba(${this.dustCol},${p.a * fade})`;
          else if (p.hot && k < 0.3) { const h = 1 - k / 0.3; g.fillStyle = `rgba(${p.shade + 160 * h | 0},${p.shade + 70 * h | 0},${p.shade + 10 * h | 0},${p.a * fade})`; }
          else g.fillStyle = `rgba(${p.shade},${p.shade - 3},${p.shade - 6},${p.a * fade})`;
          g.beginPath(); g.arc(p.x, p.y - p.z, r, 0, 7); g.fill();
        } else if (p.k === 'chunk') {
          const a = k > 0.75 ? (1 - k) / 0.25 : 1;
          g.globalAlpha = a * 0.35; g.fillStyle = '#000'; g.fillRect(p.x - p.s / 2, p.y - p.s / 4, p.s, p.s / 2);
          g.globalAlpha = a; g.fillStyle = p.col;
          g.save(); g.translate(p.x, p.y - p.z); g.rotate(p.rot); g.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.7); g.restore();
          g.globalAlpha = 1;
        } else if (p.k === 'spark') {
          g.strokeStyle = `rgba(255,${220 - 90 * k | 0},${120 - 100 * k | 0},${1 - k})`; g.lineWidth = 1.4;
          g.beginPath(); g.moveTo(p.x, p.y - p.z); g.lineTo(p.x - p.vx * 0.035, p.y - p.z - (p.vy - p.vz) * 0.035); g.stroke();
        } else if (p.k === 'ember') {
          const fl = 0.6 + 0.4 * Math.sin(p.t * 18 + p.ph);
          g.fillStyle = `rgba(255,${150 + 70 * fl | 0},60,${(1 - k) * fl})`; g.fillRect(p.x - 1, p.y - p.z - 1, 2, 2);
        }
      }
    }
    // below the fog: debris, dust, smoke, sparks
    draw(g) { if (!this.on) return; this.drawLayer(g, this.low); this.drawLayer(g, this.high); }
    // above the fog: superweapon smoke
    drawTop(g) { if (!this.on) return; this.drawLayer(g, this.top); }
    drawLights(g, dt, top) {
      const L = top ? this.lightsTop : this.lights;
      if (!this.on) { L.length = 0; return; }
      g.save(); g.globalCompositeOperation = 'lighter';
      let n = 0;
      for (const l of L) {
        const k = l.life ? l.t / l.life : 0, a = l.a * (1 - k);
        if (a > 0.01) { g.globalAlpha = Math.min(1, a); g.drawImage(glowSprite(l.col), l.x - l.r, l.y - l.r, l.r * 2, l.r * 2); }
        l.t += dt; if (l.life && l.t < l.life) L[n++] = l;
      }
      L.length = n;
      g.restore();
    }
  };
})();
