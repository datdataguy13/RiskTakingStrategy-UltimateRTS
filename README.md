# Risk Taking Strategy

A browser real-time strategy game. Pick a faction, mine ore for cash, pump oil, build farms for food, raise an army and take the map. You get a grade for how efficiently you won.

No install and no build step. It is plain HTML, CSS and JavaScript.

## Play

**Play now (single player):** https://datdataguy13.github.io/RiskTakingStrategy-UltimateRTS/

That site is the game against computer players, plus replays. Multiplayer needs the game server, which is hosted separately (see Hosting).

- **New to strategy games?** Press **Start Boot Camp** on the main menu. It walks you through your first battle one step at a time, with an arrow pointing at what to click.
- **Quick Play:** the button at the top of the menu starts a battle with your last settings.
- **Campaign:** six story missions about stolen coffee, on the Campaign tab (below).
- **Survival:** endless waves, on the Survival tab (below).
- **vs Computer:** open `index.html` in Chrome. Choose a duel, a 2 v 2 with a computer ally, or a 4-way free-for-all, then the difficulty, the computer's style and an optional ceasefire.
- **Challenges:** short battles with a twist, on the Challenges tab (below).
- **Multiplayer on the same network:** run `node server.js` and open the address it prints in Chrome on each computer. One player hosts and gets a 4-letter code; the others join with it. If port 8080 is taken, use `PORT=8081 node server.js`.
- **Multiplayer over the internet:** put the server on a web host (below) and send your friends the link.

## Multiplayer

- **Up to four players**, any mix of people and computer players. The host adds computer players and sets their faction and difficulty. Click a **Team** button to change sides: players on the same team are allies, share vision and win together. Three or four players get a larger map.
- **Chat:** press `Enter`. `Tab` switches between allies and everyone.
- **Map ping:** `Alt`+click the map or minimap to flag a spot for your allies.
- **Dropped connection:** the match pauses for everyone and the dropped player has 60 seconds to get back in. The game reconnects by itself; reloading the page also puts you back in the match. After 60 seconds, or if a player quits, their side surrenders.
- **Rematch:** when a match ends, everyone returns to the same lobby.

## Replays

Every finished match is recorded. Watch it from the end screen or the **Replays** tab, at up to 8× speed, from any player's side. The last four are kept in the browser; save one to a file to keep it or send it to someone, and load it with **Load a replay file**. A replay only plays back correctly on the same version of the game; replays from before day and night was added can no longer be played.

## Hosting

The server is one Node process with no dependencies. It serves the game and runs the multiplayer rooms, and it listens on `PORT`.

- **Render:** New → Blueprint, pick this repository. `render.yaml` sets everything up on the free plan. A free service sleeps after 15 minutes with nobody connected, so the first visit after a break takes about a minute to load.
- **Anywhere else:** start command `node server.js`, health check path `/`.
- **GitHub Pages** serves the same files with no server, so it is single-player only. Set `R.MULTIPLAYER_URL` in `js/data.js` to the hosted server's address and the Pages copy's Multiplayer tab links to it.

Run exactly one instance. Rooms live in that process's memory, so two instances would put the host and the joiner on different servers.

## Factions

| Faction | Style |
|---|---|
| Liberty Coalition | Modern army: longer range, tougher units, drones, better oil. Units cost more. |
| Iron Bear | Heavy armor: tougher, harder-hitting vehicles and the Juggernaut. Vehicles are slower. |
| People's Vanguard | Cheap, fast to build, rifles train in pairs, Barrage rocket artillery. Units are fragile. |
| Jade Dragon Republic | Industry and numbers: buildings are cheap and go up fast, massed infantry and tanks hit harder, Fire Dragon flamethrower tank. Vehicles burn more oil. |

## Playing at your own pace

- **Pause:** `P` pauses the battle. You can still scroll, select and give orders while it is paused; they are carried out when you press `P` again. `Esc` (with nothing selected) opens the menu.
- **Game speed:** Slow, Normal, Fast or Faster, from the top bar or with `-` and `+`. Against the computer only; multiplayer runs at one speed for everyone.
- **Recruit difficulty:** the gentlest computer. It builds slowly, attacks with small groups and never before seven and a half minutes.
- **Ceasefire:** 5, 10 or 20 minutes in which the computer will not attack you (you can still attack it). A countdown shows how long is left.
- **Tips:** if you get stuck, a tip box suggests what to do next: build a Farm when food runs out, crew an idle derrick, spend a pile of cash, research at an idle Tech Lab. It also warns you when an enemy force is approaching your base. Turn tips off in Settings.

## Campaign: Operation Bitter Roast

Somebody has stolen the world's coffee. Six missions, unlocked in order, with briefings, radio chatter and a cast of five. You always play Liberty Command. **Story** difficulty has fewer enemies than **Normal**; change it whenever you like. A gold arrow points at the next objective, and progress is saved in your browser.

Missions live in `js/missions.js` (dialogue, setup and rules) and `js/story.js` (portraits, briefing screen and radio box).

## Survival

Keep your Command Center standing against waves that keep growing. A red marker shows where the next wave gathers. Every third wave you beat, pick one of three rewards; every fifth wave is a boss. Your best score is saved.

## Commander powers

Destroying enemy units and buildings earns command points (1 per $250), and so does taking an outpost. Spend them from the panel on the right, or with `Shift`+`1`–`4`, then click the map:

| Power | Points | Effect |
|---|---|---|
| Spy Plane | 2 | reveals an area anywhere for 20 seconds |
| Supply Drop | 3 | a crate worth $500 and 100 oil: move a ground unit onto it |
| Emergency Repairs | 3 | friendly units and buildings in the area regain half their health |
| Paratroopers | 5 | eight infantry land on any ground you have explored |

You can bank 12 points, and each power needs 40 seconds before it can be used again. The computer does not use powers. They are off in the campaign and Boot Camp.

## Map events

Every few minutes something happens in the middle of the map: a **supply crate** lands (cash, oil, troops or a promotion for whoever reaches it first), a **rich ore vein** appears, or a **storm** shortens everyone's sight for 45 seconds. Turn them off on the vs Computer tab. They are always on in multiplayer and off in the campaign, Survival and challenges.

## Walls and gates

Pick a Wall (`C`) or Gate (`O`), then click and drag to lay a line; one Worker builds it all. Gates open for you and your allies only. Enemies who cannot find a way round shoot their way through. Walls must be within 9 tiles of your other buildings.

## Islands

On the **Islands** battlefield every base has its own island. Build a **Shipyard** (`Y`) on the shore for Patrol Boats, Destroyers and Landing Craft. To move an army, select it and right-click a Landing Craft (9 infantry, or 3 vehicles), then right-click land with the boat selected. Transport aircraft and paratroopers work too. The computer builds fleets and lands troops on your beaches. Random never picks Islands, and Survival and the challenges are not played there.

## Challenges and medals

| Challenge | Goal |
|---|---|
| Hold the Line | survive 8 minutes against a Hard Rusher, starting with a fortified base |
| Blitz | destroy an Easy computer in under 12 minutes |
| Boots on the Ground | beat an Easy computer without a War Factory or Airfield |
| Oil Baron | pump 2,500 oil in 12 minutes (the computer holds off for the first 8) |
| King of the Hill | hold every outpost at once for 60 seconds against a Normal Raider |
| Superpower | destroy 6 enemy buildings with superweapon strikes, starting with one half charged |

Medals are earned for finishing Boot Camp, each challenge, winning with each faction, beating Normal and Hard, an S grade, a win without losing a building, a win in under 10 minutes, and more. They are listed on the Challenges tab and saved in your browser.

## Computer players

Each computer player picks a style at the start of a match, and the end screen tells you which one you faced. You can also choose the style yourself on the vs Computer tab:

| Style | How it plays |
|---|---|
| Balanced | builds a solid army and attacks once it outnumbers you |
| Rusher | attacks early and often with small, infantry-heavy groups |
| Turtle | fortifies with manned turrets and Mortar Bunkers, builds its economy, then attacks with one huge army |
| Raider | sends fast squads after your Workers, derricks and outposts |
| Technologist | researches everything, fields elite units and races for the superweapon |

Difficulty sets how well it plays; style sets how. Every style also sends troops to take outposts, and pulls a beaten attack back home instead of fighting to the last unit.

## Research, veterans and superweapons

- **Oil:** build a Derrick on an oil seep, then crew it: select it and press **Add Worker** (`W`, or `Shift`+`W` to fill it), or right-click it with Workers selected. Each Worker on the crew (up to 3) pumps 0.6 oil a second; an empty derrick pumps nothing. The Worker who builds a derrick stays on as its first crew.
- **Research:** select a Tech Lab to buy Weapons and Armor upgrades (two levels each, +10% per level) and your faction's doctrine.
- **Worker specialists** (also at the Tech Lab, two levels each): Mineral Engineers, +20% ore per trip; Petroleum Engineers, +25% oil per derrick crew member; Architects, buildings go up 20% faster. Each level makes new Workers cost $5 more.
- **Fortifications** (Tech Lab, two levels): Turrets and Mortar Bunkers get +30% health and +1 range per level.
- **Manned turrets:** up to 3 armed infantry can go inside a Gun Turret (right-click it with them selected). Each fires its own weapon from it with 1 extra range. Select the turret and press `U` to unload; if it is destroyed, the men inside bail out hurt.
- **Mortar Bunker:** a heavy defense (needs a War Factory). Its shells hurt everything near where they land, so it punishes a big crowded army. It cannot hit units right next to it, or aircraft, so pair it with Gun Turrets.
- **Outposts:** neutral radio masts out on the map (the two empty corners in a duel, the middle of each edge with four players). Keep armed ground units inside the circle with no enemies there for 12 seconds to take one. Holding it pays $3 a second and shows you the area around it. Workers and aircraft cannot capture.
- **Veterans:** a unit that destroys twice its own price in enemy assets becomes a Veteran (+15% damage, +10% health), and at five times, Elite (+30% damage, +20% health, heals itself). Chevrons mark them.
- **Superweapon:** needs a Tech Lab, costs a lot, and charges for four minutes. Select it, press `L`, and click a target anywhere on the map. Everyone is warned when one is built and sees where a strike will land a few seconds before it hits. There is no limit on how many you can build; a dug-in Turtle or Technologist computer will build a second.

| Faction | Second elite | Doctrine | Superweapon |
|---|---|---|---|
| Liberty Coalition | Sniper Team | Satellite Uplink: +2 sight | B-2 Bombing Run: a stealth bomber flies in from the launching building and drops a line of 9 bombs across the target, wrecking a row of buildings |
| Iron Bear | Hind Gunship | Field Workshops: vehicles self-repair | Tsar Missile: one enormous blast |
| People's Vanguard | Mortar Team | Mass Mobilization: units train 25% faster | Rocket Storm: 24 rockets over a wide area |
| Jade Dragon Republic | Gatling Tank | Human Wave: massed bonus +45% | Firestorm: burns an area for eight seconds |

## Day and night

A day lasts 12 minutes and matches start in the morning. Night falls about 6 minutes in and lasts about 3 minutes; the clock shows ☀, ◐ or ☾ and the announcer calls nightfall and dawn.

- **Night shortens sight:** units see 35% less far and buildings 15% less, so ambushes work and Guard Towers only fire at what can be seen.
- **Firing gives you away:** at night a unit that shoots is briefly revealed to the side it shot at.
- The battlefield goes dark except where fires, gunfire, buildings and units light it up. **Weather & night** in Settings turns off the darkness on screen, but not the shorter sight.

## Sound and voices

**Settings**, on the main menu and in the in-game menu (`P`), switch music, sound effects, voices and visual effects on or off one by one; your choices are remembered. `M` mutes everything at once during a match.

Battle sounds are placed in stereo by where they happen on screen, and sounds just off screen are quieter and muffled. Big explosions shake the camera; the shake is off if your system is set to reduce motion.

Explosions throw debris, sparks and smoke; fires and muzzle flashes light up their surroundings; vehicles kick up dust and wrecks smoulder. On a slower computer, switch off **Visual effects** in Settings to turn particles and lighting off.

Each map has its own weather: rain showers and thunderstorms on grassland, snow from flurries to blizzards in winter, and the occasional sandstorm in the desert. Every player sees the same weather at the same moment; it is only for looks. Switch it off with **Weather & night** in Settings.

The music is generated as you play and follows the fighting. It stays calm while you build, picks up when shots are heard, and goes into full battle mode in a big fight, then winds back down. Each faction has its own key, tempo and drum feel, and a match ends with a victory or defeat sting.

Each faction's troops have a personality. They react to promotions, superweapons, idle Workers, running out of cash, oil or food, and to being clicked too many times. Every line is in `js/voice-lines.js`; edit it to change what they say.

## Controls

| Action | Input |
|---|---|
| Select | click or drag; double-click selects all units of that type |
| Order | right-click to move, attack or mine |
| Attack-move | `A`, then click |
| Build | pick a structure, click the map; a Worker walks over and builds it |
| Repair | right-click a damaged building with Workers selected (or `E`, then click) |
| Rally point | select a production building and right-click the map (or `L`, then click) |
| Airlift | build an Airfield and a transport; right-click the transport with infantry selected to board; `U`, then click to paradrop them |
| Camera | arrow keys, screen edges, minimap |
| Control groups | `Ctrl+1–9` to save, `1–9` to recall |
| Crew a derrick | right-click your Oil Derrick with Workers selected, or select it and press `W` |
| Man a turret | right-click your Gun Turret with infantry selected; `U` with the turret selected unloads it |
| Research | select a Tech Lab, pick an upgrade |
| Superweapon | select it, `L`, then click the target |
| Chat (multiplayer) | `Enter`; `Tab` switches allies / everyone |
| Map ping | `Alt`+click the map or minimap |
| Mute all sound | `M` (Settings choose music, effects and voices separately) |
| Pause | `P` (you can still give orders) |
| Menu | `Esc` with nothing selected |
| Game speed (vs Computer) | `-` slower, `+` faster |
| Queue orders | hold `Shift` while giving them |
| Next idle Worker | `.` |
| Whole army | `/` (twice to jump to it) |
| Commander powers | `Shift`+`1`–`4`, then click |

## Tests

```
npm test                   # all of the below
node test/sim-test.js      # computer vs computer duel, headless
node test/team-test.js     # four computer players, 2 v 2 on the large map (also: ffa, 2v1)
node test/replay-test.js   # a recorded match plays back identically
node test/strike-test.js   # superweapons: building, charging, firing and damage rules for every faction
node test/net-test.js      # two clients and a computer player through the real server stay in sync,
                           # through a drop, a rejoin and a rematch
node test/econ-test.js     # derrick crews, worker specialists, start corners and map widening
node test/ai-style-test.js # computer styles, outposts, the Mortar Bunker and manned turrets
node test/casual-test.js   # Recruit, ceasefires, the Boot Camp opponent, challenges, scenarios, medals, no superweapon limit
node test/field-test.js    # commander powers, map events, walls and gates, queued orders
node test/sea-test.js      # the Islands map, ships, landings, and computer players at war across the sea
node test/story-all.js     # every mission can be won on both difficulties, Survival gets harder and ends, replays match
```

## Roadmap

**Phase 1 (done):** three factions, computer opponent at three difficulty levels, efficiency grades, grassland/desert/winter maps, synthesized sound and voice lines, two-player multiplayer over a local server.

**Phase 4 (done):** internet hosting, team games for up to four players with computer allies and opponents, replays, reconnecting, chat and map pings, rematches, research, veterancy, superweapons, a second elite unit per faction.
