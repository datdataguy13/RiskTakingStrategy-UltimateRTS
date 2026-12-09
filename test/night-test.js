// Night: the schedule, shorter sight in the dark, and muzzle flashes that give a shooter away.
// Usage: node test/night-test.js
require('../js/data.js');
require('../js/sim.js');
const R = globalThis.RTS;
let fails = 0;
const check = (ok, what) => { console.log((ok ? 'ok   ' : 'FAIL ') + what); if (!ok) fails++; };

// schedule: day at the start, dark by 7:15, light again by 10:30, and the same answer every time
const at = min => R.daylight(Math.round(min * 60 * R.TPS));
check(at(0).night === 0 && at(5).night === 0, 'day for the first five minutes');
check(at(7.5).night === 1 && at(9).night === 1, 'full night from 7:30 to 9:00');
check(at(10.5).night === 0, 'day again by 10:30');
check(at(0).phase === at(12).phase || Math.abs(at(0).phase - at(12).phase) < 1e-9, 'the day repeats every 12 minutes');
let darkSecs = 0; for (let s = 0; s < R.DAY_SECS; s++) if (R.daylight(s * R.TPS).night > 0.5) darkSecs++;
check(darkSecs > 150 && darkSecs < 240, `about three minutes of darkness per day (${darkSecs}s)`);

// sight: a lone scout in the middle of the map, far from its base
const sim = new R.Sim({ seed: 99, players: [{ faction: 'liberty' }, { faction: 'bear' }] });
const nightTick = Math.round(8 * 60 * R.TPS);
const scout = sim.ents.find(e => e.kind === 'unit' && e.owner === 0);
scout.x = scout.px = sim.W / 2 + 0.5; scout.y = scout.py = sim.H / 2 + 0.5;
const around = () => { let n = 0; for (let y = -14; y <= 14; y++) for (let x = -14; x <= 14; x++) n += sim.players[0].visible[((scout.y | 0) + y) * sim.W + (scout.x | 0) + x]; return n; };
sim.tick = 0; sim.updateFog(); const day0 = around();
sim.tick = nightTick; sim.updateFog(); const night0 = around();
const r0 = scout.def.sight, r1 = Math.max(2, Math.round(r0 * (1 - R.NIGHT_SIGHT.unit)));
check(night0 < day0 * 0.6, `a lone unit sees much less at night (${night0} tiles vs ${day0}; radius ${r1} vs ${r0})`);
sim.tick = 0; sim.updateFog();
check(around() === day0, 'sight comes back at dawn');

// muzzle flash: at night an unseen shooter is revealed to the side it shoots at
const mine = sim.ents.filter(e => e.kind === 'unit' && e.owner === 0), theirs = sim.ents.filter(e => e.kind === 'unit' && e.owner === 1);
const shooter = mine.find(u => u.def.dmg) || mine[0], target = theirs[0];
check(!!shooter && !!target, 'both sides have a unit to test with');
sim.tick = nightTick; sim.updateFog();
const tile = (shooter.y | 0) * sim.W + (shooter.x | 0);
check(sim.players[1].visible[tile] === 0, 'the shooter starts hidden from player 1');
sim.fire(shooter, target); sim.updateFog();
check(sim.players[1].visible[tile] === 1, 'firing at night reveals the shooter to player 1');
sim.updateFog();
check(sim.players[1].visible[tile] === 0, 'and only until the next sight update');
sim.tick = 0; sim.fire(shooter, target); sim.updateFog();
check(sim.players[1].visible[tile] === 0, 'firing by day reveals nothing');

console.log(fails ? `FAIL: ${fails} night check(s)` : 'PASS: night checks');
process.exit(fails ? 1 : 0);
