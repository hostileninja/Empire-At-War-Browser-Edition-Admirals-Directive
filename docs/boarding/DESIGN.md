# Boarding actions: design and phased plan

Status: **phase 1 built for the human player (2026-12-06), played and working (2026-12-06).** See "As built" below.
Branch: `shipbuilder` (all new code in our own files, one-line hooks in upstream files, as with the ship builder).

---

## 0. Recommendation in one paragraph

Run the interior battle as a **small, purpose-built, deterministic grid simulation inside the space battle worker**, stepped by `World` itself, using the shared `simRandom` stream. It is hashed by `stateHash`, saved with the world and driven by lockstep commands, like every other space sim input. The page only renders it. It loads the real land infantry models and animations and the `baylook.js` art, interpolating from snapshots sent only while someone is watching. The interior map is generated in the worker from the ship's own model silhouette and hardpoint data, with the same code on every peer. The full `LandWorld` stays where it is: it is too large, too tied to terrain and scenes, and uses module-global ids, so it can't run several copies inside the space worker. Its data (infantry stats and weapons), its animations and its path-finding approach are reused, not its class.

---

## 1. What exists today (investigation)

| Area | Where | What it gives us |
|---|---|---|
| Size class from data | `sim.js` `sizeClass(type)` (l.173) | Reads `type.categories()` (CategoryMask, expanded through the mask table in `gamedata.js` `categoryMask` / `ObjType.categories()` l.161), falls back to `Ship_Class`, then `FRIGATE`. Returns `CAPITAL` / `SUPER` / `FRIGATE` / `CORVETTE` / … **This is the capital-ship test; no names.** |
| Stations | `sim.js` Unit `isStation` (l.803, tag `starbase`) | Excluded from boarding. |
| Hardpoint data | `sim.js` Hardpoint ctor (~l.640): `kind` = `HARD_POINT_ENGINE`, `HARD_POINT_FIGHTER_BAY`, `HARD_POINT_SHIELD_GENERATOR`, `HARD_POINT_GRAVITY_WELL`, `HARD_POINT_ENABLE_SPECIAL_ABILITY`, weapons (`isWeapon`); bone in `frame`/`attach`; `destroyHardpoint` (l.~3539) | Room anchors (engines → engine room, fighter bays → hangar, shield generators → shield room, special ability → systems room) and the per-room "system off" effects. |
| Deriving features from data | `spacegunner.js` `seatsOf(w, u)` | Groups weapon hardpoints into fore/port/starboard/aft seats by fire arc. **Reused directly:** each seat becomes one weapons station room; taking it silences that seat's guns. |
| Ship silhouette | `shieldhud.js` `silhouetteTriangles(data)` (our file, headless `buildModel`, hides LOD/shadow/FX meshes) | Top-down outline of any ship's model, already working for mod ships. **Basis of the interior map.** |
| Directional shields | `shieldarcs.js` `arcAt`, `u.arcs.cur` | Boarding condition: the arc the craft docks on must be down. |
| Ship damage | `shipcondition.js` `readCondition` / `applyCondition` | A captured ship keeps its damage: respawned for the new owner with the same condition. |
| Statuses | `abilities.js` `addStatus` (TRACTOR: `speed` factor, l.704) | The lock is a status: `BOARDED` with speed 0 and no turning. |
| Procedural interiors | `baylook.js` `bakeRoom(key, B)`, `shadedBox`, `shadedTube`, `bayMaterial`, `lookFor(faction)` / `lookOf(key)`; `troopbay.js` `TroopBay` (a transport's troop bay for Battlefront, built from boxes, faction look) | Art style and faction looks for walls, floors, ceilings and lamps. Page-side only (canvas). |
| Infantry | `land.js` `LandSquad`, `landHealth(type)`, `animClip(type, kind)`, `animReady`, `buildsFor(type, faction)`, `costOf`, `battleTypes`, `preloadLand` | Which infantry each faction has, its health, weapons, models and animations. |
| Land simulation | `land.js` `LandWorld` (9.7k lines): needs `map.terrain` {size, heights, layers, layerIndex, passability}, a `THREE.Scene`; `landpath.js` `LandPaths(world)` over `world.n` / `kind` / `open` grids, `CELL = 20` | Proves a passability-grid infantry sim works. Too big to run several copies in the space worker (module-global ids via `resetLandIds`, terrain textures, fog, economy). |
| Land lockstep | `landgame.js` `hashState` (l.516), main thread | Reference for how land state is hashed. |
| Individual soldier mode | `shooter.js` `Shooter` (10.5k lines, `shooterWanted` l.532: land only, **not in net games**) | Camera, aiming, keybinds (`keybinds.js`), config (`loadCfg`), crosshair, hit marks. Bound to `LandWorld`, so it can't drive an interior agent directly. |
| Direct control in space | `spacebattlehooks.js` `applyDirect(w, id, m)`; worker `input.k === 'direct'` (l.491, 657) | **The pattern for soldier control:** per-step input records applied in the worker in lockstep and recorded in replays. |
| Space lockstep | `spacebattleworker.js` (step loop, replay `inputs`/`checks`, `CHECK_EVERY`); `netgame.js` `stateHash(world)` (l.38) and `Lockstep`; `spacenet.js` (record encoding, slot 9 clamped) | Where interior state is hashed and where commands travel. Extra per-step data goes as its own array in the step message, as the shield arcs do. |
| Random | `simrandom.js` `simRandom`, `seedSim`, `simSeed()` | The battle seed for the map; every interior roll draws from this stream. |
| Saves | `savegame.js` `snapshot`, `saveRefs(w)`, `restore`, `restoreSpaceCampaign`; `tacticalsave.js` `installBattlePersistence` | The boarding records are added to the world snapshot. Units are referenced by id. |
| Transports and shuttles | `invasion.js` `tacticalTransportType`; `shuttle.js` `ShuttleWaves` (shuttle flights for Battlefront) | Which ship carries troops for each faction. Flight presentation reference. |
| Cameras | `chaseview.js` `ChaseView` (follow camera, box fit, easing), `directview.js` `ArcView` (fire-arc drawing) | The zoom from space into the hull starts from the chase camera. |
| AI | `ai.js` (`military()`, `desire(goal)`, `SpaceMind`), `spacegoals.js` `SpaceGoals extends GoalSystem` (`landgoals.js`), `aiplans.js` | Where the computer decides to board or defend. |
| Battlefront sky | `skywar.js` | Precedent for things that are only shown (dogfights each screen flies itself) versus things the host decides (strafing runs). |
| Data registry | `gamedata.js` `db.type`, `db.types`, `categoryMask`, constants | Lookups and an optional override file. |

---

## 2. Gameplay design

### 2.1 Who can be boarded
- `sizeClass(type)` is `CAPITAL` or `SUPER` (from CategoryMask through the mask table; `Ship_Class` as a fallback). Configurable: `boardableClasses`.
- Not stations, not fighters or squadrons, not in hyperspace, not invulnerable, not already being boarded by the same team. A second attacker team may join an existing boarding as a third side? **Cut**: one attacker team per boarding.
- Optional data override: `Boarding_Allowed` (yes/no) on the type, read with `type.bool(...)` if present. The game itself ignores unknown tags, so mods aren't broken by it. Also an optional JSON override file (§3.7).

### 2.2 Who launches
- Any ship of the attacker whose type carries troops: a transport (`sizeClass === 'TRANSPORT'`), or a frigate, capital or super with a `HARD_POINT_FIGHTER_BAY` or spawned units (a hangar). Command: **Board** on the command bar, targeting an enemy ship.
- The launcher sends **boarding craft**: real sim units, so they can be shot. Type: the faction's own space transport (`tacticalTransportType` / smallest `TRANSPORT`-class type in its roster). Fallback: the smallest non-fighter ship type the faction owns, scaled down and flagged `boardingCraft`.

### 2.3 Conditions to start (checked at launch and again when each craft docks)
1. **Shields down on the arc the craft docks on:** `arcs.cur[arc] ≤ shieldGate × arcs.max[arc]`. Ships without directional shields use the total shield.
2. **Range:** launcher within `launchRange` of the target.
3. **Craft reach the hull:** they fly as normal units, get a dock point on the hull edge facing them, and must touch it alive.
4. **Cooldown** per launcher: `launchCooldown`.
5. Target hull at or below `hullGate` (default 1.0, so off; a tuning knob).

### 2.4 Phases
1. **Approach:** craft fly to the target. Defenders can shoot them; point defence and fighters matter.
2. **Breach** (`breachTime`): a docked craft cuts in. The target is now **locked**: status `BOARDED` (speed 0, no turning, no hyperspace out). Its own guns still fire (see 2.5).
3. **Interior fight:** troops come out at the breach cells. Rooms change hands. Effects reach the ship outside (2.5).
4. **Resolution** (2.6).

Docked craft stay attached to the hull as targetable units. Destroying one closes its breach to new attackers; troops already inside fight on. Later craft can open more breaches.

### 2.5 Effects on the ship outside, room by room

| Room held by boarders | Effect while held |
|---|---|
| Weapons station (one per gunner seat: fore, port, starboard, aft) | That seat's weapon hardpoints stop firing. |
| Engine room | No engines (already locked). If the boarders are later pushed back, the engines stay down for `engineRestartTime`. |
| Shield room (if the ship has shield generators) | Shield regeneration 0. |
| Hangar (if it has fighter bays) | No launches. Attackers may land reinforcements here as an extra breach. |
| Systems room (special ability hardpoint or ship abilities) | Ship abilities unavailable. |
| Bridge | All remaining guns fire at `bridgeFireFactor`; abilities off. The capture timer can start. |
| Reactor | Defenders can't scuttle. Attackers' "blow it" (capture refused) becomes available. |

Crew losses also cut the rate of fire everywhere: `fireDelay × 1 / (crewFireFloor + (1 − crewFireFloor) × crewAliveShare)`.

### 2.6 Outcomes
- **Captured:** attackers hold the bridge, and the defenders are down to `captureCrewShare` or fewer for `captureHold` seconds (or all dead). The ship changes owner, keeping its hull and hardpoint damage (§4.6). Survivors become its new crew.
- **Pushed back:** every boarder is dead or withdrawn. The lock lifts. Taken systems come back as their rooms are retaken (the engines after `engineRestartTime`).
- **Scuttled:** while the defenders hold the reactor, they (player button or AI rule) start a `scuttleTime` countdown. If it ends, the ship explodes and everyone inside dies. Taking the reactor stops it.
- **Destroyed from outside:** the ship dies normally, and everyone inside and every docked craft die with it.
- Galactic conquest: a captured ship goes into the capturer's fleet at that planet (a new fleet if needed), with its condition record.

### 2.7 Counterplay
- Defenders: keep shields up on the threatened side; shoot the craft; screen with fighters; send their own troops from a nearby friendly capital or transport (**Reinforce crew**: a craft from an own ship docks the same way and adds defenders); retake rooms; scuttle; or sink the ship themselves.
- Attackers: knock the shields down first, escort the craft, send more craft, and go for the reactor before the defenders can scuttle.

### 2.8 Config (one object, `BOARDING`, in our own file; all overridable by the optional data file)

```js
export const BOARDING = {
  boardableClasses: ['CAPITAL', 'SUPER'],
  launcherClasses: ['TRANSPORT', 'FRIGATE', 'CAPITAL', 'SUPER'], // frigate+ needs a hangar
  maxActive: 4,                 // per battle
  launchRange: 2500,            // world units
  launchCooldown: 90,           // s per launcher
  craftPerLaunch: 2,
  troopsPerCraft: 8,
  shieldGate: 0.1,              // arc shield share at or below which craft can dock
  hullGate: 1.0,                // target hull share at or below which boarding is allowed (1 = any)
  breachTime: 6,                // s from docking to troops inside
  crewPerHealth: 1 / 400,       // defenders per point of max hull
  crewMin: 6, crewMax: 48,
  defenderReserveShare: 0.25,   // extra crew trickling in from the ship's own quarters
  defenderReserveEvery: 20,     // s
  roomCaptureTime: 8,           // s holding a room uncontested
  captureCrewShare: 0.1,
  captureHold: 10,              // s
  scuttleTime: 20,              // s
  engineRestartTime: 15,        // s
  bridgeFireFactor: 0.5,
  crewFireFloor: 0.4,
  interiorHz: 10,               // interior sim steps per second (every Nth space step)
  maxAgents: 160,               // per boarding, both sides
  aiBoardMinValue: 1500,        // AI only boards targets worth at least this (build cost)
  aiScuttleRatio: 2.5           // AI scuttles when boarders outnumber crew by this after losing the bridge
};
```

---

## 3. Interior map generation

### 3.1 Inputs (all in the worker, all from data)
- Model: `type` model file → `silhouetteTriangles` (headless `buildModel`, LOD/shadow/FX meshes hidden). Ship frame: forward = −model y, left = model x (as in `shieldhud.js`).
- Size: the model's bounding length `L` (world units) after the type's `Scale_Factor`.
- Hardpoints with bones: `kind`, bone position (from the headless instance) projected to the top-down plane, and gunner seats from `seatsOf`.
- Named bones, if any: `/bridge|tower|cmd|command/i`, `/reactor|core|power/i`, `/hangar|bay|dock/i`. These are hints only, never required.
- Seed: `hash32(type.name) ^ simSeed() ^ boardingIndex`. Every peer, save and replay builds the same map.
- `MAP_VERSION` constant (saved, so a future generator change can't silently break an old save).

### 3.2 Algorithm

```
generateInterior(type, seed):
  rng = mulberry32(seed)                       // local, NOT simRandom: generation never shifts the battle stream
  tris = silhouetteTriangles(model) or []
  box = bounds(tris) or fallbackBox(type)      // see 3.4
  // 1. grid: 1 cell ≈ 2 soldier widths; long axis gets 24..96 cells
  cols = clamp(round(box.length / CELL_TARGET), 24, 96)
  cell = box.length / cols
  rows = clamp(ceil(box.width / cell), 8, 48)
  mask = rasterize(tris, box, cols, rows)      // cell centre inside any triangle (integer/arith only)
  mask = closeHoles(mask, 1); mask = largestComponent(mask)
  if count(mask) < 0.15 * cols * rows: mask = fallbackHull(cols, rows, type)
  hull = erode(mask, 1)                        // one-cell outer wall
  // 2. anchors (ship frame → grid, snapped to the nearest hull cell)
  anchors = []
  engines  = hardpoints(kind=ENGINE)       → cluster → 'engine'   (else: aft-most 15% of hull)
  bays     = hardpoints(kind=FIGHTER_BAY)  → cluster → 'hangar'   (only if any)
  shields  = hardpoints(kind=SHIELD_GENERATOR) → 'shield'         (only if any)
  specials = hardpoints(kind=ENABLE_SPECIAL_ABILITY) or type has abilities → 'systems'
  for seat, hps in seatsOf(type): 'weapons:'+seat at centroid(hps)
  bridge   = bone /bridge|tower|cmd/ or cell under the tallest geometry (max z of tris)
             or 35% from aft on the centre line
  reactor  = bone /reactor|core/ or hull centroid nudged aft of centre, away from bridge
  merge anchors closer than minRoomGap (keep both roles in one room)
  // 3. rooms: rectangles grown from each anchor inside hull, size ∝ cell count, seeded jitter
  for a in anchors (largest role priority first):
     r = growRect(hull, a.cell, target = roomArea(role, hullCells), rng)
     carve(r); a.room = r
  // 4. corridors: spine + minimum spanning tree + a few loops
  spine = longest straight run along the long axis through the hull's middle rows
  carve(spine, width = rows >= 16 ? 2 : 1)
  edges = complete graph over room centres + spine samples, weight = manhattan + rng() * 0.1
  for e in prim(edges): carveL(e, inside hull)  // L-shaped, picks the bend that stays in hull
  for e in extra 20% shortest non-tree edges: carveL(e)
  // 5. breach points: hull-edge cells; at boarding time, the edge cell nearest the docking craft
  // 6. cover: 1-cell blocks in rooms, density 6%, never on doorways or corridor cells
  // 7. validate: BFS from bridge reaches every room; if not, carve straight links ignoring hull
  return { cols, rows, cell, walk: Uint8Array, rooms: [{id, role, rect, door cells}], seats, version }
```

All arithmetic is `+ − × ÷` and comparisons on model vertex data, with no trigonometry. Every peer gets bit-identical grids, given identical data files (which lockstep already requires).

### 3.3 Path-finding inside
Per room a **flow field** (BFS distance from the room's cells over walkable cells), built once per map: at most 12 rooms × at most 4.6k cells. Agents move down the field to an ordered room or to a target cell (short A* for clicked cells, capped at 2k nodes). This is the same approach as `LandPaths` at a much smaller scale. `LandPaths` itself expects a `LandWorld` (`world.n`, `kind`, `open`, terrain classes), so it isn't reused directly. A shim is possible but brings terrain rules we don't need.

### 3.4 Odd and broken mod models
| Case | Handling |
|---|---|
| Model missing or fails to load | `fallbackHull`: a tapered lozenge from `Ship_Class` proportions (length:width 3:1 capital, 2:1 super), size from the type's radius. |
| Hull very long or thin (rows < 8) | Clamp rows to 8; the spine becomes the whole interior with rooms off it. |
| Very small hull | Clamp cols to 24; roles merge (at least bridge, engine and one weapons room). |
| Disconnected pieces (outriggers, separate engine pods) | Keep the largest component; anchors outside snap to its nearest cell. |
| Mostly empty silhouette (wireframe or alpha meshes) | Below 15% fill: fallback hull. |
| No hardpoints or no bones | Role defaults by position (aft = engine, centre = reactor, fore third = weapons fore, sides = port/stbd). |
| Hundreds of hardpoints | Cluster per role (k-means with seeded start, max 4 per role); seats already group weapons. |
| Optional hand-made override | §3.7. |

### 3.5 Cost
Rasterising at most 96×48 cells against at most ~20k triangles, bucketed by row, takes about 2–10 ms once per **type** per battle (cached by `type.name + seed`). The work happens when the first craft launches, during its flight time, so there's no stall when it docks.

### 3.6 Look (page)
Walls become instanced `shadedBox` pieces merged per room. Floors and ceilings use `bakeRoom(lookFor(faction))` textures, using the **original owner's** faction look. Doors are gaps with a lit frame (`shadedTube`). Wall height is about 1.6× soldier height. Room labels (BRIDGE, ENGINE ROOM…) are painted on the floor and shown on hover.

### 3.7 Optional override file (never required)
`Data/XML/Boarding_Interiors.xml` in a mod or our project folder, keyed by object name. It can give room anchors in ship-frame units, disable roles, give a full ASCII grid, or change config values per type. If the file is absent, nothing changes. A mod can therefore polish its flagship without anyone needing to.

---

## 4. Architecture

### 4.1 Where things run

```
 worker (spacebattleworker.js)                         page (main thread)
 ┌──────────────────────────────────────┐   step msg   ┌─────────────────────────────────┐
 │ World.step                           │ ───────────► │ spacemirror: units, arcs,        │
 │  ├ boarding.step(w, dt)  ◄─ commands │  boardings:  │   boarding summaries (always)    │
 │  │   ├ craft / dock / breach         │  summary[]   │ boardingview: interior scene     │
 │  │   ├ interior sim (every Nth step) │  + agents[]  │   (only when watched)            │
 │  │   └ effects → ship & hardpoints   │  (watched)   │ boardinghud: progress, list      │
 │  └ stateHash mixes boarding state    │ ◄─────────── │ commands: board, orders, scuttle,│
 │ interior map generator (cached)      │  lockstep    │   possess + per-step soldier input│
 └──────────────────────────────────────┘   inputs     └─────────────────────────────────┘
```

### 4.2 The three options compared

| | A. Full lightweight sim, always runs (recommended) | B. Abstract sim, detailed view | C. `LandWorld` in the worker |
|---|---|---|---|
| Same result for viewer and non-viewer | Yes: the view is pure presentation | Yes only while the view can't command. Once troops take orders, the "view" has to become a sim (it turns into A). | Yes |
| RTS commands and soldier control | Natural: agents are real | Impossible without becoming A | Natural |
| Determinism risk | Small new code, `simRandom` only | Lowest | `LandWorld` uses `Math.random` in FX paths, module-global ids, and terrain assumptions; several copies collide. |
| Cost per boarding | ~0.1–0.5 ms per interior step | ~0.01 ms | Several ms; plus terrain, fog and economy we don't want |
| Code size and risk | ~1.5–2.5k lines of our own | ~300 | Large changes to upstream `land.js`: merge pain with every update |
| Mods | Uses infantry data only | Same | Pulls in every land rule a mod touches |

**A**, and Phase 1 is B's subset (A with the interior collapsed to counts), so nothing is thrown away.

### 4.3 State (worker, all plain data, all saved)

```js
boarding = {
  id, targetId, attackerTeam, defenderTeam, originalOwnerId,
  phase: 'approach' | 'breach' | 'fight' | 'scuttle' | 'done',
  outcome: null | 'captured' | 'repelled' | 'scuttled' | 'destroyed',
  map: { typeName, seed, version },              // regenerated on load, not saved as cells
  craft: [unitId...], breaches: [{cell, craftId, open}],
  rooms: [{ owner: -1|0|1, progress, contested }],
  agents: { id[], side[], x[], y[], hp[], cool[], target[], squad[], state[] },  // typed arrays
  squads: [{ id, side, order: {room|cell}, typeName }],
  reserve: { atk, def }, timers: { capture, scuttle, nextReserve },
  possessed: { agentId: playerId }
}
```

### 4.4 Determinism and multiplayer
- The interior step runs inside `World.step` at a fixed tick (every `round(stepHz / interiorHz)` steps). Agents are processed in id order, with fixed-order loops.
- Random: `simRandom()` only, for hit rolls and spread. The map generator uses its own seeded generator, so generating a map never shifts the shared stream.
- Floats: `Math.fround` on positions and hp. No `Math.sin`/`cos`/`atan2` in interior rules: facing comes from integer direction indices, and line of sight is Bresenham on the grid.
- **Hash:** `stateHash` mixes, per boarding: phase, room owners and progress, agent count, and for each agent `unitHash([x, y, hp, state])`. Added through a hook line in `netgame.js` (`mixBoarding(world, mixInt, mix)`) next to the units loop. Desync reports name the boarding.
- **Commands** (lockstep inputs, recorded in replays, applied at the same step everywhere):
  - `board {launcherIds, targetId}`, `reinforceCrew {launcherId, targetId}`;
  - `boardOrder {boardingId, squadIds, room | cell}`, `scuttle {targetId}` / `cancelScuttle`;
  - `possess {boardingId, agentId}` / `release`;
  - `soldier {agentId, move: dx,dy (int8), aim (int16 grid angle), fire, …}` per step, the same path as `direct` (`applyDirect`).
- Watching never changes the sim: `watch {boardingId}` is a **page-only** message to the worker that only turns on sending agent snapshots. It is not a lockstep input and is not hashed.
- `spacenet.js`: boarding summaries travel as a separate step-message array (like `arcs`), so the 16-float unit record is untouched.

### 4.5 Saves and replays
- `savegame.js` snapshot: `boardings: boardingSave(w)` (state above, unit ids through `saveRefs`). On restore, maps are regenerated from `{typeName, seed, version}`. If the version differs, the save loads with each boarding collapsed to its abstract form (counts and rooms kept, positions reset to room centres), with a log line. No crash.
- Replays: commands are already recorded as inputs, and the hash checks cover the interior.
- `tacticalsave.js` battle persistence: boardings are included the same way.

### 4.6 Capture = respawn, not an owner flip
There is no general "change owner" in `World`. Changing `u.player` in place would leave team lists, AI caches, fog, selection, colours and hardpoint targets stale. Instead:
`readCondition(old)` → remove old (no death FX, no bounty) → `spawn(type, newPlayer, x, y, heading)` → `applyCondition(new, cond)` plus shields as they were. This reuses `shipcondition.js`. The new unit keeps the old one's galaxy id in the campaign book, so `battleResult` reports `captured: [gid]` and the galaxy moves that ship to the capturer's fleet. A captured custom design stays registered: the design registry is keyed by design id, and `designInUse` already counts fleet records.

### 4.7 Performance budget (worst case: 4 boardings in a 300-ship battle)

| Piece | Budget |
|---|---|
| Interior sim, per boarding per interior step (160 agents: room-bucketed target search, ≤ 12 Bresenham LOS checks of ≤ 48 cells each) | ≤ 0.4 ms |
| At 10 Hz × 4 boardings | ≤ 16 ms per second of game, **≈ 0.5 ms per space step at 30 Hz** |
| Hash mixing (640 agents) | ≤ 0.05 ms per hashed step |
| Map generation | 2–10 ms once per type per battle, during craft flight |
| Step message: summaries | ~24 bytes per boarding per step |
| Step message: watched interior | 160 agents × 4 floats = 2.5 KB at 10 Hz, one boarding only |
| Page rendering of an interior | ≤ 160 skinned infantry. Use land's LOD and limit animation updates to visible agents; target ≤ 4 ms per frame. The space scene isn't rendered meanwhile (§5). |

Hard limits: `maxActive` boardings and `maxAgents` per boarding. Extra reserves wait outside as counts.

---

## 5. Camera and rendering

- **Separate scene:** `boardingview.js` owns a `THREE.Scene` with the interior. The same renderer draws **either** the space scene **or** the interior, never both at full cost. A small inset (top-right) shows the space view of the boarded ship from the chase camera at low resolution, every other frame, so the player can see the battle outside.
- **Zoom in (≈1.2 s):** from the current camera, `ChaseView` eases onto the target, then dives toward the breach cell's hull point. At about 70% of the dive, a fast fade (hull texture to black) cuts to the interior camera placed over the breach, looking down at RTS height. **Zoom out** reverses it. Esc or the HUD button leaves.
- **Interior camera:** top-down RTS (pan, zoom, rotate) fitted to the grid. Possessing a soldier switches to a third- or first-person rig using `shooter.js`'s camera settings and keybinds (`loadCfg`, `keysOf`). It is a reduced controller, not the whole `Shooter` class.
- **Soldiers:** real land infantry models (`loadModel`) with `animClip(type, 'MOVE' | 'ATTACK' | 'DIE' | 'IDLE')`, positions interpolated between snapshots. Shots are drawn as land-style bolts. Deaths play the infantry death clip.
- **Outside view while boarded:** docked craft attached to the hull. A pulsing outline on the ship's silhouette HUD (the `shieldhud.js` mask) with captured rooms shaded in the attacker's colour. Silenced weapon seats are drawn with `ArcView` in grey when the ship is selected.

---

## 6. AI

Simple rules first, in our own `boardingai.js`, called from `ai.js` `military()` through one hook and checked every AI think (`cfg.think`, ~1–2 s):

**Boarding (attacker):**
- Candidates: enemy boardable ships with build cost ≥ `aiBoardMinValue` that aren't already boarded, whose docking arc shields are below the gate (or will be within ~5 s at the current damage rate), and where the local power ratio near the target is at least 1.2.
- Launcher: the nearest own ship that can launch, off cooldown, within `launchRange × 1.5`. Escort: the AI's existing attack orders already focus the target. It also asks `desire('board', target)` from `SpaceMind` when a mod's AI files define such a goal; otherwise the weight is 1.

**Defending:**
- Craft approaching an own ship: point defence and fighters within range get the craft as their priority target (the existing target-priority hook).
- Own ship boarded: a nearby own launcher sends **Reinforce crew**.
- Scuttle when the bridge is lost and boarders outnumber crew by `aiScuttleRatio`, if the ship is worth more to deny than to try to retake (cost ≥ 2× the AI's average unit cost).
- Interior: computer squads take the nearest weapons room, then shields, engines, bridge and reactor. Defenders hold the bridge and reactor and counterattack the nearest lost room. Human players' squads with no orders use the same rules.

Later, a `SpaceGoals` goal (`Board_Capital`) can replace the rule with the existing plan system. This doesn't block Phase 1.

---

## 7. UI

- **Start:** a **Board** button on the command bar of eligible launchers, with the targeting cursor over enemy ships. The tooltip explains why it can't board ("Shields up on that side", "Too far", "Cooling down 34 s"). Also: shift-right-click on an enemy capital with launchers selected.
- **Over the ship in space:** a compact bar under the shield silhouette, split into the ship's rooms (one segment per room, coloured by owner, filling as it's taken), plus attacker and defender counts. During a scuttle countdown, a red ring with the seconds left.
- **Active boardings list:** a small collapsible panel (top-left, under the timer) with one row per boarding: ship name, the boarding bar, counts, and a phase or timer icon. Click: jump the camera. Double-click or **Enter**: zoom into the interior.
- **Interior HUD:** room names; squad cards (count, health); orders: move to room or cell, hold, retreat to breach; **Scuttle** button (defender) and **Possess** (pick a soldier). A minimap of the grid with room owners.
- Learnability: the first boarding of a session shows a one-line hint ("Take the bridge to capture the ship · weapons, engines and shields go down as you take their rooms").

---

## 8. File-by-file impact

| File | Change |
|---|---|
| **new** `boarding.js` | State, rules, phases, effects on ships, capture respawn, save/load, hash mixing. Worker side. |
| **new** `boardingmap.js` | Interior generator (§3), cache, override-file reader. Worker side; also used by the page for drawing (same output). |
| **new** `boardingsim.js` | Agents, flow fields, combat, room control, interior AI. Worker side. |
| **new** `boardingview.js` / `boardinghud.js` | Page: scene, camera, soldiers, inset, progress bars, list, orders, possess controller. |
| **new** `boardingai.js` | Computer boarding and defence rules. |
| `sim.js` | Hook lines only: `boarding.step(this, dt)` in `World.step`; fire-delay factor and hardpoint silence check (one line in the gun-fire path, like the shield-arc hooks); no movement while the `BOARDED` status has speed 0 (via the existing status speed factor; turning needs a one-line check). |
| `abilities.js` | Register `BOARDED` as a status kind; block abilities while the systems room or bridge is held (one line). |
| `spacebattleworker.js` | Apply new input kinds (next to `direct`); the `watch` page message; one import line. |
| `spacebattlehooks.js` (ours-hooked) | `boardings: boardingRows(w)` in the step message. |
| `spacemirror.js` | Hand boarding rows to the HUD and view. |
| `netgame.js` | `stateHash`: one line mixing boarding state. |
| `spacenet.js` | Carry the boarding rows array, like `arcs`. No record changes. |
| `savegame.js` | `boardings` in the snapshot and restore (two hook lines). |
| `tacticalsave.js` | Include boardings in battle persistence (one line). |
| `campaignbattle.js` | `captured` in `battleResult`; galaxy-id carry-over on respawn. |
| `galactic.js` | Move captured ships to the capturer's fleet (one hook into our `shipcondition`/boarding helper). |
| `ai.js` | One line in `military()` calling `boardingAI`. |
| `spacegunner.js` | None; `seatsOf` is imported. |
| `shuttle.js` | None in Phase 1–3. Phase 4 may reuse its flight easing for craft presentation. |
| `troopbay.js`, `baylook.js` | None; imported (`bakeRoom`, `shadedBox`, `lookFor`). |
| `land.js` | None; imported (`animClip`, `landHealth`, `buildsFor`, `costOf`). Infantry weapon numbers read with the same helpers it uses. |
| `landpath.js` | None (approach reused, not the class). |
| `landgame.js` | None (reference only). |
| `shooter.js` | None; `loadCfg`, keybinds and crosshair helpers imported if they're exported, otherwise copied into our controller. |
| `chaseview.js` | None; used for the dive. |
| `directview.js` | None; `ArcView` reused for silenced seats. |
| `simrandom.js` | None. |
| `gamedata.js` | None; the optional override file is read through the existing archive and XML loader. |
| `skywar.js` | None (pattern reference). |
| `shipcondition.js`, `shieldarcs.js`, `shieldhud.js` (ours) | Reused: condition on capture, arc gate, silhouette for the map and HUD. |
| `docs/shipbuilder/UPSTREAM.md`, `tools/shipbuilder-sync.mjs` | New hook rows and hooked files. |

---

## 9. Risks, open questions, cuts

**Risks**
1. **Soldier control in lockstep:** per-step input with the usual input delay (~100–200 ms) feels laggy for an FPS. Mitigation: page-side prediction of the possessed soldier only (cosmetic), reconciled to the sim. Space direct control already lives with this.
2. **Infantry weapon data in space units:** land weapons are tuned for land ranges (CELL 20). Interior distances must be scaled. Map ranges are converted to cells with a factor checked against several mods.
3. **Model loading in the worker** for types never spawned before (silhouettes): the first map for a big mod model may take ~50 ms. Mitigation: generate at launch time, and fall back to the abstract form if not ready by docking.
4. **Capture respawn side effects:** scripts or story triggers watching the old unit id (campaign missions). Mitigation: fire the same "unit destroyed" script event? No: emit a new `captured` event, and leave story missions that require that ship to die undisturbed by blocking boarding of story-flagged units.
5. **Heroes:** boarding a hero ship (e.g. Executor with Vader aboard) is a lore question. Default: hero ships are boardable but can't be captured: they are scuttled or repelled only. Configurable.
6. **Upstream churn** in `sim.js`, `land.js` and `shooter.js`. All changes are hook lines; the large files are only imported from.

**Decided (2026-12-06)**
1. **Capture in galactic conquest:** a captured ship joins the capturer permanently, and the AI may capture yours.
2. **Boardable classes:** capital and super only, for now.
3. **Launchers:** only specific ships that carry boarding craft. This replaces the launcher rule in §2.2 and `launcherClasses` in §2.8.
4. **Hero ships:** boardable but never captured; they end scuttled, destroyed or with the boarders repelled.
5. **First mod to test:** Awakening of the Clone Wars (workshop 3387971722).

**Confirmed for 3:** boarding craft are a hangar complement entry. They take berths, never launch by
themselves, and go out when the player uses a **Board** ability. A living fighter bay is needed. Stock ships are left
alone until boarding works for the player.

## Visible interiors: shelved

Built and then set aside (2026-12-06); kept on the local branch `boarding-interior-shelved`. Boarding is the phase 1
head-count fight, shown only by the bar under the ship.

## As built (phase 1)

- Only the first craft needs the shield down. Once one has cut in, later wings (one every 10 s) follow through the
  breach until the boarding ends.

Code: `boarding.js` (rules), `boardinghud.js` (button and bar), `boardinggalaxy.js` (captured ships), numbers in
`BOARDING`. Test: `tools/test-boarding.mjs`.

- Each wing is 2 craft of 10 troops, 1 berth, 600 cr. One shuttle type serves every faction.
- A healthy Mon Calamari cruiser takes 3 wings; at 30% hull it takes 2; 1 wing is never enough (simulated).
- Hero ships are blown up instead of captured.
- Not built: computer boarding or scuttling, a scuttle button, reinforcing a crew, boarding in the lockstep hash
  (designs are off in multiplayer), the active-boardings list, the override file.
- A boarded ship cannot retreat. If the rest of its fleet jumps, the fight inside is decided at that moment: the ship
  is taken, or the boarders lose and it gets away. Only a ship already in its jump can't be caught.

**Cuts if it's too much**, in this order:
1. Direct soldier control (keep RTS orders).
2. The inset space view while inside (a plain "Return to space" button and the HUD bar instead).
3. Defender reinforcement craft (keep the trickling crew reserve).
4. The override file (generator only).
5. Hangar as a second breach.

---

## 10. Phased plan (each phase playable on its own)

**Phase 1: abstract boarding.** Command, craft as real units, docking gate on shield arcs, lock, an interior collapsed to room counts (the same rooms, from map gen step 2 only: anchors without a grid), room-by-room effects on the ship, all four outcomes, capture respawn with damage, galactic hand-over, HUD bar, active list, simple AI, hash, saves.
*Tests:* headless unit tests (gates, lock, room effects, capture keeps condition, scuttle, destruction kills boarders); a 2-human lockstep desync test (copy of the existing space desync harness) with a boarding in it; a replay round trip; save mid-boarding then restore.

**Phase 2: generated interior, view only.** The full grid generator, interior sim with automatic squads (no orders yet), page scene with walls, rooms, real infantry models and animations, zoom in and out, minimap.
*Tests:* generator determinism (the same grid hash twice and across a fresh worker) for every capital in base, FoC and installed mods; a gallery page (`boarding-dev.html?type=`) rendering the grid for any ship, like `shieldhud-dev.html`; viewer vs non-viewer hash equality in a 2-peer run.

**Phase 3: commands.** Squad selection, room and cell orders, hold, retreat, scuttle and reinforce-crew from the UI; orders as lockstep inputs; the interior AI for unordered squads.
*Tests:* replay with orders reproduces the outcome; desync harness with random orders.

**Phase 4: soldier control and polish.** Possess and release, a reduced third/first-person controller with `shooter.js` settings, page-side prediction; `SpaceGoals` goal for the AI; override file; balance pass; performance capture (4 boardings, 300 ships).
*Tests:* input determinism, a performance benchmark in the existing benchmark mode.

---

## 11. What I need from you to test

- **Data:** none beyond what's here. The Steam install (base game and Forces of Corruption) is already wired into the headless tests, and the workshop mods on this machine load the same way. Tell me **which mods** you want covered first (Awakening of the Clone Wars, as before?), since odd mod hulls are the main risk for the map generator.
- **Phase 1:** a playtest of a skirmish boarding and one galactic conquest capture on your machine.
- **Phase 2:** look at the generated interiors for a few ships you know well (ISD, Mon Calamari cruiser, a mod flagship) and say whether the room layout reads right.
- **Multiplayer (Phases 1 and 3):** a two-browser LAN session to confirm no desync with real network timing. The headless harness covers lockstep, but not real latency.
- **Phase 4:** a feel check of possessed-soldier control at your connection's latency.
