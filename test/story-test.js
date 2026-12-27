// The campaign and survival mode, headless: every mission must be winnable and losable, scripts must be
// deterministic (or their replays would drift), and survival must get harder until it ends.
// A simple stand-in plays the human side: it follows the arrow with everything it has, and where there is a
// base the computer player's own brain runs the economy. Usage: node test/story-test.js [mission id]
require('../js/data.js'); require('../js/sim.js'); require('../js/ai.js'); require('../js/missions.js');
const R = globalThis.RTS, TPS = R.TPS;
let fails = 0;
const ok = (c, what) => { console.log((c ? 'ok   ' : 'FAIL ') + what); if (!c) fails++; };
const only = process.argv[2];

function play(m, level, idle, seed, maxSecs) {
  const players = m.players(level);
  const sim = new R.Sim({ seed: seed || m.seed, theme: m.theme, size: m.size, players: players.map(p => Object.assign({}, p, { ai: !!p.ai })) });
  R.SCENARIOS[m.id].setup(sim, 0, { level }); sim.recalc(); sim.updateFog();
  const bots = players.map((p, i) => p.ai ? new R.AI(sim, i, p.ai, p.style, {}) : null).filter(Boolean);
  const s = sim.script, base = !players[0].ban && !idle && new R.AI(sim, 0, 'normal', 'balanced', {});
  const radio = []; let hash = 0, sizes = [];
  while (!sim.outcome && sim.winner < 0 && sim.tick < (maxSecs || 1800) * TPS) {
    for (const b of bots) b.update();
    if (base) base.update();
    if (!idle && sim.tick % 40 === 0) {
      const army = s.army(0), free = army.filter(u => !u.target);
      if (s.choice) sim.command({ type: 'perk', player: 0, i: s.choice[0].i });
      const crowd = !base || army.length >= (s.guide && m.id === 'm6' ? 24 : 14);
      if (m.id === 'm1' && s.st.found >= 3 && s.guide) { sim.command({ type: 'move', player: 0, ids: s.units(0, u => !u.def.dmg).map(u => u.id), x: s.guide.x, y: s.guide.y + 3 }); }
      if (s.guide && crowd && free.length) sim.command({ type: 'amove', player: 0, ids: free.map(u => u.id), x: s.guide.x, y: s.guide.y });
    }
    sim.step();
    for (const e of sim.events) if (e.type === 'radio') radio.push(e);
    sim.events.length = 0;
    if (sim.tick % 200 === 0) hash = (Math.imul(hash, 31) + sim.hash()) | 0;
  }
  return { sim, s, radio, hash, won: sim.outcome ? sim.outcome.won : null, mins: (sim.tick / TPS / 60).toFixed(1) };
}

for (const m of R.MISSIONS) {
  if (only && only !== m.id) continue;
  for (const level of ['story', 'normal']) {
    const a = play(m, level);
    ok(a.won === true, `${m.id} ${m.name} (${level}): can be won (${a.won === null ? 'no result' : a.won ? 'won' : 'lost: ' + a.sim.outcome.text} at ${a.mins} min, ${a.radio.length} radio lines, ${a.s.army(0).length} left)`);
    ok(a.radio.every(l => R.CAST[l.who] && l.text), '  every radio line has a known speaker');
    if (level === 'normal') { const b = play(m, level); ok(a.hash === b.hash && a.sim.tick === b.sim.tick, '  plays out the same way twice'); }
  }
  const z = play(m, 'normal', true, 0, 900);
  ok(z.won !== true, `  doing nothing does not win it (${z.won === null ? 'no result' : 'lost'} at ${z.mins} min)`);
  ok(m.brief.concat(m.debrief).every(([w, t]) => R.CAST[w] && t), '  briefing and debriefing speakers exist');
}
if (!only || only === 'survival') {
  const sv = { id: 'survival', theme: 'grass', players: () => [{ faction: 'liberty', team: 0, ai: null }, { faction: 'vanguard', team: 1, ai: null }] };
  for (const seed of [1, 2, 3]) {
    if (process.argv[3] && +process.argv[3] !== seed) continue;
    const a = play(sv, 'normal', false, seed, 3600), z = play(sv, 'normal', true, seed, 3600);
    ok(a.won === false && a.s.st.cleared >= 3, `survival seed ${seed}: ends in defeat after a fight (${a.s.st.cleared} waves, ${a.mins} min)`);
    ok(z.won === false && z.s.st.cleared < a.s.st.cleared, `  doing nothing ends sooner (${z.s.st.cleared} waves, ${z.mins} min)`);
    if (seed === 1) ok(play(sv, 'normal', false, seed, 3600).hash === a.hash, '  plays out the same way twice');
  }
  if (!process.argv[3] || process.argv[3] === '1') for (const f of R.FACTION_ORDER) { // every reward runs for every faction
    const sim = new R.Sim({ seed: 5, players: [{ faction: f }, { faction: 'bear' }] });
    R.SCENARIOS.survival.setup(sim, 0, {}); sim.recalc();
    R.PERKS.forEach((p, i) => { sim.script.choice = [{ i }]; sim.command({ type: 'perk', player: 0, i }); sim.step(); });
    ok(!sim.script.choice, `survival rewards all work for ${f}`);
  }
}
console.log(fails ? `FAIL: ${fails} story checks failed` : 'PASS: all campaign and survival checks');
process.exit(fails ? 1 : 0);
