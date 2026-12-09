// Adaptive music, synthesized live with Web Audio. No audio files.
//
// The score follows "heat": every battle sound you can hear adds a little (see Renderer.sfx), alerts and
// superweapons add a lot, and it cools off over a few seconds. Heat moves the music between three moods,
// always on a bar line so changes land on the beat:
//   calm     pad chords and a slow bass, with the odd high note
//   tension  a pulsing bass, hi-hats and an arpeggio come in
//   battle   full drums, driving bass, brass stabs on each chord change
// Each faction has its own key, tempo, chords and drum feel. Cosmetic only: the sim never sees any of it.
(function () {
  'use strict';
  const R = window.RTS;

  // root: MIDI note of the chord root. chords: four bars, semitones from the root.
  // kick/snare: steps (of 16) they hit in battle. arp: 'chord' climbs the chord, 'penta' runs the minor pentatonic.
  const STYLE = {
    liberty: { bpm: 112, root: 50, chords: [[0, 4, 7], [-2, 2, 5], [5, 9, 12], [7, 11, 14]], pad: 'sawtooth', lead: 'square',
      kick: [0, 7, 8, 10], snare: [4, 12], arp: 'chord', hat16: false },
    bear: { bpm: 90, root: 45, chords: [[0, 3, 7], [-4, 0, 3], [5, 8, 12], [7, 11, 14]], pad: 'sawtooth', lead: 'sawtooth',
      kick: [0, 3, 8, 11], snare: [4, 12], arp: 'chord', hat16: false, deep: true },
    vanguard: { bpm: 128, root: 55, chords: [[0, 4, 7], [5, 9, 12], [7, 11, 14], [0, 4, 7]], pad: 'triangle', lead: 'square',
      kick: [0, 4, 8, 12], snare: [4, 12, 14, 15], arp: 'chord', hat16: true },
    dragon: { bpm: 108, root: 57, chords: [[0, 3, 7], [-2, 3, 7], [-4, 0, 7], [-2, 2, 5]], pad: 'triangle', lead: 'triangle',
      kick: [0, 6, 8], snare: [4, 12], arp: 'penta', hat16: false }
  };
  const PENTA = [0, 3, 5, 7, 10];
  const hz = m => 440 * Math.pow(2, (m - 69) / 12);

  const M = R.Music = {
    enabled: (() => { try { return localStorage.getItem('rts-music') !== 'off'; } catch (e) { return true; } })(),
    style: null, playing: false, timer: 0,
    heat: 0, level: 0, mood: 'calm', step: 0, next: 0, paused: false,

    toggle() {
      this.enabled = !this.enabled;
      try { localStorage.setItem('rts-music', this.enabled ? 'on' : 'off'); } catch (e) { /* private mode */ }
      if (!this.enabled) this.stop(); else if (this.style && R.game && R.game.running && !R.game.over) this.start(this.faction);   // resume only mid-match
      return this.enabled;
    },
    // something loud happened where you can hear it; amt roughly 0.01 (a rifle) to 1 (a superweapon)
    add(amt) { if (this.playing) this.heat = Math.min(1.6, this.heat + amt); },

    // build the mixer once per audio context: layer gains -> master -> (pause filter) -> the shared compressor
    graph() {
      const c = R.Snd.ctx;
      if (this.c === c) return true;
      if (!c || !R.Snd.comp) return false;
      this.c = c;
      const gain = v => { const g = c.createGain(); g.gain.value = v; return g; };
      this.master = gain(0);
      this.mute = c.createBiquadFilter(); this.mute.type = 'lowpass'; this.mute.frequency.value = 20000;
      this.master.connect(this.mute); this.mute.connect(R.Snd.comp);
      this.padF = c.createBiquadFilter(); this.padF.type = 'lowpass'; this.padF.frequency.value = 900; this.padF.Q.value = 0.7;
      this.padG = gain(0.5); this.padF.connect(this.padG); this.padG.connect(this.master);
      this.bassG = gain(0.4); this.bassG.connect(this.master);
      this.drumG = gain(0.8); this.drumG.connect(this.master);
      this.stabG = gain(0.5); this.stabG.connect(this.master);
      // arpeggio through a dotted-eighth echo
      this.arpG = gain(0); this.arpG.connect(this.master);
      const d = this.delay = c.createDelay(1); const fb = gain(0.32), wet = gain(0.35);
      this.arpG.connect(d); d.connect(fb); fb.connect(d); d.connect(wet); wet.connect(this.master);
      return true;
    },

    start(faction) {
      this.faction = faction; this.style = STYLE[faction] || STYLE.liberty;
      if (!this.enabled || !this.graph()) return;
      const c = this.c, now = c.currentTime;
      this.heat = 0; this.level = 0; this.mood = 'calm'; this.step = 0; this.next = now + 0.1;
      this.delay.delayTime.value = 60 / this.style.bpm * 0.75;
      this.master.gain.cancelScheduledValues(now); this.master.gain.setValueAtTime(this.master.gain.value, now);
      this.master.gain.linearRampToValueAtTime(0.3, now + 2.5);
      this.playing = true;
      clearInterval(this.timer); this.timer = setInterval(() => this.tick(), 25);
    },
    // fade out; a sting (won true/false) plays over the top if given
    stop(won) {
      if (!this.playing) return;
      this.playing = false; clearInterval(this.timer);
      const c = this.c, now = c.currentTime;
      this.master.gain.cancelScheduledValues(now); this.master.gain.setValueAtTime(this.master.gain.value, now);
      this.master.gain.linearRampToValueAtTime(0, now + (won === undefined ? 1.2 : 0.4));
      if (won !== undefined) this.sting(won, now + 0.35);
    },
    // paused single-player: the music drops back and goes muffled, as if heard through a wall
    setPaused(p) {
      if (p === this.paused || !this.c) return;
      this.paused = p;
      const t = this.c.currentTime;
      this.mute.frequency.setTargetAtTime(p ? 600 : 20000, t, 0.15);
    },

    tick() {
      const c = this.c;
      if (!c || c.state !== 'running' || R.Snd.muted) { if (c) this.next = c.currentTime + 0.1; return; }
      // a throttled background tab: skip ahead instead of firing a burst of late notes
      if (this.next < c.currentTime - 0.05) this.next = c.currentTime + 0.05;
      const dur = 60 / this.style.bpm / 4;
      while (this.next < c.currentTime + 0.15) { this.play(this.step, this.next, dur); this.next += dur; this.step = (this.step + 1) % 64; }
    },

    // one sixteenth note
    play(step, t, dur) {
      const st = this.style, s = step % 16, bar = step >> 4;
      // heat cools with a ~4 s half-life; the level follows it, rising faster than it falls
      this.heat *= Math.pow(0.5, dur / 4);
      const target = Math.min(1, this.heat);
      this.level += (target - this.level) * (target > this.level ? 0.06 : 0.022);
      const L = this.level;
      if (s === 0) {                                // change mood only on the bar line, with some hysteresis
        const m = this.mood;
        this.mood = m === 'calm' ? (L > 0.3 ? 'tension' : 'calm')
          : m === 'tension' ? (L > 0.62 ? 'battle' : L < 0.16 ? 'calm' : 'tension')
          : (L < 0.4 ? 'tension' : 'battle');
        const k = 0.8;                              // layer volumes glide over about a second
        this.padF.frequency.setTargetAtTime(650 + 2400 * L, t, k);
        this.padG.gain.setTargetAtTime(0.42 - 0.12 * L, t, k);
        this.bassG.gain.setTargetAtTime(0.32 + 0.3 * L, t, k);
        this.arpG.gain.setTargetAtTime(this.mood === 'calm' ? 0.12 : 0.22 + 0.12 * L, t, k);
        const duck = window.speechSynthesis && window.speechSynthesis.speaking ? 0.7 : 1;   // make room for voices
        this.master.gain.setTargetAtTime(0.3 * duck, t, 0.3);
      }
      const mood = this.mood, chord = st.chords[bar % 4], root = st.root + chord[0], bar16 = dur * 16;

      if (s === 0) this.pad(chord, t, bar16 + 0.5);
      // bass
      const lo = st.root - (st.deep ? 24 : 12) + chord[0];
      if (mood === 'calm') { if (s === 0) this.bass(lo, t, bar16 * 0.95, 0.9); }
      else if (mood === 'tension') { if (s === 0 || s === 6 || s === 8 || s === 14) this.bass(lo, t, dur * 2.5, 0.85); }
      else if (s % 2 === 0) this.bass(lo + (s % 4 === 2 ? 12 : 0), t, dur * 1.6, 1);
      // arpeggio: a few twinkles when calm, eighths in tension, sixteenths in battle
      const arpOn = mood === 'calm' ? (s === 0 || s === 10) && bar % 2 === 0 : mood === 'tension' ? s % 2 === 0 : true;
      if (arpOn) this.arp(this.arpNote(chord, step, mood), t, dur * (mood === 'battle' ? 0.9 : 1.6));
      // drums
      if (mood === 'tension') {
        if (s === 0) this.kick(t, 0.55);
        if (s % 4 === 2) this.hat(t, 0.18);
      } else if (mood === 'battle') {
        if (st.kick.includes(s) || (bar % 4 === 3 && s === 14)) this.kick(t, 0.9);
        if (st.snare.includes(s)) this.snare(t, st.snare.length > 2 && s > 12 ? 0.35 : 0.6);
        if (st.hat16 || s % 2 === 0) this.hat(t, s % 4 === 2 ? 0.28 : 0.16);
        if (s === 0) this.stab(chord, t, dur * 3);
        if (bar % 4 === 3 && s >= 12) this.snare(t, 0.2 + (s - 12) * 0.1);   // fill into the next phrase
      }
    },
    arpNote(chord, step, mood) {
      const st = this.style, i = step % 8;
      if (st.arp === 'penta') { const seq = [0, 1, 2, 3, 4, 3, 2, 1]; return st.root + 12 + chord[0] + PENTA[seq[i]] + (mood === 'battle' && i > 3 ? 12 : 0); }
      const seq = [0, 1, 2, 3, 2, 1, 0, 2], n = seq[i];
      return st.root + 12 + (n === 3 ? chord[0] + 12 : chord[n]);
    },

    // ----- instruments -----
    osc(type, f, t, dur, vol, dest, attack, detune) {
      const c = this.c, o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.value = f; if (detune) o.detune.value = detune;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + (attack || 0.005));
      g.gain.setTargetAtTime(0.0001, t + Math.max(attack || 0.005, dur * 0.7), dur * 0.25);
      o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.6);
    },
    pad(chord, t, dur) {
      for (const n of chord) for (const dt of [-7, 7]) this.osc(this.style.pad, hz(this.style.root + n), t, dur, 0.045, this.padF, 0.6, dt);
    },
    bass(m, t, dur, v) {
      const c = this.c, f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420 + 500 * this.level; f.connect(this.bassG);
      this.osc('sawtooth', hz(m), t, dur, 0.16 * v, f, 0.01);
      this.osc('sine', hz(m), t, dur, 0.22 * v, this.bassG, 0.01);
    },
    arp(m, t, dur) { this.osc(this.style.lead, hz(m), t, dur, 0.05, this.arpG, 0.004); },
    stab(chord, t, dur) {   // short brass-ish chord on the downbeat
      const c = this.c, f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 2;
      f.frequency.setValueAtTime(2600, t); f.frequency.exponentialRampToValueAtTime(500, t + dur); f.connect(this.stabG);
      for (const n of chord) this.osc('sawtooth', hz(this.style.root + n), t, dur, 0.05, f, 0.01);
    },
    kick(t, v) {
      const c = this.c, o = c.createOscillator(), g = c.createGain();
      o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
      g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(g); g.connect(this.drumG); o.start(t); o.stop(t + 0.32);
    },
    noise(t, dur, v, type, freq, q) {
      const c = this.c, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = R.Snd.buf; f.type = type; f.frequency.value = freq; f.Q.value = q || 0.7;
      g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      s.connect(f); f.connect(g); g.connect(this.drumG); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
    },
    snare(t, v) { this.noise(t, 0.16, v * 0.55, 'bandpass', 1900, 0.8); this.osc('triangle', 190, t, 0.08, v * 0.25, this.drumG); },
    hat(t, v) { this.noise(t, 0.045, v * 0.5, 'highpass', 7500); },
    // end of match: a rising fanfare, or a slow fall into a low drone
    sting(won, t) {
      const c = this.c, out = c.createGain(); out.gain.value = 0.32; out.connect(R.Snd.comp);
      const r = (this.style || STYLE.liberty).root + 12;
      const notes = won ? [[0, 0], [4, 0.16], [7, 0.32], [12, 0.48], [16, 0.72]] : [[7, 0], [3, 0.4], [0, 0.8], [-5, 1.3]];
      for (const [n, d] of notes) {
        const hold = won ? (d > 0.6 ? 1.6 : 0.3) : 1;
        this.osc(won ? 'square' : 'triangle', hz(r + n), t + d, hold, 0.09, out, 0.01);
        this.osc('sawtooth', hz(r + n - 12), t + d, hold, 0.05, out, 0.02);
      }
      if (won) for (const n of [0, 4, 7]) this.osc('sawtooth', hz(r + n), t + 0.72, 1.8, 0.04, out, 0.05, 6);
      else this.osc('sawtooth', hz(r - 24), t + 1.3, 3, 0.12, out, 0.3);
      const k = (d, v) => { const o = c.createOscillator(), g = c.createGain(); o.frequency.setValueAtTime(120, t + d); o.frequency.exponentialRampToValueAtTime(40, t + d + 0.15);
        g.gain.setValueAtTime(v, t + d); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.4); o.connect(g); g.connect(out); o.start(t + d); o.stop(t + d + 0.45); };
      if (won) { k(0, 0.8); k(0.72, 1); } else k(1.3, 0.9);
    }
  };
})();
