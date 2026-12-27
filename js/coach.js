// Help for newer players, and things to play for: the Boot Camp training mission, tips when you get stuck,
// challenges, and medals. Everything here watches the match from outside and never changes the sim, except
// a scenario's setup, which runs once at the start of a match (and again when its replay is played back).
(function () {
  'use strict';
  const R = window.RTS, TPS = R.TPS;
  const $ = id => document.getElementById(id);
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } }
  };
  const clock = secs => { secs = Math.max(0, Math.ceil(secs)); return Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0'); };
  const mine = (sim, me, type) => sim.ents.filter(e => e.owner === me && e.type === type && !e.dead);
  const foeOf = (sim, me) => sim.players.find(p => sim.hostile(me, p.id));

  // ---------- scenarios: changes to the starting position ----------
  // A building placed for free, on a legal site near (cx, cy), using the same search the computer player builds with.
  function place(sim, pid, type, cx, cy, r) {
    const finder = { sim, pid, clear: R.AI.prototype.clear };
    const s = R.AI.prototype.spot.call(finder, type, cx, cy, r || 12);
    return s ? sim.addBuilding(type, pid, s.tx, s.ty, true) : null;
  }
  // a point d tiles from my HQ toward the enemy's, plus the direction
  function toward(sim, me, d) {
    const a = sim.players[me].home, f = foeOf(sim, me).home;
    const dx = f.x - a.x, dy = f.y - a.y, l = Math.hypot(dx, dy) || 1;
    return { x: a.x + dx / l * d, y: a.y + dy / l * d, dx: dx / l, dy: dy / l };
  }
  R.SCENARIOS = Object.assign(R.SCENARIOS || {}, {
    bootcamp: { setup(sim, me) { sim.players[me].cash += 400; sim.powers = false; } },
    hold: {
      setup(sim, me) {
        const p = sim.players[me], h = p.home, t = toward(sim, me, 6), side = [-t.dy, t.dx];
        place(sim, me, 'barracks', h.x - t.dx * 3, h.y - t.dy * 3);
        place(sim, me, 'factory', h.x - t.dx * 4 + side[0] * 4, h.y - t.dy * 4 + side[1] * 4);
        for (const k of [-3, 0, 3]) place(sim, me, 'turret', t.x + side[0] * k, t.y + side[1] * k, 5);
        const b = toward(sim, me, 4);
        place(sim, me, 'bunker', b.x, b.y, 5);
        p.cash += 1000;
      }
    },
    super: {
      setup(sim, me) {
        const p = sim.players[me], h = p.home, t = toward(sim, me, 1);
        place(sim, me, 'barracks', h.x + t.dx * 4, h.y + t.dy * 4);
        place(sim, me, 'factory', h.x - t.dy * 5, h.y + t.dx * 5);
        place(sim, me, 'techlab', h.x + t.dy * 5, h.y - t.dx * 5);
        const silo = place(sim, me, 'silo', h.x - t.dx * 5, h.y - t.dy * 5, 14);
        if (silo) silo.charge = Math.round(silo.def.charge * TPS / 2);
        p.cash += 1500; p.oil += 600;
      }
    }
  });

  // ---------- challenges ----------
  // opp: the computer's difficulty, style and ceasefire (seconds). limit: seconds allowed. survive: reaching the limit wins.
  // goal(sim, me, st): true once done. show(sim, me, st): the progress line.
  R.CHALLENGES = [
    { id: 'hold', name: 'Hold the Line', desc: 'A Hard Rusher is coming for you, early and often. Your base starts fortified. Survive for 8 minutes.',
      opp: { ai: 'hard', style: 'rusher' }, limit: 480, survive: true, scenario: 'hold',
      show: () => 'Keep at least one building standing' },
    { id: 'blitz', name: 'Blitz', desc: 'Destroy every building of an Easy computer in under 12 minutes. No time to turtle.',
      opp: { ai: 'easy' }, limit: 720,
      show: (sim, me) => { const f = foeOf(sim, me); return `Enemy buildings left: ${sim.ents.filter(e => e.kind === 'building' && e.owner === f.id && !e.dead).length}`; } },
    { id: 'boots', name: 'Boots on the Ground', desc: 'Beat an Easy computer with infantry and defenses only: no War Factory, no Airfield.',
      opp: { ai: 'easy' }, ban: ['factory', 'airfield'],
      show: () => 'Win the battle without vehicles or aircraft' },
    { id: 'oil', name: 'Oil Baron', desc: 'Pump 2,500 oil within 12 minutes. A Normal Turtle holds off for the first 8. Derrick crews and Petroleum Engineers are your friends.',
      opp: { ai: 'normal', style: 'turtle', peace: 480 }, limit: 720,
      goal: (sim, me) => sim.players[me].stats.oil >= 2500,
      show: (sim, me) => `Oil pumped: ${Math.floor(sim.players[me].stats.oil)} / 2500` },
    { id: 'hill', name: 'King of the Hill', desc: 'Hold every outpost on the map at the same time for 60 seconds, against a Normal Raider who wants them too.',
      opp: { ai: 'normal', style: 'raider' },
      goal: (sim, me, st) => st.hold >= 60 * TPS,
      show: (sim, me, st) => `Outposts held: ${sim.posts.filter(po => po.holder >= 0 && sim.teamOf[po.holder] === sim.teamOf[me]).length} / ${sim.posts.length} · all held for ${Math.floor(st.hold / TPS)} / 60 s` },
    { id: 'super', name: 'Superpower', desc: 'You start with a half-charged superweapon and money in the bank. Destroy 6 enemy buildings with superweapon strikes. Build more superweapons if you like.',
      opp: { ai: 'normal', style: 'turtle' }, scenario: 'super',
      goal: (sim, me) => sim.players[me].stats.strikeBld >= 6,
      show: (sim, me) => `Buildings destroyed by superweapons: ${sim.players[me].stats.strikeBld} / 6` }
  ];
  R.challengeById = id => R.CHALLENGES.find(c => c.id === id);

  // ---------- medals ----------
  R.MEDALS = [
    { id: 'first', name: 'First Victory', desc: 'Win any battle' },
    { id: 'graduate', name: 'Graduate', desc: 'Finish Boot Camp' },
    ...R.FACTION_ORDER.map(f => ({ id: 'f_' + f, name: R.FACTIONS[f].short + ' Commander', desc: `Win a battle as ${R.FACTIONS[f].name}` })),
    { id: 'normal', name: 'Regular', desc: 'Beat a Normal computer' },
    { id: 'hard', name: 'Hard Target', desc: 'Beat a Hard computer' },
    { id: 'grade_s', name: 'Perfectionist', desc: 'Earn an S grade' },
    { id: 'flawless', name: 'Untouchable', desc: 'Win without losing a single building' },
    { id: 'quick', name: 'Lightning War', desc: 'Win in under 10 minutes' },
    { id: 'team', name: 'Brothers in Arms', desc: 'Win a 2 v 2 alongside a computer ally' },
    { id: 'ffa', name: 'Last One Standing', desc: 'Win a 4-way free-for-all' },
    { id: 'nuke', name: 'Shock and Awe', desc: 'Destroy 5 buildings with superweapons in one battle' },
    { id: 'story1', name: 'Breakfast of Champions', desc: 'Finish the first campaign mission' },
    { id: 'story6', name: 'Brunch Is Served', desc: 'Finish the campaign' },
    { id: 'wave10', name: 'Still Standing', desc: 'Beat 10 waves in Survival' },
    { id: 'wave20', name: 'Unreasonably Stubborn', desc: 'Beat 20 waves in Survival' },
    ...R.CHALLENGES.map(c => ({ id: 'ch_' + c.id, name: c.name, desc: `Complete the ${c.name} challenge`, challenge: true }))
  ];
  R.Medals = {
    earned() { try { const a = JSON.parse(store.get('rts-medals') || '[]'); return new Set(Array.isArray(a) ? a : []); } catch (e) { return new Set(); } },
    award(id) { const s = this.earned(); if (s.has(id)) return false; s.add(id); store.set('rts-medals', JSON.stringify([...s])); return true; },
    // which medals this result earns; returns the ones that are new
    afterMatch(r) {
      if (r.replay) return [];
      const give = ids => ids.filter(id => this.award(id)).map(id => R.MEDALS.find(m => m.id === id)).filter(Boolean);
      if (r.scenario === 'survival') return give((r.waves >= 10 ? ['wave10'] : []).concat(r.waves >= 20 ? ['wave20'] : []));
      if (R.missionById && R.missionById(r.scenario)) return r.won ? give(r.scenario === 'm1' ? ['story1'] : r.scenario === 'm6' ? ['story6'] : []) : [];
      if (!r.won) return [];
      const sim = r.sim, me = sim.players[r.me], s = me.stats, ids = ['first', 'f_' + me.faction];
      if (r.scenario === 'bootcamp') ids.push('graduate');
      if (r.challenge) ids.push('ch_' + r.challenge);
      if (!r.challenge && !r.scenario && r.kind === 'sp') {
        if (r.difficulty === 'normal' || r.difficulty === 'hard') ids.push('normal');
        if (r.difficulty === 'hard') ids.push('hard');
        if (r.match === 'ally') ids.push('team');
        if (r.match === 'ffa') ids.push('ffa');
        if (r.grade && r.grade.letter === 'S') ids.push('grade_s');
      }
      if (sim.winner >= 0) {
        if (!s.bldLost) ids.push('flawless');
        if (sim.tick < 600 * TPS) ids.push('quick');
      }
      if (s.strikeBld >= 5) ids.push('nuke');
      return give(ids);
    }
  };

  // ---------- Boot Camp ----------
  // Each step: what to do, when it is done, and what the arrow points at.
  const STEPS = [
    { text: (p) => `Welcome to Boot Camp, Commander. This is your ${p.defs.buildings.hq.name}. <b>Click it to select it</b> (or press <kbd>H</kbd>).`,
      done: (g) => { const o = g.single(); return o && o.owner === g.me && o.type === 'hq'; },
      focus: (g) => mine(g.sim, g.me, 'hq')[0] },
    { text: (p) => `Workers mine ore, and ore is cash. With the ${p.defs.buildings.hq.name} selected, <b>press <kbd>W</kbd></b> (or click the ${p.defs.units.worker.name} button at the bottom right) to train one.`,
      init: (g, st) => { st.n = mine(g.sim, g.me, 'worker').length; },
      done: (g, st) => mine(g.sim, g.me, 'worker').length > st.n || mine(g.sim, g.me, 'hq').some(h => h.queue.length),
      focus: (g) => mine(g.sim, g.me, 'hq')[0] },
    { text: (p) => `Every unit eats food. <b>Build a ${p.defs.buildings.farm.name}</b>: click one of your ${p.defs.units.worker.name}s, press <kbd>F</kbd>, then click open ground near your base. Tip: <kbd>P</kbd> pauses the game whenever you need to think.`,
      done: (g) => mine(g.sim, g.me, 'farm').length > 0 },
    { text: (p) => `Now <b>build a ${p.defs.buildings.barracks.name}</b> the same way: select a ${p.defs.units.worker.name}, press <kbd>B</kbd> and click. It trains infantry.`,
      done: (g) => mine(g.sim, g.me, 'barracks').length > 0 },
    { text: (p) => `Tanks and upgrades need oil. Select a ${p.defs.units.worker.name}, press <kbd>D</kbd> and <b>build an ${p.defs.buildings.derrick.name} on the dark oil seep</b> the arrow points at.`,
      done: (g) => mine(g.sim, g.me, 'derrick').length > 0,
      focus: (g) => { const h = g.sim.players[g.me].home; let best = null, bd = 1e9; for (const e of g.sim.ents) if (e.kind === 'seep' && !e.covered) { const d = Math.hypot(e.x - h.x, e.y - h.y); if (d < bd) { bd = d; best = e; } } return best; } },
    { text: (p) => `A derrick only pumps with a crew. When it is finished, <b>select the derrick and press <kbd>W</kbd></b> to send a ${p.defs.units.worker.name} to work it. Up to 3 can crew one.`,
      done: (g) => mine(g.sim, g.me, 'derrick').some(d => d.crew && d.crew.length),
      focus: (g) => mine(g.sim, g.me, 'derrick')[0] },
    { text: (p) => `Time for an army. <b>Train 5 infantry</b>: select the ${p.defs.buildings.barracks.name} and press <kbd>${p.defs.units.rifle.key.toUpperCase()}</kbd>. Hold <kbd>Shift</kbd> to queue 5 at once. Build another ${p.defs.buildings.farm.name} if you run out of food.`,
      done: (g) => g.sim.ents.filter(u => u.kind === 'unit' && u.owner === g.me && !u.dead && u.def.dmg).length >= 5,
      focus: (g) => mine(g.sim, g.me, 'barracks')[0] },
    { text: () => `Outposts pay $${R.POST.cash} every second to whoever holds one. <b>Drag a box around your troops</b>, then <b>right-click inside the outpost's circle</b>. Stay there until the flag is yours.`,
      done: (g) => g.sim.posts.some(po => po.holder === g.me),
      focus: (g) => { const h = g.sim.players[g.me].home; return g.sim.posts.slice().sort((a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y))[0]; } },
    { text: () => `Last lesson: <b>destroy the enemy base</b>. Select your army, press <kbd>A</kbd> (attack-move), then click near the arrow. Keep training troops behind them. You can speed the game up with <kbd>+</kbd> and <kbd>-</kbd>.`,
      done: () => false,
      focus: (g) => { const f = foeOf(g.sim, g.me); return g.sim.ents.find(e => e.owner === f.id && e.type === 'hq' && !e.dead) || g.sim.ents.find(e => e.owner === f.id && e.kind === 'building' && !e.dead); } }
  ];

  // ---------- tips ----------
  // Each test sees a snapshot of your side and returns the tip text, or nothing. Every tip waits a while before it can repeat.
  const TIPS = [
    { id: 'food', test: c => c.p.cap - c.p.used <= 1 && c.p.cap < R.MAX_FOOD && !c.pending.farm && c.t > 30 &&
        `Out of food: you can't train more units. Build a ${c.B.farm.name} (select a ${c.U.worker.name}, press F).` },
    { id: 'crew', test: c => { const d = c.blds.find(b => b.type === 'derrick' && b.built && !b.crew.length && c.sim.tick - b.bornAt > 10 * TPS); return d && `Your ${c.B.derrick.name} has no crew, so it pumps no oil. Select it and press W.`; } },
    { id: 'workers', test: c => c.t > 60 && c.workers < 8 && c.hq && !c.hq.queue.length && c.p.cash >= c.U.worker.cash && c.p.cap > c.p.used &&
        `More ${c.U.worker.name}s mean more income. Select your ${c.B.hq.name} and press W.` },
    { id: 'barracks', test: c => c.t > 120 && !c.has.barracks && `Build a ${c.B.barracks.name} (B) so you can start training troops.` },
    { id: 'oil', test: c => c.t > 180 && !c.has.derrick && `Build an ${c.B.derrick.name} on an oil seep (D). Vehicles and upgrades need oil.` },
    { id: 'cash', test: c => c.rich >= 3 && `You have $${Math.floor(c.p.cash)} sitting in the bank. Spend it: more units, more production, or upgrades.` },
    { id: 'lab', test: c => { const l = c.blds.find(b => b.type === 'techlab' && b.built && !b.res); return l && c.p.cash > 700 && c.p.oil > 200 && `Your ${c.B.techlab.name} is idle. Select it to research upgrades.`; } },
    { id: 'post', test: c => c.t > 240 && c.sim.posts.length && !c.sim.posts.some(po => po.holder >= 0 && c.sim.teamOf[po.holder] === c.sim.teamOf[c.me]) &&
        `Outposts pay $${R.POST.cash} a second. Send a few troops to stand in one's circle to claim it.` },
    { id: 'power', test: c => c.sim.powers && c.p.cp >= 3 && `You have ${Math.floor(c.p.cp)} command points. Spend them on the right: a Supply Drop is $${R.POWERS.supply.cash}, or call in Paratroopers for ${R.POWERS.paras.cost}.` },
    { id: 'yard', test: c => c.sim.naval && c.t > 150 && c.has.barracks && !c.has.shipyard && !c.pending.shipyard && `Build a ${c.B.shipyard.name} on the shore (Y). You need ships to reach the enemy.` },
    { id: 'silo', test: c => { const s = c.blds.find(b => b.type === 'silo' && b.built && b.charge >= b.def.charge * TPS + 20 * TPS); return s && `Your ${c.p.strike.name} is ready. Select the ${c.B.silo.name}, press L and click a target.`; } }
  ];

  const C = R.Coach = {
    hintsOn: store.get('rts-hints') !== '0',
    setHints(on) { this.hintsOn = on; store.set('rts-hints', on ? '1' : '0'); if (!on) this.hideHint(); },
    start(g) {
      const o = g.opts;
      this.ch = !g.replay && o.challenge ? R.challengeById(o.challenge) : null;
      this.tut = !g.replay && o.scenario === 'bootcamp';
      this.step = 0; this.st = {}; this.lastTick = 0; this.hold = 0;
      this.tipAt = {}; this.tipN = {}; this.lastTip = -1e9; this.rich = 0; this.warnAt = -1e9;
      this.peaceEnd = 0;
      for (const b of g.bots) if (Number.isFinite(b.peace) && b.peace > 0 && g.sim.hostile(g.me, b.pid)) this.peaceEnd = Math.max(this.peaceEnd, b.peace);
      this.hideHint(); R.Story.hush(); this.script = g.sim.script;
      if (g.rend) g.rend.guide = null;
      $('obj').classList.toggle('hidden', !(this.tut || this.ch || this.peaceEnd || this.script));
      if (this.tut) this.enter(g, 0);
      this.panel(g);
    },
    enter(g, i) {
      this.step = i; this.st = {};
      const s = STEPS[i];
      if (s && s.init) s.init(g, this.st);
      const f = s && s.focus && s.focus(g);
      if (f) g.rend.beacon(f.x, f.y, '#ffd84a');
    },
    skip(g) { if (this.tut && this.step < STEPS.length - 1) { this.enter(g, this.step + 1); this.panel(g); } },
    tick(g) {
      const sim = g.sim;
      if (!g.running || g.over) return;
      if (this.tut) {
        const s = STEPS[this.step];
        if (s.done(g, this.st)) {
          R.Snd.play('done');
          g.say('Well done!');
          this.enter(g, this.step + 1);
        }
        const f = STEPS[this.step].focus && STEPS[this.step].focus(g);
        g.rend.guide = f ? { x: f.x, y: f.y, label: '' } : null;
      }
      if (this.script) {
        g.rend.guide = this.script.guide;
        if (sim.outcome && !g.replay) return g.finish(sim.outcome.won, sim.outcome.text);
      }
      const dt = sim.tick - this.lastTick;
      this.lastTick = sim.tick;
      if (this.ch && dt > 0) {
        const ch = this.ch, all = sim.posts.length && sim.posts.every(po => po.holder >= 0 && sim.teamOf[po.holder] === sim.teamOf[g.me]);
        this.hold = all ? this.hold + dt : 0;
        const st = { hold: this.hold };
        if (ch.goal && ch.goal(sim, g.me, st)) return g.finish(true, 'Challenge complete: ' + ch.name);
        if (ch.limit && sim.tick >= ch.limit * TPS) return ch.survive ? g.finish(true, 'You held the line. Challenge complete!') : g.finish(false, 'Out of time. Challenge failed.');
      }
      if (this.peaceEnd && dt > 0 && sim.tick >= this.peaceEnd && sim.tick - dt < this.peaceEnd) {
        g.banner('Ceasefire over', 'The computer may attack from now on', '#ff9a6b'); R.Snd.play('alert');
      }
      if (dt > 0 && !this.tut && !(this.script && g.opts.scenario !== 'survival') && this.hintsOn && $('radio').classList.contains('hidden') && !g.watching()) this.tips(g);
      this.panel(g);
    },
    event(g, ev) {
      if (ev.type === 'radio') R.Story.radio(ev.who, ev.text);
      else if (ev.type === 'beacon') { g.rend.beacon(ev.x, ev.y, '#ff6b62'); g.say('Enemies gathering: see the red marker on the minimap'); R.Snd.play('ping'); }
      else if (ev.type === 'wave') { g.banner(ev.text, ev.sub, ev.done ? '#6dff8a' : '#ff9a6b'); R.Snd.play(ev.done ? 'done' : 'alert'); }
      else if (ev.type === 'perk') { g.banner(ev.text, 'Reward collected'); R.Snd.play('promo'); }
    },
    panel(g) {
      const el = $('obj');
      if (el.classList.contains('hidden')) return;
      const sim = g.sim, p = sim.players[g.me];
      let h = '';
      if (this.script) {
        const s = this.script, m = R.missionById(g.opts.scenario);
        h = `<div class="ot">${m ? 'Mission · ' + esc(m.name) : 'Survival'}</div><ul>${s.goals.map(o => `<li class="${o.state}">${esc(o.text)}</li>`).join('')}</ul>`;
        if (s.timer) h += `<p class="otime">${esc(s.timer.label)}: <b>${clock(s.timer.secs)}</b></p>`;
        if (s.choice && !g.watching()) h += `<p><b>Pick a reward:</b></p>${s.choice.map(c => `<button class="perk" data-a="perk" data-i="${c.i}"><b>${esc(c.name)}</b> ${esc(c.desc)}</button>`).join('')}`;
      } else if (this.tut) {
        const s = STEPS[this.step];
        h = `<div class="ot">Boot Camp · step ${this.step + 1} of ${STEPS.length}</div><p>${s.text(p)}</p>` +
          (this.step < STEPS.length - 1 ? '<button data-a="skip">Skip this step</button>' : '');
      } else if (this.ch) {
        const ch = this.ch, st = { hold: this.hold };
        h = `<div class="ot">Challenge · ${esc(ch.name)}</div><p>${esc(ch.show(sim, g.me, st))}</p>`;
        if (ch.limit) h += `<p class="otime">${ch.survive ? 'Hold out for' : 'Time left'}: <b>${clock(ch.limit - sim.tick / TPS)}</b></p>`;
      }
      if (this.peaceEnd && sim.tick < this.peaceEnd) h += `<p class="opeace">Ceasefire: the computer won't attack for <b>${clock((this.peaceEnd - sim.tick) / TPS)}</b></p>`;
      if (!h) { el.classList.add('hidden'); return; }
      if (el._h !== h) { el.innerHTML = h; el._h = h; }
    },
    tips(g) {
      const sim = g.sim, me = g.me, p = sim.players[me];
      if (sim.tick % (2 * TPS) > 6) return;               // about every 2 seconds of game time
      const blds = [], has = {}, pending = {};
      let workers = 0, hq = null;
      for (const e of sim.ents) {
        if (e.dead || e.owner !== me) continue;
        if (e.kind === 'building') {
          blds.push(e); if (e.bornAt === undefined) e.bornAt = sim.tick;   // coach-side note, not sim state
          if (e.built) has[e.type] = 1; else pending[e.type] = 1;
          if (e.type === 'hq' && e.built && !hq) hq = e;
        } else if (e.type === 'worker') workers++;
      }
      this.rich = p.cash > 1200 ? this.rich + 1 : 0;
      // an enemy force on its way: a warning, not a tip, so it skips the queue
      const la = p.lastAttack;
      if (sim.tick - this.warnAt > 45 * TPS && !(la && sim.tick - la.tick < 200)) {
        let sup = 0, at = null;
        for (const u of sim.ents) {
          if (u.dead || u.kind !== 'unit' || !u.def.dmg || !sim.hostile(me, u.owner) || !p.visible[(u.y | 0) * sim.W + (u.x | 0)]) continue;
          if (blds.some(b => Math.hypot(b.x - u.x, b.y - u.y) < 16)) { sup += u.def.supply; at = u; }
        }
        if (sup >= 4) {
          this.warnAt = sim.tick;
          g.alert = { x: at.x, y: at.y, t: 6 };
          g.say('Enemy forces approaching your base! (Space to jump there)', true); R.Snd.play('alert');
          return;
        }
      }
      if (sim.tick - this.lastTip < 25 * TPS) return;
      const c = { sim, me, p, t: sim.tick / TPS, blds, has, pending, workers, hq, rich: this.rich, B: p.defs.buildings, U: p.defs.units };
      for (const tip of TIPS) {
        if ((this.tipN[tip.id] || 0) >= 3 || sim.tick - (this.tipAt[tip.id] || -1e9) < 90 * TPS) continue;
        const text = tip.test(c);
        if (!text) continue;
        this.tipAt[tip.id] = sim.tick; this.tipN[tip.id] = (this.tipN[tip.id] || 0) + 1; this.lastTip = sim.tick;
        this.showHint(text);
        return;
      }
    },
    showHint(text) {
      const el = $('hint');
      el.querySelector('p').textContent = text;
      el.classList.remove('hidden');
      R.Snd.play('ping');
      clearTimeout(this.hintT); this.hintT = setTimeout(() => this.hideHint(), 14000);
    },
    hideHint() { $('hint').classList.add('hidden'); }
  };

  $('obj').addEventListener('mousedown', e => { const b = e.target.closest('button'); if (b && b.dataset.a === 'perk') { e.stopPropagation(); R.game.cmd({ type: 'perk', i: +b.dataset.i }); } else if (b && b.dataset.a === 'skip') { e.stopPropagation(); C.skip(R.game); } });
  $('hint').addEventListener('mousedown', e => {
    const b = e.target.closest('button'); if (!b) return;
    e.stopPropagation();
    if (b.dataset.a === 'off') { C.setHints(false); if (R.settingsUI) R.settingsUI(); R.game.say('Tips turned off. Turn them back on in the menu (Esc).'); }
    C.hideHint();
  });
})();
