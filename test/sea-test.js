// The Islands map: terrain, ships, landings, and computer players fighting across the water.
for (const f of ['data', 'sim', 'ai']) require('../js/' + f + '.js');
const R = globalThis.RTS, TPS = R.TPS;
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const F = R.FACTION_ORDER, pl = (n, ai) => Array.from({ length: n }, (_, i) => ({ faction: F[i % 4], team: n > 2 ? i % 2 : i, ai: ai || null }));
const run = (s, n) => { for (let i = 0; i < n; i++) { s.step(); s.events.length = 0; } };

{ // ----- maps -----
  let fail = 0, minShore = 1e9;
  for (let k = 0; k < 24; k++) {
    const s = new R.Sim({ seed: 1000 + k * 77, theme: 'islands', players: pl(k % 3 ? 2 : 4) });
    const homes = s.players.map(p => s.landAt(p.home.x, p.home.y));
    if (new Set(homes).size !== homes.length || homes.includes(0)) fail++;                                // everyone on their own island
    for (const h of homes) { const n = s.ents.filter(e => e.kind === 'ore' && e.land === h).length, m = s.ents.filter(e => e.kind === 'seep' && e.land === h).length; if (n !== 4 || m !== 3) fail++; }
    if (s.posts.some(p => homes.includes(p.land))) fail++;
    // one connected sea: every beach can be reached by ship from every other
    const ship = { owner: 0, def: { nav: 1 } }, q = s.nearestFree(s.shore[0].x, s.shore[0].y, ship);
    for (const h of homes) { const b = s.shore.filter(x => x.land === h); minShore = Math.min(minShore, b.length); const g = s.nearestFree(b[0].x, b[0].y, ship); if (!s.findPath(q.x, q.y, { x0: g.x, y0: g.y, x1: g.x, y1: g.y }, 1, false, ship).reached) fail++; }
  }
  ok(!fail, `24 maps: own island each, equal ore and oil, one open sea (${fail} problems, at least ${minShore} beach tiles)`);
  const g = new R.Sim({ seed: 4, theme: 'grass', players: pl(2) }); ok(/Islands/.test(g.canPlace(0, 'shipyard', 9, 9)), 'no shipyards on land maps');
}
{ // ----- boats -----
  const s = new R.Sim({ seed: 7, theme: 'islands', players: pl(2) }), p = s.players[0], h = p.home, home = s.landAt(h.x, h.y);
  p.cash = 9999; p.oil = 9999;
  s.has = () => true;
  const site = R.AI.prototype.spot.call({ sim: s, pid: 0, clear: R.AI.prototype.clear }, 'shipyard', h.x, h.y, 26);
  ok(!!site && s.canPlace(0, 'shipyard', site.tx, site.ty) === '', 'there is room for a shipyard on the shore');
  ok(/shore/.test(s.canPlace(0, 'shipyard', (h.x + (h.x < 40 ? 5 : -7)) | 0, h.y | 0)), 'but not inland');
  const yard = s.addBuilding('shipyard', 0, site.tx, site.ty, true); p.cap = 99;
  for (let k = 0; k < 6; k++) { s.addBuilding('farm', 0, 0, 0, true).dead = true; } s.ents = s.ents.filter(e => !e.dead); p.cap = 60; s.recalc = () => {};
  for (const t of ['lander', 'gunboat', 'destroyer']) s.command({ type: 'train', player: 0, building: yard.id, utype: t });
  run(s, 60 * TPS);
  const get = t => s.ents.find(e => e.owner === 0 && e.type === t), boat = get('lander'), wet = e => e && s.terrain[(e.y | 0) * s.W + (e.x | 0)] === 1;
  ok([boat, get('gunboat'), get('destroyer')].every(wet), 'ships are launched into the water');
  const men = []; for (let i = 0; i < 5; i++) men.push(s.addUnit('rifle', 0, h.x + 3 * Math.sign(40 - h.x), h.y + i * 0.5)); const tank = s.addUnit('tank', 0, h.x, h.y + 4);
  s.command({ type: 'load', player: 0, ids: men.map(u => u.id).concat(tank.id, get('gunboat').id), target: boat.id });
  let t = 0; while (boat.cargo.length < 6 && t++ < 60) run(s, TPS);
  ok(boat.cargo.length === 6 && s.load(boat) === 8, `five infantry and a tank board (${t}s)`);
  const more = [0, 1].map(() => s.addUnit('rifle', 0, boat.x, boat.y)); for (const u of more) { const f = s.nearestFree(u.x, u.y, u); u.x = f.x; u.y = f.y; }
  s.command({ type: 'load', player: 0, ids: more.map(u => u.id), target: boat.id }); run(s, 15 * TPS); ok(s.load(boat) === 9 && more.filter(u => !u.dead).length === 1, 'and it holds nine, no more');
  const foe = s.players[1].home, far = s.landAt(foe.x, foe.y), beach = s.shore.filter(b => b.land === far).sort((a, b) => Math.hypot(a.x - 40, a.y - 40) - Math.hypot(b.x - 40, b.y - 40))[0];
  s.command({ type: 'drop', player: 0, ids: [boat.id], x: beach.x, y: beach.y }); t = 0; while (boat.cargo.length && t++ < 90) run(s, TPS);
  ok(!boat.cargo.length && men.concat(tank).every(u => !u.dead && s.landAt(u.x, u.y) === far), `everyone goes ashore on the enemy island (${t}s)`);
  s.command({ type: 'move', player: 0, ids: [get('destroyer').id], x: foe.x, y: foe.y }); s.command({ type: 'move', player: 0, ids: men.map(u => u.id), x: 40, y: 40 }); run(s, 60 * TPS);
  ok(wet(get('destroyer')) && men.filter(u => !u.dead).every(u => !wet(u)), 'ships never sail onto land, soldiers never walk on water');
}
{ // ----- computer players -----
  const args = [[3, 'hard', 'easy', 2], [6, 'normal', 'easy', 2], [9, 'normal', 'normal', 4]];
  for (const [seed, a, b, n] of args) {
    const play = lim => {
      const ps = pl(n); ps.forEach((p, i) => { p.ai = i % 2 ? b : a; });
      const s = new R.Sim({ seed, theme: 'islands', players: ps, mapEvents: true }), bots = ps.map((p, i) => new R.AI(s, i, p.ai));
      let ashore = false, inv = 0;
      while (s.winner < 0 && s.tick < lim) {
        for (const x of bots) { const o = x.op; x.update(); if (x.op && x.op !== o && !x.op.post) inv++; }
        s.step(); s.events.length = 0;
        if (s.tick % 100 === 0 && !ashore) ashore = s.ents.some(u => u.kind === 'unit' && !u.def.air && !u.def.nav && u.def.dmg && s.ents.some(q => q.type === 'hq' && s.hostile(u.owner, q.owner) && q.land === s.landAt(u.x, u.y)));
      }
      return { s, ashore, inv };
    };
    const lim = n > 2 ? 20 * 60 * 14 : 20 * 60 * 40, r = play(lim), yards = r.s.players.map(p => r.s.ents.some(e => e.owner === p.id && e.type === 'shipyard') || !p.alive || p.nb < 6);
    ok(r.ashore && r.inv > 0, `${n} players, ${a} v ${b}: the computer builds a navy and lands on enemy islands (${r.inv} invasions)`);
    if (n === 2) ok(r.s.winner === 0, `the stronger one wins at ${(r.s.tick / 1200).toFixed(1)} min`); else ok(yards.every(Boolean), 'everyone has a shipyard');
    if (seed === 6) ok(play(6000).s.hash() === play(6000).s.hash(), 'and it plays out the same way twice');
  }
}
console.log(bad ? 'FAIL: ' + bad : 'PASS: islands, ships and landings'); process.exit(bad ? 1 : 0);
