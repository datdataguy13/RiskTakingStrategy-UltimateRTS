// Menus, multiplayer lobby, replays, victory grading, and boot.
(function () {
  'use strict';
  const R = window.RTS, game = R.game;
  const $ = id => document.getElementById(id);
  let faction = 'liberty', difficulty = 'normal', theme = 'random', mode = 'sp', match = 'duel', style = 'random', peace = 0, level = 'normal', mapEvents = true;
  let net = null, room = null;
  let session = null;      // { code, key }: lets this browser rejoin a running multiplayer match
  let last = { kind: 'sp' };   // how the current match was started: 'sp' | 'net' | 'replay'
  let replay = null;       // recording of the match that just ended
  let waitTimer = null;
  const TEAM_COL = ['#6cb6ff', '#ff7b72', '#8fdc6a', '#f0c33c'];
  // GitHub Pages only serves files: there is no game server behind it, so that copy is single-player
  // (and replays) and its Multiplayer tab points at the hosted server instead. ?solo=1 previews this locally.
  const soloSite = /\.github\.io$/i.test(location.hostname) || new URLSearchParams(location.search).has('solo');
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  };
  const PAR = { recruit: 12, easy: 12, normal: 16, hard: 20 };   // par time in minutes
  const clamp = v => Math.max(0, Math.min(100, v));
  // land: survival and the challenges are fought on foot, so not on the Islands
  const pickTheme = (seed, land) => theme === 'random' || (land && R.THEMES[theme].naval) ? R.THEME_RANDOM[(seed >>> 5) % R.THEME_RANDOM.length] : theme;
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const cap = t => t[0].toUpperCase() + t.slice(1);

  // Efficiency grade for a finished match.
  R.grade = function (sim, me, diff) {
    const p = sim.players[me], s = p.stats, secs = sim.tick / R.TPS, par = PAR[diff] * 60;
    const ratio = s.killValue / Math.max(1, s.lostValue);
    const income = R.START_CASH + s.cash + s.oil;
    const parts = [
      { name: 'Speed', w: 0.3, score: clamp(100 - 60 * (secs / par - 1)),
        detail: `Won in ${fmt(secs)} — par ${PAR[diff]}:00` },
      { name: 'Combat', w: 0.3, score: clamp(ratio / 2.5 * 100),
        detail: `Destroyed $${s.killValue} of enemy assets, lost $${s.lostValue} (${ratio.toFixed(2)} : 1)` },
      { name: 'Economy', w: 0.2, score: clamp(s.spent / income / 0.9 * 100),
        detail: `Put ${Math.round(100 * s.spent / income)}% of $${Math.round(income)} income to work` },
      { name: 'Preservation', w: 0.2, score: s.built ? clamp(100 * (1 - s.unitsLost / s.built)) : 100,
        detail: `Lost ${s.unitsLost} of ${s.built} units trained, ${s.bldLost} buildings` }
    ];
    const total = parts.reduce((a, x) => a + x.w * x.score, 0);
    const letter = total >= 90 ? 'S' : total >= 80 ? 'A' : total >= 70 ? 'B' : total >= 60 ? 'C' : 'D';
    return { parts, total, letter };
  };
  function fmt(secs) { secs = Math.floor(secs); return Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0'); }

  // ----- main menu -----
  const fEl = $('factions'), fInfo = {};
  fEl.innerHTML = R.FACTION_ORDER.map(id => {
    const f = R.FACTIONS[id], d = R.makeDefs(id);
    const roster = ['rifle', 'tank', f.unique, f.unique2].map(t => `<span><img src="${R.icon(id, t)}" alt="">${d.units[t].name}</span>`).join('');
    fInfo[id] = `<ul>${f.perks.map(x => `<li>${x}</li>`).join('')}</ul><div class="roster">${roster}</div>`;
    return `<button class="faction" data-f="${id}" style="--c:${f.color}"><img class="emb" src="${R.emblemIcon(id)}" alt=""><div><h3>${f.short}</h3><em>${f.tagline}</em></div></button>`;
  }).join('');
  $('themes').innerHTML = `<button data-t="random">Random</button>` + R.THEME_ORDER.map(t => `<button data-t="${t}">${R.THEMES[t].name}</button>`).join('');
  $('styles').innerHTML = `<button data-s="random">Random</button>` + R.AI_STYLE_ORDER.map(k => `<button data-s="${k}">${R.AI_STYLES[k].name}</button>`).join('');
  const saved0 = (() => { try { return JSON.parse(store.get('rts-setup') || '{}'); } catch (e) { return {}; } })();
  if (PAR[saved0.difficulty]) difficulty = saved0.difficulty;
  if (saved0.style === 'random' || R.AI_STYLES[saved0.style]) style = saved0.style;
  if ([0, 5, 10, 20].includes(saved0.peace)) peace = saved0.peace;
  if (saved0.level === 'story') level = 'story';
  if (saved0.mapEvents === false) mapEvents = false;
  if (R.FACTIONS[saved0.faction]) faction = saved0.faction;
  if (R.THEMES[saved0.theme]) theme = saved0.theme;
  if (['duel', 'ally', 'ffa'].includes(saved0.match)) match = saved0.match;
  $('mp-name').value = store.get('rts-name') || '';
  const myName = () => { const n = $('mp-name').value.trim(); store.set('rts-name', n); return n; };

  function refresh() {
    for (const b of fEl.children) b.classList.toggle('on', b.dataset.f === faction);
    for (const b of $('diffs').children) b.classList.toggle('on', b.dataset.d === difficulty);
    for (const b of $('matches').children) b.classList.toggle('on', b.dataset.k === match);
    for (const b of $('themes').children) b.classList.toggle('on', b.dataset.t === theme);
    for (const b of $('modes').children) b.classList.toggle('on', b.dataset.m === mode);
    for (const b of $('styles').children) b.classList.toggle('on', b.dataset.s === style);
    for (const b of $('peaces').children) b.classList.toggle('on', +b.dataset.p === peace);
    $('setup').classList.toggle('hidden', mode === 'st' || mode === 'rp');
    for (const b of document.querySelectorAll('.levels button')) b.classList.toggle('on', b.dataset.l === level);
    for (const m of ['st', 'sp', 'sv', 'ch', 'mp', 'rp']) $('pane-' + m).classList.toggle('hidden', mode !== m);
    store.set('rts-setup', JSON.stringify({ difficulty, style, peace, level, mapEvents, faction, theme, match }));
    $('fdetail').innerHTML = fInfo[faction]; $('fdetail').style.setProperty('--c', R.FACTIONS[faction].color);
    for (const b of $('mapevents').children) b.classList.toggle('on', (b.dataset.v === '1') === mapEvents);
    const land = mode === 'sv' || mode === 'ch';
    for (const b of $('themes').children) { const n = R.THEMES[b.dataset.t] && R.THEMES[b.dataset.t].naval; b.classList.toggle('hidden', land && !!n); if (b.dataset.t === 'random' && land && theme !== 'random' && R.THEMES[theme].naval) b.classList.add('on'); }
    $('theme-note').textContent = !land && theme === 'islands' ? 'Every base is on its own island: build a Shipyard on the shore, and use Landing Craft to carry your army across.' : '';
    $('quick').classList.toggle('hidden', !!room);
    $('quick-note').textContent = `${R.FACTIONS[faction].short} · ${{ duel: 'duel', ally: '2 v 2', ffa: 'free-for-all' }[match]} vs ${cap(difficulty)} computer · ${theme === 'random' ? 'random map' : R.THEMES[theme].name}`;
    const best = store.get('rts-best-' + difficulty);
    $('best').textContent = match !== 'duel' ? 'Grades are recorded for duels.' : best ? `Best grade on ${difficulty}: ${best}` : `No victory on ${difficulty} yet`;
    $('style-note').textContent = style === 'random' ? 'Each computer picks its own style. You find out which at the end.' : `The computer is a ${R.AI_STYLES[style].name}: it ${R.AI_STYLES[style].desc.replace(/\.$/, '')}.`;
    $('bootcamp').classList.toggle('done', R.Medals.earned().has('graduate'));
    if (mode === 'st') missionList();
    if (mode === 'sv') { const b = +store.get('rts-survival') || 0; $('sv-best').textContent = b ? `Your best: ${b} wave${b === 1 ? '' : 's'} beaten` : 'No waves beaten yet'; }
    if (mode === 'ch') challengeList();
    if (mode === 'rp') replayList();
    // multiplayer lobby
    if (soloSite) {
      for (const id of ['mp-entry', 'mp-room', 'mp-status']) $(id).classList.add('hidden');
      $('mp-solo').classList.remove('hidden');
      $('mp-link').classList.toggle('hidden', !R.MULTIPLAYER_URL);
      $('mp-link').href = R.MULTIPLAYER_URL || '#';
      $('mp-solo-note').textContent = R.MULTIPLAYER_URL ? 'It opens in a new tab. The first load after a quiet spell can take about a minute.'
        : 'To play with friends, run "node server.js" from the game folder and open the address it prints.';
      return;
    }
    $('mp-entry').classList.toggle('hidden', !!room);
    $('mp-room').classList.toggle('hidden', !room);
    if (room) {
      const host = room.hostSlot === room.you, teams = new Set(room.slots.map(s => s.team)).size, full = room.slots.length >= R.MAX_PLAYERS;
      $('room-code').textContent = room.code;
      $('room-players').innerHTML = room.slots.map((sl, i) => {
        const f = R.FACTIONS[sl.faction], mine = i === room.you, edit = mine || (host && sl.ai) ? '' : ' disabled';
        return `<div class="slot" style="--c:${f.color};--t:${TEAM_COL[sl.team]}"><img src="${R.emblemIcon(sl.faction)}" alt=""><b>${esc(sl.name)}</b>` +
          `<span>${mine ? 'You' : sl.ai ? 'Computer' : 'Player'}${i === room.hostSlot ? ' · host' : ''}</span>` +
          (sl.ai ? `<button data-a="fac" data-i="${i}"${edit} title="Change faction">${esc(f.short)}</button><button data-a="diff" data-i="${i}"${edit} title="Change difficulty">${cap(sl.ai)}</button>` : `<span>${esc(f.short)}</span>`) +
          `<button class="team" data-a="team" data-i="${i}"${edit} title="Players on the same team are allies">Team ${sl.team + 1}</button>` +
          (sl.ai && host ? `<button class="x" data-a="del" data-i="${i}" title="Remove">✕</button>` : '') + `</div>`;
      }).join('') + (full ? '' : `<div class="slot empty">Open slot — share the code above${host ? ', or add a computer player' : ''}</div>`);
      $('room-note').textContent = `Map: ${R.THEMES[room.theme].name}${room.slots.length > 2 ? ' (large)' : ''}. ` +
        (room.slots.length < 2 ? 'Waiting for someone to join.' : teams < 2 ? 'Everyone is on one team — put players on at least two.' : host ? 'Ready when you are.' : 'Waiting for the host to start.');
      $('mp-start').classList.toggle('hidden', !host);
      $('mp-addai').classList.toggle('hidden', !host || full);
      $('mp-start').disabled = room.slots.length < 2 || teams < 2;
    }
  }
  fEl.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    faction = b.dataset.f;
    if (room) net.send({ t: 'set', faction });
    refresh();
  });
  $('diffs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { difficulty = b.dataset.d; refresh(); } });
  $('matches').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { match = b.dataset.k; refresh(); } });
  $('themes').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    theme = b.dataset.t;
    if (room && room.hostSlot === room.you) net.send({ t: 'set', theme: pickTheme((Math.random() * 1e9) | 0) });
    refresh();
  });
  $('modes').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { mode = b.dataset.m; refresh(); } });
  $('styles').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { style = b.dataset.s; refresh(); } });
  $('peaces').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { peace = +b.dataset.p; refresh(); } });
  $('mapevents').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { mapEvents = b.dataset.v === '1'; refresh(); } });
  $('quick-go').addEventListener('click', () => begin());
  $('bc-start').addEventListener('click', () => begin({ scenario: 'bootcamp' }));

  // ----- campaign and survival -----
  const campDone = () => Math.min(R.MISSIONS.length, +store.get('rts-campaign') || 0);     // missions finished, in order
  function missionList() {
    const done = campDone();
    $('st-list').innerHTML = R.MISSIONS.map((m, i) => `<div class="chal${i < done ? ' done' : i > done ? ' locked' : ''}"><div><b>${i + 1}. ${esc(m.name)}${i < done ? ' <em>✓ complete</em>' : ''}</b><small>${i > done ? 'Finish the mission before this one to unlock it.' : esc(m.blurb)}</small></div>` +
      `<button data-m="${i}"${i > done ? ' disabled' : ''}>${i < done ? 'Play again' : i > done ? 'Locked' : done ? 'Continue' : 'Start'}</button></div>`).join('');
  }
  function brief(i) {
    game.stop(); R.Snd.init(); show('brief');
    R.Story.brief(R.MISSIONS[i], i + 1, () => begin({ scenario: R.MISSIONS[i].id }), () => { mode = 'st'; show('menu'); refresh(); });
  }
  $('cast').innerHTML = Object.keys(R.CAST).map(k => `<div><div class="face">${R.face(k)}</div><b>${esc(R.CAST[k].name)}</b><small>${esc(R.CAST[k].role)}</small></div>`).join('');
  $('st-list').addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) brief(+b.dataset.m); });
  $('sv-start').addEventListener('click', () => begin({ scenario: 'survival' }));
  for (const el of document.querySelectorAll('.levels')) el.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { level = b.dataset.l; refresh(); } });

  // ----- challenges and medals -----
  function challengeList() {
    const got = R.Medals.earned();
    $('ch-list').innerHTML = R.CHALLENGES.map(c => {
      const done = got.has('ch_' + c.id), best = store.get('rts-ch-' + c.id);
      return `<div class="chal${done ? ' done' : ''}"><div><b>${esc(c.name)}${done ? ' <em>✓ complete</em>' : ''}</b><small>${esc(c.desc)}</small>` +
        `<small class="dim">vs ${cap(c.opp.ai)} computer${c.opp.style ? ' · ' + R.AI_STYLES[c.opp.style].name : ''}${c.limit ? ' · ' + Math.round(c.limit / 60) + ' min' : ''}${best ? ' · best ' + best : ''}</small></div>` +
        `<button data-c="${c.id}">${done ? 'Play again' : 'Start'}</button></div>`;
    }).join('');
    $('medal-count').textContent = `${R.MEDALS.filter(m => got.has(m.id)).length} / ${R.MEDALS.length}`;
    $('medals').innerHTML = R.MEDALS.map(m => `<div class="medal${got.has(m.id) ? ' got' : ''}" title="${esc(m.desc)}"><i>★</i><b>${esc(m.name)}</b><small>${esc(m.desc)}</small></div>`).join('');
  }
  $('ch-list').addEventListener('click', e => { const b = e.target.closest('button'); if (b) begin({ challenge: b.dataset.c }); });

  function show(id) {
    for (const s of ['menu', 'end', 'pause', 'brief']) $(s).classList.toggle('hidden', s !== id);
    document.body.classList.toggle('playing', id !== 'menu' && id !== 'brief');
  }
  // Single player: you against one computer, with a computer ally against two, or against three in a free-for-all.
  // extra.scenario 'bootcamp': a gentle duel. extra.challenge: a duel set up the way that challenge says.
  function spPlayers(seed, extra) {
    const others = R.FACTION_ORDER.filter(f => f !== faction), k = (seed >>> 3) % others.length;
    const pool = others.slice(k).concat(others.slice(0, k));
    const me = { faction, team: 0, ai: null, name: '' };
    const ch = extra.challenge && R.challengeById(extra.challenge);
    if (R.missionById(extra.scenario)) return R.missionById(extra.scenario).players(level);
    if (extra.scenario === 'survival') return [me, { faction: pool[0], team: 1, ai: null, name: 'The Horde' }];
    if (extra.scenario === 'bootcamp') return [me, { faction: pool[0], team: 1, ai: 'recruit', name: '', style: 'balanced', passive: true }];
    if (ch) {
      if (ch.ban) me.ban = ch.ban.slice();
      const o = ch.opp, bot = { faction: pool[0], team: 1, ai: o.ai, name: '' };
      if (o.style) bot.style = o.style;
      if (o.peace) bot.peace = o.peace * R.TPS;
      return [me, bot];
    }
    const bot = (f, team) => {
      const b = { faction: f, team, ai: difficulty, name: '' };
      if (style !== 'random') b.style = style;
      if (peace && team !== 0) b.peace = peace * 60 * R.TPS;
      return b;
    };
    if (match === 'ally') return [me, bot(pool[0], 0), bot(pool[1], 1), bot(pool[2], 1)];
    if (match === 'ffa') return [me, bot(pool[0], 1), bot(pool[1], 2), bot(pool[2], 3)];
    return [me, bot(pool[0], 1)];
  }
  function begin(extra) {
    extra = extra || {};
    R.Snd.init(); show(null);
    const ms = R.missionById(extra.scenario), seed = extra.seed || (ms ? ms.seed : extra.scenario === 'bootcamp' ? 1207 : (Math.random() * 1e9) | 0), players = spPlayers(seed, extra);
    if (extra.demo) players[0].ai = 'hard';        // ?demo=1: the computer plays your side too
    const ch = extra.challenge && R.challengeById(extra.challenge);
    const scenario = extra.scenario || (ch && ch.scenario) || undefined;
    last = { kind: 'sp', difficulty: ch ? ch.opp.ai : extra.scenario ? 'recruit' : difficulty, match: ch || extra.scenario ? 'duel' : match, extra, challenge: ch && ch.id, scenario: extra.scenario };
    game.start({ seed, theme: ms ? ms.theme : extra.scenario === 'bootcamp' ? 'grass' : pickTheme(seed, !!(ch || extra.scenario)), mapEvents: mapEvents && !ch && !extra.scenario, players, me: 0, ff: extra.ff, scenario, level: ms || extra.scenario === 'survival' ? level : undefined, challenge: ch && ch.id });
  }
  function watch(rep) {
    R.Snd.init(); show(null);
    last = { kind: 'replay', rep };
    game.start({ seed: rep.seed, theme: rep.theme, players: rep.players, me: rep.me, replay: rep, scenario: rep.scenario, level: rep.level, mapEvents: rep.mapEvents });
  }
  function stopWait() { clearInterval(waitTimer); waitTimer = null; game.wait(null); }
  function clearSession() { session = null; try { sessionStorage.removeItem('rts-session'); } catch (e) { /* storage unavailable */ } }
  function toMenu() {                      // leave the match and any multiplayer room
    stopWait();
    if (net) net.send({ t: 'leave' });
    game.stop(); leaveRoom(); clearSession();
    show('menu'); refresh();
  }
  function toLobby() {                     // match over: same room, ready for a rematch
    stopWait(); game.stop();
    mode = 'mp'; show('menu'); refresh();
  }
  $('start').addEventListener('click', () => begin());
  $('again').addEventListener('click', () => nextMission ? brief(nextMission) : last.kind === 'replay' ? watch(last.rep) : last.kind === 'net' ? (room ? toLobby() : toMenu()) : begin(last.extra && { scenario: last.extra.scenario, challenge: last.extra.challenge }));
  $('to-menu').addEventListener('click', () => room && last.kind === 'replay' ? toLobby() : toMenu());
  $('watch').addEventListener('click', () => { if (replay) { game.stop(); watch(replay); } });
  $('save').addEventListener('click', () => { if (replay) download(replay); });
  $('quit').addEventListener('click', toMenu);
  $('resume').addEventListener('click', () => game.closeMenu());
  // Settings: the same on/off row in the main menu and the pause menu. Each choice is remembered between visits.
  // Visual effects (particles and lighting) are the heaviest drawing; turning them off helps slower computers.
  const SETTINGS = {
    music: { get: () => R.Music.enabled, flip: () => R.Music.toggle() },
    sfx: { get: () => R.Snd.sfx, flip: () => { R.Snd.set('sfx', !R.Snd.sfx); R.Snd.play('click'); } },
    voices: { get: () => R.Snd.voices, flip: () => { R.Snd.set('voices', !R.Snd.voices); R.Snd.say('Voices on.', 'eva'); } },
    fx: { get: () => R.FX.level === 'high', flip: () => R.FX.toggle() },
    weather: { get: () => R.FX.weather, flip: () => R.FX.toggleWeather() },
    hints: { get: () => R.Coach.hintsOn, flip: () => R.Coach.setHints(!R.Coach.hintsOn) }
  };
  R.settingsUI = function () {
    for (const b of document.querySelectorAll('.settings button')) {
      const on = SETTINGS[b.dataset.opt].get();
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    }
    for (const n of document.querySelectorAll('.settings-note')) n.textContent = R.Snd.muted ? 'All sound is muted. Press M in a match to unmute.' : '';
  };
  for (const row of document.querySelectorAll('.settings')) row.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    R.Snd.init(); SETTINGS[b.dataset.opt].flip(); R.settingsUI();
  });
  R.settingsUI();
  $('btn-pause').addEventListener('click', () => game.togglePause());
  $('btn-menu').addEventListener('click', () => game.openMenu());

  // ----- multiplayer lobby -----
  function mpStatus(text, bad) { const el = $('mp-status'); el.textContent = text || ''; el.classList.toggle('bad', !!bad); }
  function leaveRoom() { if (net) net.close(); net = null; room = null; }
  const wsUrl = () => location.protocol === 'file:' ? 'ws://localhost:8080/ws' : (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
  function startNet(n, m) {
    R.Snd.init(); show(null); stopWait(); mpStatus('');
    last = { kind: 'net' };
    session = { code: m.code, key: m.key };
    try { sessionStorage.setItem('rts-session', JSON.stringify(session)); } catch (e) { /* storage unavailable */ }
    game.start({ net: n, me: m.you, players: m.players, seed: m.seed, theme: m.theme, match: m.match, mapEvents: true });
  }
  // The connection dropped mid-match: keep trying to get back in. The server holds our place for a minute
  // and pauses the match for everyone meanwhile; on return it sends the turns we missed.
  function reconnect(n) {
    const t0 = Date.now();
    game.wait('Connection lost. Reconnecting…');
    const attempt = async () => {
      if (game.net !== n || game.over || !session) return;
      if (Date.now() - t0 > 60000) return giveUp(n, 'Connection to the server was lost.');
      try { await n.connect(wsUrl()); n.send({ t: 'rejoin', code: session.code, key: session.key, from: n.recv }); }
      catch (e) { setTimeout(attempt, 2000); }
    };
    attempt();
  }
  function giveUp(n, why) {
    stopWait(); clearSession();
    const inGame = game.running && game.net === n && !game.over;
    if (net === n) { n.close(); net = null; room = null; }
    if (inGame) { game.over = true; game.onEnd(false, why); }
    else { mpStatus(why, true); refresh(); }
  }
  async function connect() {
    if (net) return net;
    const n = new R.Net(WebSocket);
    const inGame = () => game.running && game.net === n && !game.over;
    n.on('room', m => { room = m; mpStatus(''); refresh(); })
      .on('error', m => {
        if (m.rejoin) return giveUp(n, inGame() ? 'Connection to the server was lost.' : 'That game is no longer running.');
        mpStatus(m.msg, true); if (!room) leaveRoom();
      })
      .on('start', m => { n.reset(); startNet(n, m); })
      .on('resume', m => { if (!inGame()) startNet(n, m.start); stopWait(); })
      .on('away', m => {
        if (!inGame()) return;
        const until = Date.now() + m.secs * 1000, name = game.pname(m.player);
        const tick = () => game.wait(`Paused — waiting for ${name} to reconnect… ${Math.max(0, Math.ceil((until - Date.now()) / 1000))}s`);
        clearInterval(waitTimer); waitTimer = setInterval(tick, 500); tick();
      })
      .on('back', m => { stopWait(); if (inGame()) game.say(game.pname(m.player) + ' is back'); })
      .on('gone', m => { stopWait(); if (inGame()) game.say(game.pname(m.player) + ' left the game', true); })
      .on('chat', m => { if (inGame()) game.chat(m.name, game.sim.players[m.from] ? game.sim.players[m.from].color : '#fff', m.text, m.team); })
      .on('ping', m => { if (inGame()) game.onPing(m.from, m.x, m.y); })
      .on('desync', () => game.say('Warning: the games have fallen out of sync. Results may differ between players.', true))
      .on('close', () => {
        if (inGame() && session) return reconnect(n);
        if (net === n) { net = null; room = null; }
        mpStatus('Disconnected from the server.', true); refresh();
      });
    mpStatus('Connecting…');
    try { await n.connect(wsUrl()); } catch (e) {
      mpStatus('No game server found. In the game folder run "node server.js", then open the address it prints in Chrome.', true);
      throw e;
    }
    net = n;
    return n;
  }
  $('mp-host').addEventListener('click', async () => {
    try { (await connect()).send({ t: 'host', name: myName(), faction, theme: pickTheme((Math.random() * 1e9) | 0) }); } catch (e) { /* status already shown */ }
  });
  async function join() {
    const code = $('mp-code').value.trim().toUpperCase();
    if (code.length !== 4) return mpStatus('Enter the 4-letter code from the host.', true);
    try { (await connect()).send({ t: 'join', code, name: myName(), faction }); } catch (e) { /* status already shown */ }
  }
  $('mp-join').addEventListener('click', join);
  $('mp-code').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') join(); });
  $('mp-name').addEventListener('keydown', e => e.stopPropagation());
  $('mp-start').addEventListener('click', () => { if (net) net.send({ t: 'start' }); });
  $('mp-addai').addEventListener('click', () => { if (net) net.send({ t: 'ai', op: 'add', difficulty }); });
  $('mp-leave').addEventListener('click', () => { leaveRoom(); mpStatus(''); refresh(); });
  $('room-players').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !room || !net) return;
    const i = +b.dataset.i, sl = room.slots[i], next = (list, v) => list[(list.indexOf(v) + 1) % list.length];
    if (!sl) return;
    if (b.dataset.a === 'team') { const team = (sl.team + 1) % R.MAX_PLAYERS; net.send(sl.ai ? { t: 'ai', op: 'set', slot: i, team } : { t: 'set', team }); }
    else if (b.dataset.a === 'fac') net.send({ t: 'ai', op: 'set', slot: i, faction: next(R.FACTION_ORDER, sl.faction) });
    else if (b.dataset.a === 'diff') net.send({ t: 'ai', op: 'set', slot: i, difficulty: next(['easy', 'normal', 'hard'], sl.ai) });
    else if (b.dataset.a === 'del') net.send({ t: 'ai', op: 'remove', slot: i });
  });

  // ----- replays -----
  // A replay is the match's seed and players plus every command and the tick it landed on.
  // The last few are kept in this browser; any of them can be saved to a file and loaded again.
  const KEEP = 4;
  function replays() { try { const a = JSON.parse(store.get('rts-replays') || '[]'); return Array.isArray(a) ? a.filter(validReplay) : []; } catch (e) { return []; } }
  function keepReplay(rep) {
    if (rep.ticks < 200) return;
    const all = [rep].concat(replays()).slice(0, KEEP);
    while (all.length && !store.set('rts-replays', JSON.stringify(all))) all.pop();   // out of space: drop the oldest
  }
  function validReplay(r) {
    return !!r && r.v === R.REPLAY_V && Number.isFinite(r.seed) && Number.isInteger(r.ticks) && r.ticks > 0 && Array.isArray(r.players) && r.players.length >= 2 && r.players.length <= R.MAX_PLAYERS &&
      r.players.every(p => p && R.FACTIONS[p.faction] && Number.isInteger(p.team) && (p.ai === null || PAR[p.ai]) && (!p.style || R.AI_STYLES[p.style]) && (!p.ban || Array.isArray(p.ban))) &&
      (r.scenario === undefined || !!R.SCENARIOS[r.scenario]) && Number.isInteger(r.me) && r.me >= 0 && r.me < r.players.length &&
      Array.isArray(r.log) && r.log.every(e => Array.isArray(e) && Number.isInteger(e[0]) && e[1] && typeof e[1] === 'object' && typeof e[1].type === 'string');
  }
  function describe(r) {
    const teams = new Map();
    r.players.forEach(p => { if (!teams.has(p.team)) teams.set(p.team, []); teams.get(p.team).push(p.name || R.FACTIONS[p.faction].short + (p.ai ? ' (computer)' : '')); });
    return Array.from(teams.values()).map(t => t.join(' + ')).join('  vs  ');
  }
  function download(r) {
    const d = new Date(r.date || Date.now()), pad = v => String(v).padStart(2, '0');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(r)], { type: 'application/json' }));
    a.download = `rts-replay-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function replayList() {
    const all = replays();
    $('rp-list').innerHTML = all.length ? all.map((r, i) =>
      `<div class="rep"><div><b>${esc(describe(r))}</b><small>${new Date(r.date).toLocaleString()} · ${fmt(r.ticks / R.TPS)} · ${R.THEMES[r.theme] ? R.THEMES[r.theme].name : ''}</small></div>` +
      `<button class="go" data-w="${i}">Watch</button><button data-s="${i}">Save file</button></div>`).join('')
      : '<p class="dim">No replays yet. Every match you finish is recorded here automatically.</p>';
  }
  $('rp-list').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const all = replays();
    if (b.dataset.w !== undefined && all[+b.dataset.w]) watch(all[+b.dataset.w]);
    else if (b.dataset.s !== undefined && all[+b.dataset.s]) download(all[+b.dataset.s]);
  });
  $('rp-load').addEventListener('click', () => $('rp-file').click());
  $('rp-file').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    let r = null;
    try { r = JSON.parse(await f.text()); } catch (err) { /* reported below */ }
    if (!validReplay(r)) { $('rp-status').textContent = r && r.v && r.v !== R.REPLAY_V ? 'That replay is from an older version of the game and cannot be played back.' : 'That file is not a replay from this game.'; return; }
    $('rp-status').textContent = '';
    watch(r);
  });

  // ----- end screen -----
  let nextMission = 0;       // index of the mission the end screen's main button leads to, or 0
  game.onEnd = function (won, note) {
    const sim = game.sim, me = sim.players[game.me], s = me.stats, mp = last.kind === 'net', rp = last.kind === 'replay';
    stopWait();
    if (!rp) { replay = game.replayData(); keepReplay(replay); }
    if (game.net && sim.winner >= 0) game.net.send({ t: 'over', match: game.opts.match });      // sends everyone back to the lobby
    if (mp) clearSession();
    const winners = sim.players.filter(p => p.team === sim.winner).map(p => game.pname(p.id)).join(' and ');
    const ch = !rp && !mp && last.challenge && R.challengeById(last.challenge);
    $('end-title').textContent = rp ? 'Replay over' : ch ? (won ? 'Challenge complete' : 'Challenge failed') : last.scenario === 'bootcamp' && won ? 'Boot Camp complete' : won ? 'Victory' : 'Defeat';
    const ms = !rp && last.kind === 'sp' ? R.missionById(last.scenario) : null, sv = !rp && last.scenario === 'survival', mi = ms ? R.MISSIONS.indexOf(ms) : -1;
    const waves = sv && sim.script ? sim.script.st.cleared : 0;
    if (ms) $('end-title').textContent = won ? (mi === R.MISSIONS.length - 1 ? 'Campaign complete' : 'Mission complete') : 'Mission failed';
    if (sv) $('end-title').textContent = `${waves} wave${waves === 1 ? '' : 's'} beaten`;
    if (ms && won && mi + 1 > campDone()) store.set('rts-campaign', mi + 1);
    nextMission = ms && won && mi + 1 < R.MISSIONS.length ? mi + 1 : 0;
    $('end').className = 'screen hidden ' + (rp ? '' : won ? 'won' : 'lost');
    $('again').textContent = rp ? 'Watch again' : mp ? (room ? 'Back to lobby' : 'Main menu') : nextMission ? 'Next mission' : ms && !won ? 'Try again' : 'Play again';
    $('to-menu').textContent = rp && room ? 'Back to lobby' : mp && room ? 'Leave the game' : 'Main menu';
    $('to-menu').classList.toggle('hidden', mp && !room);
    $('watch').classList.toggle('hidden', rp || !replay);
    $('save').classList.toggle('hidden', !(rp ? last.rep : replay));
    if (rp) replay = last.rep;
    R.Story.hush();
    if (!rp && !sv && !(ms && won)) R.Snd.say(won ? 'Mission accomplished.' : 'Mission failed.', 'eva');
    R.Music.stop(rp ? undefined : won);
    const diff = mp ? 'normal' : last.difficulty || 'normal', g = R.grade(sim, game.me, diff);
    let h = note ? `<p class="sub">${esc(note)}</p>` : '';
    if (ms && won) h += `<div class="debrief">${R.Story.talk(ms.debrief)}</div>`;
    if (ms && !won && level !== 'story') h += '<p class="sub">Want to see how it ends? Switch to Story difficulty on the Campaign tab for fewer enemies.</p>';
    if (sv) {
      const best = +store.get('rts-survival') || 0;
      if (waves > best) store.set('rts-survival', waves);
      h += `<p class="sub">${waves > best ? '<b class="newbest">New best!</b>' : 'Your best: ' + best}</p>`;
    }
    if (ch && won) {
      const t = fmt(sim.tick / R.TPS), prev = store.get('rts-ch-' + ch.id);
      // best time: quickest, except for survival, where only finishing counts
      if (!ch.survive && (!prev || sim.tick / R.TPS < prev.split(':').reduce((a, v) => a * 60 + +v, 0))) store.set('rts-ch-' + ch.id, t);
      h += `<p class="sub">${esc(ch.name)} done in ${t}.</p>`;
    }
    if (last.scenario === 'bootcamp' && won) h += '<p class="sub">You know the basics. Try a Recruit or Easy battle next, or one of the Challenges.</p>';
    if (rp) h += `<p class="sub">${sim.winner >= 0 ? esc(winners) + ' won' : 'The recording ends here'} after ${fmt(sim.tick / R.TPS)}.</p>`;
    else if (won && !ms) {
      const order = 'DCBAS', duel = !mp && last.match === 'duel' && !last.challenge && !last.scenario;
      let isBest = false;
      if (duel) {
        const best = store.get('rts-best-' + diff);
        isBest = !!best && order.indexOf(g.letter) > order.indexOf(best);
        if (!best || isBest) store.set('rts-best-' + diff, g.letter);
      }
      h += `<div class="grade g${g.letter}">${g.letter}</div><p class="sub">Efficiency <b class="count" data-to="${Math.round(g.total)}">0</b> / 100 · ${mp ? 'multiplayer' : diff + ' computer'}${isBest ? ' · <b class="newbest">new best!</b>' : ''}</p>`;
      h += g.parts.map(x => `<div class="row"><b>${x.name}</b><div class="meter"><div data-w="${x.score}"></div></div><span>${Math.round(x.score)}</span><small>${x.detail}</small></div>`).join('');
    } else {
      if (!note) h += `<p class="sub">${sim.players.length > 2 ? esc(winners) + ' won' : 'Your last building fell'} after ${fmt(sim.tick / R.TPS)}. Grades are awarded for victories.</p>`;
      h += `<div class="row"><b>Combat</b><small>Destroyed $${s.killValue} of enemy assets, lost $${s.lostValue}</small></div>`;
      h += `<div class="row"><b>Army</b><small>Trained ${s.built} units, lost ${s.unitsLost}; killed ${s.unitsKilled} units and ${s.bldKilled} buildings</small></div>`;
    }
    if ((sim.players.length > 2 && !ms) || rp) h += sim.players.map(p =>
      `<div class="row"><b style="color:${p.color}">${esc(game.pname(p.id))}</b><small>Team ${p.team + 1}${p.team === sim.winner ? ' · winner' : ''} — destroyed $${p.stats.killValue}, lost $${p.stats.lostValue}, trained ${p.stats.built} units</small></div>`).join('');
    // which way each computer player chose to fight this match
    if (game.bots.length && !ms) h += `<p class="sub">${game.bots.map(b => { const st = R.AI_STYLES[b.style]; return `<b style="color:${sim.players[b.pid].color}">${esc(game.pname(b.pid))}</b> played as a <b>${st.name}</b>: ${esc(st.desc)}`; }).join('<br>')}</p>`;
    const medals = R.Medals.afterMatch({ won, replay: rp, kind: last.kind, sim, me: game.me, difficulty: diff, match: last.match, scenario: last.scenario, challenge: ch && ch.id, waves, grade: won && !rp ? g : null });
    if (medals.length) h = `<div class="newmedals">${medals.map(m => `<div class="medal got"><i>★</i><b>${esc(m.name)}</b><small>${esc(m.desc)}</small></div>`).join('')}</div>` + h;
    $('end-body').innerHTML = h;
    setTimeout(() => {
      if (!game.over) return;
      $('end').classList.remove('hidden');
      // the grade stamps down, the meters fill and the score counts up
      requestAnimationFrame(() => { for (const m of $('end-body').querySelectorAll('.meter div')) m.style.width = m.dataset.w + '%'; });
      const c = $('end-body').querySelector('.count');
      if (c) { const to = +c.dataset.to, t0 = performance.now(); const step = now => { const k = Math.min(1, (now - t0) / 1100); c.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); }
      if (medals.length) R.Snd.play('promo');
    }, 900);
  };

  refresh();
  // dev/testing hooks: ?auto=1&faction=bear&difficulty=hard&theme=snow&match=ally&seed=5&ff=2400&demo=1
  //                    ?mp=host&autostart=1   ?mp=join&code=ABCD
  const q = new URLSearchParams(location.search);
  if (R.FACTIONS[q.get('faction')]) faction = q.get('faction');
  if (PAR[q.get('difficulty')]) difficulty = q.get('difficulty');
  if (R.THEMES[q.get('theme')]) theme = q.get('theme');
  if (['duel', 'ally', 'ffa'].includes(q.get('match'))) match = q.get('match');
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem('rts-session') || 'null'); } catch (e) { /* storage unavailable */ }
  if (q.get('auto')) begin({ seed: +q.get('seed') || 1234, ff: +q.get('ff') || 0, demo: !!q.get('demo') });
  else if (q.get('mp') && !soloSite) {
    mode = 'mp'; refresh();
    if (q.get('mp') === 'host') {
      $('mp-host').click();
      if (q.get('autostart')) { const t = setInterval(() => { if (room && room.slots.length >= 2) { clearInterval(t); $('mp-start').click(); } }, 200); }
    } else { $('mp-code').value = q.get('code') || ''; join(); }
  } else if (saved && saved.code && saved.key && !soloSite) {
    // this tab was in a multiplayer match when the page reloaded: get back in and catch up
    session = saved; mode = 'mp'; refresh();
    connect().then(n => { mpStatus('Rejoining your game…'); n.send({ t: 'rejoin', code: saved.code, key: saved.key, from: 0 }); }).catch(clearSession);
  } else refresh();
})();
