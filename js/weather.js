// Weather and time of day. Cosmetic only: nothing here changes what units can see or do.
//
// The schedule is a pure function of the match seed and the sim tick, so every player in a multiplayer
// match (and every replay) gets the same storm and the same nightfall at the same moment. Only the
// individual raindrops are random.
//   grass   rain showers; heavy rain brings lightning and thunder
//   snow    snowfall, from flurries to a blizzard
//   desert  mostly clear, with the occasional sandstorm
//   all     a 12-minute day (R.daylight in data.js): morning, a warm dusk, about three minutes of night, dawn.
//           Night is cosmetic here; the shorter sight at night is in sim.js.
(function () {
  'use strict';
  const R = window.RTS;

  // Weather and night have their own setting, remembered between visits
  R.FX.weather = (() => { try { return localStorage.getItem('rts-weather') !== 'off'; } catch (e) { return true; } })();
  R.FX.toggleWeather = function () {
    this.weather = !this.weather;
    try { localStorage.setItem('rts-weather', this.weather ? 'on' : 'off'); } catch (e) { /* private mode */ }
    return this.weather;
  };

  const KIND = { islands: 'rain', grass: 'rain', snow: 'snow', desert: 'sand' };
  const clamp = v => v < 0 ? 0 : v > 1 ? 1 : v;

  R.Weather = class {
    constructor(sim) {
      this.sim = sim; this.kind = KIND[sim.theme] || 'rain';
      const rnd = R.rng32(sim.seed + 4242);
      this.ph = [rnd() * 6.3, rnd() * 6.3, rnd() * 6.3];
      this.drops = []; this.splash = []; this.clouds = []; this.flash = 0; this.thunderAt = 0; this.lastCam = null;
      this.amt = 0; this.night = 0; this.warm = 0;
      this.dark = document.createElement('canvas'); this.dg = this.dark.getContext('2d');
    }
    get on() { return R.FX.weather; }

    // ----- the schedule -----
    // how hard it is raining / snowing / blowing at time t (s), 0..1
    intensity(t) {
      const p = this.ph, v = 0.5 * Math.sin(t / 97 + p[0]) + 0.3 * Math.sin(t / 41 + p[1]) + 0.2 * Math.sin(t / 23 + p[2]);
      if (this.kind === 'snow') return clamp(0.2 + (v + 0.2) * 0.9);          // nearly always some snow
      if (this.kind === 'sand') return clamp((v - 0.45) * 3.2);               // storms are rare and short
      return clamp((v - 0.15) * 1.9);                                         // showers come and go
    }
    // night and sunset glow come from the same clock the sim uses for sight (data.js), so what you see matches
    daylight(t) { return R.daylight(t * R.TPS); }
    clockIcon() { const d = R.daylight(this.sim.tick); return d.night > 0.5 ? '☾' : d.warm > 0.3 || d.night > 0.05 ? '◐' : '☀'; }

    // ----- per frame -----
    update(dt, cam, vw, vh, pt) {
      const t = this.sim.tick / R.TPS;
      const dl = this.daylight(t);
      this.night = this.on ? dl.night : 0; this.warm = this.on ? dl.warm : 0;
      const target = !this.on ? 0 : this.sim.tick < this.sim.storm ? 1 : this.intensity(t);     // a map event's storm blows at full force
      this.amt += (target - this.amt) * Math.min(1, dt * 0.8);
      if (!this.on) { this.amt = 0; this.drops.length = this.splash.length = this.clouds.length = 0; this.flash = 0; this.thunderAt = 0; this.lastCam = null; this.ambience(); return; }
      this.vw = vw; this.vh = vh;
      // drops are kept in screen space but moved with the camera, so the weather stays put as you scroll
      if (this.lastCam) { const dx = cam.x - this.lastCam.x, dy = cam.y - this.lastCam.y; if (dx || dy) for (const d of this.drops.concat(this.clouds)) { d.x -= dx; d.y -= dy; } }
      this.lastCam = { x: cam.x, y: cam.y };
      const want = Math.round(this.amt * (this.kind === 'rain' ? 420 : this.kind === 'snow' ? 560 : 280)) * (pt.on ? 1 : 0.5);
      while (this.drops.length < want) this.drops.push(this.spawn(true));
      if (this.drops.length > want) this.drops.length = Math.max(0, want);
      const w = pt.wind, gust = this.kind === 'sand' ? 1 + this.amt * 2 : 1;
      this.slant = w.x * 6 / 1000;            // rain leans with the wind
      for (const d of this.drops) {
        if (this.kind === 'rain') { d.x += (w.x * 6) * dt; d.y += d.v * dt; }
        else if (this.kind === 'snow') { d.x += (w.x * 2.2 + Math.sin(d.y / 40 + d.ph) * 18) * dt; d.y += d.v * dt; }
        else { d.x += d.v * gust * dt; d.y += (w.y * 3 + Math.sin(d.x / 60 + d.ph) * 14) * dt; }
        if (d.y > vh + 30 || d.x > vw + 60 || d.x < -60 || d.y < -60) {
          if (this.kind === 'rain' && d.y > vh + 30 && Math.random() < 0.5) this.splash.push({ x: d.x, y: d.y - vh * Math.random(), t: 0 });
          Object.assign(d, this.spawn(false));
        }
      }
      // sandstorm: big rolling clouds of dust between the streaks
      const nc = this.kind === 'sand' ? Math.round(this.amt * 16) : 0;
      while (this.clouds.length < nc) this.clouds.push({ x: Math.random() * vw, y: Math.random() * vh, r: 140 + Math.random() * 220, v: 120 + Math.random() * 160 });
      if (this.clouds.length > nc) this.clouds.length = nc;
      for (const c of this.clouds) { c.x += c.v * gust * dt; c.y += w.y * 4 * dt; if (c.x - c.r > vw + 40) { c.x = -c.r - 40 * Math.random(); c.y = Math.random() * vh; } }
      // rain splashes on the ground
      if (this.kind === 'rain' && this.amt > 0.05) for (let i = 0; i < this.amt * 60 * dt * 10; i++) if (Math.random() < 0.1) this.splash.push({ x: Math.random() * vw, y: Math.random() * vh, t: 0 });
      let n = 0; for (const s of this.splash) { s.t += dt; if (s.t < 0.25) this.splash[n++] = s; } this.splash.length = Math.min(n, 200);
      // lightning in heavy rain; the thunder follows a moment later
      this.flash = Math.max(0, this.flash - dt * 3.5);
      if (this.kind === 'rain' && this.amt > 0.6 && Math.random() < dt * 0.06 * this.amt) { this.flash = 1; this.thunderAt = performance.now() + 400 + Math.random() * 1600; }
      if (this.thunderAt && performance.now() > this.thunderAt) { this.thunderAt = 0; R.Snd.play('thunder', { pan: Math.random() * 1.2 - 0.6, vol: 0.8 }); }
      this.ambience();
    }
    spawn(anywhere) {
      const vw = this.vw, vh = this.vh, r = Math.random;
      if (this.kind === 'rain') return { x: r() * (vw + 120) - 120, y: anywhere ? r() * vh : -20 - r() * 40, v: 800 + r() * 400, len: 10 + r() * 10 };
      if (this.kind === 'snow') return { x: r() * (vw + 80) - 40, y: anywhere ? r() * vh : -10 - r() * 30, v: 35 + r() * 55, s: 1 + r() * 2.2, ph: r() * 6.3 };
      return { x: anywhere ? r() * vw : -40 - r() * 30, y: r() * vh, v: 380 + r() * 420, len: 14 + r() * 30, ph: r() * 6.3 };
    }

    // ----- drawing -----
    // darkness over the battlefield, with holes where light falls. Called in world space, before the fog.
    drawNight(g, cx, cy, dpr, pt) {
      const night = this.night;
      if (night < 0.01 && this.warm < 0.01) return;
      const k = 0.5, W = Math.ceil(this.vw * k), H = Math.ceil(this.vh * k), d = this.dark, dg = this.dg;
      if (d.width !== W || d.height !== H) { d.width = W; d.height = H; }
      dg.setTransform(1, 0, 0, 1, 0, 0); dg.globalCompositeOperation = 'source-over'; dg.globalAlpha = 1;
      dg.clearRect(0, 0, W, H);
      if (night > 0.01) {
        dg.fillStyle = `rgba(6,12,34,${0.6 * night})`; dg.fillRect(0, 0, W, H);
        dg.globalCompositeOperation = 'destination-out';
        dg.setTransform(k, 0, 0, k, -cx * k, -cy * k);
        for (const L of [pt.lights, pt.lightsTop]) for (const l of L) {
          const a = l.a * (l.life ? 1 - l.t / l.life : 1);
          if (a < 0.02) continue;
          dg.globalAlpha = Math.min(1, a * 1.5); const r = l.r * 1.3;
          dg.drawImage(R.glowSprite('255,255,255'), l.x - r, l.y - r, r * 2, r * 2);
        }
        dg.setTransform(1, 0, 0, 1, 0, 0); dg.globalAlpha = 1;
      }
      if (this.warm > 0.01) { dg.globalCompositeOperation = 'source-over'; dg.fillStyle = `rgba(255,110,40,${0.17 * this.warm})`; dg.fillRect(0, 0, W, H); }
      g.save(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.imageSmoothingEnabled = true;
      g.drawImage(d, 0, 0, this.vw, this.vh);
      g.restore();
    }
    // rain / snow / sand and the lightning flash, in screen space over everything but the HUD
    draw(g) {
      if (!this.on) return;
      const a = this.amt;
      if (a > 0.01) {
        if (this.kind === 'rain') { g.fillStyle = `rgba(20,28,44,${0.2 * a})`; g.fillRect(0, 0, this.vw, this.vh); }
        if (this.kind === 'snow') { g.fillStyle = `rgba(215,228,245,${0.2 * a * a})`; g.fillRect(0, 0, this.vw, this.vh); }
        if (this.kind === 'sand') {
          g.fillStyle = `rgba(170,120,62,${0.42 * a})`; g.fillRect(0, 0, this.vw, this.vh);
          g.globalAlpha = 0.55 * a;
          for (const c of this.clouds) g.drawImage(R.glowSprite('176,128,70'), c.x - c.r, c.y - c.r * 0.6, c.r * 2, c.r * 1.2);
          g.globalAlpha = 1;
        }
      }
      if (this.kind === 'rain' && this.drops.length) {
        g.strokeStyle = 'rgba(175,195,225,.38)'; g.lineWidth = 1; g.beginPath();
        for (const d of this.drops) { g.moveTo(d.x, d.y); g.lineTo(d.x - d.len * this.slant, d.y - d.len); }
        g.stroke();
        g.strokeStyle = 'rgba(190,210,235,.35)'; g.beginPath();
        for (const s of this.splash) { const r = 1 + s.t * 14; g.moveTo(s.x + r, s.y); g.ellipse(s.x, s.y, r, r * 0.45, 0, 0, 7); }
        g.stroke();
      } else if (this.kind === 'snow') {
        g.fillStyle = 'rgba(255,255,255,.85)';
        for (const d of this.drops) g.fillRect(d.x, d.y, d.s, d.s);
      } else if (this.drops.length) {
        g.strokeStyle = 'rgba(120,84,44,.55)'; g.lineWidth = 1.4; g.beginPath();
        for (const d of this.drops) { g.moveTo(d.x, d.y); g.lineTo(d.x - d.len, d.y + d.len * 0.08); }
        g.stroke();
      }
      if (this.flash > 0) { g.fillStyle = `rgba(225,235,255,${0.45 * this.flash * this.flash})`; g.fillRect(0, 0, this.vw, this.vh); }
    }

    // ----- sound: a looping bed of filtered noise, louder as the weather worsens -----
    ambience() {
      const S = R.Snd, c = S.ctx;
      if (!c || c.state !== 'running') return;
      if (!this.bed) {
        const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
        src.buffer = S.buf; src.loop = true;
        f.type = 'bandpass'; f.frequency.value = this.kind === 'rain' ? 2600 : this.kind === 'snow' ? 380 : 620; f.Q.value = this.kind === 'rain' ? 0.4 : 0.9;
        g.gain.value = 0; src.connect(f); f.connect(g); g.connect(S.out); src.start();
        this.bed = { src, f, g };
      }
      const loud = this.kind === 'rain' ? 0.16 : this.kind === 'snow' ? 0.07 : 0.2;
      const gust = this.kind === 'rain' ? 1 : 0.75 + 0.25 * Math.sin(performance.now() / 900);
      const v = S.sfx && !S.muted && this.on ? loud * this.amt * gust : 0;
      this.bed.g.gain.setTargetAtTime(v, c.currentTime, 0.3);
      if (this.kind !== 'rain') this.bed.f.frequency.setTargetAtTime((this.kind === 'snow' ? 380 : 620) * (0.8 + 0.4 * gust), c.currentTime, 0.4);
    }
    dispose() {
      if (!this.bed) return;
      const c = R.Snd.ctx;
      this.bed.g.gain.setTargetAtTime(0, c.currentTime, 0.2);
      this.bed.src.stop(c.currentTime + 1);
      this.bed = null;
    }
  };
})();
