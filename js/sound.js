// Sound: synthesized weapon/UI effects (Web Audio) and spoken lines (browser speech synthesis).
// No audio files. Everything is generated at runtime.
(function () {
  'use strict';
  const R = window.RTS;

  const pref = (k, def) => { try { const v = localStorage.getItem(k); return v === null ? def : v === 'on'; } catch (e) { return def; } };
  const Snd = R.Snd = {
    ctx: null, out: null, bus: null, pv: 1, buf: null, last: {}, lastVoice: 0, lastLine: '', lastKind: '', picked: {},
    // settings (menu), remembered between visits; muted is the M key's quick mute-all, for this visit only
    sfx: pref('rts-sfx', true), voices: pref('rts-voices', true), muted: false,
    init() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      try {
        const c = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.out = c.createGain(); this.out.gain.value = 0.55;
        const comp = this.comp = c.createDynamicsCompressor(); this.out.connect(comp); comp.connect(c.destination);   // music.js mixes in here too
        this.buf = c.createBuffer(1, c.sampleRate, c.sampleRate);
        const d = this.buf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      } catch (e) { this.ctx = null; }
    },
    // oscillator sweep
    tone(f1, f2, dur, type, vol, delay) {
      const c = this.ctx, t = c.currentTime + (delay || 0), o = c.createOscillator(), g = c.createGain(), k = this.pv;
      o.type = type; o.frequency.setValueAtTime(f1 * k, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f2 * k), t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      o.connect(g); g.connect(this.bus || this.out); o.start(t); o.stop(t + dur + 0.02);
    },
    // filtered noise burst with a filter sweep
    noise(dur, vol, ftype, f1, f2, delay, q) {
      const c = this.ctx, t = c.currentTime + (delay || 0), s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), k = this.pv;
      s.buffer = this.buf; s.loop = true;
      f.type = ftype; f.Q.value = q || 0.8; f.frequency.setValueAtTime(f1 * k, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f2 * k), t + dur);
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      s.connect(f); f.connect(g); g.connect(this.bus || this.out); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
    },
    // n: effect name. pos (optional, from the renderer): { pan -1..1, vol 0..1, muffle } places a battlefield sound
    // in stereo and dulls it when it happens off screen. World sounds also vary in pitch so volleys do not sound cloned.
    play(n, pos) {
      const c = this.ctx;
      if (!c || !this.sfx || this.muted || c.state !== 'running') return;
      const now = c.currentTime, gap = n === 'shot' ? 0.045 : 0.09;
      if (now - (this.last[n] || -1) < gap) return;
      this.last[n] = now;
      this.pv = pos ? 1 + (Math.random() - 0.5) * 0.18 : 1;
      if (pos) {
        const v = c.createGain(); v.gain.value = pos.vol == null ? 1 : pos.vol;
        let tail = v;
        if (pos.muffle) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900; v.connect(f); tail = f; }
        if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pos.pan || 0)); tail.connect(p); tail = p; }
        tail.connect(this.out); this.bus = v;
      }
      try { this.synth(n); } finally { this.bus = null; this.pv = 1; }
    },
    synth(n) {
      switch (n) {
        case 'shot': this.noise(0.07, 0.22, 'bandpass', 2400, 900, 0, 1.2); this.tone(260, 90, 0.05, 'square', 0.05); break;
        case 'cannon': this.noise(0.28, 0.5, 'lowpass', 1400, 140); this.tone(130, 38, 0.28, 'sine', 0.55); break;
        case 'rocket': this.noise(0.5, 0.2, 'bandpass', 500, 2600, 0, 1.5); this.tone(180, 420, 0.3, 'sawtooth', 0.03); break;
        case 'flame': this.noise(0.45, 0.16, 'bandpass', 900, 350, 0, 0.7); break;
        case 'arty': this.noise(0.55, 0.6, 'lowpass', 700, 70); this.tone(85, 28, 0.55, 'sine', 0.7); this.noise(0.12, 0.2, 'highpass', 3000, 1500); break;
        case 'boom': this.noise(0.6, 0.5, 'lowpass', 1600, 60); this.tone(100, 30, 0.5, 'sine', 0.5); break;
        case 'bigboom': this.noise(1.2, 0.7, 'lowpass', 2200, 45); this.tone(75, 24, 1.0, 'sine', 0.8); this.noise(0.5, 0.25, 'bandpass', 900, 200, 0.12); break;
        case 'die': this.noise(0.18, 0.2, 'bandpass', 900, 300); break;
        case 'click': this.tone(700, 520, 0.04, 'sine', 0.12); break;
        case 'place': this.tone(160, 70, 0.12, 'triangle', 0.3); this.noise(0.1, 0.15, 'lowpass', 800, 200, 0.05); break;
        case 'done': this.tone(523, 523, 0.12, 'triangle', 0.14); this.tone(659, 659, 0.12, 'triangle', 0.14, 0.1); this.tone(784, 784, 0.2, 'triangle', 0.14, 0.2); break;
        case 'unit': this.tone(660, 660, 0.07, 'triangle', 0.12); this.tone(880, 880, 0.1, 'triangle', 0.12, 0.07); break;
        case 'alert': for (let k = 0; k < 3; k++) { this.tone(640, 640, 0.14, 'square', 0.07, k * 0.3); this.tone(470, 470, 0.14, 'square', 0.07, k * 0.3 + 0.15); } break;
        case 'err': this.tone(170, 140, 0.14, 'square', 0.08); break;
        case 'ping': this.tone(880, 880, 0.09, 'sine', 0.16); this.tone(1320, 1320, 0.16, 'sine', 0.16, 0.09); break;
        case 'promo': this.tone(660, 990, 0.16, 'triangle', 0.12); break;
        case 'siren': for (let k = 0; k < 3; k++) { this.tone(420, 880, 0.5, 'sawtooth', 0.07, k * 1.0); this.tone(880, 420, 0.5, 'sawtooth', 0.07, k * 1.0 + 0.5); } break;
        case 'thunder': this.noise(0.25, 0.35, 'highpass', 2500, 900, 0); this.noise(2.8, 0.7, 'lowpass', 500, 50, 0.05); this.noise(1.8, 0.4, 'lowpass', 220, 40, 0.5); break;
        case 'jet': this.noise(3.2, 0.3, 'bandpass', 300, 1800, 2.2, 0.6); this.noise(2.6, 0.22, 'lowpass', 500, 120, 3.1); break;   // bomber roaring overhead
        case 'nuke': this.noise(2.4, 0.9, 'lowpass', 2600, 35); this.tone(60, 20, 2.0, 'sine', 0.9); this.noise(0.9, 0.3, 'bandpass', 700, 150, 0.2); break;
      }
    },
    // Spoken line. Returns true if it will be spoken.
    // kind 'ack' = unit chatter (dropped if anyone is talking), 'eva' = announcer (interrupts),
    // 'quip' = a joke tied to an event: interrupts unit chatter, waits for the announcer, never talks over another quip.
    say(text, kind, pitch, rate) {
      const ss = window.speechSynthesis;
      if (!this.voices || this.muted || !ss || !text) return false;
      const now = performance.now(), busy = ss.speaking || ss.pending;
      if (busy && this.lastKind === 'radio' && kind !== 'radio') return false;   // nobody talks over the story
      if (kind === 'ack') { if (busy || now - this.lastVoice < 1400) return false; }
      else if (kind === 'quip') {
        if (busy && this.lastKind === 'quip') return false;
        if (busy && this.lastKind === 'eva') { if (ss.pending) return false; }   // queue behind the announcer
        else ss.cancel();
      }
      else { if (text === this.lastLine && now - this.lastVoice < 4000) return false; ss.cancel(); }
      this.lastVoice = now; this.lastLine = text; this.lastKind = kind;
      const u = new SpeechSynthesisUtterance(text);
      if (!this.voice) this.voice = ss.getVoices().find(v => /^en[-_]US/i.test(v.lang) && v.localService) || ss.getVoices().find(v => /^en/i.test(v.lang)) || null;
      if (this.voice) u.voice = this.voice;
      u.pitch = pitch || 1; u.rate = rate || 1.1; u.volume = kind === 'ack' ? 0.7 : 0.9;
      ss.speak(u);
      return true;
    },
    // a random line from a list, spoken in a faction's voice (never the same line twice in a row)
    ack(faction, group, kind) {
      const v = (R.FACTIONS[faction] || {}).voice, lines = v && v[group];
      if (!lines || !lines.length) return false;
      const key = faction + ':' + group;
      let i = (Math.random() * lines.length) | 0;
      if (lines.length > 1 && i === this.picked[key]) i = (i + 1) % lines.length;
      const ok = this.say(lines[i], kind || 'ack', v.pitch, v.rate);
      if (ok) this.picked[key] = i;
      return ok;
    },
    // the n-th line of a group, for jokes that escalate (clicking the same unit over and over)
    line(faction, group, n) {
      const v = (R.FACTIONS[faction] || {}).voice, lines = v && v[group];
      if (!lines || !lines.length) return false;
      return this.say(lines[Math.min(n, lines.length - 1)], 'quip', v.pitch, v.rate);
    },
    // turn a setting on or off: 'sfx' or 'voices'
    set(k, on) {
      this[k] = on;
      try { localStorage.setItem('rts-' + k, on ? 'on' : 'off'); } catch (e) { /* private mode */ }
      if (k === 'voices' && !on && window.speechSynthesis) window.speechSynthesis.cancel();
    },
    // M key: silence everything (music too) without touching the settings
    toggleMute() {
      this.muted = !this.muted;
      if (this.muted && window.speechSynthesis) window.speechSynthesis.cancel();
      return this.muted ? 'All sound muted (M to unmute)' : 'Sound on';
    }
  };
})();
