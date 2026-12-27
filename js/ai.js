// Computer opponent. Plays by the same rules as a human: it only issues
// commands through sim.command() and gets no resource or vision bonuses
// beyond knowing where enemy buildings stand. Its decisions depend only on the
// simulation state and a seeded random stream, so every copy of a multiplayer
// match (and every replay) reaches the same decisions.
//
// Each computer player gets a style for the match (STYLES below): when it attacks, what it builds,
// whether it fortifies, raids or races for the superweapon. Difficulty sets how well it plays; style sets how.
(function (G) {
  'use strict';
  const R = G.RTS;

  // posts: how many outposts it tries to hold. retreat: pull the attack back once it is down to this share of its strength.
  // recruit: the gentlest opponent, for learning. minFloor keeps even a Rusher from attacking before then.
  const CFG = {
    recruit: { period: 50, workers: 6, crew: 1, econ: 0, posts: 0, wave: 4, grow: 1, minTick: 12000, minFloor: 9000, queue: 1, food: 2, maxBar: 1, maxFac: 1, edge: 1.0, research: 0, silo: 0, retreat: 0.4,
      order: [['barracks', 1], ['derrick', 1], ['factory', 1]] },
    easy: { period: 40, workers: 8, crew: 1, econ: 0, posts: 0, wave: 5, grow: 2, minTick: 8400, queue: 1, food: 2, maxBar: 1, maxFac: 1, edge: 1.0, research: 0, silo: 0, retreat: 0.3,
      order: [['barracks', 1], ['derrick', 1], ['factory', 1], ['derrick', 2], ['turret', 1]] },
    normal: { period: 20, workers: 12, crew: 2, econ: 2, posts: 1, wave: 7, grow: 3, minTick: 6000, queue: 1, food: 4, maxBar: 3, maxFac: 2, edge: 1.25, research: 3, silo: 19200, retreat: 0.35,
      order: [['barracks', 1], ['derrick', 1], ['factory', 1], ['derrick', 2], ['turret', 1], ['techlab', 1], ['barracks', 2], ['turret', 2], ['bunker', 1]] },
    hard: { period: 10, workers: 16, crew: 3, econ: 5, posts: 2, wave: 10, grow: 4, minTick: 4200, queue: 2, food: 6, maxBar: 4, maxFac: 3, edge: 1.4, research: 5, silo: 13200, retreat: 0.35,
      order: [['barracks', 1], ['derrick', 1], ['factory', 1], ['derrick', 2], ['techlab', 1], ['barracks', 2], ['factory', 2], ['turret', 2], ['bunker', 1], ['derrick', 3], ['techlab', 2], ['turret', 3]] }
  };

  // what it trains: relative weights per building. u2 = the faction's second elite, wherever it is built.
  const MIX = {
    balanced: { bar: { rifle: 6, rocket: 4, u2: 2.5 }, fac: { buggy: 2, tank: 3, artillery: 2, unique: 3, u2: 1.5 } },
    rusher:   { bar: { rifle: 8, rocket: 3, u2: 1 },   fac: { buggy: 4, tank: 3, artillery: 0.5, unique: 1.5, u2: 1 } },
    turtle:   { bar: { rifle: 5, rocket: 5, u2: 2 },   fac: { buggy: 1, tank: 4, artillery: 3, unique: 3, u2: 1.5 } },
    raider:   { bar: { rifle: 6, rocket: 3, u2: 2 },   fac: { buggy: 6, tank: 2, artillery: 1, unique: 2, u2: 2 } },
    tech:     { bar: { rifle: 4, rocket: 4, u2: 4 },   fac: { buggy: 1, tank: 2, artillery: 3, unique: 5, u2: 3 } }
  };
  const ins = (order, after, items) => { const i = order.findIndex(o => o[0] === after); order.splice(i < 0 ? order.length : i + 1, 0, ...items); };

  R.AI_STYLES = {
    balanced: { name: 'Balanced', desc: 'built a solid army and attacked once it outnumbered you.', tune() {} },
    rusher: { name: 'Rusher', desc: 'attacked early and often with small, infantry-heavy groups.',
      tune(c) {
        c.minTick = Math.round(c.minTick * 0.4); c.wave = Math.max(4, c.wave - 3); c.grow = 1; c.edge = 0.8; c.retreat = 0.2;
        c.silo = 0; c.research = Math.min(c.research, 1); c.econ = Math.min(c.econ, 1); c.posts += 1; c.maxBar += 1;
        c.order = [['barracks', 1], ['barracks', 2], ['derrick', 1], ['factory', 1], ['derrick', 2], ['barracks', 3], ['turret', 1], ['techlab', 1]];   // the lab comes last, for a long game
      } },
    turtle: { name: 'Turtle', desc: 'fortified its base, built up its economy, then came at you with one huge army.',
      tune(c) {
        c.minTick = Math.round(c.minTick * 1.6); c.wave += 6; c.edge = 1.8; c.retreat = 0.45; c.workers += 4; c.man = true;
        c.econ = Math.max(c.econ + 2, 4); c.econOrder = ['mineral', 'fortify', 'petroleum', 'architects', 'fortify', 'mineral', 'petroleum'];
        c.order = c.order.filter(o => o[0] !== 'turret' && o[0] !== 'bunker');
        ins(c.order, 'factory', [['turret', 2], ['bunker', 1]]);
        c.order.push(['turret', 4], ['bunker', 3]);
        c.maxSilo = 2;                 // dug in and rich: a second superweapon
      } },
    raider: { name: 'Raider', desc: 'sent fast squads after your Workers, derricks and outposts.',
      tune(c) { c.raid = true; c.posts += 1; c.minTick = Math.round(c.minTick * 0.85); c.wave = Math.max(4, c.wave - 1); c.maxFac += 1; } },
    tech: { name: 'Technologist', desc: 'researched everything, fielded elite units and raced for the superweapon.',
      tune(c) {
        c.minTick = Math.round(c.minTick * 1.2); c.research = 5; c.econ = Math.max(c.econ, 2);
        if (c.silo) { c.silo = Math.round(c.silo * 0.6); c.siloArmy = 30; c.maxSilo = 2; }
        c.order = c.order.filter(o => o[0] !== 'techlab');
        ins(c.order, 'factory', [['techlab', 1]]);
      } }
  };
  R.AI_STYLE_ORDER = ['balanced', 'rusher', 'turtle', 'raider', 'tech'];

  R.AI = class {
    // style: one of R.AI_STYLE_ORDER, or left out for a seeded random pick.
    // o.peace: ticks before it may attack or raid (a ceasefire). o.passive: never attacks, and keeps a small army (training mission).
    constructor(sim, pid, difficulty, style, o) {
      o = o || {};
      this.sim = sim; this.pid = pid;
      this.rnd = R.rng32(sim.seed ^ (0x9e3779b9 + pid));
      const pickStyle = R.AI_STYLE_ORDER[(this.rnd() * R.AI_STYLE_ORDER.length) | 0];
      this.style = R.AI_STYLES[style] ? style : pickStyle;
      const base = CFG[difficulty] || CFG.normal;
      const c = this.cfg = Object.assign({}, base, { order: base.order.map(o => o.slice()) });
      R.AI_STYLES[this.style].tune(c);
      if (sim.naval) {            // islands: a shipyard early, no raids on foot, and a few Landing Craft for the invasion
        ins(c.order, 'barracks', [['shipyard', 1]]);
        c.raid = false; c.boats = { recruit: 1, easy: 1, normal: 3, hard: 3 }[difficulty] || 3;
      }
      if (base.minFloor) c.minTick = Math.max(c.minTick, base.minFloor);
      if (o.passive) { c.armyCap = 4; c.raid = false; c.posts = 0; c.silo = 0; }
      this.peace = o.passive ? Infinity : Math.max(0, o.peace | 0);
      this.mix = MIX[this.style];
      this.wave = c.wave; this.squad = new Set(); this.attacking = false; this.peak = 0; this.calmUntil = 0;
      this.guards = new Map();                        // outpost id -> ids of the units sent to take and hold it
      this.raid = new Set(); this.raidHp = 0; this.nextRaid = 2400 + ((this.rnd() * 600) | 0);
      this.op = null; this.holders = new Set();       // islands: the landing under way, and troops left to hold outposts
      this.next = 20 + pid * 3; this.lastDefend = -999;
    }
    cmd(c) { c.player = this.pid; this.sim.command(c); }
    update() {
      if (this.sim.tick < this.next) return;
      this.next = this.sim.tick + this.cfg.period;
      this.think();
    }
    clear(tx, ty, w, h) {
      const s = this.sim;
      if (tx < 0 || ty < 0 || tx + w > s.W || ty + h > s.H) return false;
      for (let y = ty; y < ty + h; y++) for (let x = tx; x < tx + w; x++) if (s.block[y * s.W + x]) return false;
      return true;
    }
    // nearest legal site to (cx,cy) that keeps a one-tile lane around the building
    spot(type, cx, cy, rmax) {
      const s = this.sim, d = s.players[this.pid].defs.buildings[type];
      const ores = s.ents.filter(e => e.kind === 'ore'), lane = type === 'shipyard' ? 0 : 1;     // a shipyard stands on the shore, so it cannot keep a lane
      const land = s.naval && s.landAt(s.players[this.pid].home.x, s.players[this.pid].home.y);
      let best = null, bd = 1e9;
      for (let ty = Math.max(1, (cy - rmax) | 0); ty <= Math.min(s.H - d.h - 1, cy + rmax); ty++)
        for (let tx = Math.max(1, (cx - rmax) | 0); tx <= Math.min(s.W - d.w - 1, cx + rmax); tx++) {
          const mx = tx + d.w / 2, my = ty + d.h / 2;
          let dd = Math.hypot(mx - cx, my - cy);
          if (dd >= bd) continue;
          if (type !== 'hq') for (const o of ores) if (Math.hypot(o.x - mx, o.y - my) < 4.5) { dd += 8; break; }
          if (dd >= bd || (land && s.landAt(mx, my) !== land) || !this.clear(tx - lane, ty - lane, d.w + 2 * lane, d.h + 2 * lane) || s.canPlace(this.pid, type, tx, ty)) continue;
          best = { tx, ty }; bd = dd;
        }
      return best;
    }
    seepSpot(home) {
      const s = this.sim;
      let best = null, bd = 1e9;
      for (const e of s.ents) {
        if (e.kind !== 'seep' || e.covered || (s.naval && e.land !== home.land)) continue;
        const d = Math.hypot(e.x - home.x, e.y - home.y);
        if (d < bd && !s.canPlace(this.pid, 'derrick', e.tx, e.ty)) { bd = d; best = { tx: e.tx, ty: e.ty }; }
      }
      return best;
    }
    weighted(w) {
      let sum = 0;
      for (const k in w) sum += w[k];
      let r = this.rnd() * sum;
      for (const k in w) if ((r -= w[k]) < 0) return k;
      return Object.keys(w)[0];
    }

    think() {
      const sim = this.sim, pid = this.pid, p = sim.players[pid], U = p.defs.units, B = p.defs.buildings, cfg = this.cfg;
      const cnt = {}, blds = [], workers = [], army = [], hqs = [], foes = [];
      let foeArmy = 0;
      for (const e of sim.ents) {
        if (e.dead || e.owner < 0) continue;
        if (e.owner !== pid) {
          if (!sim.hostile(pid, e.owner)) continue;          // allies are left alone
          if (e.kind === 'building') { if (!e.def.wall) foes.push(e); } else if (e.def.dmg) foeArmy += e.def.supply;
          continue;
        }
        if (e.kind === 'building') { blds.push(e); cnt[e.type] = (cnt[e.type] || 0) + 1; if (e.type === 'hq' && e.built) hqs.push(e); }
        else if (e.type === 'worker') workers.push(e); else army.push(e);
      }
      if (!blds.length) return;
      const home = hqs[0] || blds.find(b => !b.def.wall) || blds[0];
      const foeHome = foes.find(e => e.type === 'hq') || foes[0] || { x: sim.W - home.x, y: sim.H - home.y };
      let dx = foeHome.x - home.x, dy = foeHome.y - home.y;
      const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
      let cash = p.cash, oil = p.oil;
      const la = p.lastAttack;
      const threat = la && sim.tick - la.tick < 100 && blds.some(b => Math.hypot(b.x - la.x, b.y - la.y) < 12);

      // --- economy ---
      for (const w of workers) if (w.order.type === 'idle') {
        const o = sim.nearestOre(w.x, w.y, 999, sim.landAt(w.x, w.y));
        if (o) this.cmd({ type: 'gather', ids: [w.id], target: o.id });
      }
      // derricks pump only with a crew: pull miners over until each has cfg.crew
      const taken = new Set(), derricks = blds.filter(b => b.type === 'derrick' && b.built);
      for (const d of derricks) {
        for (let k = d.crew.length + workers.filter(w => w.order.type === 'pump' && w.order.b === d.id && !d.crew.includes(w.id)).length; k < cfg.crew; k++) {
          let best = null, bd = 1e9;
          for (const w of workers) if (w.order.type === 'gather' && !taken.has(w.id)) { const dd = Math.hypot(w.x - d.x, w.y - d.y); if (dd < bd) { bd = dd; best = w; } }
          if (!best) break;
          taken.add(best.id); this.cmd({ type: 'crew', ids: [best.id], target: d.id });
        }
      }
      let queuedWorkers = 0;
      for (const h of hqs) queuedWorkers += h.queue.length;
      for (const h of hqs) {
        if (workers.length + queuedWorkers >= cfg.workers + cfg.crew * derricks.length || h.queue.length >= 2 || cash < U.worker.cash || p.used >= p.cap) continue;
        this.cmd({ type: 'train', building: h.id, utype: 'worker' }); cash -= U.worker.cash; queuedWorkers++;
      }

      // --- construction ---
      const pending = blds.filter(b => !b.built), far = sim.naval ? 9 : 0;     // the whole island is ours to build on
      let reserve = 0, oilReserve = 0, siloSave = false;
      const build = (type, s) => {
        const d = B[type];
        if (cash >= d.cash && oil >= (d.oil || 0)) { this.cmd({ type: 'build', btype: type, tx: s.tx, ty: s.ty }); cash -= d.cash; oil -= d.oil || 0; }
        else reserve = d.cash;
      };
      // defenses fan out across the approach the enemy will come from
      const defSpot = type => {
        const n = cnt[type] || 0, a = (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 0.55, r = type === 'bunker' ? 4 : 6;
        const ux = dx * Math.cos(a) - dy * Math.sin(a), uy = dx * Math.sin(a) + dy * Math.cos(a);
        return this.spot(type, home.x + ux * r, home.y + uy * r, 8);
      };
      // a site whose builder died or was pulled away needs a new one; damaged buildings get mended in quiet moments
      const freeWorker = b => {
        let best = null, bd = 1e9;
        for (const w of workers) if (w.order.type !== 'build') { const d = Math.hypot(w.x - b.x, w.y - b.y); if (d < bd) { bd = d; best = w; } }
        return best;
      };
      const tended = b => workers.some(w => w.order.type === 'build' && (w.order.b === b.id || w.order.q.includes(b.id)));
      const needy = pending.find(b => !tended(b)) || (!threat && cash > 150 && blds.find(b => b.built && b.hp < b.maxHp * 0.7 && !tended(b)));
      const helper = needy && freeWorker(needy);
      if (helper) this.cmd({ type: 'repair', ids: [helper.id], target: needy.id });
      if (hqs.length && pending.length < 2) {
        const ore = sim.nearestOre(home.x, home.y, 999, home.land);
        const oreFar = ore && hqs.every(h => Math.hypot(h.x - ore.x, h.y - ore.y) > 14);
        // farms and expansions come first, but when there is no room for one the build order still goes ahead
        const farmAt = p.cap < R.MAX_FOOD && p.cap - p.used <= cfg.food && !pending.some(b => b.type === 'farm') && this.spot('farm', home.x - dx * 3, home.y - dy * 3, 12 + far);
        const hqAt = !farmAt && oreFar && !pending.some(b => b.type === 'hq') && this.spot('hq', ore.x, ore.y, 7);
        if (farmAt) build('farm', farmAt);
        else if (hqAt) build('hq', hqAt);
        else {
          let planned = false;
          for (const [type, n] of cfg.order) {
            if ((cnt[type] || 0) >= n) continue;
            if (B[type].req && !sim.has(pid, B[type].req)) continue;
            const s = type === 'derrick' ? this.seepSpot(home)
              : R.DEFENSES.includes(type) ? defSpot(type)
              : this.spot(type, home.x, home.y, type === 'shipyard' ? 26 : 13 + far);
            if (!s) continue;
            build(type, s);
            planned = true;
            break;
          }
          // build order finished and cash piling up: a superweapon if rich enough, else more production
          const wantAir = U[p.unique2] && U[p.unique2].from === 'airfield' && sim.has(pid, 'techlab') && !cnt.airfield;
          // late in the game, with a real army in the field, save up for the superweapon
          if (!planned && cfg.silo && (cnt.silo || 0) < (cfg.maxSilo || 1) && sim.tick > cfg.silo && p.used >= (cfg.siloArmy || 60) && sim.has(pid, 'techlab')) {
            if (cash >= B.silo.cash && oil >= B.silo.oil) {
              const s = this.spot('silo', home.x - dx * 4, home.y - dy * 4, 14 + far);
              if (s) { build('silo', s); planned = true; }
            } else { reserve = Math.max(reserve, B.silo.cash); oilReserve = B.silo.oil; planned = true; siloSave = true; }
          }
          if (!planned && cash > 700) {
            const type = wantAir && oil > 200 ? 'airfield' : oil > 150 && (cnt.factory || 0) < cfg.maxFac ? 'factory' : (cnt.barracks || 0) < cfg.maxBar ? 'barracks' : null;
            const s = type && this.spot(type, home.x, home.y, 14 + far);
            if (s) build(type, s);
          }
        }
      }
      if (threat) reserve = oilReserve = 0;

      // --- research --- (before production, or the army would spend every dollar first)
      const labsUsed = new Set();     // one lab takes one research at a time; a second lab lets both lists move at once
      const study = (list, n, spare) => {
        const want = {};
        let next = null;
        for (const k of list.slice(0, n)) { want[k] = (want[k] || 0) + 1; if (p.research[k] < want[k] && !p.busy[k]) { next = k; break; } }
        const hall = next && blds.find(b => b.type === 'techlab' && b.built && !b.res && !labsUsed.has(b.id));
        const spec = hall && R.RESEARCH[next].levels[p.research[next]];
        // saving for the superweapon does not hold research up; saving for the next building does
        if (spec && cash - spec.cash >= (siloSave ? 0 : reserve) + spare && oil - spec.oil >= (siloSave ? 0 : oilReserve) + 50) {
          this.cmd({ type: 'research', building: hall.id, key: next }); cash -= spec.cash; oil -= spec.oil; labsUsed.add(hall.id);
        }
      };
      // the economy comes first: it pays for everything else
      if (!threat && cfg.econ) study(cfg.econOrder || ['mineral', 'petroleum', 'architects', 'mineral', 'petroleum'], cfg.econ, 150);
      if (!threat && cfg.research) study(['weapons', 'armor', 'doctrine', 'weapons', 'armor'], cfg.research, 300);
      // --- production ---
      const tech = sim.has(pid, 'techlab');
      const stage = sim.nearestFree(home.x + dx * 11, home.y + dy * 11);
      let used = p.used;
      // factories get first call on cash so armor is not starved by infantry
      const u2 = U[p.unique2], mix = this.mix;
      const prod = blds.filter(b => b.type === 'factory').concat(blds.filter(b => b.type === 'barracks'), blds.filter(b => b.type === 'airfield' || b.type === 'shipyard'));
      if (sim.naval) prod.sort((a, b) => (b.type === 'shipyard') - (a.type === 'shipyard'));      // no boats, no war: ships come first
      let boats = 0, navy = 0, ground = 0;
      for (const u of army) if (u.type === 'lander') boats++; else if (u.def.nav) navy += u.def.supply; else ground += u.def.supply;
      for (const b of prod) {
        if (!b.built) continue;
        if (!b.rally) this.cmd({ type: 'rally', building: b.id, x: stage.x, y: stage.y });
        if (b.queue.length >= cfg.queue) continue;
        let pick;
        if (b.type === 'airfield') { if (!tech || u2.from !== 'airfield' || this.rnd() < (this.style === 'tech' || this.style === 'raider' ? 0.25 : 0.5)) continue; pick = p.unique2; }
        else if (b.type === 'shipyard') {
          // Landing Craft for the invasion first, then warships for up to a third of the army
          if (army.length > 3 && boats < cfg.boats) { pick = 'lander'; boats++; }
          else if (navy < 4 || navy < used * 0.4) { pick = sim.has(pid, 'factory') && this.rnd() < 0.55 ? 'destroyer' : 'gunboat'; navy += U[pick].supply; }
          else continue;
        }
        else {
          // no more ground troops than the boats can ferry in two trips; leave food for the fleet
          if (sim.naval && ground >= 14 + boats * 14 && cash < 3000) continue;
          const w = Object.assign({}, b.type === 'barracks' ? mix.bar : mix.fac);
          if (!(tech && u2.from === b.type)) delete w.u2;
          if (b.type === 'factory' && !tech) { delete w.artillery; delete w.unique; }
          pick = this.weighted(w);
          if (pick === 'u2') pick = p.unique2; else if (pick === 'unique') pick = p.unique;
        }
        const d = U[pick];
        if (cfg.armyCap && army.length >= cfg.armyCap) break;
        if (used + d.supply > p.cap || oil < (d.oil || 0) || (d.oil && oil - d.oil < oilReserve)) continue;
        if (cash - d.cash < reserve) {
          if (b.type === 'factory') reserve += d.cash;   // save up for armor instead of spending it all on infantry
          continue;
        }
        this.cmd({ type: 'train', building: b.id, utype: pick });
        cash -= d.cash; oil -= d.oil || 0; used += d.supply;
      }

      // --- superweapon ---
      const silo = blds.find(b => b.type === 'silo' && b.built && b.charge >= b.def.charge * R.TPS);
      if (silo && foes.length) {
        // aim where the most enemy buildings sit close together
        let best = foes[0], bn = -1;
        const rad = R.strikeReach(p.strike);
        for (const f of foes) {
          let n = f.type === 'hq' ? 0.5 : 0;
          for (const g of foes) if (Math.hypot(g.x - f.x, g.y - f.y) <= rad) n++;
          if (n > bn) { bn = n; best = f; }
        }
        this.cmd({ type: 'strike', building: silo.id, x: best.x, y: best.y });
      }

      // --- military ---
      const alive = id => sim.byId.has(id);
      for (const id of this.squad) if (!alive(id)) this.squad.delete(id);
      for (const id of this.raid) if (!alive(id)) this.raid.delete(id);
      for (const [k, set] of this.guards) { for (const id of set) if (!alive(id)) set.delete(id); if (!set.size) this.guards.delete(k); }
      const guarding = new Set();
      for (const set of this.guards.values()) for (const id of set) guarding.add(id);
      if (sim.naval) return this.navalWar({ army, foes, home, threat, la, foeArmy, cash, p, blds });
      const busy = u => this.squad.has(u.id) || this.raid.has(u.id) || guarding.has(u.id) || u.order.type === 'man';
      let homeArmy = army.filter(u => !busy(u));
      if (threat && sim.tick - this.lastDefend >= 60) {
        // everyone at home, plus attackers and guards who are close by, turns to meet it
        const ids = army.filter(u => !u.target && !this.raid.has(u.id) && (!busy(u) || Math.hypot(u.x - la.x, u.y - la.y) < 20)).map(u => u.id);
        if (ids.length) this.cmd({ type: 'amove', ids, x: la.x, y: la.y });
        this.lastDefend = sim.tick;
      }

      // outposts: send a detachment to take the nearest ones, then leave it there to hold them
      if (!threat && cfg.posts) {
        const team = sim.teamOf[pid], size = cfg.posts > 1 ? 5 : 4;
        const posts = sim.posts.slice().sort((a, b) => Math.hypot(a.x - home.x, a.y - home.y) - Math.hypot(b.x - home.x, b.y - home.y)).slice(0, cfg.posts);
        for (const po of posts) {
          let set = this.guards.get(po.id);
          if (!set) { set = new Set(); this.guards.set(po.id, set); }
          const ours = po.holder >= 0 && sim.teamOf[po.holder] === team;
          const want = ours && !po.contested ? 2 : size;
          if (set.size > want + 1) for (const id of [...set].slice(want)) { set.delete(id); homeArmy.push(sim.byId.get(id)); }   // held: the rest rejoin the army
          while (set.size < want && homeArmy.length > 2) {
            let bi = -1, bd = 1e9;
            homeArmy.forEach((u, i) => { if (u.def.air) return; const d = Math.hypot(u.x - po.x, u.y - po.y); if (d < bd) { bd = d; bi = i; } });
            if (bi < 0) break;
            set.add(homeArmy[bi].id); homeArmy.splice(bi, 1);
          }
          const go = [...set].map(id => sim.byId.get(id)).filter(u => u.order.type === 'idle' && !u.target && Math.hypot(u.x - po.x, u.y - po.y) > R.POST.radius - 1);
          if (go.length) this.cmd({ type: 'amove', ids: go.map(u => u.id), x: po.x, y: po.y + 2.5 });
        }
      }

      // a supply crate in the middle: the two closest idle units race for it
      if (!threat && cfg.posts && sim.crates && homeArmy.length > 4) {
        const c = sim.ents.find(e => e.kind === 'crate' && !e.dead && e.id !== this.crate && sim.tick - e.born > 60 && e.until - sim.tick > 400 && p.visible[(e.y | 0) * sim.W + (e.x | 0)]);
        if (c) {
          this.crate = c.id;
          const two = homeArmy.filter(u => !u.def.air).sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y)).slice(0, 2);
          this.cmd({ type: 'amove', ids: two.map(u => u.id), x: c.x, y: c.y });
        }
      }

      // a Turtle puts infantry inside its turrets
      if (cfg.man && !this.attacking) {
        for (const t of blds) {
          if (!t.garrison || !t.built) continue;
          let room = t.def.garrison - t.garrison.length - army.filter(u => u.order.type === 'man' && u.order.b === t.id).length;
          while (room-- > 0) {
            let bi = -1, bd = 1e9;
            homeArmy.forEach((u, i) => { if (u.def.armor !== 'inf' || !u.def.dmg) return; const d = Math.hypot(u.x - t.x, u.y - t.y); if (d < bd) { bd = d; bi = i; } });
            if (bi < 0) break;
            this.cmd({ type: 'garrison', ids: [homeArmy[bi].id], target: t.id }); homeArmy.splice(bi, 1);
          }
        }
      }

      // raids: fast units go after derricks and outposts away from the enemy's main force, and come home when hurt
      if (cfg.raid) {
        const raiders = [...this.raid].map(id => sim.byId.get(id));
        if (raiders.length) {
          let hp = 0; for (const u of raiders) hp += u.hp;
          const cx = raiders.reduce((a, u) => a + u.x, 0) / raiders.length, cy = raiders.reduce((a, u) => a + u.y, 0) / raiders.length;
          if (hp < this.raidHp * 0.45) {
            this.cmd({ type: 'move', ids: raiders.map(u => u.id), x: stage.x, y: stage.y });
            this.raid.clear(); this.nextRaid = sim.tick + 45 * R.TPS;
          } else if (raiders.every(u => u.order.type === 'idle' && !u.target)) {
            const t = this.raidTarget(foes, cx, cy, 18);
            if (t) this.cmd({ type: 'amove', ids: raiders.map(u => u.id), x: t.x, y: t.y });
            else { this.cmd({ type: 'move', ids: raiders.map(u => u.id), x: stage.x, y: stage.y }); this.raid.clear(); this.nextRaid = sim.tick + 30 * R.TPS; }
          }
        } else if (!threat && sim.tick >= this.nextRaid && sim.tick >= this.peace) {
          const fast = homeArmy.filter(u => u.def.speed >= 3.4 && u.def.dmg).slice(0, 6);
          const t = fast.length >= 3 && this.raidTarget(foes, home.x, home.y, 1e9);
          if (t) {
            for (const u of fast) this.raid.add(u.id);
            this.raidHp = fast.reduce((a, u) => a + u.hp, 0);
            homeArmy = homeArmy.filter(u => !this.raid.has(u.id));
            this.cmd({ type: 'amove', ids: fast.map(u => u.id), x: t.x, y: t.y });
          }
          this.nextRaid = sim.tick + 20 * R.TPS;
        }
      }

      // the main attack
      const sq = army.filter(u => this.squad.has(u.id));
      let sqSupply = 0;
      for (const u of sq) sqSupply += u.def.supply;
      if (this.attacking) {
        this.peak = Math.max(this.peak, sqSupply);
        if (sq.length && sqSupply < this.peak * cfg.retreat) {
          // beaten: fall back and rebuild instead of feeding the rest in
          this.cmd({ type: 'move', ids: sq.map(u => u.id), x: stage.x, y: stage.y });
          this.squad.clear(); this.attacking = false; this.peak = 0; this.calmUntil = sim.tick + 45 * R.TPS;
          return;
        }
        if (!sq.length) { this.attacking = false; this.peak = 0; this.wave = Math.min(30, this.wave + cfg.grow); }
      }
      let mySupply = 0;
      for (const u of homeArmy) mySupply += u.def.supply;
      // only commit when the force is a match for the enemy army, or we are maxed / rich
      const ready = mySupply >= foeArmy * cfg.edge || p.used >= R.MAX_FOOD - 6 || cash > 2500;
      if (!this.attacking && !threat && homeArmy.length >= this.wave && sim.tick >= cfg.minTick && sim.tick >= this.peace && sim.tick >= this.calmUntil && ready) {
        this.attacking = true; this.peak = 0;
        for (const u of homeArmy) this.squad.add(u.id);
      } else if (this.attacking && !threat && homeArmy.length >= Math.max(4, this.wave >> 1)) {
        for (const u of homeArmy) this.squad.add(u.id);
      }
      if (this.attacking && foes.length) {
        const now = army.filter(u => this.squad.has(u.id));
        if (now.length) {
          let cx = 0, cy = 0;
          for (const u of now) { cx += u.x; cy += u.y; }
          cx /= now.length; cy /= now.length;
          let tgt = foes[0], bd = 1e9;
          for (const f of foes) { const d = Math.hypot(f.x - cx, f.y - cy); if (d < bd) { bd = d; tgt = f; } }
          const ids = now.filter(u => u.order.type === 'idle' && !u.target).map(u => u.id);
          if (ids.length) this.cmd({ type: 'amove', ids, x: tgt.x, y: tgt.y });
        }
      }
    }
    // War between islands. The fleet (warships and armed aircraft) shells the coast; Landing Craft carry the ground troops
    // over, one landing at a time: gather and load, sail to a quiet beach near the target, storm ashore.
    navalWar({ army, foes, home, threat, la, foeArmy, cash, p, blds }) {
      const sim = this.sim, cfg = this.cfg, ids = us => us.map(u => u.id), D = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      const at = u => sim.landAt(u.x, u.y), load = b => b.cargo.length;
      const landers = army.filter(u => u.type === 'lander'), fleet = army.filter(u => u.def.dmg && (u.def.nav || u.def.air)), troops = army.filter(u => u.def.dmg && !u.def.nav && !u.def.air);
      const free = u => u.order.type === 'idle' && !u.target;
      for (const id of this.holders) if (!sim.byId.has(id)) this.holders.delete(id);

      if (threat && sim.tick - this.lastDefend >= 60) {
        const k = sim.landAt(sim.nearestFree(la.x, la.y).x, sim.nearestFree(la.x, la.y).y);
        const go = fleet.filter(u => !u.target && D(u, la) < 40).concat(troops.filter(u => !u.target && at(u) === k && u.order.type !== 'board'));
        if (go.length) this.cmd({ type: 'amove', ids: ids(go), x: la.x, y: la.y });
        this.lastDefend = sim.tick;
      }

      // when to go to war: the same rules as on land
      let sup = 0;
      for (const u of fleet.concat(troops)) sup += u.def.supply;
      for (const b of landers) for (const v of b.cargo) sup += v.def.supply;
      if (this.attacking) {
        this.peak = Math.max(this.peak, sup);
        if (sup < this.peak * cfg.retreat) {
          this.attacking = false; this.peak = 0; this.calmUntil = sim.tick + 45 * R.TPS; this.wave = Math.min(30, this.wave + cfg.grow);
          if (fleet.length) this.cmd({ type: 'move', ids: ids(fleet), x: home.x, y: home.y });
        }
      } else {
        const ready = sup >= foeArmy * cfg.edge || p.used >= R.MAX_FOOD - 6 || cash > 2500;
        if (!threat && landers.length && troops.length + fleet.length >= this.wave && sim.tick >= cfg.minTick && sim.tick >= this.peace && sim.tick >= this.calmUntil && ready) { this.attacking = true; this.peak = 0; }
      }

      // the fleet works its way along the enemy's coast
      const idleFleet = fleet.filter(free);
      if (this.attacking && foes.length && idleFleet.length) {
        let cx = 0, cy = 0;
        for (const u of idleFleet) { cx += u.x; cy += u.y; }
        const c = { x: cx / idleFleet.length, y: cy / idleFleet.length };
        const near = foes.slice().sort((a, b) => D(a, c) - D(b, c)), t = D(near[0], c) > 14 ? near[0] : near[(this.rnd() * Math.min(6, near.length)) | 0];
        this.cmd({ type: 'amove', ids: ids(idleFleet), x: t.x, y: t.y });
      }

      // troops already ashore fight for the island they are on
      const foeLands = new Set(foes.map(f => f.land));
      const stranded = [], going = new Set(this.op ? this.op.load.flatMap(l => l.ids) : []);
      const byLand = new Map();
      for (const u of troops) {
        if (!free(u) || this.holders.has(u.id) || (going.has(u.id) && this.op.phase === 'load')) continue;
        const k = at(u);
        if (foeLands.has(k)) { if (!byLand.has(k)) byLand.set(k, []); byLand.get(k).push(u); }
        else stranded.push(u);
      }
      for (const [k, us] of byLand) {
        let t = null, bd = 1e9;
        for (const f of foes) if (f.land === k) { const d = D(f, us[0]); if (d < bd) { bd = d; t = f; } }
        if (t) this.cmd({ type: 'amove', ids: ids(us), x: t.x, y: t.y });
      }

      // landings
      const op = this.op;
      if (op) {
        const boats = op.boats.map(id => sim.byId.get(id)).filter(Boolean);
        if (op.phase === 'load') {
          const wait = op.load.filter(l => sim.byId.has(l.boat)).map(l => ({ boat: l.boat, ids: l.ids.filter(id => sim.byId.has(id)) })).filter(l => l.ids.length);
          const late = sim.tick - op.t0 > 70 * R.TPS;
          if (!boats.length || (late && !boats.some(load))) { this.op = null; return; }
          if (wait.length && !late) {
            for (const l of wait) { const g = l.ids.filter(id => sim.byId.get(id).order.type !== 'board'); if (g.length && sim.tick % 40 < cfg.period) this.cmd({ type: 'load', ids: g, target: l.boat }); }
          } else {
            op.phase = 'sail'; op.t0 = sim.tick;
            if (late) for (const l of wait) this.cmd({ type: 'stop', ids: l.ids });
            boats.filter(load).forEach((b, i) => this.cmd({ type: 'drop', ids: [b.id], x: op.x + (i % 3 - 1) * 1.5 * (i > 0), y: op.y + (i > 2 ? 1.5 : 0) }));
          }
        } else {
          const full = boats.filter(load);
          if (!full.length || sim.tick - op.t0 > 120 * R.TPS) {
            if (op.post) {
              const ashore = op.load.flatMap(l => l.ids).filter(id => sim.byId.has(id));
              for (const id of ashore) this.holders.add(id);
              if (ashore.length) this.cmd({ type: 'amove', ids: ashore, x: op.post.x, y: op.post.y + 2 });
            }
            this.op = null;
          } else for (const b of full) if (b.order.type === 'idle') this.cmd({ type: 'drop', ids: [b.id], x: op.x, y: op.y });
        }
        return;
      }
      const ready = landers.filter(b => !load(b) && b.order.type === 'idle');
      if (threat || !ready.length || !stranded.length) return;
      // who goes: the largest group waiting on one island
      const groups = new Map();
      for (const u of stranded) { const k = at(u); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(u); }
      let group = [];
      for (const g of groups.values()) if (g.length > group.length) group = g;
      let post = null, target = null, n = 99;
      if (this.attacking && foes.length) {
        target = foes.slice().sort((a, b) => D(a, home) - D(b, home))[0];
        target = foes.find(f => f.type === 'hq' && f.land === target.land) || target;
        // go in force: a boatload at a time only feeds their turrets. After two minutes of waiting, go with what there is.
        if (!this.waitFrom) this.waitFrom = sim.tick;
        const patient = sim.tick - this.waitFrom < 120 * R.TPS;
        if (group.length < (patient ? 7 * cfg.boats : 5) || (patient && ready.length < cfg.boats)) return;
        this.waitFrom = 0;
      } else if (cfg.posts && sim.tick > Math.max(3600, this.nextPost || 0) && group.length >= 5) {
        const team = sim.teamOf[this.pid];
        post = sim.posts.filter(po => !(po.holder >= 0 && sim.teamOf[po.holder] === team)).sort((a, b) => D(a, home) - D(b, home)).slice(0, cfg.posts)[0];
        if (!post || (sim.tick < this.peace && post.holder >= 0)) return;
        target = post; n = 4; this.nextPost = sim.tick + 75 * R.TPS;
      }
      if (!target) return;
      const beach = this.beach(target, home, blds, foes);
      if (!beach) return;
      group.sort((a, b) => D(a, ready[0]) - D(b, ready[0]));
      const loads = [];
      for (const b of ready) {
        const l = { boat: b.id, ids: [] };
        let room = b.def.cap;
        for (let i = 0; i < group.length && room > 0 && n > 0;) { const s = sim.slots(group[i]); if (s <= room) { room -= s; n--; l.ids.push(group.splice(i, 1)[0].id); } else i++; }
        if (l.ids.length) { loads.push(l); this.cmd({ type: 'load', ids: l.ids, target: b.id }); }
      }
      if (loads.length) this.op = { phase: 'load', t0: sim.tick, boats: loads.map(l => l.boat), load: loads, x: beach.x, y: beach.y, post };
    }
    // a landing place on the target's island: close to it, out of its turrets' reach if possible, and not too long a trip
    beach(t, home, blds, foes) {
      const guns = foes.filter(f => f.def.dmg);
      let best = null, bs = 1e9;
      for (const s of this.sim.shore) {
        if (s.land !== t.land) continue;
        const d = Math.hypot(s.x - t.x, s.y - t.y);
        let c = d + 0.15 * Math.hypot(s.x - home.x, s.y - home.y);
        for (const g of guns) if (Math.hypot(g.x - s.x, g.y - s.y) < g.def.range + 2) c += 8;
        if (c < bs) { bs = c; best = s; }
      }
      return best;
    }
    // Something worth hitting with a fast squad: an enemy derrick or outpost, the farther from their HQs the better.
    raidTarget(foes, x, y, maxD) {
      const sim = this.sim, hqs = foes.filter(f => f.type === 'hq');
      const cands = foes.filter(f => f.type === 'derrick' || f.type === 'farm' || f.type === 'hq')
        .concat(sim.posts.filter(po => po.holder >= 0 && sim.hostile(this.pid, po.holder)));
      let best = null, bs = -1e9;
      for (const c of cands) {
        const d = Math.hypot(c.x - x, c.y - y);
        if (d > maxD) continue;
        const safe = hqs.length ? Math.min(...hqs.map(h => Math.hypot(h.x - c.x, h.y - c.y))) : 0;
        // derricks and outposts first; an HQ only when nothing else is left (its Workers are the real target)
        const s = (c.type === 'derrick' ? 12 : c.kind === 'post' ? 10 : c.type === 'farm' ? 2 : -10) + safe * 0.6 - d * 0.25;
        if (s > bs) { bs = s; best = c; }
      }
      return best;
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
