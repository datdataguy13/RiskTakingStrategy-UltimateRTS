// Checks for derrick crews, the Tech Lab's worker specialists, and map variety.
// Usage: node test/econ-test.js
require('../js/data.js');
require('../js/sim.js');
require('../js/ai.js');
const R = globalThis.RTS, TPS = R.TPS;

let fails = 0;
const ok = (cond, what) => { console.log((cond ? 'ok   ' : 'FAIL ') + what); if (!cond) fails++; };
const run = (sim, secs) => { for (let i = 0; i < secs * TPS; i++) { sim.step(); sim.events.length = 0; } };
const duel = (seed, theme) => new R.Sim({ seed, theme, players: [{ faction: 'bear' }, { faction: 'vanguard' }] });

// ----- derrick crews -----
{
  const sim = duel(5, 'grass'), p = sim.players[0];
  const seep = sim.ents.filter(e => e.kind === 'seep').sort((a, b) => Math.hypot(a.x - p.home.x, a.y - p.home.y) - Math.hypot(b.x - p.home.x, b.y - p.home.y))[0];
  const d = sim.addBuilding('derrick', 0, seep.tx, seep.ty, true);
  const rate = d.def.oilRate;
  p.oil = 0; run(sim, 10);
  ok(p.oil === 0, 'a derrick with no crew pumps nothing');
  const ws = sim.ents.filter(e => e.owner === 0 && e.type === 'worker');
  for (let k = 1; k <= 4; k++) sim.addUnit('worker', 0, d.x, d.y + 3);
  const extra = sim.ents.filter(e => e.owner === 0 && e.type === 'worker').filter(w => !ws.includes(w));
  sim.command({ type: 'crew', player: 0, ids: [extra[0].id], target: d.id });
  run(sim, 8); p.oil = 0; run(sim, 10);
  ok(Math.abs(p.oil - rate * 10) < 1e-6, `one crew pumps ${rate}/sec (${p.oil.toFixed(2)} in 10s)`);
  sim.command({ type: 'crew', player: 0, ids: extra.map(w => w.id), target: d.id });
  run(sim, 8); p.oil = 0; run(sim, 10);
  ok(d.crew.length === 3, 'crew is capped at 3');
  ok(Math.abs(p.oil - rate * 30) < 1e-6, `three crew pump three times as much (${p.oil.toFixed(2)} in 10s)`);
  const spare = extra.find(w => !d.crew.includes(w.id));
  ok(spare && spare.order.type === 'gather', 'the fourth Worker is sent back to mining');
  const posts = d.crew.map(id => sim.byId.get(id)).map(w => w.x.toFixed(1) + ',' + w.y.toFixed(1));
  ok(new Set(posts).size === 3, 'each crew member stands at their own post');
  // research multiplies the per-worker rate
  sim.applyResearch(p, 'petroleum');
  p.oil = 0; run(sim, 10);
  ok(Math.abs(p.oil - rate * 1.25 * 30) < 1e-3, `Petroleum Engineers: +25% oil (${p.oil.toFixed(2)} in 10s)`);
  // a crew member pulled away stops counting
  sim.command({ type: 'move', player: 0, ids: [d.crew[0]], x: p.home.x, y: p.home.y });
  run(sim, 2); p.oil = 0; run(sim, 10);
  ok(d.crew.length === 2, 'a Worker ordered away leaves the crew');
  // destroyed derrick: crew go back to the ore
  const crew = d.crew.map(id => sim.byId.get(id));
  sim.kill(d, 1); run(sim, 1);
  ok(crew.every(w => w.order.type === 'gather'), 'when the derrick is destroyed its crew go mining');
}

// ----- builder stays on as crew -----
{
  const sim = duel(9, 'grass'), p = sim.players[0];
  p.cash = 5000;
  const seep = sim.ents.filter(e => e.kind === 'seep').sort((a, b) => Math.hypot(a.x - p.home.x, a.y - p.home.y) - Math.hypot(b.x - p.home.x, b.y - p.home.y))[0];
  sim.command({ type: 'build', player: 0, btype: 'derrick', tx: seep.tx, ty: seep.ty });
  run(sim, 40);
  const d = sim.ents.find(e => e.type === 'derrick' && e.owner === 0);
  ok(d && d.built && d.crew.length === 1, 'the Worker who builds a derrick becomes its first crew');
}

// ----- worker specialists at the Tech Lab -----
{
  const sim = duel(11, 'grass'), p = sim.players[0], U = p.defs.units, B = p.defs.buildings;
  p.cash = 9000; p.oil = 9000;
  const hq = sim.ents.find(e => e.type === 'hq' && e.owner === 0);
  const sc = sim.addBuilding('techlab', 0, hq.tx + 5, hq.ty + 4, true);
  const farm = sim.addBuilding('farm', 0, hq.tx + 5, hq.ty + 8, true);
  sim.command({ type: 'research', player: 0, building: farm.id, key: 'mineral' });
  run(sim, 1);
  ok(!farm.res && !p.busy.mineral, 'only a Tech Lab researches');
  const cost0 = U.worker.cash, carry0 = U.worker.carry, time0 = B.barracks.time;
  sim.command({ type: 'research', player: 0, building: sc.id, key: 'mineral' });
  run(sim, 41);
  ok(p.research.mineral === 1 && U.worker.carry === 12, `Mineral Engineers I: Workers carry ${carry0} -> ${U.worker.carry}`);
  ok(U.worker.cash === cost0 + R.WORKER_RAISE, `Worker price rises ${cost0} -> ${U.worker.cash}`);
  sim.command({ type: 'research', player: 0, building: sc.id, key: 'architects' });
  run(sim, 41);
  ok(B.barracks.time < time0, `Architects I: Barracks build time ${time0}s -> ${B.barracks.time}s`);
  // a Worker queued before a price rise refunds what was paid, not the new price
  sim.command({ type: 'train', player: 0, building: hq.id, utype: 'worker' });
  run(sim, 1);
  const paid = hq.queue[0].cash;
  sim.applyResearch(p, 'petroleum');          // the price goes up while it is queued
  const afterRaise = p.cash, mined = p.stats.cash;
  sim.command({ type: 'cancel', player: 0, building: hq.id });
  run(sim, 1);
  ok(U.worker.cash > paid && p.cash - afterRaise - (p.stats.cash - mined) === paid, `cancelling a Worker queued at $${paid} refunds $${paid}, not the new $${U.worker.cash}`);
  const before = p.cash, minedBefore = p.stats.cash;
  sim.command({ type: 'research', player: 0, building: sc.id, key: 'mineral' });
  run(sim, 1);
  ok(before - p.cash + (p.stats.cash - minedBefore) === R.RESEARCH.mineral.levels[1].cash, 'level II takes its price');
  // mined trips bring the larger load home
  const w = sim.ents.find(e => e.owner === 0 && e.type === 'worker' && e.order.type === 'gather');
  let got = 0;
  for (let i = 0; i < 40 * TPS && !got; i++) { const c0 = p.stats.cash; sim.step(); sim.events.length = 0; if (p.stats.cash > c0) got = p.stats.cash - c0; }
  ok(got === U.worker.carry, `a returning Worker delivers ${got} ore`);
  void w;
}

// ----- maps -----
{
  const corners = new Set();
  let narrow = 0, midWater = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const theme = R.THEME_ORDER[seed % 3];
    const sim = new R.Sim({ seed, theme, players: [{ faction: 'liberty' }, { faction: 'bear' }] });
    const h = sim.players[0].home;
    corners.add((h.x < sim.W / 2 ? 'left' : 'right') + '-' + (h.y < sim.H / 2 ? 'top' : 'bottom'));
    const W = sim.W, H = sim.H, t = sim.terrain;
    const lines = [];
    for (let y = 0; y < H; y++) lines.push(i => y * W + i);
    for (let x = 0; x < W; x++) lines.push(i => i * W + x);
    for (const at of lines) for (let i = 0; i < W;) {
      if (t[at(i)]) { i++; continue; }
      let j = i; while (j < W && !t[at(j)]) j++;
      if (j - i < 3 && i > 0 && j < W) narrow++;
      i = j;
    }
    if (theme === 'desert') for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
      if (t[y * W + x] === 1 && Math.hypot(x + 0.5 - W / 2, y + 0.5 - H / 2) < W * 0.15) midWater++;
  }
  ok(corners.size === 4, `player 1 starts in different corners across matches (${[...corners].join(', ')})`);
  ok(narrow < 24 * 4, `gaps under 3 tiles wide between obstacles average under 4 a map (${(narrow / 24).toFixed(1)}; was 50-70 before widening)`);
  ok(midWater === 0, 'desert maps keep water out of the middle');
}

// ----- computer players use the new economy -----
{
  const sim = new R.Sim({ seed: 1234, players: [{ faction: 'liberty', ai: true }, { faction: 'dragon', ai: true }] });
  const ais = [new R.AI(sim, 0, 'hard', 'balanced'), new R.AI(sim, 1, 'normal', 'balanced')];   // a Rusher skips the Tech Lab
  for (let i = 0; i < 9 * 60 * TPS && sim.winner < 0; i++) { for (const a of ais) a.update(); sim.step(); sim.events.length = 0; }
  for (const p of sim.players) {
    const ds = sim.ents.filter(e => e.owner === p.id && e.type === 'derrick' && e.built);
    const crewed = ds.reduce((n, d) => n + d.crew.length, 0);
    const hired = R.ECON_RESEARCH.reduce((n, k) => n + p.research[k], 0);
    ok(ds.length && crewed >= ds.length, `${p.name}: ${ds.length} derricks with ${crewed} crew, ${hired} specialist levels, ${Math.round(p.stats.oil)} oil pumped`);
    ok(hired > 0, `${p.name} hires specialists`);
  }
}

console.log(fails ? `FAIL: ${fails} check(s)` : 'PASS: economy and map checks');
process.exit(fails ? 1 : 0);
