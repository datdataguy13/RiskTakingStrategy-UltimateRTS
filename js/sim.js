// Deterministic game simulation. No DOM access: runs in the browser or in Node.
// All player/AI actions enter through sim.command(cmd) and are applied on the
// next tick, which is what lets this be driven over a network later (lockstep).
(function (G) {
  'use strict';
  const R = G.RTS, TPS = R.TPS;
  const DX = [1, -1, 0, 0, 1, 1, -1, -1], DY = [0, 0, 1, -1, 1, -1, 1, -1];

  function rng32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  R.rng32 = rng32;
  const fin = Number.isFinite;

  function noiseGrid(rnd, size, cell) {
    const n = Math.ceil(size / cell) + 2, g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    return function (x, y) {
      const fx = x / cell, fy = y / cell, ix = fx | 0, iy = fy | 0;
      let tx = fx - ix, ty = fy - iy;
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const a = g[iy * n + ix], b = g[iy * n + ix + 1], c = g[(iy + 1) * n + ix], d = g[(iy + 1) * n + ix + 1];
      return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
    };
  }

  R.noiseGrid = noiseGrid;

  class Sim {
    constructor(o) {
      const W = this.W = this.H = o.size || (o.players.length > 2 ? 96 : (R.THEMES[o.theme] || {}).naval ? 80 : 72), N = W * W;
      this.seed = o.seed | 0;
      this.theme = R.THEMES[o.theme] ? o.theme : 'grass';
      this.naval = !!R.THEMES[this.theme].naval;   // islands: ships, shipyards, landings
      this.road = null;
      this.tick = 0; this.nextId = 1;
      this.ents = []; this.byId = new Map(); this.proj = []; this.strikes = []; this.posts = [];
      this.events = []; this.cmdQ = [];
      this.reveals = []; this.storm = 0; this.crates = 0;
      this.powers = true;                 // commander powers in play (story missions switch them off)
      this.wild = o.mapEvents ? { rnd: rng32((o.seed | 0) ^ 0x1b873593), next: R.EVENTS.first * TPS } : null;
      this.script = null; this.outcome = null;   // campaign and survival (missions.js): runs every tick; outcome ends the match
      this.winner = -1; this.dirty = true; this.anyDead = false; this.fogV = 0;
      this.terrain = new Uint8Array(N);   // 0 grass, 1 water, 2 trees, 3 rock
      this.block = new Uint8Array(N);     // 1 = impassable (terrain, buildings, ore); 2 + team = that team's gate
      this.nav = new Uint8Array(N);       // the same for ships: 0 on open water
      this.land = new Uint8Array(N);      // islands: which island each walkable tile belongs to (0 elsewhere, and on other maps)
      this.shore = [];                    // islands: walkable tiles beside the sea
      this._g = new Float32Array(N); this._from = new Int32Array(N);
      this._st = new Uint32Array(N); this._cl = new Uint32Array(N); this._stamp = 0;
      this._hf = []; this._hi = [];
      this._head = new Int32Array(N); this._nxt = []; this._sight = new Map(); this.flashes = [];

      // Players on the same team are allies: they share vision and never shoot each other.
      // With no team given, everyone is on their own side.
      const fog = new Map(), taken = new Set();
      this.players = o.players.map((pl, i) => {
        const f = R.FACTIONS[pl.faction], team = Number.isInteger(pl.team) ? pl.team : i;
        if (!fog.has(team)) fog.set(team, { visible: new Uint8Array(N), explored: new Uint8Array(N) });
        const color = [f.color, f.alt].concat(R.COLORS).find(c => !taken.has(c)) || f.color;
        taken.add(color);
        return {
          id: i, team, faction: pl.faction, name: f.name, label: pl.name || '', defs: R.makeDefs(pl.faction), unique: f.unique, unique2: f.unique2,
          hull: f.hull, emblem: f.emblem, strike: f.strike, doctrine: f.doctrine,
          color, cash: R.START_CASH, oil: 0, used: 0, cap: 0, alive: true, ai: !!pl.ai,
          visible: fog.get(team).visible, explored: fog.get(team).explored, lastAttack: null, cp: 0, cool: {},
          ban: Array.isArray(pl.ban) ? pl.ban.slice() : null,   // building types this player may not build (challenges)
          research: { weapons: 0, armor: 0, doctrine: 0, mineral: 0, petroleum: 0, architects: 0, fortify: 0 }, busy: {},
          stats: { cash: 0, oil: 0, spent: 0, built: 0, unitsLost: 0, bldLost: 0, killValue: 0, lostValue: 0, unitsKilled: 0, bldKilled: 0, strikeBld: 0 }
        };
      });
      this.teamOf = this.players.map(p => p.team);

      this.genMap();
      this.recalc();
      this.updateFog();
    }

    // ---------- map ----------
    genMap() {
      const W = this.W, H = this.H, t = this.terrain, n = this.players.length, four = n > 2;
      // Two players: the map is a point mirror of itself. Three or four: it is mirrored left-right and
      // top-bottom, so all four corners are identical. Resources are laid out for the top-left corner.
      const syms = four ? [p => p, p => [W - 2 - p[0], p[1]], p => [p[0], H - 2 - p[1]], p => [W - 2 - p[0], H - 2 - p[1]]]
        : [p => p, p => [W - 2 - p[0], H - 2 - p[1]]];
      const mid = W / 2 - 1;
      const isl = this.naval;
      const ORE = isl ? (four ? [[12, 4, 9000], [4, 12, 9000], [22, 8, 10000], [8, 22, 10000], [mid, mid, 14000]]
        : [[12, 4, 9000], [4, 12, 9000], [22, 8, 10000], [8, 22, 10000], [W - 8, 6, 9000], [mid, mid, 14000]]) : four ? [[12, 4, 6000], [4, 12, 6000], [30, 7, 8000], [7, 30, 8000], [mid, 20, 8000], [20, mid, 8000], [mid, mid, 14000]]
        : [[12, 4, 6000], [4, 12, 6000], [30, 7, 8000], [7, 30, 8000], [35, 35, 10000]];
      const SEEP = isl ? [[13, 9], [9, 13], [18, 17], [mid + 5, mid - 5]] : four ? [[13, 9], [9, 13], [34, 18], [18, 34]] : [[13, 9], [9, 13], [34, 18], [18, 40]];
      const spread = (list) => {
        const out = [], seen = new Set();
        for (const o of list) for (const f of syms) {
          const m = f(o), k = m[0] + ',' + m[1];
          if (!seen.has(k)) { seen.add(k); out.push([m[0], m[1], o[2]]); }
        }
        return out;
      };
      // Expansions shift a few tiles from match to match. The ore and oil by each HQ stay put, and so does
      // anything sitting on a mirror line (moving it would split it in two).
      const jr = rng32(this.seed ^ 0x2545f491);
      const jitter = list => list.map((o, i) => {
        if (isl) return i < 2 || i > 3 || list === SEEP ? o : [o[0] + ((jr() * 5) | 0) - 2, o[1] + ((jr() * 5) | 0) - 2, o[2]];
        const dx = ((jr() * 7) | 0) - 3, dy = ((jr() * 7) | 0) - 3;
        if (i < 2 || syms.slice(1).some(f => { const m = f(o); return Math.hypot(m[0] - o[0], m[1] - o[1]) < 8; })) return o;
        return [o[0] + dx, o[1] + dy, o[2]];
      });
      const ores = spread(jitter(ORE)), seeps = spread(jitter(SEEP));
      // outposts: in a duel, the two empty corners; with four players, the middle of each edge
      const posts = spread(four ? [[mid, 5], [5, mid]] : [[W - 12, 10]]);
      // the same mirrors for points rather than 2x2 tiles
      const psyms = four ? [p => p, p => [W - p[0], p[1]], p => [p[0], H - p[1]], p => [W - p[0], H - p[1]]] : [p => p, p => [W - p[0], H - p[1]]];
      // corners: HQ tile, where the first workers stand, and the spot paths are checked from
      const C = [
        { hq: [6, 6], wx: 5.5, wy: 9.5, dx: 1 }, { hq: [W - 9, H - 9], wx: W - 5.5, wy: H - 9.5, dx: -1 },
        { hq: [W - 9, 6], wx: W - 5.5, wy: 9.5, dx: -1 }, { hq: [6, H - 9], wx: 5.5, wy: H - 9.5, dx: 1 }
      ];
      // which corner each player gets: with exactly two teams, allies start on the same side of the map
      const teams = []; for (const p of this.players) if (!teams.includes(p.team)) teams.push(p.team);
      const side = teams.length === 2 ? [[0, 3], [1, 2]] : null, used = new Set();
      const corner = this.players.map(p => {
        let c = side ? side[teams.indexOf(p.team)].shift() : undefined;
        if (c === undefined || used.has(c)) c = [0, 1, 2, 3].find(k => !used.has(k));
        used.add(c);
        return C[c];
      });
      const bases = four ? C : C.slice(0, 2);
      // Islands: a big one in each used corner, one in the middle, and a small one around every outpost. [x, y, radius]
      const isles = !isl ? [] : bases.map(b => [b.hq[0] < W / 2 ? 12 : W - 12, b.hq[1] < H / 2 ? 12 : H - 12, 17]).concat([[W / 2, H / 2, 8.5]], posts.map(o => [o[0] + 1, o[1] + 1, 7.5]));

      for (let attempt = 0; attempt < 30; attempt++) {
        const rnd = rng32(this.seed + attempt * 7919);
        const n1 = noiseGrid(rnd, W, 9), n2 = noiseGrid(rnd, W, 6);
        const th = R.THEMES[this.theme];
        const water = attempt < 20 ? th.water : 0, trees = attempt < 25 ? th.trees : 2;
        // oases: a few lakes per corner, clear of the bases, the resources and the middle of the map
        const lakes = [];
        if (th.lakes && attempt < 20) {
          const keep = bases.map(b => [b.hq[0] + 1.5, b.hq[1] + 1.5]), res = ores.concat(seeps, posts).map(o => [o[0] + 1, o[1] + 1]);
          for (let k = 0, tries = 0; k < th.lakes && tries < 80; tries++) {
            const x = 4 + rnd() * (W - 8), y = 4 + rnd() * (H - 8), r = 2.5 + rnd() * 2;
            const near = (pts, d) => pts.some(q => Math.hypot(q[0] - x, q[1] - y) < d);
            if (Math.hypot(x - W / 2, y - H / 2) < W * 0.22 || near(keep, 15 + r) || near(res, 5 + r) || near(lakes, 9 + r)) continue;
            if (four && (Math.abs(x - W / 2) < r + 4 || Math.abs(y - H / 2) < r + 4)) continue;
            for (const f of psyms) { const m = f([x, y]); lakes.push([m[0], m[1], r]); }
            k++;
          }
        }
        const lake = (x, y) => { for (const l of lakes) if (Math.hypot(x + 0.5 - l[0], y + 0.5 - l[1]) < l[2] * (0.7 + 0.6 * n1(x, y))) return true; return false; };
        const sea = (x, y) => { for (const q of isles) if (Math.hypot(x + 0.5 - q[0], y + 0.5 - q[1]) < q[2] + (n1(x, y) - 0.5) * 6) return false; return true; };
        const pick = (x, y) => isl ? (sea(x, y) ? 1 : n2(x, y) > trees ? 2 : rnd() < th.rock ? 3 : 0) : n1(x, y) < water || (lakes.length && lake(x, y)) ? 1 : n2(x, y) > trees ? 2 : rnd() < th.rock ? 3 : 0;
        if (four) {
          for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) {
            const v = pick(x, y), x2 = W - 1 - x, y2 = H - 1 - y;
            t[y * W + x] = v; t[y * W + x2] = v; t[y2 * W + x] = v; t[y2 * W + x2] = v;
          }
        } else {
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const i = y * W + x, m = (H - 1 - y) * W + (W - 1 - x);
            if (i > m) continue;
            const v = pick(x, y);
            t[i] = v; t[m] = v;
          }
        }
        const clear = (cx, cy, r) => {
          for (let y = Math.max(0, (cy - r) | 0); y <= Math.min(H - 1, cy + r); y++)
            for (let x = Math.max(0, (cx - r) | 0); x <= Math.min(W - 1, cx + r); x++)
              if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) t[y * W + x] = 0;
        };
        for (const b of bases) clear(b.hq[0] + 1.5, b.hq[1] + 1.5, 10);
        for (const o of ores) clear(o[0] + 1, o[1] + 1, 3.6);
        for (const s of seeps) clear(s[0] + 1, s[1] + 1, 3.6);
        for (const o of posts) clear(o[0] + 1, o[1] + 1, R.POST.radius + 1);
        // Open up narrow gaps: a passage under 3 tiles wide between two obstacles gets its walls knocked back,
        // so armies are not funnelled single file. Works from a snapshot, so the map stays symmetric.
        for (let pass = 0; pass < 6; pass++) {
          const snap = t.slice(), open = [];
          const scan = (len, at) => {
            for (let i = 0; i < len;) {
              if (snap[at(i)]) { i++; continue; }
              let j = i; while (j < len && !snap[at(j)]) j++;
              if (j - i < 3) { if (i > 0) open.push(at(i - 1)); if (j < len) open.push(at(j)); }
              i = j;
            }
          };
          for (let y = 0; y < H; y++) scan(W, i => y * W + i);
          for (let x = 0; x < W; x++) scan(H, i => i * W + x);
          if (!open.length) break;
          for (const k of open) t[k] = 0;
        }
        if (isl) this.tidyCoast();
        for (let i = 0; i < t.length; i++) this.block[i] = t[i] ? 1 : 0;
        // every base and resource must be reachable from the first corner
        let ok = true;
        // (islands: only what is on the first corner's own island)
        const targets = isl ? ORE.slice(0, 4).concat(SEEP.slice(0, 3)).map(o => [o[0] + 1, o[1] + 1]) : bases.slice(1).map(b => [b.wx, b.wy + (b.wy < H / 2 ? 1 : -1)]).concat(ores.map(o => [o[0] + 1, o[1] + 1]), seeps.map(s => [s[0] + 1, s[1] + 1]), posts.map(o => [o[0] + 1, o[1] + 1]));
        for (const g of targets) {
          if (!this.findPath(9.5, 10.5, { x0: g[0], y0: g[1], x1: g[0], y1: g[1] }, 2.5).reached) { ok = false; break; }
        }
        if (ok) break;
      }

      // Flip the finished map left-right and/or top-bottom, so who starts in which corner changes from match to match.
      const fr = rng32(this.seed ^ 0x68e31da4), fx = fr() < 0.5, fy = fr() < 0.5;
      if (fx || fy) {
        const snap = t.slice();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) t[y * W + x] = snap[(fy ? H - 1 - y : y) * W + (fx ? W - 1 - x : x)];
        for (let i = 0; i < t.length; i++) this.block[i] = t[i] ? 1 : 0;
      }
      for (let i = 0; i < t.length; i++) this.nav[i] = t[i] === 1 ? 0 : 1;
      if (isl) this.nameIslands();
      const ftx = (x, w) => fx ? W - w - x : x, fty = (y, h) => fy ? H - h - y : y;
      const fpx = x => fx ? W - x : x, fpy = y => fy ? H - y : y;
      for (const o of ores) this.addNode('ore', ftx(o[0], 2), fty(o[1], 2), o[2]);
      for (const s of seeps) this.addNode('seep', ftx(s[0], 2), fty(s[1], 2), 0);
      for (const o of posts) this.posts.push(this.addNode('post', ftx(o[0], 2), fty(o[1], 2), 0));
      this.players.forEach((p, i) => {
        const c0 = corner[i], c = { hq: [ftx(c0.hq[0], 3), fty(c0.hq[1], 3)], wx: fpx(c0.wx), wy: fpy(c0.wy), dx: fx ? -c0.dx : c0.dx };
        p.home = { x: c.hq[0] + 1.5, y: c.hq[1] + 1.5 };
        this.addBuilding('hq', i, c.hq[0], c.hq[1], true);
        for (let k = 0; k < 5; k++) this.addUnit('worker', i, c.wx + k * c.dx, c.wy);
      });
      for (const u of this.ents) if (u.kind === 'unit') this.autoGather(u);
      // cosmetic supply road linking the two bases of a duel
      if (isl) for (const p of this.players) {      // you know your own island
        const k = this.landAt(p.home.x, p.home.y);
        for (let i = 0; i < t.length; i++) if (this.land[i] === k) for (const d of [0, 1, -1, W, -W]) if (i + d >= 0 && i + d < t.length) p.explored[i + d] = 1;
      }
      if (!four && !isl) {
        this.roadFrom = { x: fpx(9.5), y: fpy(10.5) };
        const gx = fpx(W - 9.5), gy = fpy(H - 10.5);
        this.road = this.findPath(this.roadFrom.x, this.roadFrom.y, { x0: gx, y0: gy, x1: gx, y1: gy }, 1.5).path;
      }
    }

    // Islands: turn ponds into land, so all water is one sea, and keep trees and rocks off the beaches.
    tidyCoast() {
      const W = this.W, H = this.H, t = this.terrain, seen = new Uint8Array(t.length);
      let best = [];
      for (let i = 0; i < t.length; i++) if (t[i] === 1 && !seen[i]) {
        const part = [i]; seen[i] = 1;
        for (let k = 0; k < part.length; k++) this.around(part[k], j => { if (t[j] === 1 && !seen[j]) { seen[j] = 1; part.push(j); } });
        if (part.length > best.length) best = part;
      }
      const sea = new Uint8Array(t.length);
      for (const i of best) sea[i] = 1;
      for (let i = 0; i < t.length; i++) if (t[i] === 1 && !sea[i]) t[i] = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (t[y * W + x] > 1)
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < H && sea[(y + dy) * W + x + dx]) t[y * W + x] = 0;
    }
    around(i, f) { const W = this.W, x = i % W; if (x > 0) f(i - 1); if (x < W - 1) f(i + 1); if (i >= W) f(i - W); if (i < W * this.H - W) f(i + W); }
    nameIslands() {
      const t = this.terrain, W = this.W;
      let n = 0;
      for (let i = 0; i < t.length; i++) if (!t[i] && !this.land[i] && n < 255) {
        const part = [i]; this.land[i] = ++n;
        for (let k = 0; k < part.length; k++) this.around(part[k], j => { if (!t[j] && !this.land[j]) { this.land[j] = n; part.push(j); } });
      }
      for (let i = 0; i < t.length; i++) if (!t[i]) { let wet = false; this.around(i, j => { if (t[j] === 1) wet = true; }); if (wet) this.shore.push({ x: i % W + 0.5, y: ((i / W) | 0) + 0.5, land: this.land[i] }); }
    }
    landAt(x, y) { return this.land[(y | 0) * this.W + (x | 0)]; }

    // ---------- entities ----------
    addUnit(type, owner, x, y) {
      const d = this.players[owner].defs.units[type];
      const u = { id: this.nextId++, kind: 'unit', type, owner, def: d, x, y, px: x, py: y, hp: d.hp, maxHp: d.hp,
        facing: owner ? Math.PI : 0, order: { type: 'idle' }, path: null, pi: 0, target: 0, cd: 0, carry: 0, repath: 0, chute: 0, cargo: d.cap ? [] : null,
        xp: 0, rank: 0, dead: false };
      this.ents.push(u); this.byId.set(u.id, u); this.dirty = true;
      return u;
    }
    addBuilding(type, owner, tx, ty, built) {
      const d = this.players[owner].defs.buildings[type];
      const b = { id: this.nextId++, kind: 'building', type, owner, def: d, tx, ty, w: d.w, h: d.h,
        x: tx + d.w / 2, y: ty + d.h / 2, hp: built ? d.hp : d.hp * 0.1, maxHp: d.hp, built: !!built, progress: built ? 1 : 0,
        queue: [], rally: null, cd: 0, target: 0, facing: 0, seep: 0, work: -9, res: null, charge: 0, dead: false };
      if (type === 'derrick') {
        const s = this.seepAt(tx, ty);
        if (s) { s.covered = true; b.seep = s.id; }
        b.crew = [];         // ids of the Workers pumping it, in arrival order
      }
      if (this.naval) b.land = this.landAt(b.x, b.y);
      if (d.garrison) b.garrison = [];   // infantry inside, off the map like transport passengers
      this.setBlock(tx, ty, d.w, d.h, d.gate ? 2 + this.teamOf[owner] : 1);
      this.ents.push(b); this.byId.set(b.id, b); this.dirty = true;
      return b;
    }
    addNode(kind, tx, ty, amount) {
      const n = { id: this.nextId++, kind, type: kind, owner: -1, tx, ty, w: 2, h: 2, x: tx + 1, y: ty + 1, amount, covered: false, dead: false };
      // an outpost is never owned (nothing can shoot it): holder is the player collecting from it, capTeam the side whose claim prog measures
      if (kind === 'post') { n.holder = -1; n.capTeam = -1; n.prog = 0; n.contested = false; }
      if (this.naval) n.land = this.landAt(n.x, n.y);
      if (kind === 'ore' || kind === 'post') this.setBlock(tx, ty, 2, 2, 1);
      this.ents.push(n); this.byId.set(n.id, n);
      return n;
    }
    setBlock(tx, ty, w, h, v) {
      for (let y = ty; y < ty + h; y++) for (let x = tx; x < tx + w; x++) this.block[y * this.W + x] = v;
    }
    seepAt(tx, ty) {
      for (const e of this.ents) if (e.kind === 'seep' && e.tx === tx && e.ty === ty) return e;
      return null;
    }
    has(pid, type) {
      for (const e of this.ents) if (e.owner === pid && e.kind === 'building' && e.type === type && e.built && !e.dead) return true;
      return false;
    }
    hostile(a, b) { return a >= 0 && b >= 0 && this.teamOf[a] !== this.teamOf[b]; }
    // Where a unit can go: ships on water, everyone else on open ground and through their own side's gates.
    // With no unit given, gates count as shut.
    grid(u) { return u && u.def.nav ? this.nav : this.block; }
    pass(u) { return u ? 2 + this.teamOf[u.owner] : -1; }
    blocked(x, y, u) {
      const tx = x | 0, ty = y | 0;
      if (x < 0 || y < 0 || tx >= this.W || ty >= this.H) return true;
      const v = this.grid(u)[ty * this.W + tx];
      return v !== 0 && v !== this.pass(u);
    }
    rectOf(e) {
      return e.kind === 'unit' ? { x0: e.x, y0: e.y, x1: e.x, y1: e.y } : { x0: e.tx, y0: e.ty, x1: e.tx + e.w, y1: e.ty + e.h };
    }
    rectDist(px, py, e) {
      const dx = Math.max(e.tx - px, 0, px - (e.tx + e.w)), dy = Math.max(e.ty - py, 0, py - (e.ty + e.h));
      return Math.hypot(dx, dy);
    }
    // distance from a point to the edge of an entity
    dist(px, py, t) {
      return t.kind === 'unit' ? Math.max(0, Math.hypot(t.x - px, t.y - py) - t.def.r) : this.rectDist(px, py, t);
    }
    canSee(pid, t) { return this.players[pid].visible[(t.y | 0) * this.W + (t.x | 0)] === 1; }
    nearestFree(x, y, u) {
      const W = this.W, H = this.H, block = this.grid(u), pass = this.pass(u), shut = i => block[i] !== 0 && block[i] !== pass, cx = Math.min(W - 1, Math.max(0, x | 0)), cy = Math.min(H - 1, Math.max(0, y | 0));
      if (!shut(cy * W + cx)) return { x: Math.min(W - 0.01, Math.max(0, x)), y: Math.min(H - 0.01, Math.max(0, y)) };
      for (let r = 1; r < 30; r++) {
        let best = null, bd = 1e9;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = cx + dx, ty = cy + dy;
          if (tx < 0 || ty < 0 || tx >= W || ty >= H || shut(ty * W + tx)) continue;
          const d = Math.hypot(tx + 0.5 - x, ty + 0.5 - y);
          if (d < bd) { bd = d; best = { x: tx + 0.5, y: ty + 0.5 }; }
        }
        if (best) return best;
      }
      return { x, y };
    }
    nearestOre(x, y, maxD, land) {      // land: only on that island
      let best = null, bd = maxD;
      for (const e of this.ents) if (e.kind === 'ore' && !e.dead && (!land || e.land === land)) { const d = Math.hypot(e.x - x, e.y - y); if (d < bd) { bd = d; best = e; } }
      return best;
    }
    nearestHQ(u) {
      let best = null, bd = 1e9;
      const land = this.naval && this.landAt(u.x, u.y);
      for (const e of this.ents) if (e.owner === u.owner && e.type === 'hq' && e.built && !e.dead) { const d = Math.hypot(e.x - u.x, e.y - u.y) + (land && e.land !== land ? 500 : 0); if (d < bd) { bd = d; best = e; } }
      return best;
    }

    // ---------- pathfinding (A*, 8-way, no corner cutting) ----------
    // goal is a rect in tile coords; search ends at a tile whose centre is within gd of it.
    // Unreachable goals yield a path to the closest reachable tile.
    findPath(sx, sy, goal, gd, exact, u) {
      const W = this.W, H = this.H, block = this.grid(u), pass = this.pass(u), shut = i => block[i] !== 0 && block[i] !== pass, g = this._g, from = this._from, st = this._st, cl = this._cl;
      const hf = this._hf, hi = this._hi, stamp = ++this._stamp;
      let hn = 0;
      const push = (i, f) => {
        let c = hn++;
        while (c > 0) { const p = (c - 1) >> 1; if (hf[p] <= f) break; hf[c] = hf[p]; hi[c] = hi[p]; c = p; }
        hf[c] = f; hi[c] = i;
      };
      const pop = () => {
        const top = hi[0]; hn--;
        if (hn > 0) {
          const f = hf[hn], i = hi[hn]; let c = 0;
          for (;;) { let k = 2 * c + 1; if (k >= hn) break; if (k + 1 < hn && hf[k + 1] < hf[k]) k++; if (hf[k] >= f) break; hf[c] = hf[k]; hi[c] = hi[k]; c = k; }
          hf[c] = f; hi[c] = i;
        }
        return top;
      };
      const hfun = (i) => {
        const x = (i % W) + 0.5, y = ((i / W) | 0) + 0.5;
        return Math.hypot(Math.max(goal.x0 - x, 0, x - goal.x1), Math.max(goal.y0 - y, 0, y - goal.y1));
      };
      const s0x = Math.min(W - 1, Math.max(0, sx | 0)), s0y = Math.min(H - 1, Math.max(0, sy | 0));
      const start = s0y * W + s0x;
      g[start] = 0; st[start] = stamp; from[start] = -1;
      let best = start, bestH = hfun(start), found = -1;
      push(start, bestH);
      while (hn > 0) {
        const cur = pop();
        if (cl[cur] === stamp) continue;
        cl[cur] = stamp;
        const hc = hfun(cur);
        if (hc <= gd) { found = cur; break; }
        if (hc < bestH) { bestH = hc; best = cur; }
        const cx = cur % W, cy = (cur / W) | 0;
        for (let k = 0; k < 8; k++) {
          const nx = cx + DX[k], ny = cy + DY[k];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const ni = ny * W + nx;
          if (cl[ni] === stamp || shut(ni)) continue;
          if (k >= 4 && (shut(cy * W + nx) || shut(ny * W + cx))) continue;
          const ng = g[cur] + (k < 4 ? 1 : 1.4142);
          if (st[ni] !== stamp || ng < g[ni]) { st[ni] = stamp; g[ni] = ng; from[ni] = cur; push(ni, ng + hfun(ni)); }
        }
      }
      const pts = [];
      for (let i = found >= 0 ? found : best; i !== start && i >= 0; i = from[i]) pts.push({ x: (i % W) + 0.5, y: ((i / W) | 0) + 0.5 });
      pts.reverse();
      if (exact && found >= 0 && !this.blocked(goal.x0, goal.y0, u)) {
        const e = { x: goal.x0, y: goal.y0 };
        if (pts.length) pts[pts.length - 1] = e; else pts.push(e);
      }
      // smooth: skip waypoints that have a clear straight line
      const out = [];
      let px = sx, py = sy, i = -1;
      while (i < pts.length - 1) {
        let j = Math.min(pts.length - 1, i + 10);
        while (j > i + 1 && !this.los(px, py, pts[j].x, pts[j].y, u)) j--;
        out.push(pts[j]); px = pts[j].x; py = pts[j].y; i = j;
      }
      return { path: out, reached: found >= 0 };
    }
    los(x0, y0, x1, y1, u) {
      const d = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(d / 0.3), m = 0.28;
      for (let i = 1; i <= n; i++) {
        const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n;
        if (this.blocked(x - m, y - m, u) || this.blocked(x + m, y - m, u) || this.blocked(x - m, y + m, u) || this.blocked(x + m, y + m, u)) return false;
      }
      return true;
    }
    pathTo(u, goal, gd, exact) {
      if (u.def.air) {   // aircraft fly straight to the goal
        const x = Math.min(this.W - 0.01, Math.max(0, (goal.x0 + goal.x1) / 2)), y = Math.min(this.H - 0.01, Math.max(0, (goal.y0 + goal.y1) / 2));
        u.path = [{ x, y }]; u.pi = 0; return true;
      }
      const f = this.findPath(u.x, u.y, goal, gd, exact, u);
      u.path = f.path; u.pi = 0;
      return f.reached;
    }
    // 0 = moving, 1 = arrived, 2 = blocked/no path
    follow(u, spd) {
      const p = u.path;
      if (!p) return 2;
      if (u.pi >= p.length) { u.path = null; return 1; }
      const wp = p[u.pi], dx = wp.x - u.x, dy = wp.y - u.y, d = Math.hypot(dx, dy), s = (spd || u.def.speed) / TPS;
      if (d <= s) {
        u.x = wp.x; u.y = wp.y;
        if (++u.pi >= p.length) { u.path = null; return 1; }
        return 0;
      }
      const nx = u.x + dx / d * s, ny = u.y + dy / d * s;
      if (!u.def.air && this.blocked(nx, ny, u)) { u.path = null; return 2; }
      u.x = nx; u.y = ny; u.facing = Math.atan2(dy, dx);
      return 0;
    }

    // ---------- commands ----------
    command(c) { this.cmdQ.push(c); }
    msg(pid, text) { this.events.push({ type: 'msg', player: pid, text }); }
    own(ids, pid) {
      const out = [];
      if (!Array.isArray(ids)) return out;
      for (const id of ids || []) { const e = this.byId.get(id); if (e && e.owner === pid && e.kind === 'unit') out.push(e); }
      return out;
    }
    pay(p, d, sign) {
      p.cash -= sign * d.cash; p.oil -= sign * (d.oil || 0); p.stats.spent += sign * (d.cash + (d.oil || 0));
    }
    orderMove(us, x, y, type) {
      const n = us.length, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), sp = 0.95;
      // attack-moving groups advance together at the pace of their slowest member
      let spd = 0;
      if (type === 'amove' && n > 1) { spd = 99; for (const u of us) spd = Math.min(spd, u.def.speed); }
      for (let i = 0; i < n; i++) {
        const u = us[i];
        const gx = x + ((i % cols) - (cols - 1) / 2) * sp, gy = y + (((i / cols) | 0) - (rows - 1) / 2) * sp;
        const f = u.def.air ? { x: Math.min(this.W - 0.01, Math.max(0, gx)), y: Math.min(this.H - 0.01, Math.max(0, gy)) } : this.nearestFree(gx, gy, u);
        u.order = { type, x: f.x, y: f.y, tries: 0, spd }; u.target = 0; u.path = null;
      }
    }
    autoGather(u) {
      if (u.type !== 'worker') return;
      const o = this.nearestOre(u.x, u.y, 18, this.landAt(u.x, u.y));
      if (o) { u.order = { type: 'gather', node: o.id, phase: u.carry ? 'back' : 'go', base: 0, t: 0 }; u.path = null; }
    }
    // Shift: add an order to the end of each unit's list instead of replacing what it is doing. Units with nothing
    // on, or on a job that never ends (mining, pumping), start it at once: those are returned.
    enqueue(c) {
      const now = [], us = this.own(c.ids, c.player), n = us.length, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
      us.forEach((u, i) => {
        const t = u.order.type;
        if (!(u.next && u.next.length) && (t === 'idle' || t === 'gather' || t === 'pump')) { now.push(u.id); return; }
        if (!u.next) u.next = [];
        if (u.next.length >= 12) return;
        const q = Object.assign({}, c, { ids: [u.id], queue: false, chained: true });
        // keep the group in formation: each unit remembers its own spot
        if (c.type === 'move' || c.type === 'amove') { q.x += ((i % cols) - (cols - 1) / 2) * 0.95; q.y += (((i / cols) | 0) - (rows - 1) / 2) * 0.95; }
        u.next.push(q);
      });
      return now;
    }
    exec(c) {
      const p = this.players[c.player];
      if (!p || !p.alive) return;
      // commands may arrive over the network: never trust their shape
      if ((c.type === 'move' || c.type === 'amove' || c.type === 'rally' || c.type === 'strike') && !(fin(c.x) && fin(c.y))) return;
      if (R.UNIT_ORDERS.includes(c.type) && !c.chained) {
        if (c.queue === true) c = Object.assign({}, c, { ids: this.enqueue(c) });
        else for (const u of this.own(c.ids, c.player)) u.next = null;
      }
      if (c.type === 'build' && !(Number.isInteger(c.tx) && Number.isInteger(c.ty))) return;
      switch (c.type) {
        case 'move': case 'amove':
          this.orderMove(this.own(c.ids, c.player), c.x, c.y, c.type); break;
        case 'stop':
          for (const u of this.own(c.ids, c.player)) this.idle(u); break;
        case 'attack': {
          const t = this.byId.get(c.target);
          if (!t || !this.hostile(c.player, t.owner)) return;
          for (const u of this.own(c.ids, c.player)) {
            if (u.def.dmg) { u.order = { type: 'attack', target: t.id }; u.target = 0; u.path = null; }
            else this.orderMove([u], t.x, t.y, 'move');
          }
          break;
        }
        case 'gather': {
          const t = this.byId.get(c.target);
          if (!t || t.kind !== 'ore') return;
          const rest = [];
          for (const u of this.own(c.ids, c.player)) {
            if (u.type === 'worker') { u.order = { type: 'gather', node: t.id, phase: u.carry ? 'back' : 'go', base: 0, t: 0 }; u.path = null; u.target = 0; }
            else rest.push(u);
          }
          if (rest.length) this.orderMove(rest, t.x, t.y + 1.6, 'move');
          break;
        }
        case 'garrison': { // armed infantry man a turret
          const t = this.byId.get(c.target);
          if (!t || t.owner !== c.player || !t.garrison || !t.built) return;
          for (const u of this.own(c.ids, c.player)) if (u.def.armor === 'inf' && u.def.dmg) { u.order = { type: 'man', b: t.id }; u.path = null; u.target = 0; u.repath = 0; }
          break;
        }
        case 'unload': {   // everyone out of a turret
          const t = this.byId.get(c.building);
          if (!t || t.owner !== c.player || !t.garrison) return;
          this.unman(t, 1);
          break;
        }
        case 'crew': {     // Workers go and pump a derrick
          const t = this.byId.get(c.target);
          if (!t || t.owner !== c.player || t.type !== 'derrick') return;
          for (const u of this.own(c.ids, c.player)) if (u.type === 'worker') { u.order = { type: 'pump', b: t.id }; u.path = null; u.target = 0; u.repath = 0; }
          break;
        }
        case 'build': {
          const d = p.defs.buildings[c.btype];
          if (!d) return;
          const why = this.canPlace(c.player, c.btype, c.tx, c.ty);
          if (why) return this.msg(c.player, why);
          if (p.cash < d.cash) return this.msg(c.player, 'Not enough cash');
          if (p.oil < (d.oil || 0)) return this.msg(c.player, 'Not enough oil');
          // a worker has to do the building: the nearest of those sent, else the nearest free one
          const w = this.builderFor(c.player, this.own(c.ids, c.player), c.tx + d.w / 2, c.ty + d.h / 2);
          if (!w) return this.msg(c.player, 'You need a Worker to build');
          this.pay(p, d, 1);
          const b = this.addBuilding(c.btype, c.player, c.tx, c.ty, false);
          if (w.order.type === 'build') w.order.q.push(b.id);        // already on a job: this one is next
          else { w.order = { type: 'build', b: b.id, q: [] }; w.path = null; w.target = 0; w.repath = 0; }
          this.events.push({ type: 'placed', owner: c.player, x: b.x, y: b.y });
          break;
        }
        case 'wall': {     // a dragged-out line of wall or gate segments, built one after another by the same Workers
          const d = p.defs.buildings[c.btype];
          if (!d || !d.wall || !Array.isArray(c.tiles)) return;
          const crew = this.own(c.ids, c.player).filter(u => u.type === 'worker');
          let made = 0, why = '';
          for (const q of c.tiles.slice(0, 60)) {
            if (!Array.isArray(q) || !Number.isInteger(q[0]) || !Number.isInteger(q[1])) continue;
            const no = this.canPlace(c.player, c.btype, q[0], q[1]);
            if (no) { why = why || no; continue; }
            if (p.cash < d.cash) { why = 'Not enough cash'; break; }
            if (!crew.length) { const w = this.builderFor(c.player, [], q[0] + 0.5, q[1] + 0.5); if (!w) return this.msg(c.player, 'You need a Worker to build'); crew.push(w); }
            this.pay(p, d, 1);
            const b = this.addBuilding(c.btype, c.player, q[0], q[1], false), w = crew[made++ % crew.length];
            if (w.order.type === 'build') w.order.q.push(b.id); else { w.order = { type: 'build', b: b.id, q: [] }; w.path = null; w.target = 0; w.repath = 0; w.next = null; }
          }
          if (made) this.events.push({ type: 'placed', owner: c.player, x: c.tiles[0][0], y: c.tiles[0][1] });
          if (why && (!made || why === 'Not enough cash')) this.msg(c.player, why);
          break;
        }
        case 'power': this.power(p, c); break;
        case 'load': {     // infantry board a transport
          const t = this.byId.get(c.target);
          if (!t || t.owner !== c.player || !t.cargo) return;
          for (const u of this.own(c.ids, c.player)) if ((u.def.armor === 'inf' || (t.def.nav && !u.def.air && !u.def.nav)) && u !== t) {
            // a landing craft comes to the beach nearest the first of them
            if (t.def.nav && c.ids[0] === u.id) this.orderMove([t], u.x, u.y, 'move');
            u.order = { type: 'board', t: t.id }; u.path = null; u.target = 0; u.repath = 0;
          }
          break;
        }
        case 'drop': {     // transports fly to a point and parachute their passengers
          if (!(fin(c.x) && fin(c.y))) return;
          const x = Math.min(this.W - 0.01, Math.max(0, c.x)), y = Math.min(this.H - 0.01, Math.max(0, c.y));
          for (const u of this.own(c.ids, c.player)) if (u.cargo && u.cargo.length) {
            const w = u.def.nav ? this.nearestFree(x, y, u) : { x, y };
            u.order = { type: 'drop', x: w.x, y: w.y, n: 0, lx: x, ly: y }; u.path = null;
          }
          break;
        }
        case 'repair': {   // finish a construction site or mend a damaged building
          const b = this.byId.get(c.target);
          if (!b || b.kind !== 'building' || b.owner !== c.player || (b.built && b.hp >= b.maxHp)) return;
          for (const u of this.own(c.ids, c.player)) if (u.type === 'worker') { u.order = { type: 'build', b: b.id, q: [] }; u.path = null; u.target = 0; u.repath = 0; }
          break;
        }
        case 'train': {
          const b = this.byId.get(c.building), d = p.defs.units[c.utype];
          if (!b || !d || b.owner !== c.player || b.kind !== 'building' || !b.built || d.from !== b.type) return;
          if (d.req && !this.has(c.player, d.req)) return this.msg(c.player, 'Requires ' + p.defs.buildings[d.req].name);
          if (b.queue.length >= 6) return this.msg(c.player, 'Production queue is full');
          if (p.cash < d.cash) return this.msg(c.player, 'Not enough cash');
          if (p.oil < (d.oil || 0)) return this.msg(c.player, 'Not enough oil — build Derricks on oil seeps');
          const qs = d.supply * (d.count || 1);
          if (p.used + qs > p.cap) return this.msg(c.player, p.cap >= R.MAX_FOOD ? 'Army at maximum size' : 'Not enough food — build more Farms');
          this.pay(p, d, 1);
          const total = Math.round(d.time * TPS);
          b.queue.push({ type: c.utype, left: total, total, cash: d.cash, oil: d.oil || 0 });   // refunds give back what was paid
          p.used += qs;
          break;
        }
        case 'cancel': {
          const b = this.byId.get(c.building);
          if (!b || b.owner !== c.player || b.kind !== 'building') return;
          if (b.res) { this.pay(p, b.res.spec, -1); delete p.busy[b.res.key]; b.res = null; return; }
          if (!b.queue.length) return;
          const q = b.queue.pop();
          this.pay(p, q.cash !== undefined ? q : p.defs.units[q.type], -1); this.dirty = true;
          break;
        }
        case 'rally': {
          const b = this.byId.get(c.building);
          if (!b || b.owner !== c.player || b.kind !== 'building') return;
          b.rally = { x: c.x, y: c.y, node: c.node || 0 };
          break;
        }
        case 'research': {
          const b = this.byId.get(c.building), r = R.RESEARCH[c.key];
          if (!b || !r || b.owner !== c.player || b.kind !== 'building' || b.type !== 'techlab' || !b.built) return;
          if (b.res) return this.msg(c.player, 'This lab is already researching');
          const spec = r.levels[p.research[c.key]];
          if (!spec) return this.msg(c.player, 'Already fully researched');
          if (p.busy[c.key]) return this.msg(c.player, 'Already being researched');
          if (p.cash < spec.cash) return this.msg(c.player, 'Not enough cash');
          if (p.oil < spec.oil) return this.msg(c.player, 'Not enough oil');
          this.pay(p, spec, 1);
          const total = Math.round(spec.time * TPS);
          b.res = { key: c.key, left: total, total, spec }; p.busy[c.key] = 1;
          break;
        }
        case 'strike': {   // fire a charged superweapon
          const b = this.byId.get(c.building);
          if (!b || b.owner !== c.player || b.type !== 'silo' || !b.built) return;
          if (b.charge < b.def.charge * TPS) return this.msg(c.player, 'Still charging');
          b.charge = 0;
          const x = Math.min(this.W - 0.01, Math.max(0, c.x)), y = Math.min(this.H - 0.01, Math.max(0, c.y)), k = p.strike;
          // a bombing run flies in from the building that launched it, straight over the target
          let dx = x - b.x, dy = y - b.y;
          const dl = Math.hypot(dx, dy);
          if (dl > 0.01) { dx /= dl; dy /= dl; } else { dx = 1; dy = 0; }
          this.strikes.push({ x, y, dx, dy, owner: c.player, t: R.STRIKE_WARN, wait: 0, k: 0, cfg: k });
          this.events.push({ type: 'strike', owner: c.player, x, y, dx, dy, radius: R.strikeReach(k), line: k.line || 0, n: k.n, gap: k.gap, name: k.name, look: k.look });
          break;
        }
        case 'perk': if (this.script) this.script.command(this, c); break;
        case 'surrender': this.eliminate(p); break;
      }
    }
    // ---------- commander powers ----------
    earn(p, n) { if (this.powers) p.cp = Math.min(R.CP.max, p.cp + n); }
    // '' if the power can be used there now, otherwise the reason it cannot
    canPower(pid, key, x, y) {
      const p = this.players[pid], w = R.POWERS[key];
      if (!w || !this.powers) return 'Not available in this battle';
      if (p.cp < w.cost) return `${w.name} costs ${w.cost} command points`;
      if ((p.cool[key] || 0) > this.tick) return w.name + ' is not ready yet';
      if (x === undefined) return '';
      if (!(fin(x) && fin(y)) || x < 0 || y < 0 || x >= this.W || y >= this.H) return 'Out of bounds';
      if (w.any) return '';
      const i = (y | 0) * this.W + (x | 0);
      if (!p.explored[i]) return 'Explore that area first';
      return this.terrain[i] === 1 ? 'They would land in the water' : '';
    }
    power(p, c) {
      const w = R.POWERS[c.key], why = this.canPower(p.id, c.key, +c.x, +c.y);
      if (why) return this.msg(p.id, why);
      const x = +c.x, y = +c.y;
      p.cp -= w.cost; p.cool[c.key] = this.tick + R.CP.cool * TPS;
      if (c.key === 'spy') this.reveals.push({ team: p.team, x, y, r: w.r, until: this.tick + w.secs * TPS });
      else if (c.key === 'supply') this.addCrate(x, y, { cash: w.cash, oil: w.oil }, 240);
      else if (c.key === 'repair') {
        for (const e of this.ents) if (e.owner >= 0 && !e.dead && this.teamOf[e.owner] === p.team && !(e.kind === 'building' && !e.built) && this.dist(x, y, e) <= w.r) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * w.heal);
      } else if (c.key === 'paras') this.dropSquad(p.id, w.units, x, y);
      this.events.push({ type: 'power', owner: p.id, key: c.key, name: w.name, x, y, r: w.r || 0 });
    }
    dropSquad(pid, list, x, y) {
      let k = 0;
      for (const [type, n] of Object.entries(list)) for (let i = 0; i < n; i++) {
        const a = k * 2.39996, d = 0.8 * Math.sqrt(k++), probe = { owner: pid, def: {} };
        let f = this.nearestFree(x + Math.cos(a) * d, y + Math.sin(a) * d, probe);
        if (this.naval && this.landAt(f.x, f.y) !== this.landAt(x, y)) f = this.nearestFree(x, y, probe);
        const u = this.addUnit(type, pid, f.x, f.y);
        u.chute = 40;
        this.events.push({ type: 'jump', owner: pid, x: f.x, y: f.y });
      }
    }

    // ---------- map events ----------
    addCrate(x, y, gift, secs) {
      const f = this.nearestFree(x, y);
      const n = { id: this.nextId++, kind: 'crate', type: 'crate', owner: -1, tx: f.x | 0, ty: f.y | 0, w: 1, h: 1, x: (f.x | 0) + 0.5, y: (f.y | 0) + 0.5, gift, until: this.tick + secs * TPS, born: this.tick, dead: false };
      this.ents.push(n); this.byId.set(n.id, n); this.crates++;
      return n;
    }
    // open ground near the middle of the map, about as far from everyone (w x h tiles)
    middleSpot(w, h) {
      const rnd = this.wild.rnd, W = this.W, near = this.naval ? 7 : W * 0.16;
      for (let i = 0; i < 60; i++) {
        const a = rnd() * 6.2832, d = near * Math.sqrt(rnd()), tx = Math.round(W / 2 + Math.cos(a) * d - w / 2), ty = Math.round(this.H / 2 + Math.sin(a) * d - h / 2);
        let ok = true;
        for (let y = ty - 1; y <= ty + h && ok; y++) for (let x = tx - 1; x <= tx + w; x++) if (this.block[y * W + x]) { ok = false; break; }
        if (ok) for (const e of this.ents) if (e.kind !== 'unit' && tx < e.tx + e.w + 1 && tx + w + 1 > e.tx && ty < e.ty + e.h + 1 && ty + h + 1 > e.ty) { ok = false; break; }
        if (ok) return { tx, ty };
      }
      return null;
    }
    updateWild() {
      const w = this.wild, E = R.EVENTS;
      if (this.tick < w.next) return;
      w.next = this.tick + Math.round((E.gap + w.rnd() * E.vary) * TPS);
      const roll = w.rnd();
      if (roll >= 0.75) {
        this.storm = this.tick + E.storm * TPS;
        this.events.push({ type: 'mapevent', kind: 'storm', name: R.STORMS[this.theme] || 'Storm' });
        return;
      }
      const vein = roll >= 0.5, s = this.middleSpot(vein ? 2 : 1, vein ? 2 : 1);
      if (!s) return;
      if (vein) { const n = this.addNode('ore', s.tx, s.ty, 4000); this.events.push({ type: 'mapevent', kind: 'ore', x: n.x, y: n.y }); return; }
      const g = w.rnd(), n = this.addCrate(s.tx + 0.5, s.ty + 0.5, g < 0.4 ? { cash: 600 } : g < 0.65 ? { cash: 200, oil: 250 } : g < 0.85 ? { squad: 1 } : { vet: 1 }, E.crate);
      this.events.push({ type: 'mapevent', kind: 'crate', x: n.x, y: n.y });
    }
    updateCrates() {
      for (const n of this.ents) {
        if (n.kind !== 'crate' || n.dead) continue;
        let u = null;
        if (this.tick > n.born + 40) for (const e of this.ents) if (e.kind === 'unit' && !e.dead && !e.def.air && !e.def.nav && !e.chute && Math.hypot(e.x - n.x, e.y - n.y) < 1) { u = e; break; }
        if (!u && this.tick < n.until) continue;
        n.dead = true; this.byId.delete(n.id); this.anyDead = true; this.crates--;
        if (!u) continue;
        const p = this.players[u.owner], g = n.gift;
        let text = '';
        if (g.cash) { p.cash += g.cash; p.stats.cash += g.cash; text = '$' + g.cash; }
        if (g.oil) { p.oil += g.oil; p.stats.oil += g.oil; text += (text ? ' and ' : '') + g.oil + ' oil'; }
        if (g.squad) { this.dropSquad(u.owner, { rifle: 3, rocket: 1 }, n.x, n.y); text = 'reinforcements'; }
        if (g.vet) {
          for (const e of this.ents) if (e.kind === 'unit' && !e.dead && e.owner === u.owner && e.def.dmg && e.rank < 2 && Math.hypot(e.x - n.x, e.y - n.y) < 5) {
            e.rank++; e.xp = Math.max(e.xp, (e.def.cash + (e.def.oil || 0)) * R.VET_AT[e.rank - 1]); this.refit(e);
            this.events.push({ type: 'promote', owner: e.owner, x: e.x, y: e.y, rank: e.rank, name: e.def.name });
          }
          text = 'training manuals: troops nearby promoted';
        }
        this.events.push({ type: 'crate', owner: u.owner, x: n.x, y: n.y, text });
      }
    }

    // Remove a player from the match: everything they own is destroyed.
    eliminate(p) {
      if (!p.alive) return;
      p.alive = false; this.cmdOut = true;
      for (const e of this.ents) if (e.owner === p.id && !e.dead) this.kill(e, -1);
      this.events.push({ type: 'out', player: p.id });
    }
    // Finished research changes the player's own unit definitions, so every stat shown or used picks it up.
    applyResearch(p, key) {
      const d = p.defs, lvl = ++p.research[key];
      delete p.busy[key];
      if (key === 'weapons') {
        for (const u of Object.values(d.units).concat(Object.values(d.buildings))) if (u.dmg) u.dmg = +(u.dmg * 1.1).toFixed(1);
      } else if (key === 'armor') {
        for (const u of Object.values(d.units)) u.hp = Math.round(u.hp * 1.1);
      } else if (key === 'doctrine') p.doctrine.apply(d);
      else if (key === 'fortify') {
        for (const k of R.DEFENSES.concat('wall', 'gate')) { const b = d.buildings[k]; b.hp = Math.round(b.hp * 1.3); if (b.range) b.range += 1; }
        // standing defenses are reinforced too, keeping their health percentage
        for (const e of this.ents) if (e.owner === p.id && e.kind === 'building' && (R.DEFENSES.includes(e.type) || e.def.wall) && !e.dead) { e.hp = e.hp / e.maxHp * e.def.hp; e.maxHp = e.def.hp; }
      } else {
        // economy specialists: better Workers, who then cost a little more to train
        if (key === 'mineral') d.units.worker.carry = Math.round(R.ORE_TRIP * (1 + 0.2 * lvl));
        else if (key === 'petroleum') d.buildings.derrick.oilRate = +(d.buildings.derrick.oilRate * 1.25).toFixed(3);
        else for (const b of Object.values(d.buildings)) b.time = +(b.time * 0.8).toFixed(1);
        d.units.worker.cash += R.WORKER_RAISE;
      }
      for (const e of this.ents) if (e.owner === p.id && e.kind === 'unit' && !e.dead) this.refit(e);
      for (const e of this.ents) for (const v of e.cargo || e.garrison || []) if (v.owner === p.id) this.refit(v);
      this.events.push({ type: 'researched', owner: p.id, key, level: lvl });
    }
    // recompute a unit's maximum health after research or a promotion, keeping its health percentage
    refit(u) {
      const max = Math.round(u.def.hp * (1 + R.VET_HP * u.rank));
      if (max !== u.maxHp) { u.hp = u.hp / u.maxHp * max; u.maxHp = max; }
    }
    builderFor(pid, sent, x, y) {
      let best = null, bd = 1e9;
      // nearest worker, strongly preferring one with no jobs lined up
      const score = u => Math.hypot(u.x - x, u.y - y) + (u.order.type === 'build' ? 1000 * (1 + u.order.q.length) : 0);
      for (const u of sent) if (u.type === 'worker') { const d = score(u); if (d < bd) { bd = d; best = u; } }
      if (best) return best;
      for (const u of this.ents) {
        if (u.owner !== pid || u.type !== 'worker' || u.dead) continue;
        const d = score(u);
        if (d < bd) { bd = d; best = u; }
      }
      return best;
    }
    // '' if the building can be placed, otherwise the reason it cannot
    canPlace(pid, type, tx, ty) {
      const p = this.players[pid], d = p.defs.buildings[type], W = this.W;
      if (p.ban && p.ban.includes(type)) return d.name + ' is not allowed in this challenge';
      if (d.naval && !this.naval) return d.name + 's can only be built on the Islands map';
      if (d.req && !this.has(pid, d.req)) return 'Requires ' + p.defs.buildings[d.req].name;
      if (tx < 0 || ty < 0 || tx + d.w > W || ty + d.h > this.H) return 'Out of bounds';
      if (type === 'derrick') {
        const s = this.seepAt(tx, ty);
        if (!s || s.covered) return 'Derricks must be built on an oil seep';
        if (!p.explored[(ty + 1) * W + tx + 1]) return 'Explore that oil seep first';
        return '';
      }
      for (let y = ty; y < ty + d.h; y++) for (let x = tx; x < tx + d.w; x++) if (this.block[y * W + x]) return 'Something is in the way';
      let near = false;
      for (const e of this.ents) {
        if (e.dead) continue;
        if (e.kind === 'seep') {
          if (tx < e.tx + 2 && tx + d.w > e.tx && ty < e.ty + 2 && ty + d.h > e.ty) return 'Only Derricks can be built on oil seeps';
        } else if (e.kind === 'building' && e.owner === pid && !e.def.wall) {      // walls do not extend your base
          const dx = Math.max(e.tx - (tx + d.w), tx - (e.tx + e.w), 0), dy = Math.max(e.ty - (ty + d.h), ty - (e.ty + e.h), 0);
          if (Math.max(dx, dy) <= (d.wall ? 9 : 5)) near = true;
        }
      }
      if (d.naval) {
        let wet = 0;
        for (let y = ty - 1; y <= ty + d.h; y++) for (let x = tx - 1; x <= tx + d.w; x++) if (x >= 0 && y >= 0 && x < W && y < this.H && !this.nav[y * W + x]) wet++;
        return wet < 2 ? 'Must be right on the shore' : p.explored[(ty + 1) * W + tx + 1] ? '' : 'Explore that area first';
      }
      if (type === 'hq') return p.explored[(ty + 1) * W + tx + 1] ? '' : 'Explore that area first';
      return near ? '' : 'Too far from your buildings';
    }

    // ---------- unit behaviour ----------
    idle(u) { u.order = { type: 'idle' }; u.path = null; u.target = 0; }
    updateUnit(u) {
      u.px = u.x; u.py = u.y;
      if (u.cd > 0) u.cd--;
      if (u.chute > 0) { u.chute--; return; }                  // still under the parachute
      if ((this.tick + u.id) % 20 === 0) {                     // once a second
        if (u.def.horde) {                                     // massed bonus: recount nearby comrades
          let n = 0;
          for (const e of this.ents) if (e.owner === u.owner && e.kind === 'unit' && e !== u && !e.dead && e.def.dmg && Math.abs(e.x - u.x) <= R.HORDE_RANGE && Math.abs(e.y - u.y) <= R.HORDE_RANGE) n++;
          u.massed = n >= R.HORDE_SIZE;
        }
        const rg = (u.def.regen || 0) + (u.rank === 2 ? R.VET_REGEN : 0);   // self-repair: Field Workshops, elite rank
        if (rg && u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * rg);
      }
      if (!u.def.air && this.blocked(u.x, u.y, u)) { const f = this.nearestFree(u.x, u.y, u); u.x = f.x; u.y = f.y; u.path = null; }
      const o = u.order;
      switch (o.type) {
        case 'idle':
          if (u.next && u.next.length) { this.exec(u.next.shift()); break; }
          if (u.def.dmg) this.autoFight(u);
          break;
        case 'move': this.advance(u, o); break;
        case 'amove': if (!(u.def.dmg && this.autoFight(u))) this.advance(u, o); break;
        case 'attack': {
          const t = this.byId.get(o.target);
          if (!t) this.idle(u); else this.engage(u, t);
          break;
        }
        case 'gather': this.gather(u, o); break;
        case 'build': this.construct(u, o); break;
        case 'pump': this.pump(u, o); break;
        case 'man': {      // walk to the turret and climb in, if there is room
          const t = this.byId.get(o.b);
          if (!t || t.owner !== u.owner || !t.garrison) { this.idle(u); break; }
          if (this.rectDist(u.x, u.y, t) <= 1.05) {
            if (t.garrison.length >= t.def.garrison) { this.msg(u.owner, t.def.name + ' is fully manned'); this.idle(u); break; }
            u.dead = true; this.byId.delete(u.id); this.anyDead = true; u.path = null; u.order = { type: 'idle' }; u.target = 0; u.massed = false;
            u.x = u.px = t.x; u.y = u.py = t.y; u.cd = 0; t.garrison.push(u); this.dirty = true;
            break;
          }
          this.goRect(u, t);
          break;
        }
        case 'board': {
          const t = this.byId.get(o.t);
          const sea = t && t.def.nav;
          if (!t || this.load(t) + this.slots(u) > t.def.cap) { this.idle(u); break; }
          if (Math.hypot(t.x - u.x, t.y - u.y) <= (sea ? 2.3 : 1.3)) {         // climb aboard: leave the map until dropped
            u.dead = true; this.byId.delete(u.id); this.anyDead = true; u.path = null; u.order = { type: 'idle' }; u.target = 0;
            u.bt = this.tick; t.cargo.push(u); this.dirty = true;
            break;
          }
          if (!u.path || this.tick >= u.repath) { this.pathTo(u, { x0: t.x, y0: t.y, x1: t.x, y1: t.y }, sea ? 1.6 : 0.9); u.repath = this.tick + 15 + (u.id % 5); }
          if (this.follow(u)) u.path = null;
          break;
        }
        case 'drop': {
          if (u.def.nav && this.jammed(u, o)) { o.x = u.x; o.y = u.y; }       // the beach is crowded: unload from here
          if (Math.hypot(o.x - u.x, o.y - u.y) > 0.3) {
            if (!u.path) {
              if (o.tries > 6) { this.idle(u); break; }
              if (this.pathTo(u, { x0: o.x, y0: o.y, x1: o.x, y1: o.y }, 0.71, true) === false) o.tries = (o.tries || 0) + 1;
            }
            this.follow(u);
            break;
          }
          if (!u.cargo.length) { this.idle(u); break; }
          if (this.tick % 4 === 0 && u.cargo[0].bt < this.tick) {   // one jumper every few ticks, fanned out around the drop point
            const k = o.n++, a = k * 2.4, d = 0.7 * Math.sqrt(k), v = u.cargo.shift(), sea = u.def.nav;
            const b = sea ? this.nearestFree(o.x, o.y, v) : o, f = this.nearestFree(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d, v);
            v.dead = false; v.x = v.px = f.x; v.y = v.py = f.y; v.chute = sea ? 0 : 40; v.order = { type: 'idle' }; v.path = null; v.target = 0;
            this.ents.push(v); this.byId.set(v.id, v); this.dirty = true;
            if (!sea) this.events.push({ type: 'jump', owner: u.owner, x: f.x, y: f.y });
          }
          break;
        }
      }
    }
    slots(u) { return u.def.armor === 'inf' ? 1 : 3; }      // room a passenger takes up
    load(t) { let n = 0; for (const v of t.cargo) n += this.slots(v); return n; }
    // Workers raise construction sites and repair damaged buildings by standing next to them.
    construct(u, o) {
      const b = this.byId.get(o.b);
      if (!b || b.owner !== u.owner || (b.built && b.hp >= b.maxHp)) {
        if (o.q.length) { o.b = o.q.shift(); u.path = null; u.repath = 0; return; }   // on to the next job
        // whoever finishes a derrick stays on as its first crew
        if (!(u.next && u.next.length) && b && b.owner === u.owner && b.type === 'derrick' && b.crew.length < b.def.crew) { u.order = { type: 'pump', b: b.id }; u.path = null; return; }
        this.idle(u); if (!(u.next && u.next.length)) this.autoGather(u); return;
      }
      if (this.rectDist(u.x, u.y, b) > 1.05) return this.goRect(u, b);
      u.path = null; u.facing = Math.atan2(b.y - u.y, b.x - u.x);
      if (!b.built) { b.work = this.tick; return; }
      // repair: a full rebuild from nothing would take 1.5x the build time and 35% of the price
      const p = this.players[u.owner], n = b.def.time * TPS * 1.5, cost = b.def.cash * 0.35 / n;
      if (p.cash < cost) { this.msg(u.owner, 'Not enough cash to repair'); return this.idle(u); }
      p.cash -= cost; p.stats.spent += cost;
      b.hp = Math.min(b.maxHp, b.hp + b.maxHp / n);
      b.work = this.tick;
    }
    // Crewing a derrick: walk over, take one of its crew posts and stay there. A full derrick sends you back to the ore.
    pump(u, o) {
      const b = this.byId.get(o.b);
      if (!b || b.owner !== u.owner || b.type !== 'derrick') { this.idle(u); this.autoGather(u); return; }
      let k = b.crew.indexOf(u.id);
      if (k < 0) {
        if (this.rectDist(u.x, u.y, b) > 1.05) return this.goRect(u, b);
        if (!b.built) { u.path = null; b.work = this.tick; return; }   // help finish it first
        if (b.crew.length >= b.def.crew) { this.idle(u); this.autoGather(u); return; }
        k = b.crew.push(u.id) - 1; u.path = null;
      }
      // posts: left side, right side, below
      const post = [[b.tx - 0.45, b.ty + 1], [b.tx + b.w + 0.45, b.ty + 1], [b.tx + 1, b.ty + b.h + 0.45]][k % 3];
      const f = this.blocked(post[0], post[1]) ? this.nearestFree(post[0], post[1]) : { x: post[0], y: post[1] };
      if (Math.hypot(f.x - u.x, f.y - u.y) > 0.12) {
        if (!u.path) { if (this.tick < u.repath) return; this.pathTo(u, { x0: f.x, y0: f.y, x1: f.x, y1: f.y }, 0, true); u.repath = this.tick + 10; }
        this.follow(u);
        return;
      }
      u.path = null; u.facing = Math.atan2(b.y - u.y, b.x - u.x);
    }
    // Along a coast, many units can be sent to the same few tiles. One that has been within a few tiles of its goal
    // for three seconds without reaching it is close enough.
    jammed(u, o) {
      if (Math.hypot(o.x - u.x, o.y - u.y) > 4) { o.near = 0; return false; }
      return (o.near = (o.near || 0) + 1) > 3 * TPS;
    }
    advance(u, o) {
      if (this.naval && !u.def.air && this.jammed(u, o)) return this.idle(u);
      if (!u.path) {
        if (o.tries > 4) return this.idle(u);
        o.tries++;
        this.pathTo(u, { x0: o.x, y0: o.y, x1: o.x, y1: o.y }, 0.71, true);
      }
      const r = this.follow(u, o.spd);
      if (r === 1) this.idle(u); else if (r === 0) o.tries = 0;
    }
    autoFight(u) {
      let t = u.target ? this.byId.get(u.target) : null;
      if (t && !this.canSee(u.owner, t)) t = null;
      if (!t) {
        if (u.target) { u.target = 0; u.path = null; }
        if ((this.tick + u.id) % 6 === 0) {
          t = this.acquire(u, Math.max(u.def.range + 1, 6));
          if (t) { u.target = t.id; u.path = null; }
        }
      }
      if (!t) return false;
      this.engage(u, t);
      return true;
    }
    acquire(src, range) {
      let best = null, bs = 1e9;
      const tm = this.teamOf, mine = tm[src.owner], mn = src.def.minRange || 0, noAir = src.def.noAir;
      for (const e of this.ents) {
        if (e.owner < 0 || tm[e.owner] === mine || e.dead) continue;
        if (noAir && e.kind === 'unit' && e.def.air) continue;
        const d = this.dist(src.x, src.y, e);
        if (d > range || d < mn || !this.canSee(src.owner, e)) continue;
        const s = d + (e.kind === 'building' ? (e.def.wall ? 9 : e.def.dmg ? 0 : 5) : (e.def.dmg ? 0 : 2));
        if (s < bs) { bs = s; best = e; }
      }
      return best;
    }
    engage(u, t) {
      if (this.dist(u.x, u.y, t) <= u.def.range) {
        u.path = null; u.facing = Math.atan2(t.y - u.y, t.x - u.x);
        if (u.cd <= 0) this.fire(u, t);
        return;
      }
      // walled off from the target: shoot a way through whatever wall is in reach
      const w = u.breach && this.byId.get(u.breach);
      if (w && w !== t && this.dist(u.x, u.y, w) <= u.def.range) {
        u.path = null; u.facing = Math.atan2(w.y - u.y, w.x - u.x);
        if (u.cd <= 0) this.fire(u, w);
        return;
      }
      u.breach = 0;
      if (!u.path || this.tick >= u.repath) {
        if (!this.pathTo(u, this.rectOf(t), Math.max(0.71, u.def.range - 0.5)) && !u.def.nav) {
          let bd = u.def.range;
          for (const e of this.ents) if (e.def && e.def.wall && !e.dead && this.hostile(u.owner, e.owner)) { const d = this.dist(u.x, u.y, e); if (d < bd) { bd = d; u.breach = e.id; } }
        }
        u.repath = this.tick + 12 + (u.id % 5);
      }
      if (this.follow(u)) u.path = null;
    }
    gather(u, o) {
      if (o.phase === 'go') {
        const n = this.byId.get(o.node);
        if (!n) {
          const m = this.nearestOre(u.x, u.y, 16, this.landAt(u.x, u.y));
          if (m) { o.node = m.id; u.path = null; } else if (u.carry) { o.phase = 'back'; u.path = null; } else this.idle(u);
          return;
        }
        if (this.rectDist(u.x, u.y, n) <= 1.05) { o.phase = 'mine'; o.t = 70; u.path = null; u.facing = Math.atan2(n.y - u.y, n.x - u.x); return; }
        this.goRect(u, n);
      } else if (o.phase === 'mine') {
        const n = this.byId.get(o.node);
        if (!n) { o.phase = 'go'; return; }
        if (--o.t <= 0) {
          const amt = Math.min(u.def.carry || R.ORE_TRIP, n.amount);
          n.amount -= amt; u.carry = amt;
          if (n.amount <= 0) { n.dead = true; this.byId.delete(n.id); this.setBlock(n.tx, n.ty, 2, 2, 0); this.anyDead = true; }
          o.phase = 'back'; o.base = 0; u.path = null;
        }
      } else {
        let hq = this.byId.get(o.base);
        if (!hq) {
          hq = this.nearestHQ(u); u.path = null;
          if (!hq) return this.idle(u);
          o.base = hq.id;
        }
        if (this.rectDist(u.x, u.y, hq) <= 1.05) {
          const p = this.players[u.owner];
          p.cash += u.carry; p.stats.cash += u.carry; u.carry = 0;
          o.phase = 'go'; u.path = null;
          return;
        }
        this.goRect(u, hq);
      }
    }
    goRect(u, e) {
      if (!u.path) {
        if (this.tick < u.repath) return;
        this.pathTo(u, this.rectOf(e), 0.75);
        u.repath = this.tick + 10;
      }
      this.follow(u);
    }

    // ---------- combat ----------
    fire(src, t) {
      const d = src.def;
      src.cd = Math.round(d.cd * TPS);
      src.facing = Math.atan2(t.y - src.y, t.x - src.x);
      let dmg = src.massed ? d.dmg * d.horde : d.dmg;
      if (src.rank) dmg *= 1 + R.VET_DMG * src.rank;
      if (t.owner >= 0 && R.daylight(this.tick).night > 0.3) this.flashes.push(src.x, src.y, t.owner);   // at night, firing gives you away
      if (d.dtype === 'bullet' || d.dtype === 'beam') {
        this.events.push({ type: d.dtype, x: src.x, y: src.y, tx: t.x, ty: t.y });
        this.hit(t, dmg, d.dtype, src.owner, src);
      } else {
        const n = d.volley || 1;
        for (let k = 0; k < n; k++) {
          // deterministic scatter for volleys
          const a = (k * 2.39996 + src.id) % 6.2832, rr = n > 1 ? 0.35 + 0.25 * (k % 3) : 0;
          const ox = Math.cos(a) * rr, oy = Math.sin(a) * rr;
          this.proj.push({ x: src.x, y: src.y, px: src.x, py: src.y, tx: t.x + ox, ty: t.y + oy, ox, oy, target: t.id, dtype: d.dtype,
            look: d.look || (n > 1 || d.dtype === 'rocket' ? 'rocket' : d.dtype), delay: k * 3,
            speed: d.dtype === 'shell' ? 14 : n > 1 ? 11 : 9, dmg, splash: d.splash || 0, owner: src.owner, src: src.id });
        }
        this.events.push({ type: 'fire', x: src.x, y: src.y, dtype: d.dtype, look: d.look });
      }
    }
    hit(t, dmg, dtype, owner, src) {
      if (t.dead) return;
      t.hp -= dmg * R.DMG[dtype][t.kind === 'building' ? 'bld' : t.def.armor];
      this.players[t.owner].lastAttack = { x: t.x, y: t.y, tick: this.tick };
      if (t.hp <= 0) return this.kill(t, owner, src);
      // idle armed units answer fire, even from attackers they cannot see
      if (src && !src.dead && t.kind === 'unit' && t.def.dmg && t.order.type === 'idle' && !t.target && !(t.next && t.next.length)) {
        if (this.canSee(t.owner, src)) { t.target = src.id; t.path = null; }
        else { const f = this.nearestFree(src.x, src.y); t.order = { type: 'amove', x: f.x, y: f.y, tries: 0 }; t.path = null; }
      }
    }
    kill(t, killer, src) {
      t.dead = true; this.byId.delete(t.id); this.dirty = true; this.anyDead = true;
      const val = t.def.cash + (t.def.oil || 0), vp = this.players[t.owner], isU = t.kind === 'unit';
      if (t.res) delete vp.busy[t.res.key];
      // veterancy: the unit that made the kill earns experience worth what it destroyed (half for buildings)
      if (src && src.kind === 'unit' && !src.dead && src.rank < 2 && this.hostile(src.owner, t.owner)) {
        src.xp += isU ? val : val * 0.5;
        const own = src.def.cash + (src.def.oil || 0), rank = src.xp >= own * R.VET_AT[1] ? 2 : src.xp >= own * R.VET_AT[0] ? 1 : 0;
        if (rank > src.rank) { src.rank = rank; this.refit(src); this.events.push({ type: 'promote', owner: src.owner, x: src.x, y: src.y, rank, name: src.def.name }); }
      }
      vp.stats.lostValue += val; if (isU) vp.stats.unitsLost++; else if (!t.def.wall) vp.stats.bldLost++;
      if (killer >= 0 && killer !== t.owner) {
        const kp = this.players[killer];
        kp.stats.killValue += val; if (isU) kp.stats.unitsKilled++; else if (!t.def.wall) kp.stats.bldKilled++;
        if (this.hostile(killer, t.owner)) this.earn(kp, val / R.CP.per);
      }
      if (t.cargo) for (const v of t.cargo) { vp.stats.unitsLost++; vp.stats.lostValue += v.def.cash + (v.def.oil || 0); }
      if (t.garrison && t.garrison.length) this.unman(t, 0.5);   // the crew bail out of the wreck, hurt
      if (!isU) {
        this.setBlock(t.tx, t.ty, t.w, t.h, 0);
        const s = this.byId.get(t.seep); if (s) s.covered = false;
      }
      this.events.push({ type: 'death', x: t.x, y: t.y, size: isU ? t.def.r * 2.2 : Math.max(t.w, t.h) * 0.8, owner: t.owner, bld: !isU });
    }
    updateProjectiles() {
      const keep = [];
      for (const pr of this.proj) {
        if (pr.delay > 0) { pr.delay--; keep.push(pr); continue; }
        const t = this.byId.get(pr.target);
        if (t) { pr.tx = t.x + pr.ox; pr.ty = t.y + pr.oy; }
        pr.px = pr.x; pr.py = pr.y;
        const dx = pr.tx - pr.x, dy = pr.ty - pr.y, d = Math.hypot(dx, dy), s = pr.speed / TPS;
        if (d > s) { pr.x += dx / d * s; pr.y += dy / d * s; keep.push(pr); continue; }
        const src = this.byId.get(pr.src);
        if (pr.splash) {
          const tm = this.teamOf, mine = tm[pr.owner];
          for (const e of this.ents) {
            if (e.owner < 0 || tm[e.owner] === mine || e.dead) continue;
            const dd = this.dist(pr.tx, pr.ty, e);
            if (dd <= pr.splash) this.hit(e, pr.dmg * (1 - 0.5 * dd / pr.splash), pr.dtype, pr.owner, src);
          }
        } else if (t) this.hit(t, pr.dmg, pr.dtype, pr.owner, src);
        this.events.push({ type: 'boom', x: pr.tx, y: pr.ty, size: pr.splash ? pr.splash : 0.35, look: pr.look });
      }
      this.proj = keep;
    }
    // Superweapon strikes in flight: after the warning time, deliver the blasts one by one.
    updateStrikes() {
      if (!this.strikes.length) return;
      const tm = this.teamOf;
      for (const st of this.strikes) {
        if (st.t > 0) { st.t--; continue; }
        if (st.wait > 0) { st.wait--; continue; }
        const c = st.cfg;
        st.wait = c.gap - 1;
        const k = st.k++;
        let x, y;
        if (c.line) {            // bombs in a row along the flight path, centred on the aim point
          const o = c.line * (c.n > 1 ? k / (c.n - 1) - 0.5 : 0);
          x = st.x + st.dx * o; y = st.y + st.dy * o;
        } else {                 // scattered in a sunflower spiral
          const a = k * 2.39996, d = c.spread * Math.sqrt((k + 0.5) / c.n);
          x = st.x + Math.cos(a) * d; y = st.y + Math.sin(a) * d;
        }
        x = Math.min(this.W - 0.01, Math.max(0, x)); y = Math.min(this.H - 0.01, Math.max(0, y));
        const sp = this.players[st.owner].stats;
        for (const e of this.ents) {
          if (e.owner < 0 || tm[e.owner] === tm[st.owner] || e.dead) continue;
          const dd = this.dist(x, y, e);
          if (dd <= c.radius) {
            this.hit(e, c.dmg * (1 - 0.5 * dd / c.radius), c.dtype, st.owner, null);
            if (e.dead && e.kind === 'building') sp.strikeBld++;
          }
        }
        this.events.push({ type: 'blast', x, y, size: c.radius, look: c.look });
      }
      this.strikes = this.strikes.filter(st => st.k < st.cfg.n);
    }

    // ---------- buildings ----------
    updateBuilding(b) {
      const p = this.players[b.owner], d = b.def;
      if (!b.built) {
        if (b.work < this.tick - 1) return;      // no worker on site: construction waits
        const n = d.time * TPS;
        b.progress += 1 / n; b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.9 / n);
        if (b.progress >= 1) { b.progress = 1; b.built = true; this.dirty = true; this.events.push({ type: 'built', owner: b.owner, name: d.name, x: b.x, y: b.y, btype: b.type }); }
        return;
      }
      if (b.queue.length && --b.queue[0].left <= 0) this.spawn(b, b.queue.shift().type);
      if (b.res && --b.res.left <= 0) { const k = b.res.key; b.res = null; this.applyResearch(p, k); }
      if (d.charge && b.charge < d.charge * TPS && ++b.charge >= d.charge * TPS) this.events.push({ type: 'charged', owner: b.owner, name: p.strike.name });
      if (d.oilRate && this.tick % TPS === 0) {
        // only Workers still at their posts count; each one adds oilRate
        b.crew = b.crew.filter(id => { const w = this.byId.get(id); return w && w.order.type === 'pump' && w.order.b === b.id; });
        const flow = d.oilRate * b.crew.length;
        p.oil += flow; p.stats.oil += flow;
      }
      if (d.dmg) {
        if (b.cd > 0) b.cd--;
        let t = b.target ? this.byId.get(b.target) : null;
        if (t && (this.dist(b.x, b.y, t) > d.range || this.dist(b.x, b.y, t) < (d.minRange || 0) || !this.canSee(b.owner, t))) t = null;
        if (!t && (this.tick + b.id) % 6 === 0) t = this.acquire(b, d.range);
        b.target = t ? t.id : 0;
        if (t) { b.facing = Math.atan2(t.y - b.y, t.x - b.x); if (b.cd <= 0) this.fire(b, t); }
      }
      // the men inside fire too, each with its own weapon and rate, from the turret
      if (b.garrison) for (const g of b.garrison) {
        if (g.cd > 0) { g.cd--; continue; }
        if ((this.tick + g.id) % 4) continue;
        const range = g.def.range + R.GARRISON_RANGE;
        const t = b.target && this.byId.get(b.target);
        const tt = t && this.dist(b.x, b.y, t) <= range && this.canSee(b.owner, t) ? t : this.acquire(b, range);
        if (tt) this.fire(g, tt);
      }
    }
    spawn(b, type) {
      for (let i = this.players[b.owner].defs.units[type].count || 1; i > 0; i--) this.spawnOne(b, type);
    }
    spawnOne(b, type) {
      const d = this.players[b.owner].defs.units[type], f = this.nearestFree(b.x, d.nav ? b.y : b.ty + b.h + 0.5, { owner: b.owner, def: d });
      const u = this.addUnit(type, b.owner, f.x, f.y);
      this.players[b.owner].stats.built++;
      this.events.push({ type: 'trained', owner: b.owner, name: u.def.name });
      const r = b.rally;
      if (r) {
        const n = r.node && this.byId.get(r.node);
        if (n && type === 'worker') u.order = n.type === 'derrick' ? { type: 'pump', b: n.id } : { type: 'gather', node: n.id, phase: 'go', base: 0, t: 0 };
        else {
          // fan arrivals out around the rally point instead of stacking them on it
          const k = b.rallyN = ((b.rallyN || 0) + 1) % 30, a = k * 2.4, d = 0.8 * Math.sqrt(k);
          this.orderMove([u], r.x + Math.cos(a) * d, r.y + Math.sin(a) * d, 'move');
        }
      } else this.autoGather(u);
    }

    // ---------- outposts ----------
    // Every half second: count armed ground units beside each outpost, by team. One side alone first wears
    // down anyone else's claim, then builds its own; at full strength the outpost is theirs. Two sides: contested, nothing moves.
    // Put a turret's infantry back on the map around it, with hp scaled by keep.
    unman(b, keep) {
      let k = 0;
      for (const v of b.garrison) {
        const a = k * 2.4, d = 1 + 0.4 * k++, f = this.nearestFree(b.x + Math.cos(a) * d, b.y + Math.sin(a) * d);
        v.dead = false; v.x = v.px = f.x; v.y = v.py = f.y; v.hp = Math.max(1, v.hp * keep);
        v.order = { type: 'idle' }; v.path = null; v.target = 0;
        this.ents.push(v); this.byId.set(v.id, v);
      }
      b.garrison = []; this.dirty = true;
    }
    updatePosts() {
      const P = R.POST, tick = this.tick;
      if (tick % 10 === 0) {
        const rate = 10 / (P.capture * TPS);
        for (const po of this.posts) {
          if (po.holder >= 0 && !this.players[po.holder].alive) { po.holder = -1; po.prog = 0; po.capTeam = -1; }
          const teams = new Map(), per = new Map();
          for (const e of this.ents) {
            if (e.kind !== 'unit' || e.dead || !e.def.dmg || e.def.air || e.def.nav || e.chute) continue;
            if (Math.abs(e.x - po.x) > P.radius || Math.abs(e.y - po.y) > P.radius || Math.hypot(e.x - po.x, e.y - po.y) > P.radius) continue;
            const tm = this.teamOf[e.owner];
            teams.set(tm, (teams.get(tm) || 0) + 1); per.set(e.owner, (per.get(e.owner) || 0) + 1);
          }
          po.contested = teams.size > 1;
          if (teams.size !== 1) continue;
          const team = teams.keys().next().value;
          if (po.holder >= 0 && this.teamOf[po.holder] === team) { po.prog = 1; po.capTeam = team; continue; }
          if (po.capTeam !== team) {
            po.prog -= rate;
            if (po.prog <= 0) {
              po.prog = 0; po.capTeam = team;
              if (po.holder >= 0) { this.events.push({ type: 'post', owner: po.holder, x: po.x, y: po.y, lost: true }); po.holder = -1; }
            }
          } else if ((po.prog += rate) >= 1) {
            po.prog = 1;
            // the player with the most units there takes it (lowest number on a tie)
            let best = -1, bn = 0;
            for (const [pid, k] of per) if (this.teamOf[pid] === team && (k > bn || (k === bn && pid < best))) { best = pid; bn = k; }
            po.holder = best; this.earn(this.players[best], R.CP.post);
            this.events.push({ type: 'post', owner: best, x: po.x, y: po.y, lost: false });
          }
        }
      }
      if (tick % TPS === 0) for (const po of this.posts) if (po.holder >= 0) { const p = this.players[po.holder]; p.cash += P.cash; p.stats.cash += P.cash; }
    }

    // ---------- per-tick systems ----------
    separate(us) {
      const W = this.W, H = this.H, head = this._head, nxt = this._nxt;
      head.fill(-1);
      for (let i = 0; i < us.length; i++) { const c = (us[i].y | 0) * W + (us[i].x | 0); nxt[i] = head[c]; head[c] = i; }
      for (let i = 0; i < us.length; i++) {
        const u = us[i];
        if (u.order.type === 'gather' || u.order.type === 'pump') continue;
        const cx = u.x | 0, cy = u.y | 0;
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          const x = cx + ox, y = cy + oy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          for (let j = head[y * W + x]; j >= 0; j = nxt[j]) {
            if (j <= i) continue;
            const v = us[j];
            if (v.order.type === 'gather' || v.order.type === 'pump' || !u.def.air !== !v.def.air || !u.def.nav !== !v.def.nav) continue;
            let dx = v.x - u.x, dy = v.y - u.y, d = Math.hypot(dx, dy);
            const min = u.def.r + v.def.r;
            if (d >= min) continue;
            if (d < 1e-4) { const a = ((u.id * 7 + v.id * 13) % 628) / 100; dx = Math.cos(a); dy = Math.sin(a); d = 1; }
            const push = (min - d) * 0.5, px = dx / d * push, py = dy / d * push;
            if (!this.blocked(u.x - px, u.y - py, u)) { u.x -= px; u.y -= py; }
            if (!this.blocked(v.x + px, v.y + py, v)) { v.x += px; v.y += py; }
          }
        }
      }
    }
    sightOffsets(r) {
      let o = this._sight.get(r);
      if (!o) {
        o = [];
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + 1) o.push(dx, dy);
        this._sight.set(r, o);
      }
      return o;
    }
    updateFog() {
      const W = this.W, H = this.H, night = R.daylight(this.tick).night, haze = this.tick < this.storm ? R.EVENTS.stormSight : 1;
      const reveal = (p, cx, cy, o) => {
        for (let k = 0; k < o.length; k += 2) {
          const x = cx + o[k], y = cy + o[k + 1];
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          p.visible[y * W + x] = 1; p.explored[y * W + x] = 1;
        }
      };
      for (const p of this.players) p.visible.fill(0);
      for (const e of this.ents) {
        if (e.owner < 0 || e.dead) continue;
        let r = e.kind === 'building' && !e.built ? 2 : e.def.sight;
        if (night > 0) r = Math.max(2, Math.round(r * (1 - night * (e.kind === 'building' ? R.NIGHT_SIGHT.building : R.NIGHT_SIGHT.unit))));
        if (haze < 1) r = Math.max(2, Math.round(r * haze));
        reveal(this.players[e.owner], e.x | 0, e.y | 0, this.sightOffsets(r));
      }
      for (const po of this.posts) if (po.holder >= 0) {
        const r = Math.max(2, Math.round(R.POST.sight * (1 - night * R.NIGHT_SIGHT.building)));
        reveal(this.players[po.holder], po.x | 0, po.y | 0, this.sightOffsets(r));
      }
      if (this.reveals.length) {                       // spy planes
        this.reveals = this.reveals.filter(v => v.until > this.tick);
        for (const v of this.reveals) reveal(this.players.find(p => p.team === v.team), v.x | 0, v.y | 0, this.sightOffsets(v.r));
      }
      // muzzle flashes since the last update: whoever was shot at sees where it came from
      const fl = this.flashes;
      for (let i = 0; i < fl.length; i += 3) reveal(this.players[fl[i + 2]], fl[i] | 0, fl[i + 1] | 0, this.sightOffsets(1));
      fl.length = 0;
      this.fogV++;
    }
    recalc() {
      for (const p of this.players) { p.used = 0; p.cap = 0; p.nb = 0; }
      for (const e of this.ents) {
        if (e.owner < 0 || e.dead) continue;
        const p = this.players[e.owner];
        if (e.kind === 'unit') { p.used += e.def.supply; if (e.cargo) for (const v of e.cargo) p.used += v.def.supply; }
        else {
          if (!e.def.wall) p.nb++;       // a wall on its own does not keep you in the game
          if (e.built) p.cap += e.def.supply || 0;
          for (const q of e.queue) { const d = p.defs.units[q.type]; p.used += d.supply * (d.count || 1); }
          if (e.garrison) for (const v of e.garrison) p.used += v.def.supply;
        }
      }
      for (const p of this.players) p.cap = Math.min(R.MAX_FOOD, p.cap);
      this.dirty = false;
    }

    // cheap state checksum, used to detect multiplayer desyncs
    hash() {
      let h = this.tick | 0;
      for (const e of this.ents) {
        h = (Math.imul(h, 31) + e.id) | 0;
        h = (Math.imul(h, 31) + Math.round(e.x * 1000)) | 0;
        h = (Math.imul(h, 31) + Math.round(e.y * 1000)) | 0;
        h = (Math.imul(h, 31) + Math.round((e.hp || e.amount || 0) * 10)) | 0;
        if (e.cargo) h = (Math.imul(h, 31) + e.cargo.length) | 0;
        if (e.garrison) h = (Math.imul(h, 31) + e.garrison.length * 7 + 1) | 0;
        if (e.rank) h = (Math.imul(h, 31) + e.rank) | 0;
        if (e.next && e.next.length) h = (Math.imul(h, 31) + e.next.length * 5) | 0;
      }
      for (const po of this.posts) h = (Math.imul(h, 31) + po.holder * 1000 + Math.round(po.prog * 100)) | 0;
      for (const p of this.players) {
        h = (Math.imul(h, 31) + Math.round(p.cp * 100)) | 0;
        h = (Math.imul(h, 31) + Math.round(p.cash * 10) + Math.round(p.oil * 10)) | 0;
        h = (Math.imul(h, 31) + p.research.weapons + p.research.armor * 3 + p.research.doctrine * 9) | 0;
        h = (Math.imul(h, 31) + p.research.mineral + p.research.petroleum * 3 + p.research.architects * 9 + p.research.fortify * 27) | 0;
      }
      return h >>> 0;
    }

    step() {
      if (this.winner >= 0 || this.outcome) return;
      const q = this.cmdQ; this.cmdQ = [];
      for (const c of q) this.exec(c);
      this.tick++;
      if (this.script) this.script.tick(this);
      const units = [];
      for (let i = 0, n = this.ents.length; i < n; i++) {
        const e = this.ents[i];
        if (e.dead) continue;
        if (e.kind === 'unit') { this.updateUnit(e); units.push(e); }
        else if (e.kind === 'building') this.updateBuilding(e);
      }
      this.separate(units);
      if (this.posts.length) this.updatePosts();
      if (this.wild) this.updateWild();
      if (this.crates && this.tick % 5 === 0) this.updateCrates();
      this.updateProjectiles();
      this.updateStrikes();
      if (this.anyDead) { this.ents = this.ents.filter(e => !e.dead); this.anyDead = false; }
      if (this.tick % 4 === 0) this.updateFog();
      if (this.dirty) this.recalc();
      // A player with no buildings left is out. The match ends when one team remains;
      // winner is that team's number (for a duel with default teams, the player's index).
      if (this.tick % 10 === 0 || this.cmdOut) {
        this.cmdOut = false;
        const teams = new Set();
        for (const p of this.players) {
          if (p.alive && p.nb === 0 && !p.keep) this.eliminate(p);
          if (p.alive) teams.add(p.team);
        }
        if (teams.size <= 1 && this.players.length > 1) this.winner = teams.size ? teams.values().next().value : this.players[0].team;
      }
    }
  }
  R.Sim = Sim;
  R.UNIT_ORDERS = ['move', 'amove', 'attack', 'gather', 'garrison', 'crew', 'load', 'drop', 'repair', 'stop'];
})(typeof window !== 'undefined' ? window : globalThis);
