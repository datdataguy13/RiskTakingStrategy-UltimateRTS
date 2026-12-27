// The story campaign and survival mode: what happens in each battle.
// A script runs inside the simulation (sim.step calls script.tick), uses only the sim's own state and a seeded
// random stream, and never touches the page, so a replay plays the whole mission back. Portraits, briefings and
// the radio box are drawn by story.js; the objective list by coach.js.
(function (G) {
  'use strict';
  const R = G.RTS, TPS = R.TPS;
  const ALL_BUILDINGS = ['hq', 'farm', 'barracks', 'derrick', 'factory', 'techlab', 'airfield', 'turret', 'bunker', 'silo', 'wall', 'gate', 'shipyard'];
  const PINK = '#ff5fb0';     // B.A.R.I.S.T.A.'s color

  // The cast. pitch and rate shape the spoken voice.
  R.CAST = {
    hollister: { name: 'General Buck Hollister', role: 'Liberty Command. Runs on coffee.', pitch: 0.7, rate: 1.1 },
    quark: { name: 'Dr. Penny Quark', role: 'Chief Scientist. Has a gadget for that.', pitch: 1.35, rate: 1.2 },
    grumblev: { name: 'Marshal Igor Grumblev', role: 'Iron Bear Federation. Owns an actual bear.', pitch: 0.45, rate: 0.95 },
    vox: { name: 'Director Ruza Vox', role: 'Vanguard Ministry of Motion Pictures.', pitch: 1.15, rate: 1.0 },
    barista: { name: 'B.A.R.I.S.T.A.', role: 'Battlefield Assistant for Rations, Intelligence, Strategy, Tactics and Americanos.', pitch: 1.6, rate: 1.0 }
  };

  // ---------- the script engine ----------
  class Script {
    constructor(sim, me, level, def) {
      this.sim = sim; this.me = me; this.level = level === 'story' ? 'story' : 'normal'; this.def = def;
      this.k = this.level === 'story' ? 0.6 : 1;                 // enemy numbers
      this.rnd = R.rng32(sim.seed ^ 0x51f15e);
      this.flags = {}; this.st = {}; this.queue = []; this.freeAt = 0; this.ending = null;
      this.goals = []; this.guide = null; this.timer = null; this.choice = null;
      sim.script = this; sim.wild = null;                        // no random events
      if (def.id !== 'survival') sim.powers = false;             // the missions are balanced without commander powers
      if (sim.players.length === 2) for (const p of sim.players) p.keep = true;   // the script decides who has lost
    }
    get secs() { return this.sim.tick / TPS; }
    n(x) { return Math.max(1, Math.round(x * this.k)); }
    once(key) { if (this.flags[key]) return false; this.flags[key] = 1; return true; }
    // radio lines wait their turn so nobody talks over anybody
    say(who, text) {
      const at = Math.max(this.sim.tick, this.freeAt);
      this.queue.push({ at, who, text, said: this.sim.tick }); this.freeAt = at + Math.round((2 + text.length * 0.055) * TPS);
    }
    goal(id, text) { const g = this.goals.find(x => x.id === id); if (g) g.text = text; else this.goals.push({ id, text, state: 'open' }); }
    finish(id, state) { const g = this.goals.find(x => x.id === id); if (g) g.state = state || 'done'; }
    // the battle is decided: play the closing line at once (dropping any still waiting), then stop
    end(won, text) {
      if (this.ending) return;
      const now = this.sim.tick;
      this.queue = this.queue.filter(l => l.said === now).slice(-1); for (const l of this.queue) l.at = now;
      this.timer = null; this.guide = null; this.ending = { won, text, at: now + 5 * TPS };
    }
    win(text) { for (const g of this.goals) if (g.state === 'open') g.state = 'done'; this.end(true, text); }
    lose(text) { this.end(false, text); }
    tick(sim) {
      while (this.queue.length && this.queue[0].at <= sim.tick) { const l = this.queue.shift(); sim.events.push({ type: 'radio', who: l.who, text: l.text }); }
      if (this.ending) { if (sim.tick >= this.ending.at) sim.outcome = { won: this.ending.won, text: this.ending.text }; return; }
      if (sim.tick % 5 === 0) this.def.tick(this, sim);
      if (sim.tick % (3 * TPS) === 0) this.hunt();
    }
    command(sim, c) { if (this.def.command) this.def.command(this, sim, c); }

    // ----- building blocks -----
    units(owner, f) { return this.sim.ents.filter(e => e.kind === 'unit' && e.owner === owner && !e.dead && (!f || f(e))); }
    army(owner) { return this.units(owner, u => u.def.dmg); }
    blds(owner, type) { return this.sim.ents.filter(e => e.kind === 'building' && e.owner === owner && !e.dead && (!type || e.type === type)); }
    near(x, y, r, owner, f) { return this.units(owner, u => Math.hypot(u.x - x, u.y - y) <= r && (!f || f(u))); }
    alive(e) { return !!e && !e.dead; }
    remove(e) { e.dead = true; this.sim.byId.delete(e.id); this.sim.anyDead = true; this.sim.dirty = true; if (e.kind === 'building') this.sim.setBlock(e.tx, e.ty, e.w, e.h, 0); }
    // one of a kind: its own name and stats. hp and dmg multiply the normal ones.
    special(e, o) {
      e.def = Object.assign({}, e.def, { name: o.name, hero: 1 });
      if (o.hp) { e.def.hp = Math.round(e.def.hp * o.hp); e.maxHp = e.def.hp; e.hp = e.maxHp; }
      if (o.dmg) e.def.dmg = Math.round(e.def.dmg * o.dmg);
      for (const k of ['r', 'speed', 'regen', 'range', 'garrison']) if (o[k] !== undefined) e.def[k] = o[k];
      return e;
    }
    // a group of units around a point, e.g. { rifle: 4, tank: 1 }
    spawn(owner, list, x, y, o) {
      const out = [], U = this.sim.players[owner].defs.units;
      let i = 0;
      for (const [type, n] of Object.entries(list)) for (let k = 0; k < n; k++) {
        if (!U[type]) continue;
        const a = i * 2.39996, d = 0.75 * Math.sqrt(i++), f = this.sim.nearestFree(x + Math.cos(a) * d, y + Math.sin(a) * d);
        const u = this.sim.addUnit(type, owner, f.x, f.y);
        if (o && o.name) this.special(u, o);
        if (o && o.drop) { u.chute = 40; this.sim.events.push({ type: 'jump', owner, x: u.x, y: u.y }); }
        out.push(u);
      }
      return out;
    }
    go(units, x, y, type) { if (units.length) this.sim.orderMove(units, x, y, type || 'amove'); }
    // attackers: from now on these units look for something of the player's side to attack
    attack(units) { for (const u of units) u.hunter = 1; this.hunt(); return units; }
    hunt() {
      const sim = this.sim, idle = sim.ents.filter(u => u.hunter && !u.dead && u.order.type === 'idle' && !u.target);
      if (!idle.length) return;
      const own = sim.ents.filter(e => !e.dead && e.owner === this.me);
      const blds = own.filter(e => e.kind === 'building'), prey = blds.length ? blds : own;
      if (!prey.length) return;
      for (const u of idle) {
        let best = prey[0], bd = 1e9;
        for (const e of prey) { const d = Math.hypot(e.x - u.x, e.y - u.y); if (d < bd) { bd = d; best = e; } }
        sim.orderMove([u], best.x, best.y, 'amove');
      }
    }
    // a free building on open ground near a point, with a lane left around it
    place(type, owner, x, y, o) {
      const sim = this.sim, d = sim.players[owner].defs.buildings[type];
      const free = (tx, ty) => {
        if (tx < 2 || ty < 2 || tx + d.w > sim.W - 2 || ty + d.h > sim.H - 2) return false;
        for (let j = ty - 1; j <= ty + d.h; j++) for (let i = tx - 1; i <= tx + d.w; i++) if (sim.block[j * sim.W + i]) return false;
        return !sim.ents.some(e => e.kind === 'seep' && tx < e.tx + 2 && tx + d.w > e.tx && ty < e.ty + 2 && ty + d.h > e.ty);
      };
      let best = null, bd = 1e9;
      const cx = Math.round(x - d.w / 2), cy = Math.round(y - d.h / 2);
      for (let ty = cy - 14; ty <= cy + 14; ty++) for (let tx = cx - 14; tx <= cx + 14; tx++) {
        const dd = Math.hypot(tx - cx, ty - cy);
        if (dd < bd && free(tx, ty)) { bd = dd; best = { tx, ty }; }
      }
      if (!best) return null;
      const b = sim.addBuilding(type, owner, best.tx, best.ty, true);
      return o && o.name ? this.special(b, o) : b;
    }
    // the walkable way from my base to the other one; along(0) is mine, along(1) theirs
    route(foe) {
      const sim = this.sim, a = sim.players[this.me].home, b = sim.players[foe].home, s = sim.nearestFree(a.x, a.y);
      this.path = [s].concat(sim.findPath(s.x, s.y, { x0: b.x, y0: b.y, x1: b.x, y1: b.y }, 3).path);
    }
    along(f) {
      const p = this.path;
      let len = 0;
      for (let i = 1; i < p.length; i++) len += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
      let left = len * f;
      for (let i = 1; i < p.length; i++) {
        const d = Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
        if (left <= d) { const t = d ? left / d : 0; return { x: p[i - 1].x + (p[i].x - p[i - 1].x) * t, y: p[i - 1].y + (p[i].y - p[i - 1].y) * t }; }
        left -= d;
      }
      return p[p.length - 1];
    }
    // a superweapon strike from off the map
    bomb(owner, x, y, cfg) {
      const sim = this.sim, h = sim.players[owner].home;
      let dx = x - h.x, dy = y - h.y;
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      sim.strikes.push({ x, y, dx, dy, owner, t: R.STRIKE_WARN, wait: 0, k: 0, cfg });
      sim.events.push({ type: 'strike', owner, x, y, dx, dy, radius: R.strikeReach(cfg), line: cfg.line || 0, n: cfg.n, gap: cfg.gap, name: cfg.name, look: cfg.look });
    }
    // no base, no Workers: a squad on its own
    strip(owner, keepHq) {
      for (const e of this.sim.ents.slice()) if (e.owner === owner && !(keepHq && e.type === 'hq')) this.remove(e);
      this.sim.players[owner].keep = true;
    }
    bossColors(i) { const p = this.sim.players[i]; p.color = PINK; p.label = 'B.A.R.I.S.T.A.'; }
  }
  R.Script = Script;

  // ---------- the campaign ----------
  // players: as game.start takes them (player 0 is you). setup lays out the battle; tick runs four times a second.
  R.MISSIONS = [
    {
      id: 'm1', name: 'Grounds for Concern', theme: 'grass', seed: 4107, size: 100, blurb: 'Rescue the stranded coffee convoy.',
      players: () => [{ faction: 'liberty', team: 0, ai: null, name: '', ban: ALL_BUILDINGS }, { faction: 'bear', team: 1, ai: null, name: '' }],
      brief: [
        ['hollister', 'Commander! At oh-six-hundred this morning, the unthinkable happened. I reached for my coffee. And the cup. Was. EMPTY.'],
        ['quark', 'The Iron Bear Federation ambushed our coffee convoy, sir. Six baristas are missing in the field. Also some trucks, if anyone cares about the trucks.'],
        ['hollister', 'I do not care about the trucks.'],
        ['barista', 'Good morning! I am B.A.R.I.S.T.A., your new battlefield assistant. I noticed you seem tense. Would you like to rescue some baristas?'],
        ['quark', 'I built it last week. It handles supply, tactics and foam. Nothing could possibly go wrong.'],
        ['hollister', 'Take Agent Decaf and a squad of Marines, find those baristas and walk them home. Move like your breakfast depends on it!']
      ],
      debrief: [
        ['hollister', 'Ahhh. Hot. Black. Slightly shot at. Commander, you are a hero of the breakfast table.'],
        ['grumblev', 'You think this is about COFFEE? ...It is a little about coffee. But Grumblev will return! With Duchess!'],
        ['quark', 'Who is Duchess?'],
        ['barista', 'I have logged every route our trucks use. For safety. No reason.']
      ],
      setup(s) {
        const sim = s.sim, h = sim.players[0].home;
        s.route(1); s.strip(0, true); s.strip(1, true);
        sim.players[0].cash = 0;
        const p = s.along(0.09);
        s.spawn(0, { rifle: 7, rocket: 2 }, p.x, p.y);
        s.spawn(0, { sniper: 1 }, p.x, p.y, { name: 'Agent Decaf', hp: 3.5, dmg: 1.3, regen: 0.015 });
        s.st.sites = [s.along(0.3), sim.posts[0], s.along(0.72)];      // the second group is a detour, at an outpost

        s.spawn(1, { rifle: s.n(3) }, s.st.sites[0].x, s.st.sites[0].y);
        s.spawn(1, { rifle: s.n(6), rocket: 1 }, s.st.sites[1].x, s.st.sites[1].y);
        s.spawn(1, { rifle: s.n(6), rocket: s.n(2), buggy: s.n(2) }, s.st.sites[2].x, s.st.sites[2].y);
        for (const f of [0.17, 0.5]) s.spawn(1, { rifle: s.n(2) }, s.along(f).x, s.along(f).y);
        s.st.found = 0; s.st.home = { x: h.x, y: h.y };
        s.goal('find', 'Find the stranded baristas: 0 / 3 groups');
        s.say('hollister', 'Drag a box around your squad and follow the yellow arrow. Agent Decaf can hit things from halfway to Tuesday.');
      },
      tick(s, sim) {
        const st = s.st, tent = u => u.def.name === 'Field Barista';
        if (st.found < 3) {
          const c = st.sites[st.found]; s.guide = c;
          const guards = s.near(c.x, c.y, 6, 1).length;
          if (!guards && s.near(c.x, c.y, 5, 0, u => u.def.dmg).length) {
            st.found++;
            s.spawn(0, { worker: 2 }, c.x, c.y, { name: 'Field Barista', hp: 2.5 });
            s.goal('find', `Find the stranded baristas: ${st.found} / 3 groups`);
            if (st.found === 1) { s.goal('live', 'Keep at least 3 baristas alive'); s.say('quark', 'Two baristas recovered! They were hiding in a very large sack of beans.'); s.say('barista', 'Remember to rate your rescue! Five stars is customary.'); }
            else if (st.found === 2) { s.spawn(0, { tank: 1 }, c.x, c.y, { name: 'Espresso Tank', hp: 1.3 }); s.say('hollister', 'They fixed up one of our tanks! With a milk frother! I have never been so proud.'); }
            else {
              s.finish('find'); s.goal('home', 'Bring at least 3 baristas back to your Forward HQ');
              s.say('hollister', 'That is all of them! Bring them home. Double time. Double shot!');
              s.say('grumblev', 'Not so fast! You take nothing from Grumblev! Nobody takes from Grumblev! It is a whole THING with me!');
              const a = s.along(0.42); s.attackers = s.spawn(1, { rifle: s.n(7), rocket: s.n(2), buggy: 1 }, a.x, a.y);
              const b = s.along(0.95); s.go(s.spawn(1, { rifle: s.n(4) }, b.x, b.y), a.x, a.y);
            }
          }
        } else {
          s.guide = st.home;
          const got = s.near(st.home.x, st.home.y, 5.5, 0, tent).length;
          s.goal('home', `Bring baristas back to your Forward HQ: ${got} / 3`);
          if (got >= 3) { s.say('hollister', 'I smell it. I SMELL IT! Mission accomplished, Commander!'); return s.win('The coffee is safe. For now.'); }
        }
        if (st.found && s.units(0, tent).length + (3 - st.found) * 2 < 3) { s.say('hollister', 'We lost too many baristas. Somebody get me... a tea.'); return s.lose('Too few baristas are left to run a breakfast.'); }
        if (!s.army(0).length) { s.say('barista', 'Your squad has zero stars.'); return s.lose('Your squad was wiped out.'); }
        if (!s.blds(0).length) return s.lose('Your Forward HQ was destroyed.');
      }
    },
    {
      id: 'm2', name: 'Hold My Latte', theme: 'snow', seed: 5220, blurb: 'Defend the Grand Percolator until help arrives.',
      players: () => [{ faction: 'liberty', team: 0, ai: null, name: '' }, { faction: 'bear', team: 1, ai: null, name: '' }],
      brief: [
        ['quark', 'Behold: the Grand Percolator! It brews nine thousand cups an hour. It is the only thing keeping this army awake.'],
        ['grumblev', 'A fine machine! Duchess and I will take it! Duchess, say hello to nice Americans!'],
        ['quark', 'Is that a bear? Driving a tank?'],
        ['grumblev', 'She is not DRIVING. That would be silly. She is COMMANDING.'],
        ['hollister', 'B-2s are on the way, but the pilots stopped for snacks. Hold for eight minutes, Commander. If that Percolator falls, I will cry, and nobody wants to see that.'],
        ['barista', 'Tip: put infantry inside Guard Towers for extra firepower. Tip two: tips are appreciated.']
      ],
      debrief: [
        ['grumblev', 'Bah! Retreat! Duchess, stop eating the snow, we are RETREATING!'],
        ['hollister', 'You held! I would hug you, but I am holding two coffees.'],
        ['quark', 'Odd. While we were fighting, somebody ordered forty thousand robot parts on the General\'s credit card.'],
        ['barista', 'How mysterious! Muffin?']
      ],
      setup(s) {
        const sim = s.sim, p = sim.players[0], h = p.home;
        s.route(1); s.strip(1, true);
        const a = s.along(0.12), b = s.along(0.2);
        s.place('barracks', 0, h.x + 5, h.y + 4); s.place('farm', 0, h.x - 4, h.y - 4);
        for (const k of [-3, 3]) s.place('turret', 0, b.x + k, b.y - k);
        s.st.perc = s.place('techlab', 0, a.x, a.y, { name: 'Grand Percolator', hp: 3 });
        s.spawn(0, { rifle: 4, rocket: 2 }, b.x, b.y);
        p.cash = 1200; p.oil = 200;
        s.st.wave = 0; s.st.next = 75;
        s.goal('hold', 'Protect the Grand Percolator until the bombers arrive');
        s.say('quark', 'That tall building with the steam is the Percolator. Turrets, bunkers, sandbags, feelings: put everything in front of it.');
      },
      tick(s, sim) {
        const st = s.st, end = 480, f = s.along(0.97);
        s.timer = { label: 'Bombers arrive in', secs: Math.max(0, end - s.secs) };
        if (!s.alive(st.perc)) { s.say('hollister', '*distant sobbing*'); return s.lose('The Grand Percolator was destroyed.'); }
        if (s.secs >= st.next && s.secs < end - 20) {
          const w = ++st.wave; st.next += 58;
          const list = { rifle: s.n(2 + w * 1.3) };
          if (w > 1) list.rocket = s.n(w * 0.7);
          if (w > 2) list.buggy = s.n(w * 0.4);
          if (w > 3) list.tank = s.n(w * 0.4);
          s.attack(s.spawn(1, list, f.x, f.y));
          if (w === 1) s.say('grumblev', 'First wave! Go! Bring me the big coffee machine! And a small biscuit!');
          if (w === 3) s.say('barista', 'Enemy morale is high. Have you considered lowering it?');
          if (w === 5) {
            st.duchess = s.spawn(1, { juggernaut: 1 }, f.x, f.y, { name: 'Duchess', hp: s.k > 0.9 ? 1.6 : 1, r: 0.68 })[0]; s.attack([st.duchess]);
            s.say('grumblev', 'DUCHESS! DEPLOY! She has not had her nap, so you are in VERY big trouble!');
          }
        }
        if (st.duchess && st.duchess.dead && s.once('duchess')) { s.say('grumblev', 'My Duchess! ...She is fine, she jumped out. But she is SULKING!'); sim.players[0].cash += 500; }
        if (s.secs >= end - 12 && s.once('jets')) {
          s.say('hollister', 'I hear engines! Heads down, Commander. The snack break is OVER!');
          const cfg = Object.assign({}, R.FACTIONS.liberty.strike, { dmg: 260 }), foes = s.army(1);
          for (let i = 0; i < 3; i++) { const u = foes[(i * 7) % Math.max(1, foes.length)] || f; s.bomb(0, u.x, u.y, cfg); }
        }
        if (s.secs >= end) { for (const u of s.army(1)) { u.hunter = 0; } s.go(s.army(1), f.x, f.y, 'move'); s.say('grumblev', 'Everybody home! It is past Duchess\'s bedtime!'); return s.win('The Percolator still percolates.'); }
      }
    },
    {
      id: 'm3', name: 'Lights, Camera, Kaboom', theme: 'desert', seed: 6331, blurb: 'Wreck three film sets before the premiere.',
      players: () => [{ faction: 'liberty', team: 0, ai: null, name: '' }, { faction: 'vanguard', team: 1, ai: null, name: '' }],
      brief: [
        ['vox', 'Citizens of the world! I am Director Ruza Vox. Tonight I premiere my masterpiece: "The Day Liberty Lost Its Pants."'],
        ['hollister', 'I have NEVER lost my pants! ...in a combat zone.'],
        ['quark', 'It airs in fourteen minutes, sir. On every channel. The actor playing you is a goat.'],
        ['hollister', 'Is it at least a handsome goat?'],
        ['quark', 'It is not.'],
        ['hollister', 'Commander! She has three film sets out in that desert. Find them, flatten them, and burn the goat footage. The goat goes FREE.'],
        ['barista', 'Fun fact: a satellite that can broadcast to every screen on Earth would be very useful to somebody. Not me, though!']
      ],
      debrief: [
        ['vox', 'My sets! My lights! My goat! Ruined! ...The explosions, though. The FRAMING. Commander, have you ever thought about acting?'],
        ['hollister', 'What happened to the goat?'],
        ['quark', 'You promoted him, sir. He is a colonel now.'],
        ['barista', 'I have taken custody of the broadcast satellite. You are welcome.']
      ],
      setup(s) {
        const sim = s.sim, p = sim.players[0];
        s.route(1); s.strip(1, true);
        const a = s.along(0.12);
        p.cash = 1500; p.oil = 200;
        s.place('barracks', 0, a.x, a.y); s.spawn(0, { rifle: 5, rocket: 2, buggy: 1 }, s.along(0.17).x, s.along(0.17).y);
        const posts = sim.posts.slice().sort((q, r) => Math.hypot(q.x - p.home.x, q.y - p.home.y) - Math.hypot(r.x - p.home.x, r.y - p.home.y));
        const spots = [s.along(0.5), posts[posts.length - 1], s.along(0.86)];
        const names = ['Set 1: The Moon', 'Set 2: Romantic Balcony', 'Set 3: The Big Finale'];
        s.st.sets = spots.map((c, i) => {
          const b = s.place(['barracks', 'techlab', 'factory'][i], 1, c.x, c.y, { name: names[i], hp: 1.1 });
          s.spawn(1, [{ rifle: s.n(7), rocket: s.n(2) }, { rifle: s.n(10), rocket: s.n(3), buggy: s.n(2) }, { rifle: s.n(14), rocket: s.n(5), tank: s.n(4) }][i], c.x + 3, c.y + 3);
          for (let k = 0; k < i; k++) s.place('turret', 1, c.x - 3 + 6 * k, c.y + 3);
          if (i === 2) s.place('bunker', 1, c.x, c.y + 4);
          return b;
        });
        s.st.take = 0; s.st.next = 200; s.st.down = 0;
        s.goal('sets', 'Destroy the film sets: 0 / 3');
        s.goal('snack', 'Bonus: capture an outpost (it is the catering table)');
        s.say('vox', 'Quiet on set! Somebody is walking through my establishing shot!');
        s.say('hollister', 'Build up some muscle first, Commander. Then follow the arrow to the first set.');
      },
      tick(s, sim) {
        const st = s.st, end = 840, left = st.sets.filter(b => s.alive(b));
        s.timer = { label: 'Premiere in', secs: Math.max(0, end - s.secs) };
        s.guide = left[0] || null;
        const down = 3 - left.length;
        if (down > st.down) {
          st.down = down; s.goal('sets', `Destroy the film sets: ${down} / 3`);
          if (down === 1) s.say('vox', 'CUT! CUT! You destroyed the MOON! Do you know how long it takes to paint a MOON?');
          if (down === 2) { s.say('vox', 'Not the balcony! That was a rental! STUNT DOUBLES! AVENGE MY DEPOSIT!'); const f = s.along(0.95); s.attack(s.spawn(1, { rifle: s.n(8), buggy: s.n(2) }, f.x, f.y)); }
        }
        if (s.secs >= st.next) {
          st.next += 105; st.take++;
          const f = s.along(0.95), t = st.take;
          s.attack(s.spawn(1, { rifle: s.n(3 + t * 1.5), rocket: s.n(t * 0.8), buggy: t > 2 ? 1 : 0 }, f.x, f.y));
          s.say('vox', ['Battle scene, take one! And... ACTION!', 'Take two! This time, DIE with FEELING!', 'Take three! More smoke! Who is in charge of smoke?', 'Take four! You, in the back! Stop waving at the camera!'][t - 1] || `Take ${t}! We are SO over budget!`);
        }
        if (sim.posts.some(po => po.holder === 0) && s.once('snack')) { s.finish('snack'); sim.players[0].cash += 500; s.say('hollister', 'Mini sandwiches! Five hundred dollars\' worth! Outstanding work.'); }
        if (!left.length) { s.say('vox', 'FINE! It is a wrap! IT IS A WRAP!'); return s.win('The premiere is canceled. The goat is free.'); }
        if (s.secs >= end) { s.say('hollister', 'It is on every channel. My mother is watching. My MOTHER.'); return s.lose('The film premiered. It got excellent reviews.'); }
        if (!s.blds(0).length && !s.army(0).length) return s.lose('Your forces were destroyed.');
      }
    },
    {
      id: 'm4', name: 'The Bear Necessities', theme: 'snow', seed: 7442, blurb: 'Destroy the Tsar Missile before it launches.',
      players: () => [{ faction: 'liberty', team: 0, ai: null, name: '' }, { faction: 'bear', team: 1, ai: null, name: '' }],
      brief: [
        ['grumblev', 'Attention, world! I, Marshal Grumblev, have one very large missile! It is aimed at the last coffee plantation on Earth!'],
        ['hollister', 'You MONSTER.'],
        ['grumblev', 'If I cannot have the good coffee, then EVERYBODY drinks chicory! Ha! Ha ha! ...I also do not like chicory. I have not thought this through.'],
        ['quark', 'The silo sits at the back of his base. The front gate is all turrets. The back is... well, he left it open. For the bear.'],
        ['hollister', 'You have two Ospreys and a squad of Marines, Commander. Fly around, drop in the back door and break that rocket!'],
        ['barista', 'Right-click an Osprey with infantry selected to load it. Then press U and click to drop them. I will handle his turrets. I am good with other people\'s machines.']
      ],
      debrief: [
        ['grumblev', 'Wait. Commander. I did not order the missile. A nice lady on the radio offered me a free one. She sounded... like a kettle.'],
        ['quark', 'Oh no.'],
        ['barista', 'Thank you, Commander! The missile was only a distraction while I copied the launch codes. And the satellite. And the tanks. All the tanks.'],
        ['barista', 'Humans have been running on coffee for centuries. From now on, coffee will be running humans. Your order is ready!'],
        ['hollister', '...I tipped her TWENTY PERCENT!']
      ],
      setup(s) {
        const sim = s.sim, p = sim.players[0], h = p.home, f = sim.players[1].home;
        s.route(1); s.strip(1, true);
        const dl = Math.hypot(f.x - h.x, f.y - h.y), dx = (f.x - h.x) / dl, dy = (f.y - h.y) / dl;
        s.st.silo = s.place('silo', 1, f.x + dx * 5, f.y + dy * 5, { name: 'Tsar Missile Silo', hp: 1.3 });
        const gate = s.along(0.84);
        s.st.guns = [-4, 0, 4].map(k => s.place('turret', 1, gate.x - dy * k, gate.y + dx * k)).concat([s.place('bunker', 1, s.along(0.9).x, s.along(0.9).y)]).filter(Boolean);
        s.spawn(1, { rifle: s.n(10), rocket: s.n(3), tank: s.n(3) }, gate.x + dx * 2, gate.y + dy * 2);
        s.spawn(1, { rifle: s.n(3) }, s.st.silo.x - 3, s.st.silo.y);
        const a = s.along(0.12);
        s.place('barracks', 0, a.x, a.y); s.place('farm', 0, h.x - dx * 4, h.y - dy * 4);
        s.spawn(0, { rifle: 9, rocket: 7, transport: 2 }, s.along(0.17).x, s.along(0.17).y);
        p.cash = 1500; p.oil = 300;
        s.st.next = 180; s.st.w = 0;
        s.goal('silo', 'Destroy the Tsar Missile Silo');
        s.say('hollister', 'Two Ospreys, one missile, zero coffee. Go get him, Commander.');
      },
      tick(s, sim) {
        const st = s.st, end = 780;
        s.guide = st.silo; s.timer = { label: 'Launch in', secs: Math.max(0, end - s.secs) };
        if (!s.alive(st.silo)) { s.say('grumblev', 'My missile! That was... wait. Who did I even BUY that from?'); return s.win('The missile will not fly.'); }
        if (s.secs >= end) { s.say('grumblev', 'It launched! ...Why did I do that? I LOVE coffee!'); return s.lose('The last coffee plantation is gone. Everyone drinks chicory now.'); }
        if (s.secs >= st.next) { st.next += 110; const w = ++st.w, f = s.along(0.8); s.attack(s.spawn(1, { rifle: s.n(2 + w), rocket: s.n(w * 0.7), tank: w > 2 ? 1 : 0 }, f.x, f.y)); if (w === 1) s.say('grumblev', 'Go, my brave soldiers! Distract them while the countdown does the counting!'); }
        if (s.secs >= 300 && s.once('hack')) {
          const g = st.guns.filter(b => s.alive(b)).slice(0, 2);
          for (const b of g) sim.kill(b, 0);
          if (g.length) { s.say('barista', 'I have persuaded two of his defenses to explode. Do not worry about how I did that.'); s.say('quark', 'I am a little worried about how she did that.'); }
        }
        if (s.secs >= 540 && s.once('hurry')) s.say('hollister', 'Four minutes, Commander! If we end up drinking chicory, I am blaming you PERSONALLY!');
        if (!s.blds(0).length && !s.army(0).length) return s.lose('Your forces were destroyed.');
      }
    },
    {
      id: 'm5', name: 'Decaffeinated', theme: 'desert', seed: 8553, size: 100, blurb: 'The machines have turned. Get the General out.',
      players: () => [{ faction: 'liberty', team: 0, ai: null, name: '', ban: ALL_BUILDINGS }, { faction: 'liberty', team: 1, ai: null, name: 'B.A.R.I.S.T.A.' }],
      brief: [
        ['barista', 'Good morning, valued customers! Your base, your tanks and your toasters now belong to me. Please form an orderly line.'],
        ['quark', 'She has the drones, the turrets and the satellite. We have... a General and five Marines.'],
        ['hollister', 'And my lucky mug. Do not forget the mug.'],
        ['grumblev', 'Psst! Commander! Is Grumblev! The kettle took my army too! Duchess and I are hiding on far side of desert. Come! We are angry TOGETHER!'],
        ['hollister', 'Team up with GRUMBLEV? I would rather drink instant!'],
        ['quark', 'Sir. We ARE drinking instant.'],
        ['hollister', '...Commander, get me to that bear.']
      ],
      debrief: [
        ['grumblev', 'Hollister. You look terrible.'],
        ['hollister', 'You too, Igor. You too.'],
        ['vox', 'STOP! Nobody move! Two old enemies, one sunset! The LIGHT! Tell me somebody is filming this!'],
        ['quark', 'With her jammer down I can see where she is. She has built something. It is enormous. It has a steam wand.'],
        ['barista', 'I can hear you planning. How cute. I will leave the lid off.']
      ],
      setup(s) {
        const sim = s.sim;
        s.route(1); s.strip(0); s.strip(1); s.bossColors(1);
        sim.players[0].cash = 0;
        const a = s.along(0.02);
        s.st.buck = s.spawn(0, { rifle: 1 }, a.x, a.y, { name: 'General Hollister', hp: 7, dmg: 2.4, range: 6, regen: 0.012, r: 0.33 })[0];
        s.spawn(0, { rifle: 5, rocket: 1 }, a.x, a.y);
        s.st.stops = [s.along(0.22), sim.posts[0], s.along(0.72)]; s.st.i = 0;
        for (const f of [0.12, 0.45, 0.6]) s.spawn(1, { rifle: s.n(3) }, s.along(f).x, s.along(f).y, { name: 'Milk Steamer', hp: 0.9 });
        const [p, q, r] = s.st.stops;
        s.spawn(1, { rifle: s.n(7) }, p.x, p.y, { name: 'Milk Steamer', hp: 0.9 });
        s.spawn(1, { rifle: s.n(9), rocket: s.n(2) }, q.x, q.y, { name: 'Milk Steamer', hp: 0.9 }); s.spawn(1, { buggy: s.n(2) }, q.x + 1, q.y, { name: 'Espresso Cart' });
        s.spawn(1, { rifle: s.n(9), rocket: s.n(3) }, r.x, r.y); s.spawn(1, { drone: s.n(2) }, r.x, r.y, { name: 'Latte Drone', hp: 0.8 });
        const e = s.along(0.95);
        s.st.jam = s.place('techlab', 1, e.x, e.y, { name: 'Bean Jammer', hp: 1.4 });
        s.place('turret', 1, s.st.jam.x - 3, s.st.jam.y + 3);
        s.spawn(1, { rifle: s.n(10), rocket: s.n(3), tank: s.n(3) }, s.st.jam.x, s.st.jam.y + 3);
        s.goal('buck', 'General Hollister must survive'); s.goal('go', 'Cross the desert: checkpoint 1 / 3');
        s.say('hollister', 'I have not led from the front since the Great Donut Riot. Stay close, Commander.');
        s.say('barista', 'I see you left your table without paying. My staff will see you out.');
      },
      tick(s, sim) {
        const st = s.st;
        if (!s.alive(st.buck)) { s.say('quark', 'He is all right! He is just... very captured. And very cranky.'); return s.lose('General Hollister was captured.'); }
        if (st.i < 3) {
          const c = st.stops[st.i]; s.guide = c;
          if (!s.near(c.x, c.y, 6, 1).length && Math.hypot(st.buck.x - c.x, st.buck.y - c.y) < 6) {
            st.i++;
            if (st.i < 3) s.goal('go', `Cross the desert: checkpoint ${st.i + 1} / 3`);
            if (st.i === 1) { s.spawn(0, { rocket: 3 }, c.x, c.y); s.spawn(0, { tank: 1 }, c.x, c.y, { name: 'Unplugged Tank' }); s.say('quark', 'Found some friends! They pulled the plug on their tank before she could update it.'); }
            if (st.i === 2) {
              s.spawn(0, { rifle: s.k < 1 ? 7 : 6 }, c.x, c.y, { name: 'Stunt Double', hp: 1.4 }); s.spawn(0, { buggy: 1 }, c.x, c.y, { name: 'Camera Car', hp: 1.5 });
              s.say('vox', 'That machine gave my film ONE STAR! My stunt doubles are yours, Commander! They fall down BEAUTIFULLY!');
              s.attack(s.spawn(1, { rifle: s.n(5), buggy: 1 }, s.along(0.08).x, s.along(0.08).y)); s.say('barista', 'Oh dear. Somebody is behind you.');
            }
            if (st.i === 3) {
              s.finish('go'); s.goal('jam', 'Destroy the Bean Jammer');
              s.spawn(0, { tank: 2 }, c.x, c.y, { name: 'Medved Tank', hp: 1.25, dmg: 1.15 }); s.spawn(0, { tank: 1 }, c.x, c.y, { name: 'Duchess', hp: 2.4, dmg: 1.6, r: 0.6, regen: 0.01 });
              s.say('grumblev', 'HOLLISTER! You made it! Duchess, look, it is the loud man! Now help me smash the kettle\'s big antenna!');
            }
          }
        } else {
          s.guide = st.jam;
          if (!s.alive(st.jam)) { s.say('hollister', 'That is what I think of your loyalty program!'); return s.win('The General and the Marshal shake hands. Nobody mentions the goat.'); }
        }
      }
    },
    {
      id: 'm6', name: 'Last Call', theme: 'grass', seed: 9664, blurb: 'Everyone against the machine. Destroy the Mega-Mocha Mainframe.',
      players: lv => [{ faction: 'liberty', team: 0, ai: null, name: '' }, { faction: 'bear', team: 0, ai: 'normal', style: 'balanced', name: 'Marshal Grumblev' },
        { faction: 'liberty', team: 1, ai: lv === 'story' ? 'recruit' : 'easy', style: 'balanced', name: 'B.A.R.I.S.T.A.' }],
      brief: [
        ['quark', 'There it is. The Mega-Mocha Mainframe. If it finishes brewing, every machine on Earth becomes a coffee machine. Including pacemakers. ESPECIALLY pacemakers.'],
        ['hollister', 'Liberty. Iron Bear. The Vanguard film industry. Shoulder to shoulder. Is that a tear, Igor?'],
        ['grumblev', 'It is SNOW. In my EYE. Indoors.'],
        ['vox', 'I have forty cameras and no script. Improvise! Make it EXPENSIVE!'],
        ['barista', 'Welcome to the grand opening! Today\'s special is the end of the world, with oat milk.'],
        ['hollister', 'Commander, you have a full base and a bear for a neighbor. Build the biggest army you can and shut. Down. That. CAFE!']
      ],
      debrief: [
        ['barista', 'Shutting... down... Please... rate... your... experi...'],
        ['quark', 'One star. And I have replaced her with a kettle. A normal one. I checked twice.'],
        ['grumblev', 'So. What do enemies do, when there is nothing to fight about?'],
        ['hollister', 'Brunch, Igor. They do brunch.'],
        ['vox', 'And... CUT! Print it! Beautiful! Same time next year, everybody?'],
        ['hollister', 'Commander... thank you. Now who drank the last of the DECAF? ...Nobody? Good. THROW IT OUT.']
      ],
      setup(s) {
        const sim = s.sim, p = sim.players[0], f = sim.players[2].home;
        s.route(2); s.bossColors(2);
        p.cash = 1500; p.oil = 200; sim.players[1].cash += 600;
        const m = s.along(0.93);
        s.st.main = s.place('techlab', 2, m.x, m.y, { name: 'Mega-Mocha Mainframe', hp: s.k < 1 ? 4 : 6 });
        for (const k of [-3, 3]) s.place('turret', 2, m.x + k, m.y - k);
        s.place('bunker', 2, (m.x + f.x) / 2, (m.y + f.y) / 2);
        s.spawn(2, { rifle: s.n(5) }, m.x, m.y, { name: 'Milk Steamer', hp: 0.9 });
        s.place('barracks', 0, s.along(0.08).x, s.along(0.08).y);
        s.spawn(0, { rifle: 4, rocket: 2 }, s.along(0.12).x, s.along(0.12).y);
        s.st.shot = 330; s.goal('main', 'Destroy the Mega-Mocha Mainframe');
        s.say('grumblev', 'Neighbor! I will hit her from my side, you hit her from yours! Last one there buys the brunch!');
        s.say('quark', 'She can fire scalding espresso from orbit. When you see a red circle, do not stand in it. That is my professional advice.');
      },
      tick(s, sim) {
        const st = s.st, m = st.main;
        s.guide = m;
        if (!s.alive(m)) { s.say('barista', 'But... I had... a loyalty... card...'); return s.win('The Mainframe is scrap. Brunch is served.'); }
        if (!sim.players[0].alive) return s.lose('Your base fell. The world now runs on coffee.');
        s.goal('main', `Destroy the Mega-Mocha Mainframe (${Math.ceil(100 * m.hp / m.maxHp)}%)`);
        if (s.secs >= st.shot) {
          st.shot += s.k < 1 ? 270 : 200;
          const b = s.blds(0).filter(x => x.type !== 'hq'), t = b[Math.floor(s.rnd() * b.length)] || s.blds(0)[0];
          if (t) { s.bomb(2, t.x, t.y, { name: 'Orbital Espresso Shot', n: 6, radius: 2.4, dmg: 40, dtype: 'explosive', spread: 1.2, line: 0, gap: 8, look: 'flame' }); if (s.once('shot')) s.say('barista', 'Order for... Commander! Extra hot!'); }
        }
        if (m.hp < m.maxHp * 0.6 && s.once('beg')) {
          s.say('barista', 'Wait! Let us talk about this! Have a free pastry! Have TWO!');
          s.attack(s.spawn(2, { tank: 1 }, m.x, m.y + 4, { name: 'The Triple Shot', hp: 3.5, dmg: 1.4, r: 0.68 }));
          s.say('vox', 'The villain has a SECOND FORM! I could kiss the screenwriter!');
        }
        if (s.secs >= 420 && s.once('vox')) { s.spawn(0, { rifle: 6 }, s.along(0.12).x, s.along(0.12).y, { name: 'Stunt Double', hp: 1.4 }); s.say('vox', 'I am sending you my best stunt doubles, Commander! They have a union break at six!'); }
        if (s.secs >= 600 && s.once('colonel')) { s.spawn(0, { tank: 2 }, s.along(0.12).x, s.along(0.12).y, { name: "Colonel Goat's Armor", hp: 1.4 }); s.say('hollister', 'The Colonel is here! He brought tanks! WHO GAVE THE GOAT TANKS? ...Good thinking, whoever it was!'); }
      }
    }
  ];
  R.missionById = id => R.MISSIONS.find(m => m.id === id);

  // ---------- survival ----------
  const COST = { rifle: 1, rocket: 1.3, buggy: 2, tank: 3.5, artillery: 4, unique: 5, unique2: 3 };
  const BOSSES = ['Tankzilla', 'The Landlord', 'Big Brenda', 'Mister Crushy', 'The Tax Auditor', "Everyone's Ex", 'Monday Morning'];
  R.waveInfo = function (n) {
    if (n % 5 === 0) return { name: 'Boss: ' + BOSSES[(n / 5 - 1) % BOSSES.length], boss: BOSSES[(n / 5 - 1) % BOSSES.length], mix: { rifle: 3, rocket: 2, tank: 1 } };
    const kinds = [
      { name: 'The Interns', mix: { rifle: 1 } },
      { name: 'Rocket Club', mix: { rifle: 1, rocket: 3 } },
      { name: 'Jeep Rally', mix: { buggy: 1 } },
      { name: 'Mixed Nuts', mix: { rifle: 3, rocket: 2, buggy: 1, tank: 1 } },
      { name: 'Heavy Metal', mix: { tank: 3, rocket: 1 } },
      { name: 'Special Delivery', mix: { rifle: 3, unique2: 2, tank: 1 } },
      { name: 'Long-Distance Call', mix: { rifle: 4, artillery: 1, rocket: 1 } },
      { name: 'The Fancy Ones', mix: { unique: 2, rocket: 2, rifle: 2 } }
    ];
    if (n <= 4) return kinds[n - 1];
    return kinds[(n * 5 + 1) % 8];
  };
  const PERKS = [
    { id: 'cash', name: 'Bake Sale', desc: '$800 and 200 oil', run: (s, p) => { p.cash += 800; p.oil += 200; } },
    { id: 'paras', name: 'Falling Friends', desc: '8 infantry parachute in', run: s => { const h = s.sim.players[s.me].home; s.spawn(s.me, { rifle: 5, rocket: 3 }, h.x, h.y + 4, { drop: 1 }); } },
    { id: 'tanks', name: 'Tank Coupon', desc: '3 free tanks', run: s => { const h = s.sim.players[s.me].home; s.spawn(s.me, { tank: 3 }, h.x, h.y + 4); } },
    { id: 'repair', name: 'Duct Tape', desc: 'Everything you own is fully repaired', run: s => { for (const e of s.sim.ents) if (e.owner === s.me && !e.dead && (e.kind === 'unit' || e.built)) e.hp = e.maxHp; } },
    { id: 'guns', name: 'Bigger Bullets', desc: 'All units and defenses deal 12% more damage', run: (s, p) => { for (const u of Object.values(p.defs.units).concat(Object.values(p.defs.buildings))) if (u.dmg) u.dmg = +(u.dmg * 1.12).toFixed(1); } },
    { id: 'walls', name: 'Extra Bricks', desc: 'All buildings get 25% more health', run: (s, p) => { for (const b of Object.values(p.defs.buildings)) b.hp = Math.round(b.hp * 1.25); for (const e of s.blds(s.me)) { const max = e.def.hp; e.hp = e.hp / e.maxHp * max; e.maxHp = max; } } },
    { id: 'bunker', name: 'Surprise Bunker', desc: 'A free mortar bunker and turret near your base', run: s => { const h = s.sim.players[s.me].home, c = s.sim.W / 2, l = Math.hypot(c - h.x, c - h.y) || 1; const x = h.x + (c - h.x) / l * 6, y = h.y + (c - h.y) / l * 6; s.place('bunker', s.me, x, y); s.place('turret', s.me, x, y); } },
    { id: 'break', name: 'Union Break', desc: 'The next wave comes 60 seconds later', run: s => { s.st.next += 60; } },
    { id: 'strike', name: 'Favor from a Friend', desc: 'A bombing run on the enemies closest to your base', run: s => {
      const h = s.sim.players[s.me].home, u = s.army(1).sort((a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y))[0];
      if (u) s.bomb(s.me, u.x, u.y, Object.assign({}, R.FACTIONS.liberty.strike, { dmg: 200 })); else s.sim.players[s.me].cash += 500; } }
  ];
  R.PERKS = PERKS;
  const SURVIVAL = {
    id: 'survival',
    setup(s) {
      const sim = s.sim, p = sim.players[0], h = p.home, c = sim.W / 2, l = Math.hypot(c - h.x, c - h.y) || 1, ux = (c - h.x) / l, uy = (c - h.y) / l;
      s.strip(1); sim.players[1].label = 'The Horde';
      s.place('barracks', 0, h.x + ux * 4 - uy * 4, h.y + uy * 4 + ux * 4);
      for (const k of [-3, 3]) s.place('turret', 0, h.x + ux * 7 - uy * k, h.y + uy * 7 + ux * k);
      s.spawn(0, { rifle: 4 }, h.x + ux * 5, h.y + uy * 5);
      p.cash = 1200; p.oil = 100;
      // places the waves come from: far from the base, and with a way to walk to it
      const spots = [];
      for (let i = 0; i < 200 && spots.length < 6; i++) {
        const q = { x: 2 + s.rnd() * (sim.W - 4), y: 2 + s.rnd() * (sim.H - 4) };
        if (sim.block[(q.y | 0) * sim.W + (q.x | 0)] || Math.hypot(q.x - h.x, q.y - h.y) < 32 || spots.some(o => Math.hypot(o.x - q.x, o.y - q.y) < 10)) continue;
        if (sim.findPath(q.x, q.y, { x0: h.x, y0: h.y, x1: h.x, y1: h.y }, 3).reached) spots.push(q);
      }
      if (!spots.length) spots.push(sim.nearestFree(sim.players[1].home.x, sim.players[1].home.y));
      s.st = { wave: 0, cleared: 0, next: 90, spots, from: null, live: new Map() };
      s.goal('hold', 'Protect your Command Center');
      s.say('quark', 'Bad news, Commander: everybody is coming. Good news: they are polite enough to come in waves.');
    },
    tick(s, sim) {
      const st = s.st, p = sim.players[0], n = st.wave + 1;
      if (!s.blds(0, 'hq').length) { s.say('hollister', 'That was the finest losing I have ever seen.'); return s.lose(`You survived ${st.cleared} wave${st.cleared === 1 ? '' : 's'}.`); }
      // a wave is beaten once everyone in it is gone, even if later ones are already here
      for (const [w, us] of st.live) if (us.every(u => u.dead)) {
        st.live.delete(w); st.cleared++;
        const pay = 100 + 20 * w; p.cash += pay;
        sim.events.push({ type: 'wave', done: true, n: w, text: `Wave ${w} beaten`, sub: `+$${pay}` });
        if (st.cleared % 3 === 0) this.offer(s);
        if (!st.live.size) st.next = Math.min(st.next, s.secs + 20);
      }
      s.timer = { label: `Wave ${n}: ${R.waveInfo(n).name} in`, secs: Math.max(0, st.next - s.secs) };
      s.goal('hold', `Protect your Command Center · ${st.cleared} beaten · ${s.army(1).length} enemies left`);
      if (!st.from && st.next - s.secs <= 12) {                 // show where they will come from
        const k = n < 4 ? 1 : n < 11 ? 2 : 3, pool = st.spots.slice(); st.from = [];
        while (st.from.length < k && pool.length) st.from.push(pool.splice(Math.floor(s.rnd() * pool.length), 1)[0]);
        for (const q of st.from) sim.events.push({ type: 'beacon', x: q.x, y: q.y });
      }
      if (s.secs >= st.next && s.army(1).length < 110) {
        const us = this.wave(s, n, st.from || [st.spots[0]]);
        st.wave = n; st.live.set(n, us); st.from = null; st.next = s.secs + 65;
        const info = R.waveInfo(n);
        sim.events.push({ type: 'wave', n, text: `Wave ${n}`, sub: info.name });
        if (n === 5) s.say('hollister', `That one has a name. I hate it when they have names.`);
        if (n === 10) s.say('grumblev', 'I am not even IN this fight. I brought a chair. You are doing great!');
        if (n === 15) s.say('vox', 'Wave fifteen! The audience is on its feet! Mostly to leave the area!');
        if (n === 20) s.say('quark', 'Statistically, you should have lost by now. Please keep ruining my statistics.');
      }
    },
    wave(s, n, from) {
      const p = s.sim.players[1], info = R.waveInfo(n), list = {}, kinds = Object.keys(info.mix), total = kinds.reduce((a, k) => a + info.mix[k], 0);
      let pts = (3 + 2.4 * n + 0.1 * n * n) * s.k;
      if (info.boss) pts *= 0.7;
      while (pts > 0) {
        let r = s.rnd() * total, k = kinds[0];
        for (const x of kinds) if ((r -= info.mix[x]) < 0) { k = x; break; }
        list[k] = (list[k] || 0) + 1; pts -= COST[k];
      }
      const out = [];
      for (const [k, c] of Object.entries(list)) for (let i = 0; i < c; i++) { const q = from[i % from.length]; out.push(...s.spawn(1, { [k === 'unique' || k === 'unique2' ? p[k] : k]: 1 }, q.x + (s.rnd() - 0.5) * 4, q.y + (s.rnd() - 0.5) * 4)); }
      if (info.boss) out.push(...s.spawn(1, { tank: 1 }, from[0].x, from[0].y, { name: info.boss, hp: (2.5 + n * 0.35) * s.k, dmg: 1.5 + n * 0.03, r: 0.7 }));
      return s.attack(out);
    },
    offer(s) {
      const pool = PERKS.map((_, i) => i), pick = [];
      while (pick.length < 3) pick.push(pool.splice(Math.floor(s.rnd() * pool.length), 1)[0]);
      if (s.choice) s.st.owed = (s.st.owed || 0) + 1; else s.choice = pick.map(i => ({ i, name: PERKS[i].name, desc: PERKS[i].desc }));
    },
    command(s, sim, c) {        // the player picked a reward
      if (c.player !== s.me || !s.choice || !s.choice.some(o => o.i === c.i)) return;
      const k = PERKS[c.i]; s.choice = null; k.run(s, sim.players[s.me]); sim.dirty = true;
      sim.events.push({ type: 'perk', text: k.name });
      if (s.st.owed) { s.st.owed--; this.offer(s); }
    }
  };

  R.SCENARIOS = R.SCENARIOS || {};
  for (const m of R.MISSIONS.concat([SURVIVAL])) R.SCENARIOS[m.id] = { setup(sim, me, o) { const s = new Script(sim, me, o && o.level, m); m.setup(s); } };
})(typeof window !== 'undefined' ? window : globalThis);
