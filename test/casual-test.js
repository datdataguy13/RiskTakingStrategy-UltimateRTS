// Recruit difficulty, ceasefires, the Boot Camp opponent, challenge rules and scenarios, medals, and the
// lifted superweapon limit. Usage: node test/casual-test.js
// coach.js is a browser file: give it just enough of a page and of localStorage to load.
const store = new Map();
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
const el = () => ({ addEventListener() {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => true }, querySelector: () => ({}) });
globalThis.window = globalThis;
globalThis.document = { getElementById: el };
require('../js/data.js');
require('../js/sim.js');
require('../js/ai.js');
require('../js/missions.js');
require('../js/coach.js');
const R = globalThis.RTS, TPS = R.TPS;

let fails = 0;
const ok = (cond, what) => { console.log((cond ? 'ok   ' : 'FAIL ') + what); if (!cond) fails++; };
// play a computer-vs-computer duel; returns the tick each AI first went on the attack (or -1)
function play(secs, a, b, seed) {
  const sim = new R.Sim({ seed: seed || 11, players: [{ faction: 'liberty', ai: true }, { faction: 'vanguard', ai: true }] });
  const ais = [new R.AI(sim, 0, a.ai, a.style, a), new R.AI(sim, 1, b.ai, b.style, b)];
  const first = [-1, -1], maxArmy = [0, 0];
  for (let i = 0; i < secs * TPS && sim.winner < 0; i++) {
    for (const x of ais) x.update();
    sim.step(); sim.events.length = 0;
    ais.forEach((x, k) => {
      if (x.attacking && first[k] < 0) first[k] = sim.tick;
      maxArmy[k] = Math.max(maxArmy[k], sim.ents.filter(u => u.kind === 'unit' && u.owner === k && !u.dead && u.type !== 'worker').length);
    });
  }
  return { sim, ais, first, maxArmy };
}

// ----- Recruit and ceasefires -----
{
  const r = play(10 * 60, { ai: 'recruit', style: 'rusher' }, { ai: 'easy', style: 'turtle' });
  ok(r.first[0] < 0 || r.first[0] >= 9000, `a Recruit attacks no sooner than 7.5 min, even as a Rusher (first attack at ${r.first[0] < 0 ? 'never' : (r.first[0] / TPS / 60).toFixed(1) + ' min'})`);
  // when does a Hard Rusher attack on its own? A ceasefire two minutes longer than that must hold it back.
  const n = play(10 * 60, { ai: 'hard', style: 'rusher' }, { ai: 'easy', style: 'turtle' });
  ok(n.first[0] > 0, `a Hard Rusher attacks on its own (at ${(n.first[0] / TPS / 60).toFixed(2)} min)`);
  const peace = n.first[0] + 2 * 60 * TPS;
  const h = play(peace / TPS + 3 * 60, { ai: 'hard', style: 'rusher', peace }, { ai: 'easy', style: 'turtle' });
  ok(h.first[0] >= peace, `under a ceasefire ending at ${(peace / TPS / 60).toFixed(2)} min it holds off until then (first attack at ${h.first[0] < 0 ? 'never' : (h.first[0] / TPS / 60).toFixed(2) + ' min'})`);
  ok(h.first[0] > 0 && h.first[0] < peace + 3 * 60 * TPS, 'and attacks soon after it ends');
  const p = play(15 * 60, { ai: 'recruit', style: 'balanced', passive: true }, { ai: 'recruit', style: 'turtle', passive: true });
  ok(p.first[0] < 0 && p.first[1] < 0, 'the Boot Camp opponent never attacks');
  ok(p.maxArmy[0] <= 6 && p.maxArmy[0] >= 2, `and keeps a small army to defend with (largest: ${p.maxArmy[0]})`);
}

// ----- superweapons: no limit -----
{
  const sim = new R.Sim({ seed: 5, players: [{ faction: 'bear' }, { faction: 'dragon' }] });
  const h = sim.players[0].home;
  sim.addBuilding('barracks', 0, (h.x | 0) + 3, (h.y | 0) - 1, true);
  sim.addBuilding('factory', 0, (h.x | 0) - 6, (h.y | 0) - 1, true);
  sim.addBuilding('techlab', 0, (h.x | 0) - 1, (h.y | 0) + 3, true);
  const a = sim.addBuilding('silo', 0, (h.x | 0) - 1, (h.y | 0) - 6, true);
  let site = null;
  for (let dy = -10; dy <= 10 && !site; dy++) for (let dx = -10; dx <= 10 && !site; dx++) if (sim.canPlace(0, 'silo', (h.x | 0) + dx, (h.y | 0) + dy) === '') site = { tx: (h.x | 0) + dx, ty: (h.y | 0) + dy };
  ok(!!a && !!site, 'with one superweapon standing, a site for a second is still legal');
  const b = sim.addBuilding('silo', 0, site.tx, site.ty, true);
  a.charge = b.charge = a.def.charge * TPS;
  const foe = sim.ents.find(e => e.owner === 1 && e.type === 'hq');
  sim.command({ type: 'strike', player: 0, building: a.id, x: foe.x, y: foe.y });
  sim.command({ type: 'strike', player: 0, building: b.id, x: foe.x + 3, y: foe.y });
  sim.step();
  ok(sim.strikes.length === 2, 'both can fire at once');
}

// ----- challenge rules -----
{
  const sim = new R.Sim({ seed: 2, players: [{ faction: 'liberty', ban: ['factory', 'airfield'] }, { faction: 'bear' }] });
  const h = sim.players[0].home;
  ok(/not allowed/.test(sim.canPlace(0, 'factory', (h.x | 0) + 4, (h.y | 0))), 'a banned building cannot be placed');
  ok(!/not allowed/.test(sim.canPlace(1, 'factory', 0, 0)), 'the ban is for that player only');
  ok(!/not allowed/.test(sim.canPlace(0, 'barracks', (h.x | 0) + 4, (h.y | 0))), 'other buildings are fine');
  const w = sim.ents.find(e => e.owner === 0 && e.type === 'worker');
  sim.players[0].cash = 5000;
  sim.command({ type: 'build', player: 0, btype: 'factory', tx: (h.x | 0) + 4, ty: (h.y | 0), ids: [w.id] }); sim.step();
  ok(!sim.ents.some(e => e.type === 'factory'), 'a build order for it is refused');
}

// ----- scenarios: deterministic, so their replays play back the same -----
for (const id of ['bootcamp', 'hold', 'super']) {
  const make = () => {
    const sim = new R.Sim({ seed: 21, players: [{ faction: 'dragon' }, { faction: 'bear' }] });
    R.SCENARIOS[id].setup(sim, 0); sim.recalc(); sim.updateFog();
    return sim;
  };
  const a = make(), b = make();
  ok(a.hash() === b.hash(), `scenario "${id}" sets up the same way every time`);
  const mineB = a.ents.filter(e => e.owner === 0 && e.kind === 'building');
  if (id === 'hold') {
    const n = t => mineB.filter(e => e.type === t && e.built).length;
    ok(n('turret') === 3 && n('bunker') === 1 && n('barracks') === 1 && n('factory') === 1, `Hold the Line starts with 3 turrets, a bunker, barracks and factory (${mineB.map(e => e.type).join(', ')})`);
    const foe = a.players[1].home, hq = a.players[0].home;
    const t = mineB.filter(e => e.type === 'turret'), dHq = Math.hypot(foe.x - hq.x, foe.y - hq.y);
    ok(t.every(e => Math.hypot(foe.x - e.x, foe.y - e.y) < dHq), 'its turrets stand on the side facing the enemy');
  }
  if (id === 'super') {
    const s = mineB.find(e => e.type === 'silo');
    ok(s && s.built && s.charge === s.def.charge * TPS / 2, 'Superpower starts with a half-charged superweapon');
    ok(a.players[0].cash > R.START_CASH && a.players[0].oil >= 600, 'and money in the bank');
  }
  if (id === 'bootcamp') ok(a.players[0].cash === R.START_CASH + 400, 'Boot Camp gives a little extra cash');
  for (let i = 0; i < 60 * TPS; i++) { a.step(); b.step(); }
  ok(a.hash() === b.hash() && a.players[1].cash === b.players[1].cash, `and plays on identically (scenario "${id}")`);
}

// ----- challenge goals -----
{
  const sim = new R.Sim({ seed: 3, players: [{ faction: 'liberty' }, { faction: 'bear' }] });
  const oil = R.challengeById('oil'), hill = R.challengeById('hill'), sup = R.challengeById('super');
  ok(!oil.goal(sim, 0) && (sim.players[0].stats.oil = 2500, oil.goal(sim, 0)), 'Oil Baron is done at 2,500 oil pumped');
  ok(!hill.goal(sim, 0, { hold: 59 * TPS }) && hill.goal(sim, 0, { hold: 60 * TPS }), 'King of the Hill needs 60 s holding them all');
  ok(!sup.goal(sim, 0) && (sim.players[0].stats.strikeBld = 6, sup.goal(sim, 0)), 'Superpower needs 6 buildings destroyed by superweapons');
  for (const c of R.CHALLENGES) ok(typeof c.show(sim, 0, { hold: 0 }) === 'string', `challenge "${c.id}" can describe its progress`);
  // strike kills on buildings are counted
  const s2 = new R.Sim({ seed: 4, players: [{ faction: 'bear' }, { faction: 'vanguard' }] });
  const silo = s2.addBuilding('silo', 0, 14, 6, true); silo.charge = silo.def.charge * TPS;
  const hq = s2.ents.find(e => e.owner === 1 && e.type === 'hq');
  const farm = s2.addBuilding('farm', 1, hq.tx + 4, hq.ty, true);
  s2.addBuilding('farm', 1, hq.tx - 20, hq.ty - 20, true);   // keeps the match going
  s2.command({ type: 'strike', player: 0, building: silo.id, x: farm.x, y: farm.y });
  for (let i = 0; i < R.STRIKE_WARN + 20; i++) s2.step();
  ok(farm.dead && s2.players[0].stats.strikeBld >= 1, `buildings destroyed by a superweapon are counted (${s2.players[0].stats.strikeBld})`);
}

// ----- medals -----
{
  const sim = new R.Sim({ seed: 3, players: [{ faction: 'dragon' }, { faction: 'bear' }] });
  sim.winner = 0; sim.tick = 9 * 60 * TPS;
  let got = R.Medals.afterMatch({ won: true, kind: 'sp', sim, me: 0, difficulty: 'hard', match: 'duel', grade: { letter: 'S' } }).map(m => m.id).sort();
  ok(JSON.stringify(got) === JSON.stringify(['f_dragon', 'first', 'flawless', 'grade_s', 'hard', 'normal', 'quick'].sort()), 'a quick, flawless S-grade win on Hard earns its medals: ' + got.join(', '));
  got = R.Medals.afterMatch({ won: true, kind: 'sp', sim, me: 0, difficulty: 'hard', match: 'duel', grade: { letter: 'S' } });
  ok(got.length === 0, 'each medal is awarded once');
  ok(R.Medals.afterMatch({ won: false, kind: 'sp', sim, me: 0, difficulty: 'hard', match: 'duel' }).length === 0, 'a defeat earns nothing');
  got = R.Medals.afterMatch({ won: true, kind: 'sp', sim, me: 0, difficulty: 'easy', match: 'duel', scenario: 'bootcamp' }).map(m => m.id);
  ok(got.includes('graduate'), 'finishing Boot Camp earns Graduate');
  got = R.Medals.afterMatch({ won: true, kind: 'sp', sim, me: 0, difficulty: 'normal', match: 'duel', challenge: 'hill' }).map(m => m.id);
  ok(got.includes('ch_hill') && !got.includes('normal'), 'a challenge earns its own medal, not the difficulty one');
  ok(R.Medals.afterMatch({ won: true, replay: true, kind: 'replay', sim, me: 0 }).length === 0, 'watching a replay earns nothing');
  ok(new Set(R.MEDALS.map(m => m.id)).size === R.MEDALS.length, `medal ids are unique (${R.MEDALS.length} medals)`);
}

console.log(fails ? `FAIL: ${fails} checks failed` : 'PASS: all casual-play checks');
process.exit(fails ? 1 : 0);
