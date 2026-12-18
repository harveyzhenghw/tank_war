# Tank War

A fast 2D top-down tank battler that runs in the browser and installs as an offline-capable
PWA. A ten-operation campaign with three bosses and selectable difficulty, single-match
skirmishes against bots, a large capture-the-flag arena, and shared-screen local two-player
duels.

Everything you see and hear is generated at runtime: tanks, maps, effects and the weapon
audio are drawn or synthesised in code. There are no sprite sheets, texture files or audio
samples.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

Production build and offline preview:

```bash
npm run build      # type-check + bundle + generate the service worker
npm run preview
```

Other scripts:

| Script              | Purpose                                              |
| ------------------- | ---------------------------------------------------- |
| `npm test`          | Run the Vitest suite once                            |
| `npm run test:watch`| Watch mode                                           |
| `npm run typecheck` | `tsc --noEmit`                                       |
| `npm run icons`     | Regenerate the PWA PNG icons from the vector artwork |

Requires Node 18+ (developed on Node 22).

## Controls

### Player 1 — keyboard + mouse

| Action          | Input                                        |
| --------------- | -------------------------------------------- |
| Drive           | `W` `A` `S` `D` — hull turns toward the input in **Assisted** mode, or `W`/`S` throttle and `A`/`D` turn in **Classic tank** mode |
| Aim             | Mouse (turret is independent of the hull)    |
| Manual turret   | `Q` / `E`                                    |
| Fire            | Left mouse or `Space`                        |
| Overdrive       | Right mouse or `Left Shift`                  |
| Select weapon   | `1` cannon · `2` machine gun · `3` rocket · `4` scatter · `5` railgun · `6` plasma · `7` flamer |
| Cycle weapon    | `Tab`                                        |
| Pause           | `Esc` or `P`                                 |

Bindings for drive / fire / overdrive / cycle can be remapped in **Settings**, along with the
**Drive mode** toggle. **Assisted** (default) steers the hull toward the direction you press
and automatically reverses if you pull back past roughly 135°. **Classic tank** keeps
independent throttle and steering. Mouse aim is always on.

### Player 2 — local versus

| Action        | Input                       |
| ------------- | --------------------------- |
| Drive         | Arrow keys                  |
| Turret        | `,` / `.`                   |
| Fire          | `/` or `Numpad 0`           |
| Overdrive     | `Right Shift`               |
| Cycle weapon  | `M`                         |

### Gamepad

Any connected pad is picked up automatically. Pad 1 drives Player 1 (or Player 2 in a duel
if only a second pad is present); pad 2 drives Player 2. Left stick or D-pad moves, right
stick aims, `A`/right trigger fires, `B` overdrives, bumpers cycle weapons, `X`/`Y` jump
straight to cannon/machine gun.

### Touch

On coarse-pointer devices a dual-stick overlay appears (configurable in Settings):

- **Left stick** — drive the hull.
- **Right stick** — aim the turret; holding it fires.
- **SWAP** — cycle weapon.
- **BOOST** — overdrive burst.

## Game modes

### Campaign

Ten hand-built operations across ten maps with persistent unlocks and best scores. The
**campaign difficulty** is chosen on the campaign screen and applies to every operation in
the run; each operation also shows the tier it was designed around. Enemy strength also ramps across the campaign: the opening operations are deliberately gentle, while the final
operations fight at about 85% of the selected difficulty tier.

1. **First Contact** — Downtown, elimination, 3 hostiles.
2. **Greenway Sweep** — Greenway park, elimination, 4 hostiles.
3. **Hold the Line** — Foundry, survive three waves.
4. **Seize the Square** — Village, hold the central capture zone for 20 seconds.
5. **Iron Marshal** — Ashfield ruins, destroy the boss and its escorts.
6. **Dune Patrol** — Dunes desert, elimination against 5 hostiles.
7. **Crossroads** — Crossroads junction, survive four waves.
8. **The Warden** — Compound, break the gates and destroy the boss.
9. **Operation Flagfall** — Frontier, capture the enemy flag.
10. **The Last Citadel** — Citadel, destroy the Sovereign.

Three bosses appear across the campaign: the **Iron Marshal** (operation 5), **The Warden**
(operation 8) and **The Sovereign** (operation 10). Bosses have heavy hulls, multiple
weapons, escorts, and **enrage** below half health, gaining reload, damage and speed.

The ten arenas are themed places: **city** avenues and apartment blocks, a **park** of lawns,
ponds and trees, an **industrial** foundry, a **village** of houses and fields, the
burnt-out **ruins** of Ashfield and the Citadel, plus the open **desert** dunes. Crossroads
and Compound reuse the city and industrial palettes, while Frontier is a much larger
follow-camera arena.

Winning an operation unlocks the next one. Difficulty names are **Rookie**, **Soldier**,
**Veteran** and **War Hero** (internally `easy`, `normal`, `hard`, `veteran`). Progress and
best scores are stored in `localStorage` under `tankwar.progress.v1`.

### Capture the Flag

A standalone mode on the **Frontier** arena — a 48 × 30 map (1920 × 1200 world units) with a
player-following camera, two fortified bases and a river between them.

- Drive over the enemy flag to pick it up, then carry it back to your own flag at base.
- The first flag captured wins. If the enemy carries your flag home, you lose.
- Carriers are slowed, drop the flag when destroyed, and respawn after 6 seconds.
- A dropped flag automatically returns home after 18 seconds.
- A flag that is carried for 45 seconds is returned home, so it can never stay out of its
  base. The HUD counts down to the return.
- The enemy flag is hidden on the minimap until you spot it, then stays revealed.

The same rules drive campaign operation 9, so the campaign contains one flag operation.

### Skirmish

Pick any of the ten arenas, the number of hostiles (1–6), a difficulty (**Rookie**,
**Soldier**, **Veteran**, **War Hero**) and **Last tank standing** (elimination),
**Deathmatch** (respawns, first to the kill target) or **Capture** (hold the central yard,
with a configurable 10–60 second timer).

### Local Versus

Two players, no bots, no respawns — last tank standing. Both tanks share one screen, one
keyboard and optionally two gamepads.

### Online Battle

Browser-to-browser battles over PeerJS/WebRTC, with no game server. One player creates a
room, 1–3 others join with the room code or a shared invite link. The host runs the
authoritative simulation: clients send analog input at 60 Hz, the host resolves movement,
hits, health and objectives, and sends 20 Hz snapshots back. The client extrapolates the
latest snapshot for smooth remote tanks.

- 2–4 human players, no bots. The host chooses the arena (Frontier is excluded because
  it uses a follow camera) and one of three modes before starting:
  - **Free-for-all** — everyone is hostile, first to a configurable 5–20 kills (default 10).
  - **Team deathmatch** — players alternate between teams A and B, first team to the kill
    target wins.
  - **Elimination rounds** — one life per round, first to 1–5 round wins. Each round opens
    with a short countdown and the next starts automatically after a 3-second break.
- 110 HP, all ten weapons with starting ammo, and pickups on every map.
- A rematch restarts the series with the same settings, and the host can return to the lobby
  without closing the room so new players can join.
- Late joiners wait in the lobby until the next match.
- Same controls as single-player: WASD or left stick drive, mouse or right stick aim,
  click / `Space` / trigger fire, `Q`/`E` manual turret, touch overlay on coarse pointers.
  The **Drive mode** setting applies online too.
- Invite links look like `?room=XXXX` and auto-fill and join the room.
- Disconnects show **Reconnecting…** while the host holds the slot for 30 seconds; the
  player rejoins with the same stable ID when the network returns. Input streams carry a
  session id, so a guest that reconnects or reloads regains control automatically. If the
  host stops acknowledging inputs, the guest shows **Controls reconnecting…** instead of
  sitting in a silently frozen tank.
- Host migration is available behind `VITE_HOST_MIGRATION=true` (see `.env.example`). It
  moves authority to the longest-present client after a 5-second takeover window. The new
  host cannot recover a snapshot-perfect round, so the match honestly restarts from the
  lobby instead of pretending the old state survived.
- Signaling is PeerJS Cloud by default, with an optional self-hosted PeerServer fallback.
  TURN credentials are minted by `netlify/functions/turn-credentials.ts` so restrictive or
  symmetric NATs can still connect. Without TURN those networks may fail; the app reports
  the failure instead of hiding it.

```bash
npm install
npm run dev
```

Open the app in two windows, choose **Online Battle** in both, create a room in one, and
join with its code in the other. The lobby's **Copy Invite Link** button produces a URL that
joins the room automatically. HTTPS (or localhost) is required for WebRTC.

To play across restrictive networks, configure `VITE_TURN_*` (or the Netlify variables
`METERED_API_KEY` / `METERED_DOMAIN`) as described in `.env.example`. Without TURN, some
home, office and mobile networks cannot connect.

#### Netcode debugging

Append these query parameters in development or when testing a preview build:

| Parameter | Effect |
| --------- | ------ |
| `?debug=1` | Opens the network overlay (role, RTT, bytes/s, peers, epoch, ICE mode, input session/seq/ack). A three-finger tap toggles it on touch devices. |
| `?lag=150&jitter=50&loss=5` | Delays and drops outgoing gameplay messages to imitate a worse link. Heartbeats stay reliable so the room is not torn down by the simulator. |
| `?relay=1` | Forces `iceTransportPolicy: 'relay'`, so only TURN candidates are used. Fails on purpose when TURN is not configured. |

See `TESTING.md` for the manual acceptance checklist and recorded results.

## Weapons

| Weapon         | Ammo | Notes                                                 |
| -------------- | ---- | ----------------------------------------------------- |
| Cannon         | ∞    | Reliable mid-range emergency weapon, never runs dry.    |
| Machine gun    | 160  | Fast, low damage per round, best at range.             |
| Rocket         | 6    | Slow, heavy, 76-unit splash; levels cover.             |
| Scatter        | 18   | Five pellets, devastating up close, short range.       |
| Railgun        | 4    | Store unlock. Hyper-velocity slug pierces two tanks.   |
| Plasma         | 6    | Store unlock. Slow orb with a 105-unit splash.         |
| Flamer         | 120  | Store unlock. Automatic, short-range flame stream.     |
| Guided Missile | 4    | Store unlock. Hunts the nearest enemy for 2.6 seconds. |
| Mortar         | 5    | Store unlock. Slow shell with a 130-unit splash.       |
| Pulse Laser    | 90   | Store unlock. Rapid pinpoint beam at range.            |

Every limited weapon has a hard reserve cap and an ammo pickup adds a fixed top-up without
exceeding it. The Ammo Belt booster raises both the starting reserve and the cap. Press
`1`–`9` or `0` to select a weapon directly, or `Tab` to cycle through all ten. Reviving
keeps the weapon you died with; if its reserve is empty you fall back to the cannon.

Crates, rocks, trees and buildings are destructible; the map border and fences are not.
Destroyed cover leaves rubble and opens new firing lanes. Explosive weapons and destroyed
tanks emit splash damage with distance falloff and a damage floor.

## Store, coins and loadouts

Every hostile tank destroyed by a human player earns **10 coins** in Campaign and Skirmish.
Local Versus does not award coins and gives both players the full arsenal with no boosters,
so purchases never decide that matchup. Coins are banked when a match ends and shown on the
result screen.

The **Store** on the main menu sells:

- **Weapons** — permanently unlock the Railgun (280), Plasma (320), Flamer (220), Guided
  Missile (360), Mortar (240) and Pulse Laser (300).
- **Boosters** — permanent upgrades. Equip up to two: Ammo Belt, Reinforced Hull,
  Composite Armour, Quick Loader, Combat Stim and Reactive Shield.
- **Skins** — eight tank paint jobs, from Desert Tan (60) to Gold Commander (450).

Progress, coins, unlocks, equipped skin and boosters are stored in `localStorage` under
`tankwar.progress.v1`.

## Pickups

Health, ammo, overcharge (damage), turbo (speed), plating (armour) and shield spawn on the
maps and periodically during a match. Effects are timed; the HUD shows active buffs. Crates
and centre spawns reward map control.

## Project layout

```
src/
  engine/            Framework-free simulation (no React, no DOM)
    game.ts          Match orchestration, objectives, respawns, results, HUD snapshots
    world.ts         World/entity factories, line of sight, spawn picking, cover damage
    ai.ts            Bot target selection, weapon choice, steering
    input.ts         Keyboard/mouse/gamepad/touch sampling
    math.ts          Geometry, angles, letterboxed view transforms
    rng.ts           Seeded mulberry32 PRNG
    spatial.ts       Uniform-grid broadphase
    systems/         movement, collision, weapons, projectiles, damage, pickups, flags,
                     particles
  data/              Maps (ASCII-authoring), campaign, bosses, weapons, balance, store,
                     skins, boosters and purchase helpers
  render/            Canvas 2D renderer and colour palettes
  audio/             WebAudio synthesis (SFX + ambient music loop)
  react/             Menus, HUD, touch overlay, game screen
  App.tsx            Screen routing, progress/settings persistence, PWA install prompt
tests/               Vitest suites for geometry, maps, weapons, damage, AI and matches
scripts/gen-icons.mjs Pure-Node PNG icon generator
```

The simulation is plain TypeScript. React only renders menus and HUD; the canvas loop lives
outside React renders and is driven by `requestAnimationFrame`, so gameplay never re-renders
the component tree.

### Design notes

- Maps are authored as ASCII grids and parsed into merged terrain and obstacle rectangles,
  so editing `src/data/maps.ts` is enough to add an arena. Maps may use different sizes;
  most are 24×16, while Frontier is 48×30 with a follow camera. Cell legend:
  `#` wall, `X` crate, `O` rock, `B` building, `T` tree, `~` water, `=` road,
  `:` pavement, `,` grass, `;` dirt, with `1`/`2` players, `*` bots, `+` pickups and
  `Y`/`E` for the player/enemy flags.
- Tanks use a hull direction and an independent turret angle with separate turn rates.
- Bullets are sub-stepped against a spatial grid, which keeps fast projectiles from
  tunnelling through walls.
- Bots think on a short cadence, prefer visible targets and players, lead their shots by
  weapon speed, and choose weapons by range. In CTF they split between attackers heading
  for the enemy flag and defenders guarding their own.
- Objectives are implemented in `Game.updateMode`: elimination, survival waves, capture
  progress/contest, deathmatch kill targets and versus. Flag pickup, drops, returns and
  captures live in `systems/flags.ts`.
- Bosses are spawned from `src/data/bosses.ts`, scale with campaign difficulty and enrage
  below half health.
- Scoring: kills, pickups, flag captures, plus time and remaining-health bonuses at victory.

## PWA and offline play

`vite-plugin-pwa` generates the manifest and a Workbox service worker with `autoUpdate`.
The production build precaches the app shell, icons and fonts-free assets, so an installed
copy runs fully offline. Install from the browser's install affordance, or from the
**Install app** button on the main menu when the browser offers it.

If you change the vector icon artwork, regenerate the PNGs with `npm run icons` (the script
writes `public/icons/icon-192.png`, `icon-512.png` and a maskable variant using only Node's
`zlib`).

## Tests

`npm test` runs 214 tests across 17 suites:

- `math` — circle/rect resolution, segment intersection, view fitting, follow camera, angle
  helpers.
- `spatial` — grid broadphase deduplication and rebuilds.
- `maps` — every arena's spawns are free, destructible cover has finite HP, walls do not,
  borders exist, terrain is painted, the capture square is clear, Frontier has flags and a
  follow camera, and campaign references valid maps and bosses.
- `weapons` — ten weapon tables, ammo caps, pellet spread, refill caps, piercing, guided
  settings and store prices.
- `gameplay-improvements` — guided missile homing and revive weapon persistence.
- `damage` — armour, shields, plating cap, kill credit/score/coins, splash falloff, crate,
  rock, tree and building destruction, respawn timers.
- `store` — purchases, affordability, skins, booster slots, loadouts and difficulty names.
- `ai` — target preference (visibility, players), weapon choice by range and ammo.
- `game` — versus win/loss, capture fill and contesting, deathmatch respawns and kill
  targets, survival wave timing, CTF flag capture win/loss, boss spawning and enrage, HUD
  snapshots, countdown gating, long idle simulation staying finite.
- `online-sim` — 2–4 player online matches, free-for-all/team/elimination rules, match
  settings validation, input session recovery, compact snapshots and client view smoothing.
- `net-*` — room handshake, roster, reconnect and migration, envelope validation, room
  codes, ICE/signaling config and lag/jitter/loss parsing.

## Assets and licensing

All visuals are procedurally drawn with Canvas 2D paths and gradients; all audio is
synthesised with the Web Audio API at runtime. No third-party art, audio or font assets are
bundled. The project code is provided as-is for you to use and modify.