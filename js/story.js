// The campaign's face: portraits, briefing screen and the radio box. What happens in a mission is in missions.js.
(function () {
  'use strict';
  const R = window.RTS, $ = id => document.getElementById(id);
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  // Portraits: simple cartoon heads, drawn here so the game still has no image files.
  const wrap = (bg, body) => `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect width="100" height="100" fill="${bg}"/>${body}</svg>`;
  const eyes = (y, dx) => `<circle cx="${50 - dx}" cy="${y}" r="3" fill="#1b1b1f"/><circle cx="${50 + dx}" cy="${y}" r="3" fill="#1b1b1f"/>`;
  const FACE = {
    hollister: wrap('#24456e', `
      <path d="M14 100q4-24 36-24t36 24z" fill="#7b7a4d"/><path d="M42 78l8 12 8-12z" fill="#c9b27a"/>
      <rect x="29" y="34" width="42" height="45" rx="17" fill="#e8b48c"/>
      <path d="M24 38q0-24 26-24t26 24z" fill="#5f6440"/><rect x="21" y="35" width="58" height="6" rx="3" fill="#4a4e31"/>
      <path d="M50 19l2 5h5l-4 3 2 5-5-3-5 3 2-5-4-3h5z" fill="#ffd84a"/>
      <path d="M33 47l12 3M67 47l-12 3" stroke="#8a8a88" stroke-width="4" stroke-linecap="round"/>${eyes(54, 10)}
      <path d="M50 54l-4 9h8z" fill="#d49a72"/><path d="M31 69q9-9 19-3 10-6 19 3-9 3-19 0-10 3-19 0z" fill="#b9b9b5"/>
      <rect x="70" y="76" width="18" height="17" rx="3" fill="#f2f2ee"/><path d="M88 80q7 4 0 9" fill="none" stroke="#f2f2ee" stroke-width="3"/>
      <path class="steam" d="M75 72q-3-4 0-8M82 72q-3-4 0-8" fill="none" stroke="#fff" stroke-width="2" opacity=".7"/>`),
    quark: wrap('#1f5a58', `
      <path d="M20 58Q8 20 34 18q14-14 30-2 26 0 18 42z" fill="#e2703a"/><path d="M16 100q4-22 34-22t34 22z" fill="#eef2f4"/><path d="M44 80l6 10 6-10z" fill="#3c8f88"/>
      <rect x="32" y="32" width="36" height="46" rx="17" fill="#f0c8a4"/><path d="M31 42q18-18 38 0l-2-12-34-1z" fill="#e2703a"/>
      <circle cx="41" cy="52" r="9" fill="#bfe9ff" stroke="#3a3f48" stroke-width="3"/><circle cx="59" cy="52" r="9" fill="#bfe9ff" stroke="#3a3f48" stroke-width="3"/>${eyes(53, 9)}
      <path d="M45 69q6 3 11-1" fill="none" stroke="#9c5a3c" stroke-width="2.5" stroke-linecap="round"/><path d="M68 22l14-8" stroke="#ffd84a" stroke-width="4" stroke-linecap="round"/>`),
    grumblev: wrap('#5b3b1c', `
      <path d="M8 100q4-26 42-26t42 26z" fill="#59634f"/><circle cx="30" cy="92" r="4" fill="#ffd84a"/><circle cx="40" cy="94" r="4" fill="#e5484d"/>
      <rect x="27" y="34" width="46" height="46" rx="18" fill="#eab391"/>
      <path d="M18 42q-2-26 32-26t32 26q-8 6-14 0H32q-6 6-14 0z" fill="#6d4a2b"/><path d="M50 22l2.5 6h6l-5 4 2 6-5.5-4-5.5 4 2-6-5-4h6z" fill="#e5484d"/>
      <path d="M32 48l14 5M68 48l-14 5" stroke="#3b2413" stroke-width="5" stroke-linecap="round"/>${eyes(57, 10)}
      <path d="M50 57l-5 8h10z" fill="#d18d68"/><path d="M50 66q-8-3-14 3-6 6-16 1 5 12 18 10 8-1 12-8 4 7 12 8 13 2 18-10-10 5-16-1-6-6-14-3z" fill="#3b2413"/>
      <circle cx="87" cy="70" r="12" fill="#8a5a33"/><circle cx="79" cy="61" r="4" fill="#8a5a33"/><circle cx="95" cy="61" r="4" fill="#8a5a33"/><circle cx="84" cy="69" r="1.6"/><circle cx="91" cy="69" r="1.6"/><ellipse cx="87" cy="75" rx="4" ry="3" fill="#d9b48c"/>`),
    vox: wrap('#6b1f3a', `
      <path d="M16 100q4-24 34-24t34 24z" fill="#1c1c22"/><path d="M36 80q14 10 28 0l-3 14-11-6-11 6z" fill="#e5484d"/>
      <path d="M26 74V44q0-20 24-20t24 20v30z" fill="#17141c"/><rect x="32" y="34" width="36" height="44" rx="17" fill="#d9a27c"/>
      <ellipse cx="46" cy="27" rx="28" ry="10" fill="#e5484d" transform="rotate(-12 46 27)"/><path d="M44 17l3-7" stroke="#e5484d" stroke-width="4" stroke-linecap="round"/>
      <path d="M31 48h38l-3 10q-7 5-13-2h-6q-6 7-13 2z" fill="#111"/><path d="M36 51l6 5" stroke="#fff" stroke-width="2" opacity=".6"/>
      <ellipse cx="50" cy="69" rx="7" ry="3.5" fill="#b3203a"/><path d="M72 76l18-9v20z" fill="#e8e8e4"/><rect x="66" y="74" width="8" height="7" fill="#aaa"/>`),
    barista: wrap('#3a1230', `
      <rect x="22" y="14" width="56" height="72" rx="8" fill="#c9ced6"/><rect x="22" y="14" width="56" height="12" rx="6" fill="#ff5fb0"/>
      <rect x="29" y="31" width="42" height="22" rx="5" fill="#14161b"/><circle class="blink" cx="41" cy="42" r="6" fill="#ff5fb0"/><circle class="blink" cx="59" cy="42" r="6" fill="#ff5fb0"/>
      <path d="M40 58q10 8 20 0" fill="none" stroke="#14161b" stroke-width="3" stroke-linecap="round"/><rect x="46" y="62" width="8" height="6" fill="#7d848e"/>
      <path d="M40 71h20l-3 12H43z" fill="#fff"/><path d="M60 73q7 3-2 8" fill="none" stroke="#fff" stroke-width="2.5"/><rect x="16" y="86" width="68" height="7" rx="3" fill="#7d848e"/>
      <path d="M78 34h9v18" fill="none" stroke="#9aa2ad" stroke-width="4"/><path class="steam" d="M85 58q-3 4 0 8M90 57q-3 4 0 8" fill="none" stroke="#fff" stroke-width="2" opacity=".7"/>`)
  };
  R.face = who => FACE[who] || '';
  const line = (who, text) => `<div class="talk ${who}"><div class="face">${FACE[who]}</div><div><b>${esc(R.CAST[who].name)}</b><p>${esc(text)}</p></div></div>`;
  const speak = (who, text) => { const c = R.CAST[who]; R.Snd.say(text.replace(/B\.A\.R\.I\.S\.T\.A\./g, 'Barista').replace(/\*[^*]*\*/g, ''), 'radio', c.pitch, c.rate); };

  const Story = R.Story = {
    // the debriefing, shown whole on the end screen
    talk: lines => lines.map(([w, t]) => line(w, t)).join(''),
    // briefing: one line at a time, on click, Space or Enter
    brief(m, num, go, back) {
      this.m = m; this.i = 0; this.go = go; this.back = back;
      $('brief-num').textContent = 'Mission ' + num; $('brief-title').textContent = m.name; $('brief-body').innerHTML = '';
      this.next();
    },
    next() {
      const m = this.m; if (!m) return;
      if (this.i >= m.brief.length) return;
      const [w, t] = m.brief[this.i++], el = $('brief-body');
      el.insertAdjacentHTML('beforeend', line(w, t)); el.scrollTop = el.scrollHeight;
      speak(w, t);
      const done = this.i >= m.brief.length;
      $('brief-next').classList.toggle('hidden', done); $('brief-go').textContent = done ? 'Start mission' : 'Skip to mission';
      $('brief-go').classList.toggle('primary', done);
    },
    close(start) { const m = this.m; if (!m) return; this.m = null; if (window.speechSynthesis) window.speechSynthesis.cancel(); (start ? this.go : this.back)(); },
    // a radio line during the battle
    radio(who, text) {
      if (!R.CAST[who]) return;
      const el = $('radio'); $('hint').classList.add('hidden');     // they share a corner
      el.innerHTML = line(who, text); el.classList.remove('hidden');
      R.Snd.play('click'); speak(who, text);
      clearTimeout(this.t); this.t = setTimeout(() => this.hush(), 3500 + text.length * 65);
    },
    hush() { clearTimeout(this.t); $('radio').classList.add('hidden'); }
  };
  $('brief-next').addEventListener('click', () => Story.next());
  $('brief-go').addEventListener('click', () => Story.close(true));
  $('brief-back').addEventListener('click', () => Story.close(false));
  window.addEventListener('keydown', e => {
    if (!Story.m) return;
    if (e.key === 'Escape') Story.close(false);
    else if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); if (Story.i < Story.m.brief.length) Story.next(); else if (e.key === 'Enter') Story.close(true); }
  });
})();
