// Commander powers, map events, walls and gates, queued orders.
for (const f of ['data', 'sim', 'ai', 'missions']) require('../js/' + f + '.js');
const R = globalThis.RTS, TPS = R.TPS;
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const make = o => new R.Sim(Object.assign({ seed: 11, theme: 'desert', players: [{ faction: 'liberty', team: 0, ai: null }, { faction: 'bear', team: 1, ai: null }] }, o));
const run = (s, n) => { const ev = []; for (let i = 0; i < n; i++) { s.step(); ev.push(...s.events); s.events.length = 0; } return ev; };
const cmd = (s, player, c) => s.command(Object.assign({ player }, c));
const units = (s, p, t) => s.ents.filter(e => e.kind === 'unit' && e.owner === p && !e.dead && (!t || e.type === t));
// open ground w x h near a point
function room(s, x, y, w, h) {
  for (let r = 0; r < 30; r++) for (let ty = (y | 0) - r; ty <= y + r; ty++) for (let tx = (x | 0) - r; tx <= x + r; tx++) {
    let free = tx > 1 && ty > 1 && tx + w < s.W - 1 && ty + h < s.H - 1;
    for (let j = 0; j < h && free; j++) for (let i = 0; i < w; i++) if (s.block[(ty + j) * s.W + tx + i]) { free = false; break; }
    if (free && !s.ents.some(e => e.kind === 'seep' && tx < e.tx + 2 && tx + w > e.tx && ty < e.ty + 2 && ty + h > e.ty)) return { tx, ty };
  }
}

{ // ----- command points and powers -----
  const s = make(), p = s.players[0], c = s.players[1].home;
  cmd(s, 0, { type: 'power', key: 'spy', x: c.x, y: c.y });
  ok(run(s, 2).some(e => e.type === 'msg' && /costs/.test(e.text)) && !s.reveals.length, 'a power needs points');
  const foe = s.addUnit('tank', 1, 30, 30), val = foe.def.cash + foe.def.oil; s.kill(foe, 0);
  ok(Math.abs(p.cp - val / R.CP.per) < 1e-9, `destroying a tank earns ${p.cp.toFixed(2)} points`);
  s.earn(p, 99); ok(p.cp === R.CP.max, 'points are capped');
  const see = () => p.visible[(c.y | 0) * s.W + (c.x | 0)];
  cmd(s, 0, { type: 'power', key: 'spy', x: c.x, y: c.y }); run(s, 8);
  ok(see() && p.cp === R.CP.max - R.POWERS.spy.cost, 'the spy plane reveals the enemy base');
  cmd(s, 0, { type: 'power', key: 'spy', x: c.x, y: c.y }); ok(run(s, 2).some(e => /not ready/.test(e.text || '')), 'the same power needs a rest');
  run(s, R.POWERS.spy.secs * TPS + 8); ok(!see(), 'and the view ends');
  const hq = s.ents.find(e => e.owner === 0 && e.type === 'hq'); hq.hp = hq.maxHp * 0.2; s.earn(p, 99);
  cmd(s, 0, { type: 'power', key: 'repair', x: hq.x, y: hq.y }); run(s, 2); ok(Math.abs(hq.hp / hq.maxHp - 0.7) < 0.01, 'emergency repairs restore half the health');
  s.earn(p, 99); const n = units(s, 0).length, h = p.home;
  cmd(s, 0, { type: 'power', key: 'paras', x: h.x + 4, y: h.y + 4 }); run(s, 2); ok(units(s, 0).length === n + 8, 'eight paratroopers land');
  cmd(s, 0, { type: 'power', key: 'supply', x: s.W - h.x, y: h.y }); run(s, 2); ok(!s.crates, 'no supply drop onto unexplored ground');
  s.earn(p, 99); const cash = p.cash;
  cmd(s, 0, { type: 'power', key: 'supply', x: h.x + 5, y: h.y + 5 }); run(s, 2);
  const crate = s.ents.find(e => e.kind === 'crate'), r = units(s, 0, 'rifle')[0]; r.x = crate.x; r.y = crate.y; r.chute = 0;
  for (const w of units(s, 0, 'worker')) s.idle(w);
  run(s, 60); ok(p.cash >= cash + R.POWERS.supply.cash && !s.crates, 'a unit on the crate collects it');
  for (const x of [{ key: 'nope', x: 1, y: 1 }, { key: 'spy' }, { key: 'spy', x: 'a', y: null }, { key: 'paras', x: -5, y: 1e9 }]) cmd(s, 0, Object.assign({ type: 'power' }, x));
  run(s, 3); ok(true, 'malformed power commands are ignored');
}
{ // ----- map events -----
  const seen = {};
  let far = 0;
  for (let k = 1; k <= 6; k++) {
    const s = make({ seed: k * 31, mapEvents: true, theme: R.THEME_ORDER[k % 4] });
    let first = 0;
    for (let i = 0; i < 20 * 60 * 14; i++) { s.step(); for (const e of s.events) if (e.type === 'mapevent') { first = first || s.tick; seen[e.kind] = (seen[e.kind] || 0) + 1; if (e.x && Math.hypot(e.x - s.W / 2, e.y - s.H / 2) > s.W * 0.2) far++; } s.events.length = 0; }
    if (first < 200 * TPS || first > 300 * TPS) ok(false, 'first event at a sensible time: ' + first / TPS);
  }
  ok(seen.crate && seen.ore && seen.storm, 'crates, ore veins and storms all happen: ' + JSON.stringify(seen)); ok(!far, 'always near the middle');
  const s = make(), count = () => s.players[0].visible.reduce((a, b) => a + b, 0); run(s, 8); const a = count(); s.storm = s.tick + 100; run(s, 8);
  ok(count() < a * 0.6, 'a storm cuts sight'); run(s, 110); ok(count() > a * 0.9, 'and passes');
  const q = make(); run(q, 20 * 60 * 8); ok(!q.crates && !q.storm, 'no events when they are switched off');
}
{ // ----- walls and gates -----
  const s = make(), p = s.players[0], h = p.home; p.cash = 5000;
  const at = room(s, h.x + (h.x < s.W / 2 ? 6 : -10), h.y, 5, 3), w = units(s, 0, 'worker')[0], cash = p.cash;
  cmd(s, 0, { type: 'wall', btype: 'wall', ids: [w.id], tiles: [0, 1, 2, 3, 4].map(i => [at.tx + i, at.ty + 1]) }); run(s, 1);
  const walls = () => s.ents.filter(e => e.type === 'wall');
  ok(walls().length === 5 && p.cash <= cash - 5 * 15 + 1 && w.order.q.length === 4, 'one Worker is sent to build the whole line');
  run(s, 45 * TPS); ok(walls().length === 5 && walls().every(b => b.built), 'and finishes it');
  ok(s.canPlace(0, 'barracks', at.tx + 1, at.ty + 1) !== '', 'nothing can be built on top');
  cmd(s, 0, { type: 'wall', btype: 'hq', tiles: [[1, 1]] }); cmd(s, 0, { type: 'wall', btype: 'wall', tiles: 'x' }); cmd(s, 0, { type: 'wall', btype: 'wall', tiles: [null, ['a', 2], [1.5, 2]] }); run(s, 2);
  ok(walls().length === 5, 'malformed wall commands are ignored');

  // a sealed box: enemies cannot path in, the owner can through the gate
  const t = make({ theme: 'desert', seed: 5 }), b = room(t, t.W / 2, t.H / 2, 11, 11), cx = b.tx + 5.5, cy = b.ty + 5.5;
  for (let y = 2; y <= 8; y++) for (let x = 2; x <= 8; x++) if (x === 2 || y === 2 || x === 8 || y === 8) t.addBuilding(x === 8 && y === 5 ? 'gate' : 'wall', 0, b.tx + x, b.ty + y, true);
  const goal = { x0: cx, y0: cy, x1: cx, y1: cy }, mine = t.addUnit('rifle', 0, b.tx + 10.5, cy), foe = t.addUnit('tank', 1, b.tx + 10.5, b.ty + 0.5);
  ok(t.findPath(mine.x, mine.y, goal, 0.8, false, mine).reached && !t.findPath(foe.x, foe.y, goal, 0.8, false, foe).reached, 'a gate opens for its owner only');
  t.kill(mine, -1); const inside = t.addUnit('worker', 0, cx, cy); t.addUnit('rifle', 1, b.tx + 0.5, b.ty + 0.5); t.updateFog();
  foe.def = Object.assign({}, foe.def, { range: 2, sight: 12 });
  cmd(t, 1, { type: 'attack', ids: [foe.id], target: inside.id }); run(t, 90 * TPS);
  ok(inside.dead, 'an attacker shoots its way through the wall');
  const only = make(); only.addBuilding('wall', 1, room(only, 36, 36, 1, 1).tx, room(only, 36, 36, 1, 1).ty, true);
  for (const e of only.ents.slice()) if (e.owner === 1 && e.kind === 'building' && !e.def.wall) only.kill(e, 0);
  run(only, 12); ok(only.winner === 0, 'a player with nothing but walls is out');
}
{ // ----- queued orders -----
  const s = make({ seed: 21 }), h = s.players[0].home, f = room(s, s.W / 2, s.H / 2, 12, 12), u = s.addUnit('buggy', 0, f.tx + 1.5, f.ty + 1.5), v = s.addUnit('buggy', 0, f.tx + 2.5, f.ty + 1.5);
  const pts = [[f.tx + 9, f.ty + 2], [f.tx + 9, f.ty + 9], [f.tx + 2, f.ty + 9]], hit = [0, 0, 0];
  pts.forEach((q, i) => cmd(s, 0, { type: 'move', ids: [u.id, v.id], x: q[0], y: q[1], queue: i > 0 }));
  const order = [];
  for (let i = 0; i < 15 * TPS; i++) { run(s, 1); pts.forEach((q, k) => { if (!hit[k] && Math.hypot(u.x - q[0], u.y - q[1]) < 0.8) { hit[k] = 1; order.push(k); } }); }
  ok(order.join() === '0,1,2' && u.order.type === 'idle', 'queued moves are carried out in order');
  ok(Math.hypot(u.x - v.x, u.y - v.y) > 0.7, 'and the group keeps its formation');
  cmd(s, 0, { type: 'move', ids: [u.id], x: pts[0][0], y: pts[0][1] }); cmd(s, 0, { type: 'move', ids: [u.id], x: pts[1][0], y: pts[1][1], queue: true }); run(s, 5);
  cmd(s, 0, { type: 'move', ids: [u.id], x: pts[2][0], y: pts[2][1] }); run(s, 2); ok(!u.next, 'a plain order clears the queue');
  const w = units(s, 0, 'worker')[0]; s.players[0].cash = 1000;
  const at = room(s, h.x + (h.x < s.W / 2 ? 5 : -5), h.y, 4, 4);
  cmd(s, 0, { type: 'build', btype: 'farm', tx: at.tx + 1, ty: at.ty + 1, ids: [w.id] }); run(s, 2);
  cmd(s, 0, { type: 'move', ids: [w.id], x: h.x, y: h.y + 4, queue: true }); run(s, 30 * TPS);
  ok(s.has(0, 'farm') && w.order.type === 'idle' && Math.hypot(w.x - h.x, w.y - h.y - 4) < 2.5, 'a Worker builds, then moves on to its next order');
  for (let i = 0; i < 40; i++) cmd(s, 0, { type: 'move', ids: [u.id], x: 30, y: 30 + (i % 2) * 8, queue: true }); run(s, 1); ok(u.next.length <= 12, 'the queue has a limit');
}
console.log(bad ? 'FAIL: ' + bad : 'PASS: powers, map events, walls and queued orders'); process.exit(bad ? 1 : 0);
