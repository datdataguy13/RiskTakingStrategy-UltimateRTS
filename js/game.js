// Game session: main loop, mouse/keyboard input, HUD. Talks to the sim only through sim.command().
(function () {
  'use strict';
  const R = window.RTS, T = R.TILE, TPS = R.TPS;
  const $ = id => document.getElementById(id);

  const Snd = R.Snd;
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  const game = R.game = {
    sim: null, bots: [], replay: null, log: [], rend: null, me: 0, running: false, paused: false, over: false,
    net: null, sel: [], groups: {}, mode: null, box: null, alert: null, lastAlertTick: -999,
    mouse: { x: 0, y: 0, inside: false, down: false, sx: 0, sy: 0 }, keys: {},
    acc: 0, speed: 1, menu: false, last: 0, cardKey: '', hudTick: 0, msgT: 0, lastGroup: { k: '', t: 0 }, mmDrag: false, onEnd: null
  };
  const cv = $('game'), mm = $('minimap');

  // o: { seed, theme, players: [{ faction, team, ai: difficulty|null, name, style?, peace?, passive?, ban? }], me, scenario? }
  //    + net (multiplayer), or replay: a recorded match to play back, or ff: ticks to fast-forward (testing)
  //    style: the computer's style; peace: ticks before it may attack; passive: it never attacks; ban: buildings this player may not build.
  //    scenario: a training mission or challenge (coach.js), which can change the starting position.
  game.start = function (o) {
    this.opts = o; this.net = o.net || null; this.me = o.me || 0;
    const sim = this.sim = new R.Sim({ seed: o.seed, theme: o.theme, size: (R.missionById(o.scenario) || {}).size, players: o.players.map(p => ({ faction: p.faction, team: p.team, ai: !!p.ai, name: p.name, ban: p.ban })), mapEvents: !!o.mapEvents });
    const sc = R.SCENARIOS && R.SCENARIOS[o.scenario];
    if (sc && sc.setup) { sc.setup(sim, this.me, o); sim.recalc(); sim.updateFog(); }
    // computer players think on this machine. In multiplayer every client runs the same ones and reaches the same decisions.
    this.bots = o.players.map((p, i) => p.ai ? new R.AI(sim, i, p.ai, p.style, { peace: p.peace, passive: p.passive }) : null).filter(Boolean);
    this.replay = o.replay ? { log: o.replay.log, i: 0, speed: 1, end: o.replay.ticks } : null;
    this.log = [];                                  // every command with the tick it was applied on: the replay
    if (o.net) { o.net.pre = () => { for (const b of this.bots) b.update(); }; o.net.onCmd = c => this.log.push([sim.tick, c]); }
    if (this.rend) this.rend.dispose();
    this.rend = new R.Renderer(cv, mm, sim, this.me);
    this.sel = []; this.groups = {}; this.mode = null; this.box = null; this.line = null; this.alert = null; this.lastAlertTick = -999;
    this.paused = false; this.menu = false; this.over = false; this.acc = 0; this.speed = 1; this.cardKey = ''; this.keys = {}; this.hudTick = 5; this.outSeen = false;
    this.dark = undefined; this.spam = { key: '', at: 0, n: 0 }; this.quipAt = {}; this.idleRuns = 0; this.idleCheck = 0;
    for (let i = 0; i < (o.ff || 0) && !o.net && sim.winner < 0; i++) { localTick(); sim.events.length = 0; }
    this.rend.center(sim.players[this.me].home.x, sim.players[this.me].home.y + 1.5);
    $('pause').classList.add('hidden'); $('pausebar').classList.add('hidden'); $('banner').className = 'hidden';
    $('pause-title').textContent = o.net ? 'Menu' : 'Paused';
    $('btn-pause').classList.toggle('hidden', !!o.net || !!this.replay);
    $('pause-note').textContent = o.net ? 'The battle continues while this menu is open. Quitting surrenders the match.' : '';
    $('quit').textContent = o.net ? 'Surrender and quit' : 'Quit to menu';
    $('rp').classList.toggle('hidden', !this.replay);
    $('spd').classList.toggle('hidden', !!o.net || !!this.replay);
    this.setSpeed(1);
    for (const b of $('rp').querySelectorAll('[data-s]')) b.classList.toggle('on', b.dataset.s === '1');
    $('chat-log').innerHTML = ''; this.chatClose(); this.wait(null);
    if (this.replay) this.view(this.me);
    const mine = sim.players[this.me], foes = sim.players.filter(p => p.team !== mine.team), allies = sim.players.filter(p => p.team === mine.team && p !== mine);
    if (!sim.script || this.replay) this.say(this.replay ? 'Replay — use the controls at the top to change speed or switch sides.'
      : `${mine.name}${allies.length ? ' with ' + allies.map(p => p.name).join(', ') : ''} vs ${foes.map(p => p.name).join(', ')} — destroy every enemy building.`);
    Snd.say('Command link established.', 'eva');
    R.Music.start(sim.players[this.me].faction);
    if (R.Coach) R.Coach.start(this);
    if (!this.running) { this.running = true; this.last = performance.now(); requestAnimationFrame(frame); }
  };
  // End the match now with a result the sim did not decide: a challenge won or failed.
  game.finish = function (won, note) {
    if (this.over) return;
    this.over = true; this.mode = null; this.chatClose(); this.paused = false; $('pausebar').classList.add('hidden');
    if (this.onEnd) this.onEnd(won, note);
  };
  // Single player only: how fast the battle runs. The sim is unchanged, it just takes more or fewer steps per second.
  game.SPEEDS = [0.5, 1, 1.5, 2];
  game.setSpeed = function (v) {
    this.speed = v;
    for (const b of $('spd').querySelectorAll('[data-v]')) b.classList.toggle('on', +b.dataset.v === v);
  };
  // A big announcement across the middle of the screen for the moments that matter.
  game.banner = function (text, sub, color) {
    const el = $('banner');
    el.innerHTML = `<b>${esc(text)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}`;
    el.style.setProperty('--c', color || '#ffd84a');
    el.className = ''; void el.offsetWidth; el.className = 'show';
    clearTimeout(this.bannerT); this.bannerT = setTimeout(() => { el.className = 'hidden'; }, 2600);
  };
  // one tick of a local (single-player or replay) match
  function localTick() {
    const s = game.sim, rp = game.replay;
    if (rp) while (rp.i < rp.log.length && rp.log[rp.i][0] <= s.tick) s.command(rp.log[rp.i++][1]);
    for (const b of game.bots) b.update();
    s.step();
  }
  // The connection belongs to the lobby (main.js), which keeps it for a rematch: stopping only lets go of it.
  game.stop = function () { this.running = false; R.Story.hush(); R.Music.stop(); if (this.rend) this.rend.dispose(); if (this.net) { this.net.pre = null; this.net.onCmd = null; this.net = null; } };
  // Everything needed to play this match back: same seed, same players, same commands on the same ticks.
  game.replayData = function () {
    const o = this.opts;
    const keep = p => {
      const r = { faction: p.faction, team: p.team, ai: p.ai || null, name: p.name || '' };
      for (const k of ['style', 'peace', 'passive', 'ban']) if (p[k]) r[k] = p[k];
      return r;
    };
    return { v: R.REPLAY_V, date: Date.now(), seed: o.seed, theme: this.sim.theme, players: o.players.map(keep), scenario: o.scenario || undefined, level: o.level || undefined, mapEvents: o.mapEvents || undefined,
      me: this.me, ticks: this.sim.tick, winner: this.sim.winner, log: this.log };
  };
  // ----- troop chatter (voice-lines.js) -----
  // a faction joke about something that just happened; each group has its own cooldown in seconds
  game.quip = function (group, cool) {
    if (this.watching()) return false;
    const now = performance.now();
    if (now - (this.quipAt[group] || -1e9) < (cool || 20) * 1000) return false;
    if (!Snd.ack(this.sim.players[this.me].faction, group, 'quip')) return false;
    this.quipAt[group] = now; return true;
  };
  // selecting armed units: the usual acknowledgement, unless you keep clicking the same ones, which they start to resent
  game.selectAck = function (ids) {
    const s = this.sim, fac = s.players[this.me].faction, now = performance.now(), key = ids.slice().sort((a, b) => a - b).join(',');
    const sp = this.spam;
    if (key !== sp.key || now - sp.at > 2500) { sp.key = key; sp.n = 0; }
    sp.at = now; sp.n++;
    if (sp.n < 3) Snd.ack(fac, 'select');
    else if (Snd.line(fac, 'annoyed', sp.n - 3)) { /* advanced */ } else sp.n--;   // still talking: same line next click
  };
  // Workers standing around for a while get a nag (checked every 5 s; three idle checks in a row, then 90 s quiet)
  function idleCheck() {
    const s = game.sim;
    if (s.tick < game.idleCheck) return;
    game.idleCheck = s.tick + 5 * R.TPS;
    const n = s.ents.filter(u => u.kind === 'unit' && u.owner === game.me && !u.dead && u.type === 'worker' && u.order.type === 'idle').length;
    game.idleRuns = n ? game.idleRuns + 1 : 0;
    if (game.idleRuns >= 3 && game.quip('idle', 90)) game.say(n === 1 ? '1 Worker is idle' : `${n} Workers are idle`, true);
  }

  game.pname = function (i) { const p = this.sim.players[i]; return p.label || p.name; };
  game.watching = function () { return !!this.replay || !this.sim.players[this.me].alive; };   // no orders: a replay, or you are out
  // look at the match from another player's side (replays)
  game.view = function (i) {
    this.me = i; this.rend.me = i; this.rend.fogV = -1; this.sel = []; this.mode = null; this.cardKey = '';
    $('rp-view').textContent = 'Viewing: ' + this.pname(i);
  };
  game.say = function (text, bad) {
    const m = $('msg'); m.textContent = text; m.className = bad ? 'bad show' : 'show'; this.msgT = 3.5;
    if (bad) Snd.play('err');
  };
  game.cmd = function (c) {
    if (this.watching()) return;
    if (c.x !== undefined) { c.x = Math.round(c.x * 100) / 100; c.y = Math.round(c.y * 100) / 100; }
    if (this.net) this.net.cmd(c);                 // multiplayer: the server schedules it for every player
    else { c.player = this.me; this.sim.command(c); this.log.push([this.sim.tick, c]); }
  };
  // ----- chat, map pings, connection banner -----
  game.chat = function (name, color, text, team) {
    const log = $('chat-log'), el = document.createElement('div');
    el.innerHTML = `<b style="color:${color}">${esc(name)}${team ? ' (allies)' : ''}:</b> ${esc(text)}`;
    log.appendChild(el);
    while (log.children.length > 8) log.removeChild(log.firstChild);
    setTimeout(() => el.classList.add('old'), 12000);
    Snd.play('click');
  };
  game.chatOpen = function () {
    if (!this.net) return;
    const allies = this.sim.players.some(p => p.team === this.sim.players[this.me].team && p.id !== this.me && !p.ai);
    this.chatTeam = allies && this.chatTeam !== false;
    $('chat-scope').textContent = this.chatTeam ? 'Allies' : 'All';
    $('chat-scope').classList.toggle('hidden', !allies);
    $('chat-row').classList.remove('hidden'); $('chat-in').value = ''; $('chat-in').focus();
    this.keys = {};
  };
  game.chatClose = function () { $('chat-row').classList.add('hidden'); $('chat-in').blur(); };
  game.pingMap = function (x, y) {
    if (this.net) this.net.send({ t: 'ping', x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
    else this.onPing(this.me, x, y);
  };
  game.onPing = function (from, x, y) {
    if (!this.running || !(x >= 0 && y >= 0 && x < this.sim.W && y < this.sim.H)) return;
    this.rend.beacon(x, y, this.sim.players[from] ? this.sim.players[from].color : '#fff');
    Snd.play('ping');
  };
  game.wait = function (text) { const el = $('netwait'); el.textContent = text || ''; el.classList.toggle('hidden', !text); };
  game.world = function () { const c = this.rend.cam, m = this.mouse; return { x: (m.x + c.x) / T, y: (m.y + c.y) / T }; };
  game.ownUnits = function () {
    const out = [];
    for (const id of this.sel) { const e = this.sim.byId.get(id); if (e && e.owner === this.me && e.kind === 'unit') out.push(e); }
    return out;
  };
  game.single = function () { return this.sel.length === 1 ? this.sim.byId.get(this.sel[0]) : null; };
  game.pick = function (x, y) {
    const s = this.sim, p = s.players[this.me], i = (y | 0) * s.W + (x | 0);
    let best = null, bd = 1e9;
    for (const e of s.ents) {
      if (e.dead || e.kind !== 'unit' || (e.owner !== this.me && !p.visible[i])) continue;
      const d = Math.hypot(e.x - x, e.y - y);
      if (d < e.def.r + 0.3 && d < bd) { bd = d; best = e; }
    }
    if (best) return best;
    for (const e of s.ents) {
      if (e.dead || e.kind === 'unit' || (e.kind === 'seep' && e.covered)) continue;
      if (x >= e.tx && y >= e.ty && x < e.tx + e.w && y < e.ty + e.h && (e.owner === this.me || p.explored[i])) return e;
    }
    return null;
  };
  game.ghost = function () {
    if (!this.mode || !this.mode.place) return null;
    const type = this.mode.place, d = this.sim.players[this.me].defs.buildings[type], w = this.world();
    let tx = Math.floor(w.x - d.w / 2 + 0.5), ty = Math.floor(w.y - d.h / 2 + 0.5);
    if (type === 'derrick') for (const e of this.sim.ents) if (e.kind === 'seep' && !e.covered && Math.hypot(e.x - w.x, e.y - w.y) < 2.2) { tx = e.tx; ty = e.ty; }
    return { type, tx, ty, ok: !this.sim.canPlace(this.me, type, tx, ty) };
  };

  // the tiles of a wall being dragged from its first tile to the cursor: a straight run with square corners, no diagonal gaps
  game.wallLine = function () {
    if (!this.line) return null;
    const type = this.mode && this.mode.place;
    if (!type) return null;
    const w = this.world(), x1 = Math.floor(w.x), y1 = Math.floor(w.y), out = [], p = this.sim.players[this.me], price = p.defs.buildings[type].cash;
    let x = this.line.tx, y = this.line.ty, cash = p.cash;
    const dx = Math.abs(x1 - x), dy = Math.abs(y1 - y), sx = Math.sign(x1 - x), sy = Math.sign(y1 - y);
    for (let i = 0, ix = 0, iy = 0; i < 60; i++) {
      const ok = cash >= price && !this.sim.canPlace(this.me, type, x, y);
      if (ok) cash -= price;
      out.push({ tx: x, ty: y, ok });
      if (x === x1 && y === y1) break;
      if ((1 + 2 * ix) * dy < (1 + 2 * iy) * dx) { ix++; x += sx; } else { iy++; y += sy; }
    }
    return out;
  };
  // ----- commander powers -----
  const pw = $('powers');
  pw.innerHTML = `<div class="ph" data-tip="Command points\nEarn 1 for every $${R.CP.per} of enemy units and buildings you destroy, and ${R.CP.post} for each outpost you take. You can bank ${R.CP.max}.">Command <b id="cp">0</b></div>` +
    R.POWER_ORDER.map((k, i) => `<button data-p="${k}" data-tip="${esc(R.POWERS[k].name + '\n' + R.POWERS[k].desc + '\nThen click the map or minimap.')}"><i>⇧${i + 1}</i><b>${esc(R.POWERS[k].name)}</b><span></span></button>`).join('');
  game.power = function (key) {
    if (this.watching() || !this.sim.powers || !R.POWERS[key]) return;
    if (this.mode && this.mode.power === key) { this.mode = null; return; }
    const why = this.sim.canPower(this.me, key);
    if (why) return this.say(why, true);
    this.mode = { power: key }; Snd.play('click');
  };
  game.usePower = function (x, y) {
    const key = this.mode.power, why = this.sim.canPower(this.me, key, x, y);
    if (why) return this.say(why, true);
    this.cmd({ type: 'power', key, x, y }); this.mode = null; Snd.play('click');
  };
  pw.addEventListener('mousedown', e => { const b = e.target.closest('button'); if (b && e.button === 0) { e.stopPropagation(); game.power(b.dataset.p); } });
  // ----- quick selection -----
  game.idleWorkers = function () { return this.sim.ents.filter(u => u.kind === 'unit' && u.owner === this.me && !u.dead && u.type === 'worker' && u.order.type === 'idle'); };
  game.army = function () { return this.sim.ents.filter(u => u.kind === 'unit' && u.owner === this.me && !u.dead && u.def.dmg); };
  // each press goes to the next idle Worker
  game.nextIdle = function () {
    const us = this.idleWorkers();
    if (!us.length) return this.say('No idle ' + this.sim.players[this.me].defs.units.worker.name + 's');
    const u = us.find(v => v.id > (this.lastIdle || 0)) || us[0];
    this.lastIdle = u.id; this.sel = [u.id]; this.rend.center(u.x, u.y);
  };
  // select every armed unit; pressing it again jumps to them
  game.selectArmy = function () {
    const us = this.army(), now = performance.now();
    if (!us.length) return this.say('No army yet');
    this.sel = us.map(u => u.id);
    if (now - (this.armyAt || 0) < 500) this.rend.center(us.reduce((a, u) => a + u.x, 0) / us.length, us.reduce((a, u) => a + u.y, 0) / us.length);
    else this.selectAck(this.sel);
    this.armyAt = now;
  };
  $('b-idle').addEventListener('click', () => { if (game.running && !game.watching()) game.nextIdle(); });
  $('b-army').addEventListener('click', () => { if (game.running && !game.watching()) game.selectArmy(); });

  // ----- command card -----
  game.card = function () {
    const s = this.sim, p = s.players[this.me], items = [], one = this.single();
    const costOf = d => '$' + d.cash + (d.oil ? ` · ${d.oil} oil` : '');
    if (this.watching()) return items;
    if (one && one.owner === this.me && one.type === 'techlab' && one.built) {
      for (const key of R.RESEARCH_ORDER) {
        const r = R.RESEARCH[key], lvl = p.research[key], spec = r.levels[lvl], doc = key === 'doctrine', econ = R.ECON_RESEARCH.includes(key);
        const name = doc ? p.doctrine.name : r.name + ' ' + ['I', 'II', 'II'][lvl];
        items.push({ act: 'research:' + key, name, key: r.key, cost: spec ? (p.busy[key] ? 'in progress' : costOf(spec)) : 'researched',
          lock: !spec || !!p.busy[key] || !!one.res, poor: !!spec && (p.cash < spec.cash || p.oil < spec.oil),
          tip: (doc ? p.doctrine.desc : r.desc) + (spec ? `\nTakes ${spec.time} seconds.` : '\nFully researched.') +
            (econ && spec ? `\nAfterwards each new ${p.defs.units.worker.name} costs $${R.WORKER_RAISE} more.` : '') });
      }
      items.push({ act: 'cancel', name: 'Cancel', key: 'x', cost: 'research', lock: !one.res, tip: 'Cancel the research in progress for a full refund.' });
    } else if (one && one.owner === this.me && one.type === 'derrick' && one.built) {
      const room = one.def.crew - one.crew.length, wn = p.defs.units.worker.name;
      items.push({ act: 'addcrew', name: 'Add ' + wn, key: 'w', cost: room > 0 ? `crew ${one.crew.length} / ${one.def.crew}` : 'crew full', lock: room <= 0,
        tip: `Sends your nearest mining ${wn} to pump this derrick. Each one adds ${+one.def.oilRate.toFixed(2)} oil / sec.\nShift: fill every empty post.\nYou can also right-click the derrick with ${wn}s selected.` });
    } else if (one && one.owner === this.me && one.garrison && one.built) {
      items.push({ act: 'unload', name: 'Unload', key: 'u', cost: `${one.garrison.length} / ${one.def.garrison} inside`, lock: !one.garrison.length,
        tip: 'Everyone inside climbs out.\nTo man it, select infantry and right-click this turret.' });
    } else if (one && one.owner === this.me && one.type === 'silo' && one.built) {
      const left = Math.ceil((one.def.charge * TPS - one.charge) / TPS);
      items.push({ act: 'strike', name: 'Launch ' + p.strike.name, key: 'l', cost: left > 0 ? `charging ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'ready — then click', lock: left > 0, on: this.mode === 'strike',
        tip: 'Click anywhere on the map or minimap to strike there. Every player is warned and sees where it will land a few seconds before it hits.' });
    } else if (one && one.owner === this.me && one.kind === 'building' && one.built && Object.values(p.defs.units).some(u => u.from === one.type)) {
      for (const [t, d] of Object.entries(p.defs.units)) {
        if (d.from !== one.type) continue;
        const need = d.req && !s.has(this.me, d.req);
        items.push({ act: 'train:' + t, icon: R.icon(p.faction, t, p.color), name: d.name, key: d.key, cost: costOf(d), lock: need, poor: p.cash < d.cash || p.oil < d.oil,
          tip: `${d.desc}${d.dmg ? `\nHP ${d.hp} · Damage ${d.dmg}${d.volley ? ' ×' + d.volley : ''} · Range ${d.range}` : `\nHP ${d.hp}`} · Food ${d.supply * (d.count || 1)}${need ? `\nRequires ${p.defs.buildings[d.req].name}` : ''}` });
      }
      items.push({ act: 'rally', name: 'Rally Point', key: 'l', cost: 'then click', on: this.mode === 'rally', tip: 'New units gather where you click. Click an ore deposit or one of your derricks to send new Workers straight to work.\nShortcut: right-click the map with this building selected.' });
      items.push({ act: 'cancel', name: 'Cancel', key: 'x', cost: 'last in queue', lock: !one.queue.length, tip: 'Cancel the last queued unit for a full refund.' });
    } else {
      for (const [t, d] of Object.entries(p.defs.buildings)) {
        if ((p.ban && p.ban.includes(t)) || (d.naval && !s.naval)) continue;
        const need = d.req && !s.has(this.me, d.req);
        items.push({ act: 'build:' + t, icon: R.icon(p.faction, t, p.color), name: d.name, key: d.key, cost: costOf(d), lock: need, poor: p.cash < d.cash || p.oil < d.oil, on: this.mode && this.mode.place === t,
          tip: `${d.desc}${need ? `\nRequires ${p.defs.buildings[d.req].name}` : ''}` });
      }
      if (this.ownUnits().some(u => u.type === 'worker'))
        items.push({ act: 'repair', name: 'Repair', key: 'e', cost: 'then click', on: this.mode === 'repair', tip: 'Send the selected Workers to repair a damaged building or finish a construction site. Repairs cost a little cash.\nShortcut: right-click the building with Workers selected.' });
      if (this.ownUnits().some(u => u.cargo && u.cargo.length))
        items.push(this.ownUnits().some(u => u.def.nav && u.cargo && u.cargo.length) ? { act: 'drop', name: 'Land Troops', key: 'u', cost: 'then click', on: this.mode === 'drop', tip: 'The Landing Craft sail to the shore nearest the point you click and everyone gets off.\nShortcut: right-click land.' }
          : { act: 'drop', name: 'Paradrop', key: 'u', cost: 'then click', on: this.mode === 'drop', tip: 'The selected transports fly to the point you click and parachute their troops there.\nClick right under a transport to unload on the spot.' });
      if (this.ownUnits().length) {
        items.push({ act: 'amove', name: 'Attack-Move', key: 'a', cost: 'then click', on: this.mode === 'amove', tip: 'Advance to a point, engaging anything on the way.' });
        items.push({ act: 'stop', name: 'Stop', key: 's', cost: '', tip: 'Halt and hold here.' });
      }
    }
    return items;
  };
  game.act = function (act, shift) {
    const s = this.sim, p = s.players[this.me], [verb, arg] = act.split(':');
    Snd.play('click');
    if (verb === 'build') {
      const d = p.defs.buildings[arg];
      if (d.req && !s.has(this.me, d.req)) return this.say('Requires ' + p.defs.buildings[d.req].name, true);
      this.mode = { place: arg };
    } else if (verb === 'train') {
      const b = this.single();
      if (b) for (let i = 0; i < (shift ? 5 : 1); i++) this.cmd({ type: 'train', building: b.id, utype: arg });
    } else if (verb === 'research') {
      const b = this.single(); if (b) this.cmd({ type: 'research', building: b.id, key: arg });
    } else if (verb === 'strike') {
      const b = this.single();
      if (b && b.charge >= b.def.charge * TPS) this.mode = 'strike'; else this.say('Still charging', true);
    } else if (verb === 'cancel') {
      const b = this.single(); if (b) this.cmd({ type: 'cancel', building: b.id });
    } else if (verb === 'addcrew') {
      const d = this.single();
      if (!d || d.type !== 'derrick') return;
      const taken = new Set(s.ents.filter(u => u.order && u.order.type === 'pump' && u.order.b === d.id).map(u => u.id));
      const pool = s.ents.filter(u => u.owner === this.me && u.type === 'worker' && !u.dead && !taken.has(u.id) && (u.order.type === 'gather' || u.order.type === 'idle'))
        .sort((a, b) => Math.hypot(a.x - d.x, a.y - d.y) - Math.hypot(b.x - d.x, b.y - d.y));
      const room = d.def.crew - taken.size, want = Math.min(pool.length, shift ? room : Math.min(1, room));   // taken: at their posts or walking there
      if (want <= 0) return this.say(room <= 0 ? 'That derrick has a full crew on the way' : `No mining ${p.defs.units.worker.name}s to spare`, true);
      this.cmd({ type: 'crew', ids: pool.slice(0, want).map(u => u.id), target: d.id }); this.rend.ping(d.x, d.y, '#c89bff');
    } else if (verb === 'unload') { const b = this.single(); if (b) this.cmd({ type: 'unload', building: b.id }); }
    else if (verb === 'amove') { if (this.ownUnits().length) this.mode = 'amove'; }
    else if (verb === 'repair' || verb === 'rally' || verb === 'drop') this.mode = verb;
    else if (verb === 'stop') this.cmd({ type: 'stop', ids: this.ownUnits().map(u => u.id) });
  };

  // ----- orders -----
  // Shift adds the order to the end of the list; without it, the order replaces whatever they were doing
  game.order = function (c, queue) { if (queue) c.queue = true; this.cmd(c); };
  // on the Islands map: is this spot out of walking reach for these units?
  game.overseas = function (us, x, y) {
    const s = this.sim, walk = us.filter(u => !u.def.air && !u.def.nav);
    if (!s.naval || !walk.length) return false;
    const f = s.nearestFree(x, y), k = s.landAt(f.x, f.y);
    return !!k && walk.every(u => { const j = s.landAt(u.x, u.y); return j && j !== k; });
  };
  game.smartOrder = function (x, y, q) {
    const us = this.ownUnits(), one = this.single();
    if (us.length) {
      const ids = us.map(u => u.id), t = this.pick(x, y);
      if (t && this.sim.hostile(this.me, t.owner)) { this.order({ type: 'attack', ids, target: t.id }, q); if (this.overseas(us, t.x, t.y)) this.say('They cannot walk there: use Landing Craft or a transport'); this.rend.ping(t.x, t.y, '#ff5a5a'); if (us.some(u => u.def.dmg)) Snd.ack(this.sim.players[this.me].faction, 'attack'); }
      else if (t && t.owner === this.me && t.cargo && us.some(u => u !== t && (u.def.armor === 'inf' || (t.def.nav && !u.def.air && !u.def.nav)))) {
        if (this.sim.load(t) >= t.def.cap) this.say('That transport is full', true);
        else { this.order({ type: 'load', ids: ids.filter(i => i !== t.id), target: t.id }, q); this.rend.ping(t.x, t.y, '#7fd0ff'); }
      }
      else if (t && t.owner === this.me && t.garrison && t.built && us.some(u => u.def.armor === 'inf' && u.def.dmg)) {
        const room = t.def.garrison - t.garrison.length, inf = us.filter(u => u.def.armor === 'inf' && u.def.dmg);
        if (room <= 0) this.say(`That ${t.def.name} is fully manned`, true);
        else { this.order({ type: 'garrison', ids: inf.slice(0, room).map(u => u.id), target: t.id }, q); this.rend.ping(t.x, t.y, '#7fd0ff'); if (inf.length > room) this.say(`Only ${room} more fit inside`); }
      }
      else if (t && this.fixable(t) && us.some(u => u.type === 'worker')) { this.order({ type: 'repair', ids, target: t.id }, q); this.rend.ping(t.x, t.y, '#ffd65a'); }
      else if (t && t.kind === 'ore' && us.some(u => u.type === 'worker')) { this.order({ type: 'gather', ids, target: t.id }, q); this.rend.ping(t.x, t.y, '#ffe27a'); }
      else if (t && t.owner === this.me && t.type === 'derrick' && us.some(u => u.type === 'worker')) {
        const ws = us.filter(u => u.type === 'worker'), room = t.def.crew - t.crew.length;
        if (room <= 0) this.say('That derrick already has a full crew', true);
        else { this.order({ type: 'crew', ids: ws.slice(0, room).map(u => u.id), target: t.id }, q); this.rend.ping(t.x, t.y, '#c89bff'); if (ws.length > room) this.say(`Only ${room} more can crew that derrick`); }
      }
      else if (us.every(u => u.def.nav && u.cargo && u.cargo.length) && this.sim.terrain[(y | 0) * this.sim.W + (x | 0)] !== 1) {      // loaded Landing Craft sent to land: put everyone ashore
        this.order({ type: 'drop', ids, x, y }, q); this.rend.ping(x, y, '#7fd0ff');
      }
      else { this.order({ type: 'move', ids, x, y }, q); if (this.overseas(us, x, y)) this.say('They cannot walk there: use Landing Craft or a transport'); this.rend.ping(x, y, '#6dff8a'); if (us.some(u => u.def.dmg)) Snd.ack(this.sim.players[this.me].faction, 'move'); }
      Snd.play('click');
    } else if (one && one.owner === this.me && one.kind === 'building') this.setRally(one, x, y);
  };
  game.fixable = function (t) { return t.kind === 'building' && t.owner === this.me && (!t.built || t.hp < t.maxHp); };
  game.launch = function (x, y) {
    const b = this.single();
    if (b && b.type === 'silo') { this.cmd({ type: 'strike', building: b.id, x, y }); Snd.play('click'); }
    this.mode = null;
  };
  game.setRally = function (b, x, y) {
    if (!Object.values(this.sim.players[this.me].defs.units).some(u => u.from === b.type)) return;
    const t = this.pick(x, y);
    this.cmd({ type: 'rally', building: b.id, x, y, node: t && (t.kind === 'ore' || (t.type === 'derrick' && t.owner === this.me)) ? t.id : 0 });
    this.rend.ping(x, y, '#6dff8a'); Snd.play('click');
  };

  // ----- mouse -----
  const s0 = () => game.sim.players[game.me];
  cv.addEventListener('mousedown', e => {
    if (!game.running || game.over) return;
    const m = game.mouse; m.x = e.clientX; m.y = e.clientY;
    const w = game.world();
    if (e.button === 0 && e.altKey) return game.pingMap(w.x, w.y);
    if (game.watching()) { if (e.button === 0) { m.down = true; m.sx = m.x; m.sy = m.y; } return; }
    if (e.button === 0) {
      if (game.mode === 'strike') game.launch(w.x, w.y);
      else if (game.mode && game.mode.power) game.usePower(w.x, w.y);
      else if (game.mode && game.mode.place && s0().defs.buildings[game.mode.place].wall) game.line = { tx: Math.floor(w.x), ty: Math.floor(w.y) };      // laid when the button is released
      else if (game.mode && game.mode.place) {
        const gh = game.ghost();
        game.cmd({ type: 'build', btype: gh.type, tx: gh.tx, ty: gh.ty, ids: game.ownUnits().filter(u => u.type === 'worker').map(u => u.id) });
        if (!gh.ok) game.say(game.sim.canPlace(game.me, gh.type, gh.tx, gh.ty), true);
        else if (!e.shiftKey) game.mode = null;
      } else if (game.mode === 'amove') {
        game.order({ type: 'amove', ids: game.ownUnits().map(u => u.id), x: w.x, y: w.y }, e.shiftKey);
        game.rend.ping(w.x, w.y, '#ff9a4a'); if (!e.shiftKey) game.mode = null; Snd.play('click'); Snd.ack(game.sim.players[game.me].faction, 'attack');
      } else if (game.mode === 'drop') {
        game.order({ type: 'drop', ids: game.ownUnits().map(u => u.id), x: w.x, y: w.y }, e.shiftKey);
        game.rend.ping(w.x, w.y, '#7fd0ff'); game.mode = null; Snd.play('click'); Snd.ack(game.sim.players[game.me].faction, 'move');
      } else if (game.mode === 'rally') {
        const b = game.single(); if (b) game.setRally(b, w.x, w.y);
        game.mode = null;
      } else if (game.mode === 'repair') {
        const t = game.pick(w.x, w.y);
        if (t && game.fixable(t)) { game.cmd({ type: 'repair', ids: game.ownUnits().map(u => u.id), target: t.id }); game.rend.ping(t.x, t.y, '#ffd65a'); Snd.play('click'); game.mode = null; }
        else game.say(t && t.kind === 'building' && t.owner === game.me ? 'That building is not damaged' : 'Click one of your damaged buildings', true);
      } else { m.down = true; m.sx = m.x; m.sy = m.y; }
    } else if (e.button === 2) {
      if (game.mode) { game.mode = null; game.line = null; } else game.smartOrder(w.x, w.y, e.shiftKey);
    }
  });
  window.addEventListener('mousemove', e => {
    const m = game.mouse; m.x = e.clientX; m.y = e.clientY; m.inside = true;
    if (m.down && Math.hypot(m.x - m.sx, m.y - m.sy) > 5)
      game.box = { x0: Math.min(m.x, m.sx), y0: Math.min(m.y, m.sy), x1: Math.max(m.x, m.sx), y1: Math.max(m.y, m.sy) };
    if (game.mmDrag) mmMove(e);
  });
  document.addEventListener('mouseleave', () => { game.mouse.inside = false; });
  window.addEventListener('mouseup', e => {
    game.mmDrag = false;
    const m = game.mouse;
    if (e.button === 0 && game.line) {
      const tiles = game.running && !game.over ? game.wallLine() : null, type = game.mode && game.mode.place;
      game.line = null;
      if (!tiles) return;
      if (!tiles.some(q => q.ok)) return game.say(game.sim.canPlace(game.me, type, tiles[0].tx, tiles[0].ty) || 'Not enough cash', true);
      game.cmd({ type: 'wall', btype: type, tiles: tiles.filter(q => q.ok).map(q => [q.tx, q.ty]), ids: game.ownUnits().filter(u => u.type === 'worker').map(u => u.id) });
      if (!e.shiftKey) game.mode = null;
      return;
    }
    if (e.button !== 0 || !m.down || !game.running) return;
    m.down = false;
    const s = game.sim, c = game.rend.cam;
    if (game.box) {
      const b = game.box; game.box = null;
      const x0 = (b.x0 + c.x) / T, y0 = (b.y0 + c.y) / T, x1 = (b.x1 + c.x) / T, y1 = (b.y1 + c.y) / T;
      let us = s.ents.filter(u => u.kind === 'unit' && u.owner === game.me && !u.dead && u.x >= x0 && u.x <= x1 && u.y >= y0 && u.y <= y1);
      if (us.some(u => u.type !== 'worker')) us = us.filter(u => u.type !== 'worker');
      if (us.length) {
        const ids = us.map(u => u.id);
        game.sel = e.shiftKey ? Array.from(new Set(game.ownUnits().map(u => u.id).concat(ids))) : ids;
        if (us.some(u => u.def.dmg)) game.selectAck(ids);
      }
    } else {
      const w = game.world(), t = game.pick(w.x, w.y);
      if (!t) { if (!e.shiftKey) game.sel = []; }
      else if (e.shiftKey && t.owner === game.me && t.kind === 'unit') {
        const cur = game.ownUnits().map(u => u.id), i = cur.indexOf(t.id);
        if (i >= 0) cur.splice(i, 1); else cur.push(t.id);
        game.sel = cur;
      } else {
        game.sel = [t.id];
        if (t.owner === game.me && t.kind === 'unit' && t.def.dmg && !game.watching()) game.selectAck([t.id]);
      }
    }
  });
  cv.addEventListener('dblclick', () => {
    const w = game.world(), t = game.pick(w.x, w.y);
    if (!t || t.owner !== game.me || t.kind !== 'unit') return;
    game.sel = game.sim.ents.filter(u => u.kind === 'unit' && u.owner === game.me && u.type === t.type && game.rend.onScreen(u.x, u.y, 0)).map(u => u.id);
  });
  window.addEventListener('contextmenu', e => e.preventDefault());

  function mmPos(e) {
    const r = mm.getBoundingClientRect(), s = game.sim;
    return { x: Math.max(0, Math.min(s.W - 0.01, (e.clientX - r.left) / r.width * s.W)), y: Math.max(0, Math.min(s.H - 0.01, (e.clientY - r.top) / r.height * s.H)) };
  }
  function mmMove(e) { const p = mmPos(e); game.rend.center(p.x, p.y); }
  mm.addEventListener('mousedown', e => {
    if (!game.running) return;
    if (e.button === 0) {
      if (e.altKey) { const p = mmPos(e); game.pingMap(p.x, p.y); }
      else if (game.mode === 'strike') { const p = mmPos(e); game.launch(p.x, p.y); }
      else if (game.mode && game.mode.power) { const p = mmPos(e); game.usePower(p.x, p.y); }
      else if (game.mode === 'amove') { const p = mmPos(e); game.order({ type: 'amove', ids: game.ownUnits().map(u => u.id), x: p.x, y: p.y }, e.shiftKey); if (!e.shiftKey) game.mode = null; }
      else { game.mmDrag = true; mmMove(e); }
    } else if (e.button === 2) { const p = mmPos(e); game.smartOrder(p.x, p.y, e.shiftKey); }
  });

  // ----- command card + tooltip -----
  const cardEl = $('card'), tip = $('tip');
  cardEl.addEventListener('mousedown', e => {
    const b = e.target.closest('button');
    if (b && e.button === 0) game.act(b.dataset.act, e.shiftKey);
  });
  for (const el of [cardEl, pw]) el.addEventListener('mouseover', e => {
    const b = e.target.closest('[data-tip]');
    if (!b) return;
    tip.textContent = b.dataset.tip; tip.classList.remove('hidden');
  });
  for (const el of [cardEl, pw]) el.addEventListener('mouseleave', () => tip.classList.add('hidden'));

  // ----- keyboard -----
  const typing = e => e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
  $('chat-in').addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') game.chatClose();
    else if (e.key === 'Tab') { e.preventDefault(); if (!$('chat-scope').classList.contains('hidden')) { game.chatTeam = !game.chatTeam; $('chat-scope').textContent = game.chatTeam ? 'Allies' : 'All'; } }
    else if (e.key === 'Enter') {
      const text = $('chat-in').value.trim();
      if (text && game.net) game.net.send({ t: 'chat', text, team: !!game.chatTeam });
      game.chatClose();
    }
  });
  $('chat-in').addEventListener('keyup', e => e.stopPropagation());
  $('chat-scope').addEventListener('mousedown', e => { e.preventDefault(); game.chatTeam = !game.chatTeam; $('chat-scope').textContent = game.chatTeam ? 'Allies' : 'All'; });
  $('rp').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || !game.replay) return;
    if (b.dataset.s) { game.replay.speed = +b.dataset.s; for (const x of $('rp').querySelectorAll('[data-s]')) x.classList.toggle('on', x === b); }
    else game.view((game.me + 1) % game.sim.players.length);
  });
  window.addEventListener('keydown', e => {
    if (!game.running || game.over || typing(e)) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    game.keys[k] = true;
    if (k.startsWith('Arrow') || k === ' ') e.preventDefault();
    if (e.repeat) return;
    if (game.menu) { if (k === 'Escape' || k === 'p') game.closeMenu(); return; }
    if (k === 'p') return game.net || game.replay ? game.openMenu() : game.togglePause();
    if (k === 'F10') { e.preventDefault(); return game.openMenu(); }
    if (k === 'Enter') { e.preventDefault(); return game.chatOpen(); }
    if (e.shiftKey && /^Digit[1-9]$/.test(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey) { const key = R.POWER_ORDER[+e.code[5] - 1]; if (key) game.power(key); return; }
    if (k === '.' && !game.watching()) return game.nextIdle();
    if (k === '/' && !game.watching()) { e.preventDefault(); return game.selectArmy(); }
    if (k === 'Escape') { if (game.mode) { game.mode = null; game.line = null; } else if (game.sel.length) game.sel = []; else game.openMenu(); return; }
    if ((k === '-' || k === '=' || k === '+') && !game.net && !game.replay) {
      const i = game.SPEEDS.indexOf(game.speed), j = Math.max(0, Math.min(game.SPEEDS.length - 1, i + (k === '-' ? -1 : 1)));
      game.setSpeed(game.SPEEDS[j]); return game.say('Game speed ' + game.SPEEDS[j] + '×');
    }
    if (k === 'm') { const t = Snd.toggleMute(); R.settingsUI(); return game.say(t); }
    if (k >= '0' && k <= '9') {
      if (e.ctrlKey || e.metaKey || e.altKey) { game.groups[k] = game.ownUnits().map(u => u.id); e.preventDefault(); return game.say('Group ' + k + ' set'); }
      const ids = (game.groups[k] || []).filter(id => game.sim.byId.has(id));
      if (!ids.length) return;
      game.sel = ids;
      const now = performance.now();
      if (game.lastGroup.k === k && now - game.lastGroup.t < 400) { const u = game.sim.byId.get(ids[0]); game.rend.center(u.x, u.y); }
      game.lastGroup = { k, t: now };
      return;
    }
    if (k === 'h') {
      const hq = game.sim.ents.find(b => b.owner === game.me && b.type === 'hq');
      if (hq) { game.sel = [hq.id]; game.rend.center(hq.x, hq.y); }
      return;
    }
    if (k === ' ') { if (game.alert) game.rend.center(game.alert.x, game.alert.y); return; }
    if (e.ctrlKey || e.metaKey) return;
    const it = game.card().find(i => i.key === k);
    if (it) game.act(it.act, e.shiftKey);
  });
  window.addEventListener('keyup', e => { if (typing(e)) return; game.keys[e.key.length === 1 ? e.key.toLowerCase() : e.key] = false; });
  window.addEventListener('blur', () => { game.keys = {}; game.mouse.inside = false; game.mouse.down = false; game.box = null; game.line = null; });
  window.addEventListener('resize', () => { if (game.rend) game.rend.resize(); });

  // P: a tactical pause. The battle stops but you can still look around, select and give orders;
  // they are carried out when you resume. Not in multiplayer, where the battle never stops.
  game.togglePause = function () {
    if (this.over || this.net || this.replay) return;
    this.paused = !this.paused;
    $('pausebar').classList.toggle('hidden', !this.paused);
    $('btn-pause').textContent = this.paused ? 'Resume (P)' : 'Pause (P)';
    $('btn-pause').classList.toggle('on', this.paused);
  };
  // the menu with settings and Quit; in single player the battle waits while it is open
  game.openMenu = function () { if (this.over) return; this.menu = true; $('pause').classList.remove('hidden'); };
  game.closeMenu = function () { this.menu = false; $('pause').classList.add('hidden'); };
  $('spd').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) game.setSpeed(+b.dataset.v); });

  // ----- HUD -----
  function hud() {
    const s = game.sim, p = s.players[game.me];
    $('r-cash').textContent = Math.floor(p.cash);
    $('r-oil').textContent = Math.floor(p.oil);
    $('r-food').textContent = p.used + ' / ' + p.cap;
    $('r-food').parentNode.classList.toggle('warn', p.cap - p.used < 2);
    const sec = Math.floor(s.tick / TPS);
    $('clock').textContent = game.rend.wx.clockIcon() + ' ' + Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');

    const watch = game.watching(), idle = watch ? 0 : game.idleWorkers().length, army = watch ? 0 : game.army().length;
    const put = (el, t) => { if (el._t !== t) { el.textContent = t; el._t = t; } };
    put($('b-idle'), `Idle ${idle} (.)`); $('b-idle').classList.toggle('warn', idle > 0); put($('b-army'), `Army ${army} (/)`);
    $('b-idle').classList.toggle('hidden', watch); $('b-army').classList.toggle('hidden', watch);
    pw.classList.toggle('hidden', watch || !s.powers);
    if (!watch && s.powers) {
      put($('cp'), String(Math.floor(p.cp)));
      for (const b of pw.querySelectorAll('button')) {
        const w = R.POWERS[b.dataset.p], cool = Math.ceil(((p.cool[b.dataset.p] || 0) - s.tick) / TPS);
        put(b.lastChild, cool > 0 ? `${cool}s` : `${w.cost} pts`);
        b.classList.toggle('ready', cool <= 0 && p.cp >= w.cost); b.classList.toggle('on', !!game.mode && game.mode.power === b.dataset.p);
      }
    }

    const items = game.card();
    cardEl.classList.toggle('tight', items.length > 14);
    const key = items.map(i => i.act + i.name + i.cost + (i.lock ? 'L' : '') + (i.poor ? 'P' : '') + (i.on ? 'O' : '')).join('|');
    if (key !== game.cardKey) {
      game.cardKey = key;
      cardEl.innerHTML = items.map(i => `<button class="cb${i.lock ? ' lock' : ''}${i.poor ? ' poor' : ''}${i.on ? ' on' : ''}" data-act="${i.act}" data-tip="${esc(i.name + '\n' + i.tip)}">${i.icon ? `<img src="${i.icon}" alt="">` : ''}<i>${i.key.toUpperCase()}</i><b>${esc(i.name)}</b><span>${esc(i.cost)}</span></button>`).join('');
    }

    // selection info
    const info = $('info'), one = game.single(), us = game.ownUnits();
    let h = '';
    const ico = (e, cls) => `<img class="${cls || 'ico'}" src="${R.icon(s.players[e.owner].faction, e.type, s.players[e.owner].color)}" alt="">`;
    const hp = e => `<div class="hp"><div style="width:${Math.max(0, 100 * e.hp / e.maxHp)}%"></div></div><small>${Math.ceil(e.hp)} / ${e.maxHp} HP</small>`;
    if (one) {
      if (one.kind === 'ore') h = `<h3>Ore Deposit</h3><p>${one.amount} cash remaining</p><p class="dim">Right-click with Workers selected to mine.</p>`;
      else if (one.kind === 'crate') h = `<h3>Supply Crate</h3><p>Move any ground unit onto it to open it. ${s.wild && one.gift && !(one.gift.cash === R.POWERS.supply.cash && one.gift.oil === R.POWERS.supply.oil) ? 'It could hold cash, oil, troops or training manuals.' : `Worth $${R.POWERS.supply.cash} and ${R.POWERS.supply.oil} oil.`}</p><p class="dim">First come, first served: enemies can take it too.</p>`;
      else if (one.kind === 'post') {
        const P = R.POST, held = one.holder >= 0;
        h = `<h3${held ? ` style="color:${s.players[one.holder].color}"` : ''}>Outpost${held ? ' — ' + esc(game.pname(one.holder)) : ''}</h3>`;
        h += `<p>${held ? (s.teamOf[one.holder] === s.teamOf[game.me] ? `Paying your side $${P.cash} / sec and watching the area.` : `Paying them $${P.cash} / sec. Take it from them.`) : `Neutral. Worth $${P.cash} / sec and a wide view to whoever holds it.`}</p>`;
        if (one.contested) h += '<p>Contested — both sides are here.</p>';
        else if (one.prog > 0 && one.prog < 1) h += `<p>Being claimed: ${Math.round(one.prog * 100)}%</p>`;
        h += `<p class="dim">Keep armed ground units inside its circle with no enemies there to take it (${P.capture} seconds). Aircraft and Workers cannot capture.</p>`;
      }
      else if (one.kind === 'seep') h = `<h3>Oil Seep</h3><p class="dim">Build an Oil Derrick here (D), then put up to 3 Workers on it to pump oil.</p>`;
      else {
        const d = one.def, foe = one.owner !== game.me, ally = foe && !s.hostile(game.me, one.owner);
        h = `${ico(one, 'big')}<h3 style="color:${s.players[one.owner].color}">${one.rank ? R.RANKS[one.rank] + ' ' : ''}${esc(d.name)}${ally ? ' <em class="ally">ally</em>' : foe ? ' <em>enemy</em>' : ''}</h3>${hp(one)}`;
        if (foe && s.players.length > 2) h += `<p class="dim">${esc(game.pname(one.owner))}</p>`;
        if (one.kind === 'unit') {
          h += `<p>${d.dmg ? `Damage ${one.rank ? +(d.dmg * (1 + R.VET_DMG * one.rank)).toFixed(1) : d.dmg} (${d.dtype}) · Range ${d.range}` : 'Unarmed'} · Armor ${{ inf: 'infantry', light: 'light', heavy: 'heavy' }[d.armor]}</p>`;
          if (d.dmg && !foe) {
            const own = d.cash + (d.oil || 0), next = one.rank < 2 ? own * R.VET_AT[one.rank] : 0;
            h += `<p class="dim">${one.rank === 2 ? 'Elite: +30% damage, +20% health, heals itself.' : `Destroyed $${Math.round(one.xp)} of enemy assets — ${R.RANKS[one.rank + 1]} at $${next}.`}</p>`;
          }
          if (one.cargo && !foe) {
            const c = {}; for (const v of one.cargo) c[v.type] = (c[v.type] || 0) + 1;
            h += `<p>${d.nav ? `Loaded ${s.load(one)} / ${d.cap} (a vehicle takes 3)` : `Carrying ${one.cargo.length} / ${d.cap} infantry`}</p><p class="queue">${Object.entries(c).map(([t, k]) => `<span><img src="${R.icon(p.faction, t, p.color)}" alt="">${esc(p.defs.units[t].name)} ×${k}</span>`).join('')}</p>`;
            h += `<p class="dim">${d.nav ? (one.cargo.length ? 'Right-click land to put everyone ashore there.' : 'Select troops, vehicles or Workers and right-click this boat to board.') : one.cargo.length ? 'U, then click: parachute the troops there.' : 'Select infantry and right-click this aircraft to board.'}</p>`;
          }
          if (one.type === 'worker' && !foe) {
            const job = s.byId.get(one.order.b);
            h += `<p class="dim">${one.order.type === 'gather' ? 'Mining ore' : one.order.type === 'pump' ? 'Pumping oil' : one.order.type === 'build' && job ? (job.built ? 'Repairing ' : 'Building ') + esc(job.def.name) : 'Idle — right-click ore to mine, a derrick to pump oil, or a damaged building to repair'}</p>`;
          }
        } else if (!one.built) h += `<p>Under construction — ${Math.floor(one.progress * 100)}%</p>` + (!foe && one.work < s.tick - 20 ? '<p class="dim">Waiting for a Worker. Right-click here with a Worker selected.</p>' : '');
        else if (!foe) {
          if (one.hp < one.maxHp) h += '<p class="dim">Damaged — right-click here with Workers to repair.</p>';
          if (d.supply) h += `<p>Provides ${d.supply} food</p>`;
          if (d.splash && d.minRange) h += `<p>Damage ${d.dmg} in a ${d.splash}-tile blast · Range ${d.minRange}–${d.range} · cannot hit aircraft</p>`;
          else if (d.dmg) h += `<p>Damage ${d.dmg} · Range ${d.range}</p>`;
          if (one.garrison) {
            const c = {}; for (const v of one.garrison) c[v.type] = (c[v.type] || 0) + 1;
            h += `<p>Manned by ${one.garrison.length} / ${d.garrison}</p>` + (one.garrison.length ? `<p class="queue">${Object.entries(c).map(([t, k]) => `<span><img src="${R.icon(p.faction, t, p.color)}" alt="">${esc(p.defs.units[t].name)} ×${k}</span>`).join('')}</p>` : '<p class="dim">Select infantry and right-click this turret to man it: each one adds its own fire.</p>');
          }
          if (d.oilRate) {
            const n = one.crew.length;
            h += `<p>Crew ${n} / ${d.crew} · pumping ${+(d.oilRate * n).toFixed(2)} oil / sec</p>`;
            h += `<p class="dim">${n ? `Each ${esc(p.defs.units.worker.name)} adds ${+d.oilRate.toFixed(2)} oil / sec.` : 'No crew, no oil.'}${n < d.crew ? ' Right-click here with Workers to add crew.' : ''}</p>`;
          }
          if (one.type === 'techlab') {
            const done = R.RESEARCH_ORDER.filter(k => p.research[k]).map(k => k === 'doctrine' ? p.doctrine.name : R.RESEARCH[k].name + ' ' + ['', 'I', 'II'][p.research[k]]);
            if (one.res) h += `<p>Researching ${esc(one.res.key === 'doctrine' ? p.doctrine.name : R.RESEARCH[one.res.key].name)}</p><div class="hp prog"><div style="width:${100 * (1 - one.res.left / one.res.total)}%"></div></div>`;
            h += `<p class="dim">${done.length ? 'Researched: ' + esc(done.join(', ')) : 'Pick an upgrade on the right to research it.'}</p>`;
            if (R.ECON_RESEARCH.some(k => p.research[k])) h += `<p class="dim">${esc(p.defs.units.worker.name)}s now cost $${p.defs.units.worker.cash} and carry ${p.defs.units.worker.carry} ore a trip.</p>`;
          }
          if (d.charge) {
            const f = one.charge / (d.charge * TPS);
            h += `<p>${esc(p.strike.name)} — ${f >= 1 ? 'ready to launch (L)' : 'charging'}</p><div class="hp prog"><div style="width:${100 * f}%"></div></div>`;
          }
          if (one.queue.length) {
            const q = one.queue[0];
            h += `<p>Training ${esc(p.defs.units[q.type].name)}</p><div class="hp prog"><div style="width:${100 * (1 - q.left / q.total)}%"></div></div>`;
            h += `<p class="queue">${one.queue.map(x => `<span><img src="${R.icon(p.faction, x.type, p.color)}" alt="">${esc(p.defs.units[x.type].name)}</span>`).join('')}</p>`;
          }
        }
      }
    } else if (us.length) {
      const c = {};
      for (const u of us) c[u.type] = (c[u.type] || 0) + 1;
      h = `<h3>${us.length} units selected</h3><p class="queue">${Object.entries(c).map(([t, k]) => `<span><img src="${R.icon(p.faction, t, p.color)}" alt="">${esc(p.defs.units[t].name)} ×${k}</span>`).join('')}</p><p class="dim">Right-click: move / attack · A: attack-move · Shift: queue orders · Ctrl+1-9: save group</p>`;
    } else {
      if (game.watching()) h = `<img class="big" src="${R.emblemIcon(p.faction)}" alt=""><h3 style="color:${p.color}">${esc(game.pname(game.me))}</h3><p class="dim">${game.replay ? 'Replay. Click a unit or building to inspect it.' : 'You have been eliminated. You can keep watching your allies fight.'}</p>`;
      else h = `<img class="big" src="${R.emblemIcon(p.faction)}" alt=""><h3 style="color:${p.color}">${esc(p.name)}</h3><p class="dim">Drag to select units. Right-click to move, attack or mine.<br>${p.ban && Object.keys(p.defs.buildings).every(t => p.ban.includes(t)) ? 'No base this time: keep your squad alive.<br>' : 'Pick a structure on the right, then click the map to build it.<br>H: go to base · '}Space: jump to last alert · P: pause</p>`;
    }
    if (info._h !== h) { info.innerHTML = h; info._h = h; }
  }

  function events() {
    const s = game.sim;
    for (const ev of s.events) {
      if (R.Coach) R.Coach.event(game, ev);
      if (ev.type === 'msg') {
        if (ev.player === game.me) {
          game.say(ev.text, true);
          const short = /oil/.test(ev.text) ? 'dry' : /cash/.test(ev.text) ? 'broke' : /food/.test(ev.text) ? 'hungry' : null;
          if (short && !game.quip(short, 25) && short !== 'hungry') Snd.say('Insufficient funds.', 'eva');
        }
      }
      else if (ev.type === 'placed') { if (ev.owner === game.me) Snd.play('place'); }
      else if (ev.type === 'post') {
        const mine = s.teamOf[ev.owner] === s.teamOf[game.me], you = ev.owner === game.me;
        const who = you ? 'You' : game.pname(ev.owner);
        game.say(`${who} ${ev.lost ? 'lost' : 'captured'} an outpost`, ev.lost ? mine : !mine);
        if (you) { Snd.play(ev.lost ? 'alert' : 'done'); game.banner(ev.lost ? 'Outpost lost' : 'Outpost captured', ev.lost ? 'Retake it to get the income back' : `+$${R.POST.cash} / sec`, ev.lost ? '#ff7b72' : '#6dff8a'); }
        if (ev.lost && you) game.alert = { x: ev.x, y: ev.y, t: 4 };
      }
      else if (ev.type === 'built') {
        if (ev.owner === game.me) { game.say(ev.name + ' complete'); Snd.play('done'); Snd.say('Construction complete.', 'eva'); }
        else if (ev.btype === 'silo') { const foe = s.hostile(game.me, ev.owner); game.say(`${game.pname(ev.owner)} has built a superweapon`, foe); if (foe) { Snd.play('alert'); Snd.say('Warning. Enemy superweapon detected.', 'eva'); } }
      }
      else if (ev.type === 'mapevent') {
        const text = ev.kind === 'storm' ? ev.name : ev.kind === 'ore' ? 'Rich ore vein found' : 'Supply crate landing';
        game.banner(text, ev.kind === 'storm' ? `Everyone sees less for ${R.EVENTS.storm} seconds` : ev.kind === 'ore' ? '$4000 in the middle of the map. Who gets there first?' : 'Middle of the map. First unit to touch it keeps it', '#7fd0ff');
        Snd.play('ping');
        if (ev.x !== undefined) { game.rend.beacon(ev.x, ev.y, '#ffd84a'); game.alert = { x: ev.x, y: ev.y, t: 6 }; }
      }
      else if (ev.type === 'crate') {
        const mine = ev.owner === game.me;
        if (mine) { game.banner('Crate opened', ev.text, '#ffd84a'); Snd.play('promo'); }
        else game.say(`${game.pname(ev.owner)} took a supply crate`, s.hostile(game.me, ev.owner));
      }
      else if (ev.type === 'power') {
        if (ev.owner === game.me) { game.say(ev.name + (ev.key === 'supply' ? ' on the way: move a unit onto the crate' : ev.key === 'paras' ? ' away' : ' done')); Snd.play('done'); }
        else if (ev.key === 'paras' && s.hostile(game.me, ev.owner)) game.say('Enemy paratroopers reported!', true);
        game.rend.onEvent(ev);
      }
      else if (ev.type === 'jump') { /* drawn from unit state */ }
      else if (ev.type === 'trained') { if (ev.owner === game.me) { Snd.play('unit'); Snd.say('Unit ready.', 'eva'); } }
      else if (ev.type === 'researched') { if (ev.owner === game.me) { game.say((ev.key === 'doctrine' ? s.players[game.me].doctrine.name : R.RESEARCH[ev.key].name + ' ' + ['', 'I', 'II'][ev.level]) + ' researched'); Snd.play('done'); Snd.say('Research complete.', 'eva'); } }
      else if (ev.type === 'charged') { if (ev.owner === game.me) { game.say(ev.name + ' is ready to launch'); game.banner(ev.name + ' ready', 'Select it and press L, then click the target'); Snd.play('done'); Snd.say('Superweapon ready.', 'eva'); } }
      else if (ev.type === 'strike') {
        const foe = s.hostile(game.me, ev.owner);
        game.say(`${ev.name} launched by ${game.pname(ev.owner)}!` + (foe ? ' (Space to jump there)' : ''), foe);
        Snd.play('siren'); Snd.say(foe ? 'Warning. Superweapon launch detected.' : 'Superweapon launched.', 'eva');
        if (ev.owner === game.me) game.quip('launch', 5); else if (foe) game.quip('incoming', 5);
        if (foe) { game.alert = { x: ev.x, y: ev.y, t: 6 }; R.Music.add(0.9); }
        game.rend.onEvent(ev);
      }
      else if (ev.type === 'out') {
        if (s.winner < 0 && s.players.length > 2) {
          const bad = ev.player === game.me || !s.hostile(game.me, ev.player);
          game.say(`${game.pname(ev.player)} has been eliminated`, bad);
          game.banner(ev.player === game.me ? 'You have been eliminated' : game.pname(ev.player) + ' eliminated', '', bad ? '#ff7b72' : s.players[ev.player].color);
        }
      }
      else {
        if (ev.type === 'promote' && ev.owner === game.me) game.quip('promote', 8);
        game.rend.onEvent(ev);
      }
    }
    s.events.length = 0;
    idleCheck();
    // nightfall and dawn change how far everyone sees, so say so
    const night = R.daylight(s.tick).night, dark = night > 0.5;
    if (game.dark === undefined) game.dark = dark;
    else if (dark !== game.dark) {
      game.dark = dark;
      if (dark) { game.say('Night has fallen: units see less far, and firing reveals your position'); Snd.say('Night has fallen.', 'eva'); }
      else { game.say('Dawn: full sight restored'); Snd.say('Dawn.', 'eva'); }
    }
    const la = s.players[game.me].lastAttack;
    if (la && la.tick === s.tick) {
      if (s.tick - game.lastAlertTick > 240 && !game.rend.onScreen(la.x, la.y, 0)) {
        game.say('We are under attack! (Space to jump there)', true); Snd.play('alert'); Snd.say('Our forces are under attack.', 'eva'); R.Music.add(0.35);
        game.lastAlertTick = s.tick;
      }
      game.alert = { x: la.x, y: la.y, t: 4 };
    }
  }

  function checkEnd() {
    const s = game.sim;
    const rp = game.replay;
    if ((s.winner >= 0 || (rp && s.tick >= rp.end)) && !game.over) { game.over = true; game.mode = null; game.chatClose(); if (game.onEnd) game.onEnd(s.winner === s.players[game.me].team); }
  }
  // Browsers stop animation frames for hidden tabs. A multiplayer match must not stall
  // when a player switches tabs, so keep the simulation in step from a timer instead.
  setInterval(() => {
    if (!document.hidden || !game.running || !game.net || game.over) return;
    for (let i = 0; i < 5; i++) game.net.advance(game.sim, 1, events);
    checkEnd();
  }, 250);

  function frame(ts) {
    if (!game.running) return;
    requestAnimationFrame(frame);
    const dt = Math.max(0, Math.min(0.1, (ts - game.last) / 1000)); game.last = ts;
    const s = game.sim, r = game.rend;
    const halted = !game.net && (game.paused || game.menu);
    R.Music.setPaused(halted);
    if (!game.over && !halted) {
      if (game.net) {                      // multiplayer: ticks are released by the server's turn clock
        game.net.advance(s, dt, events);
        game.acc = Math.min(1 / TPS, game.net.acc);
      } else {
        const rp = game.replay, sp = rp ? rp.speed : game.speed, max = Math.ceil(5 * sp);
        game.acc += dt * sp;
        let n = 0;
        while (game.acc >= 1 / TPS && n < max && s.winner < 0 && !(rp && s.tick >= rp.end)) {
          localTick(); events();
          game.acc -= 1 / TPS; n++;
        }
        if (n === max) game.acc = 0;
      }
      checkEnd();
    }
    if (!game.over && !game.menu) {        // the camera still moves during a tactical pause
      // camera scroll: arrow keys + screen edges
      const k = game.keys, m = game.mouse, sp = 900 * dt, edge = m.inside && !m.down && !game.mmDrag;
      if (k.ArrowLeft || (edge && m.x <= 3)) r.cam.x -= sp;
      if (k.ArrowRight || (edge && m.x >= r.vw - 4)) r.cam.x += sp;
      if (k.ArrowUp || (edge && m.y <= 3)) r.cam.y -= sp;
      if (k.ArrowDown || (edge && m.y >= r.vh - 4)) r.cam.y += sp;
      r.clampCam();
    }
    game.sel = game.sel.filter(id => s.byId.has(id));
    if (game.alert) game.alert.t -= dt;
    if (game.msgT > 0 && (game.msgT -= dt) <= 0) $('msg').classList.remove('show');
    cv.style.cursor = game.mode ? 'crosshair' : 'default';
    let aim = null;
    if (game.mode === 'strike') {
      const w = game.world(), k = s.players[game.me].strike, b = game.single();
      aim = { x: w.x, y: w.y, r: R.strikeReach(k) };
      if (k.line && b) {   // a bombing run: a strip along the line from the launching building
        const dl = Math.hypot(w.x - b.x, w.y - b.y) || 1;
        aim = { x: w.x, y: w.y, r: k.radius, len: k.line, dx: (w.x - b.x) / dl, dy: (w.y - b.y) / dl };
      }
    }
    let power = null;
    if (game.mode && game.mode.power) { const w = game.world(), d = R.POWERS[game.mode.power]; power = { x: w.x, y: w.y, r: d.r, ok: !s.canPower(game.me, game.mode.power, w.x, w.y) }; }
    r.draw(halted || game.over ? 1 : Math.min(1, game.acc * TPS), { sel: new Set(game.sel), box: game.box, ghost: game.ghost(), alert: game.alert, aim, power, line: game.wallLine() }, dt);
    if (++game.hudTick % 6 === 0) { hud(); if (R.Coach) R.Coach.tick(game); }
  }
})();
