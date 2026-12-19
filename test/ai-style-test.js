// Computer styles, outposts and the Mortar Bunker.
// Usage: node test/ai-style-test.js
require('../js/data.js');
require('../js/sim.js');
require('../js/ai.js');
const R = globalThis.RTS, TPS = R.TPS;

let fails = 0;
const ok = (cond, what) => { console.log((cond ? 'ok   ' : 'FAIL ') + what); if (!cond) fails++; };
const run = (sim, secs, ais) => { for (let i = 0; i < secs * TPS && sim.winner < 0; i++) { if (ais) for (const a of ais) a.update(); sim.step(); sim.events.length = 0; } };

// ----- outposts -----
{
  const sim = new R.Sim({ seed: 3, players: [{ faction: 'liberty' }, { faction: 'bear' }] });
  ok(sim.posts.length === 2, 'a duel map has 2 outposts');
  const big = new R.Sim({ seed: 3, players: [{ faction: 'liberty' }, { faction: 'bear' }, { faction: 'vanguard' }, { faction: 'dragon' }] });
  ok(big.posts.length === 4, 'a four-player map has 4 outposts');
  const [a, b] = sim.players.map(p => p.home);
  const da = sim.posts.map(po => Math.hypot(po.x - a.x, po.y - a.y)), db = sim.posts.map(po => Math.hypot(po.x - b.x, po.y - b.y));
  ok(Math.abs(Math.min(...da) - Math.min(...db)) < 0.01, 'each side has an outpost just as close as the other side does');

  const po = sim.posts[0], p0 = sim.players[0], p1 = sim.players[1];
  const near = (k) => sim.nearestFree(po.x + (k % 3) - 1, po.y + 2 + ((k / 3) | 0) * 0.5);
  const mine = []; for (let k = 0; k < 3; k++) { const f = near(k); mine.push(sim.addUnit('rifle', 0, f.x, f.y)); }
  for (const u of mine) u.order = { type: 'move', x: u.x, y: u.y, tries: 0 };   // hold still
  run(sim, R.POST.capture - 2);
  ok(po.holder === -1 && po.prog > 0.5, `capture takes time (${Math.round(po.prog * 100)}% after ${R.POST.capture - 2}s)`);
  run(sim, 3);
  ok(po.holder === 0, `rifles standing beside an outpost take it in about ${R.POST.capture}s`);
  const c0 = p0.stats.cash; run(sim, 10);
  ok(p0.stats.cash - c0 >= R.POST.cash * 10 - 0.01, `the holder earns $${R.POST.cash} a second (${p0.stats.cash - c0} in 10s; includes ore)`);
  ok(p0.visible[(po.y | 0) * sim.W + (po.x | 0) + 6] === 1, 'the holder sees the area around it');
  const w = sim.addUnit('worker', 1, near(5).x, near(5).y);
  run(sim, 2);
  ok(!po.contested, 'an enemy Worker does not contest it');
  const foe = sim.addUnit('rifle', 1, near(6).x, near(6).y);
  foe.hp = foe.maxHp = 1e6; foe.def = Object.assign({}, foe.def, { dmg: 0.001 });   // stays put, cannot win the fight
  foe.def.dmg = 1e-9;
  run(sim, 1);
  ok(po.contested && po.holder === 0, 'an armed enemy contests it, and the holder keeps it meanwhile');
  for (const u of mine) sim.kill(u, 1);
  foe.def.dmg = 1;
  run(sim, R.POST.capture * 2 + 2);
  ok(po.holder === 1, 'once alone, the enemy wears the claim down and takes it');
  void w; void p1;
}

// ----- Mortar Bunker -----
{
  const sim = new R.Sim({ seed: 8, players: [{ faction: 'bear' }, { faction: 'vanguard' }] });
  const hq = sim.ents.find(e => e.type === 'hq' && e.owner === 0);
  const bk = sim.addBuilding('bunker', 0, hq.tx + 6, hq.ty, true);
  const fx = bk.x + 6, fy = bk.y;
  const blob = [];
  for (let k = 0; k < 8; k++) { const f = sim.nearestFree(fx + (k % 3) * 0.6, fy + ((k / 3) | 0) * 0.6); const u = sim.addUnit('rifle', 1, f.x, f.y); u.def = Object.assign({}, u.def, { dmg: 0 }); u.order = { type: 'move', x: f.x, y: f.y, tries: 0 }; blob.push(u); }
  const lone = sim.addUnit('rifle', 1, ...Object.values(sim.nearestFree(bk.x + 1.6, bk.y + 1.6)));
  lone.def = Object.assign({}, lone.def, { dmg: 0 }); lone.order = { type: 'move', x: lone.x, y: lone.y, tries: 0 };
  const hp0 = blob.reduce((a, u) => a + u.hp, 0);
  run(sim, 12);
  const lost = hp0 - blob.reduce((a, u) => a + Math.max(0, u.dead ? 0 : u.hp), 0);
  ok(lost > blob[0].maxHp * 3, `one bunker shell hits a whole crowd (${Math.round(lost)} damage spread over ${blob.length} rifles in 12s)`);
  ok(lone.hp === lone.maxHp, 'it cannot hit a unit right beside it');
  const p0 = sim.players[0], hp1 = p0.defs.buildings.bunker.hp, rg = p0.defs.buildings.bunker.range;
  sim.applyResearch(p0, 'fortify');
  ok(bk.maxHp === Math.round(hp1 * 1.3) && p0.defs.buildings.bunker.range === rg + 1, `Fortifications: bunker ${hp1} -> ${bk.maxHp} HP, range ${rg} -> ${rg + 1}`);
  ok(p0.defs.units.worker.cash === 50, 'Fortifications do not raise the Worker price');
}

// ----- styles -----
{
  const sim = new R.Sim({ seed: 1, players: [{ faction: 'liberty', ai: true }, { faction: 'bear', ai: true }] });
  const seen = new Set();
  for (let s = 1; s <= 40; s++) seen.add(new R.AI(new R.Sim({ seed: s, players: [{ faction: 'liberty' }, { faction: 'bear' }] }), 0, 'normal').style);
  ok(seen.size === R.AI_STYLE_ORDER.length, `random styles cover all ${R.AI_STYLE_ORDER.length} (${[...seen].join(', ')})`);
  void sim;

  // each style against a balanced normal opponent: record when it first attacks and what it built
  const report = {};
  for (const style of R.AI_STYLE_ORDER) {
    const sim2 = new R.Sim({ seed: 21, players: [{ faction: 'vanguard', ai: true }, { faction: 'dragon', ai: true }] });
    const ais = [new R.AI(sim2, 0, 'hard', style), new R.AI(sim2, 1, 'normal', 'balanced')];
    let firstAttack = 0, raids = 0, postTicks = 0;
    for (let i = 0; i < 20 * 60 * TPS && sim2.winner < 0; i++) {
      for (const a of ais) a.update();
      sim2.step(); sim2.events.length = 0;
      if (!firstAttack && ais[0].attacking) firstAttack = sim2.tick;
      if (i % TPS === 0) { if (ais[0].raid.size) raids++; if (sim2.posts.some(po => po.holder === 0)) postTicks++; }
    }
    const blds = t => sim2.ents.filter(e => e.owner === 0 && e.type === t).length;
    const p = sim2.players[0];
    report[style] = { firstAttack, raids, postTicks, defenses: blds('turret') + blds('bunker'), research: Object.values(p.research).reduce((a, b) => a + b, 0), winner: sim2.winner, mins: sim2.tick / TPS / 60 };
    const r = report[style];
    console.log(`     ${style.padEnd(9)} first attack ${r.firstAttack ? (r.firstAttack / TPS / 60).toFixed(1) + ' min' : 'never'}, raiding ${r.raids}s, held an outpost ${r.postTicks}s, defenses ${r.defenses}, research levels ${r.research}, ` +
      (r.winner >= 0 ? `${r.winner === 0 ? 'won' : 'lost'} at ${r.mins.toFixed(1)} min` : 'no winner in 20 min'));
  }
  const at = s => report[s].firstAttack || 1e9;
  ok(at('rusher') < at('balanced') && at('rusher') < at('turtle'), 'the Rusher attacks first');
  ok(at('turtle') > at('balanced'), 'the Turtle attacks later than Balanced');
  ok(report.raider.raids > 0, 'the Raider raids');
  ok(R.AI_STYLE_ORDER.every(s => report[s].raids === 0 || s === 'raider'), 'only the Raider raids');
  ok(report.turtle.defenses >= 4, `the Turtle fortifies (${report.turtle.defenses} defenses)`);
  ok(Object.values(report).some(r => r.postTicks > 0), 'computer players take and hold outposts');
}

console.log(fails ? `FAIL: ${fails} check(s)` : 'PASS: style, outpost and bunker checks');
process.exit(fails ? 1 : 0);
