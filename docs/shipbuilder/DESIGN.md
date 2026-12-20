# Ship Builder — Galactic Conquest

Status (2026-12-04): **playable in single-player galactic conquest.** An "Admiral Directives" button at the top centre of the screen
opens the designer. Saved designs show up in the construction tab, build, fight, and survive save/load.
Computer players adapt their designs to what they fight (see "Computer players' designs"). Multiplayer designs are not done yet (see "Not done yet").

## How it plays

1. In galactic conquest, click **Admiral Directives** (top centre of the screen). The galaxy pauses while it's open.
2. Pick a hull on the left. Only hulls your faction can build at your current tech level are listed.
3. Fit weapons:
   - **Swap a stock slot:** drag a weapon from the palette onto a slot marker, or use the slot list on the right.
   - **Place a new mount:** drag a weapon onto any point on the hull. Click-to-arm works too: click a weapon, then
     click the hull, and Shift-click to keep placing. Select the mount to set its **facing** (bearing, 0° = bow) and
     **fire arc** (30–360°).
   - Right-click a marker to remove a slot's weapon or delete a placed mount.
   - **Hangar** (carriers only: the ISD, Victory and Acclamator in the base game): pick the squadron types, how many fly
     at once (Active) and how many replacements wait (Reserve).
4. Watch the tonnage bar, cost, build time and firepower (each compared to stock). Name the design and **Save design**.
5. It now appears in the construction tab at every planet that can build its hull, at the design's price, with that
   planet's discounts.
6. Saved designs never change (so ships already built stay as they are). Opening one makes an editable copy ("Mk II").
   A design with no ships built or queued can be deleted. One still in use can be **retired**: it leaves the build
   list, and its ships keep working.

Dev page for working on the UI without starting a campaign: `npm start`, then
`http://localhost:8377/shipbuilder-dev.html?faction=Empire` (or `Rebel`, `Underworld`).

## Core idea: a design is a variant made while the game runs

`public/js/game/shipdesign.js`. A design is
`{ id, owner, hull, name, slots: { [slotIndex]: hardpoint | null }, mounts: [{ p, yaw, pitch, arc, component }], retired? }`.
It becomes an `ObjType` named `CUSTOM_<HULL>_<id>` whose `parent` is the hull (EaW's own `Variant_Of_Existing_Type`
mechanism), so it inherits everything it doesn't override:

| Property | Value |
|---|---|
| `HardPoints` | stock names for unchanged/locked slots, generated `…_HPnn` for swapped slots, `…_MTnn` for placed mounts |
| `Build_Cost_Credits`, `Build_Time_Seconds` | tonnage model |
| `Text_ID` | `TEXT_CUSTOM_…` → the player's design name |
| `Affiliation` | only the designer's faction |
| `Ship_Design_Id` | marks it as a design |
| `Ship_Design_Mounts` | JSON: the bone name, model-space position, yaw and pitch of each placed mount |
| `Build_Tab_Space_Units` | `No` when retired |

**Swapped slot:** a hardpoint variant of the chosen weapon that keeps the slot's geometry (turret model, attachment,
collision and fire bones, damage decal and particle bones, turret and barrel bones, fire cone). The weapon brings
everything else.

**Placed mount:** a hardpoint variant of the chosen weapon with all geometry cleared. Its attachment and both fire
bones are a new bone `CUSTOM_…_MOUNTnn`, and its fire cone is the chosen arc. When the unit's model is built
(`sim.js` `takeModelShape`), `addMountBones` (`model.js`) adds these as plain nodes to **that model instance only**.
The shared model data is untouched, so cached rest poses and prebuilt instances stay valid. The engine already fires
along a bone's X axis, so yaw is all a mount needs. A mount has no turret model (muzzle flash only).

Model axes (EaW `.alo`): bow −Y, port +X, up +Z. The UI shows facing as a bearing: 0° bow, 90° starboard.

## Engine hooks (kept small so upstream merges stay easy)

| File | Change |
|---|---|
| `gamedata.js` | `registerRuntimeTypes` / `unregisterRuntimeTypes` (also clear the sealed name cache, which remembers misses), `db.typesVersion`, `designHull(type)` |
| `model.js` | `addMountBones(inst, mounts)` |
| `sim.js` | 2 lines: add mount bones after the model is built |
| `galacticproduction.js` | the build-list cache follows `db.typesVersion`. A design counts as its hull for locks and for named discounts (`Applicable_Unit_Types`) |
| `combatmods.js`, `abilities.js` | a design counts as its hull for buffs and ability targets that name types (hero auras and the like) |
| `galaxy.js` | player `designs` are saved and re-registered on load **before** planets and fleets resolve types. A new campaign clears them |
| `spacemirror.js`, `spacebattleworker.js` | the battle thread loads its own copy of the game data, so active designs are sent with the start message and registered there |
| `galactic.js` | 2 lines: attach the designer button to the galactic HUD |

## Which hulls are designable

Space-buildable non-squadron, non-hero, with at least one swappable weapon. Not `Cinematic_Object_Only`,
`Tech_Level` ≤ 5, not locked with no way to unlock. That removes the story and tutorial copies (`CIN_`, `Fin_`,
`Intro2_`, `MOV_`, `_E3`) and the **heroes** (`Is_Named_Hero`, and the generic heroes Awakening of the Rebellion builds from
its Heroes tab: `Is_Generic_Hero` or `Build_Tab_Heroes`). In-game, the list is also limited to the player's tech level and
lock state (`designableHulls(player)`).

### Build-limited hulls

A hull with `Build_Limit_Current_Per_Player` or `Build_Limit_Lifetime_Per_Player` (the Executor, the Dark Times / AOTR
faction flagships, the Corellian and CorSec ranges) is designable. **The limit stays the hull's.** A design counts as its
hull everywhere the game counts (`galacticproduction.js`): `limitCount` looks up the hull, so a stock ship, a queued
design and a standing design all draw on one cap, whichever variant is asked for; the lifetime counter (`builtCounts`)
is kept under the hull's name; a hull that needs `Build_Requires_Initial_Placement` (a special-case planet) is built
where the hull was placed. `Required_Planets`, tech, locks and the shipyard requirements are inherited from the hull
as before. A limit of 0 (never buildable) is not designable. A refit makes no new ship, so it ignores the limits: a
ship at its cap can still change variant (`availableUnits(..., ignoreLimits)`).
Tested in `tools/test-shipdesign-limits.mjs`.

## Slots and mounts

- Swappable: laser/turbolaser, ion cannon, missile, torpedo, mass driver. Fixed: engines, shields, tractor beams,
  fighter bays, gravity wells, special weapons.
- Slot size = hull class (Corvette/other S, Frigate M, Capital L, Super XL). A weapon's size = the smallest hull it
  comes from, and it fits slots and hulls of that size or bigger.
- Only weapons from the designer's own faction's ships are offered (the catalog merges guns that behave the same).
- Phase 1 finding: base-game hulls have almost no spare mount bones (`tools/shipbuilder-slots.mjs`). That's why
  player-placed mounts exist.

### Removed slots

A removed slot (`slots[i] = null`) does **not** drop its hardpoint. Without its turret model the hull shows the bare
socket, which is how the game shows a destroyed hardpoint, and players read it as battle damage. Instead the slot
gets an inert placeholder: a variant of the stock hardpoint with `Type = HARD_POINT_DUMMY_ART`, no projectile, sound
or tooltip, `Is_Targetable = No`, `Is_Destroyable = No`. It keeps the turret model, bones and decal. Its tonnage is
freed like before. A true "plated over" look would need new art (the models have no cover mesh).

## Hangar (fighter complement)

- A hull has a hangar if it lists `Starting_Spawned_Units_Tech_N`. Its stock complement (lowest tier that has one)
  sets the limits: **launch** = total active squadrons (ISD 3), **capacity** = active + reserve (ISD 15).
- A design may set `hangar: [{ type, start, reserve }]` (omitted = stock). Each type appears once, needs at least 1
  active, and the totals stay within launch and capacity.
- A hull's own loadout is always valid (`mayCarry`): its stock squadrons may stay or be put back whatever their
  `Affiliation` (Dark Times lists many as Neutral or another faction's), a squadron listed twice counts as one entry,
  and a hull that already flies fighters needs no bay added, fighter-bay hardpoint or not.
- Offered squadrons: the faction's, at or below the player's tech level, that the player can build **or** that a stock
  ship or station of the faction carries. The Empire's TIE Fighter and Bomber can't be built at a shipyard in Forces of
  Corruption, only flown from carriers. A squadron whose `Tech_Level` is above 5 (Thrawn's Revenge sets 99 on nearly every
  fighter) has no tech gate of its own: it is offered when a stock carrier of the faction flies it at the player's tech
  tier (the highest spawn tier at or below it that lists anything, as `spawnList` picks). Hull stock hangars read the same
  way, so a Thrawn's Revenge Nebulon has its real 2 bays / 4 berths.
- Unpriced squadrons: a mod's carrier-only fighters (the CIS droids on the Providence in the AOTR CIS mod) list no
  `Build_Cost_Credits`. They still count as squadrons (a price test used to file them as "garrison ships" and the hull
  showed no hangar), they are offered when the faction's own carriers fly them even though their `Affiliation` is Neutral,
  and they are priced at the median priced squadron so adding one is not free. A named hero's own wing is not counted as
  the faction's.
- Sizes: Thrawn's Revenge makes each fighter `_Half` (6 craft), standard (12) and `_Double` (24), all with the same listed
  `Build_Cost_Credits` and each taking **one berth**. `squadronCost` scales the cost by craft against the standard
  squadron of the family (Half ×0.5, Double ×2), and the squadron picker shows the craft count. Berth tonnage is not
  scaled: a Double fills a berth with four times a Half's fighters for the same 4 t.
- Price: ± 25% (`HANGAR_COST_SHARE`) of each squadron's cost (`squadronCost`) × count, relative to the stock complement. A
  stock hangar keeps the stock price.
- Built type: tier 0 gets the design's rows, and tiers 1–5 are blanked, so the stock complement never comes back with
  tech. The sim (`spawnList`), model preloading and auto-resolve/galactic strength (`startingSpawns`) all read these
  fields, so nothing else needed changing.
- A design needs at least one weapon **or** squadron: a gunless carrier is allowed.

### Hangar ↔ guns

- **Hangar size** is part of the design: `hangarSize: { launch, capacity }`. Bays = squadrons in space at once,
  berths = squadrons carried. It weighs **10 t per bay + 4 t per berth**. Omitted = the stock hangar (or none).
- The hull's budget includes its stock hangar (capacity = stock weapons × 1.10 + stock hangar tonnage). The ISD's
  3 bays / 15 berths are 90 t, so **No hangar** frees 90 t for guns (about two more turbolaser batteries) and lowers the
  price.
- Any hull can **add** a hangar, up to a cap by class: S 1/3, M 2/8, L 4/20, XL 8/40 (or its stock hangar if bigger).
  It must also have somewhere to launch from. Squadrons only leave from a live `HARD_POINT_FIGHTER_BAY` (`sim.js`),
  so a hull without a stock bay needs a **Hangar bay** placed on it, like a placed mount (purple marker). The
  placed bay copies a fighter-bay hardpoint (`bayTemplate`: own carrier first, then any carrier, stations last). It
  can be shot off, and then no more fighters launch. A first hangar starts at 1 bay / 3 berths (`starterHangar`).
- A shrunken stock hangar drops the stock complement rather than overfilling.
- Tested: Mon Calamari + placed bay + Y-Wings launches in battle and stops when the bay dies. The ISD without a hangar
  is cheaper and fits two more batteries.

### Only hulls the faction could ever build

`Affiliation` is not enough. Thrawn's Revenge shares many Imperial hulls between factions through `Affiliation`, and
that is fine (any of their shipyards builds a Victory I). But some hulls list a faction while requiring shipyards
(`Required_Special_Structures`) that none of that faction can own: the Empire of the Hand's Imperial I Star Destroyer,
Victory I, Venator and Strike Cruiser (7 hulls); Pentastar's Munificent (needs the Corporate Sector's ship market);
Hutt Cartels' Namana Cruiser and Keldabe. The designer used to offer them.

`buildableByFaction(type, faction)` in `galacticproduction.js` says whether every group of required structures names
one the faction may own (a name the data does not define, or a structure that names no faction, counts as met, like
the build list). The panel gives it to `setHullGate` when it opens, and `designableHulls` applies it to ships. The weapon
palette, abilities and design codes all read `designableHulls`, so they follow. It needs no game state: it does not
hide hulls for lack of a shipyard level or planet the player has not got yet, only hulls the faction can never build.
The panel builds its gate with `yardGate(faction, hulls)`, which applies `buildableByFaction` only to a faction that can
build at least one of its yard-requiring hulls. A faction that can build none (the Warlords in the AOTR CIS mod: Imperial
hulls that need an Empire-only yard) evidently gets them by capture or script, which the data does not show, so it is not
gated and keeps them all.

Stations are not gated. In the base game it removes nothing. Tested in `tools/test-shipdesign-hull-gate.mjs` (set
`SWR_TEST_MOD` to the Thrawn's Revenge folder for the mod check).

Not covered: `Required_Planets` (18 TR hulls per faction name planet types) and shipyard level. A hull that needs a
planet type the faction never holds is still offered.

### Only researched hulls

The designer lists a hull only if the player could build it now: not locked, initially-locked ones unlocked, and **not
in `disabledTypes`**, which is how mods such as Awakening of the Clone Wars grey out unresearched ships. Every list
check (build bar greying, production locks, AI) treats a design as its hull (`typeListed`, `designHull` in
`gamedata.js`). The dev page (`shipbuilder-dev.html?faction=…&tech=…`) plays a player who has researched everything
up to `tech`.

## Balancing (tonnage budget) — first pass

- Weapon tonnage = DPS × range factor (0.75–1.25) + health ÷ 50, minimum 1.
- Hull capacity = stock tonnage × 1.10.
- Placed mount = weapon tonnage × arc factor (0.75 + 0.5 × arc/360: 90° ×0.875, 180° ×1.0, 360° ×1.25) + overhead
  of 3% of capacity (minimum 4 t). At most 12 mounts.
- Cost = 50% bare hull + the rest per tonne at the stock rate. A stock loadout costs exactly the stock price. Build
  time scales with cost.
- Effect: a stock ISD has 25 t spare (enough for one small mount). Bigger additions mean giving something up.
- To tune: missiles and torpedoes come out very light (their damage may sit in fields the DPS formula doesn't read).
  Headroom per hull class.

## Systems: shields, armor, engines

`systems: { shields, armor, engines }`, levels −2…+3. Each level is ±15% for shields (`Shield_Points`,
`Shield_Refresh_Rate`) and armor (`Tactical_Health` **and every hardpoint's `Health`**, because a hardpoint-driven hull
like the ISD lives and dies by its hardpoints), and ±10% for engines (`Max_Speed`, `Max_Rate_Of_Turn`, `Max_Thrust`).
A level weighs 6% of the hull's stock weapon tonnage, and stripping one frees the same. A system the hull lacks
(engines on a station, shields on a shieldless hull) can't be changed. Armor on reused stock hardpoints goes through
`…_ARnn` variants.

**Combat rating.** Auto-resolve and the AI rate units by `AI_Combat_Power`, which a design would otherwise copy from
its hull. A design sets it to stock × strength, where strength = ½ × (firepower ÷ stock) + ½ × (durability ÷ stock)
and durability = (hull + hardpoint health) × armor + shields × shield level. The editor shows it as "Combat rating".

## Ability modules

`abilities: ["DONOR_TYPE:KIND", …]` (omitted = the hull's own). The catalog is every activated ability on the
faction's researched ships: Boost engines, Boost shields, Power to weapons (each ship's version, with its own
multipliers), Missile shield, Point defense, Full salvo, Cluster bomb, Leech shields, Stealth, Self-destruct, Tractor
beam, Gravity well. **Tractor beam and gravity well need the hull's own hardware** (a tractor or gravity-well
hardpoint). At most 2 (or the hull's stock count if higher), each kind once. An ability added beyond stock weighs 8%
of the stock weapon tonnage, and dropping one frees it. The design's type gets its own `Unit_Abilities_Data` and
`Abilities` blocks: the hull's passive specs (upgrades, auras) plus the chosen `Unit_Ability` nodes and their specs.
The parsed XML nodes are shared, never copied or changed.

## Design codes

`shipcode.js` turns a design into one line of text (`EAWSHIP1.` + compressed JSON) and back. **Copy this design's
code** and **Load pasted code** are in the designer. Loading opens the design in the editor; it is saved only when the
player saves it. A code is refused if it is for another faction, needs a hull or weapon the game does not have (another
mod), or uses anything the player has not researched.

## No added or removed geometry

The designer never changes what a ship physically looks like. A swapped slot keeps the slot's own turret model, a
removed slot keeps it as unarmed art, and a placed mount adds no model (its shots come from the point chosen).

## Component research

The designer's palette (`componentCatalog(faction, player)`), the ability catalog and the hangar's squadrons come
only from **hulls and squadrons the player can build now**. That covers tech level, locks, story unlocks and
`disabledTypes`, which is how mods grey out unresearched units. So component research follows whatever research the
game or mod uses, with no mod-specific code. Validation stays faction-wide, so a saved design stays valid if a mod
later disables something. A dedicated research tree can replace or extend `designableHulls(player)` later.

## Designer research

`shipresearch.js`, the **Research** tab (a node tree). It gates only what the designer adds, so it works with any mod's
own research, which still decides hulls and weapons:

| Branch | Without research | Nodes (credits, days) |
|---|---|---|
| Shields, armor, engines | stock or lower | +1 (1000, 3), +2 (2000, 5), +3 (3500, 8) |
| Weapon mounts | no placed weapons (hangar bays are free) | 2 (1000, 3), 4 (1500, 4), 8 (2500, 6), 12 (3500, 8) |
| Weapons | lasers and mass drivers anywhere; a hull's own weapon in its own slot | one node for each ion cannon, missile and torpedo launcher, by size: S (600, 2), M (900, 3), L (1300, 4), XL (1800, 5) |
| Modules | the hull's own abilities | added abilities (2500, 6), boarding craft (3000, 6) |

The weapon nodes are read from the faction's weapons in the game or mod data, grouped by hardpoint `Type`, one node for
each name the designer shows. A weapon whose ship the player cannot build yet cannot be researched.

Up to 3 projects run at once, paid up front; cancelling refunds the share not worked. A day is one income cycle. A
checkbox switches the requirement off for the campaign. Saved designs keep working; saving a design or loading a design
code checks the research. The AI neither designs nor researches.

## Refits

`shiprefit.js`. At a planet you own, any ship in orbit (not travelling) can be refitted into another variant of its
hull that the planet can build now: the stock ship or one of your designs. The planet's **station** can be refitted
into a station design of its own level, or back to stock. It costs max(0, new − old price) + 10% of the new price,
with planet discounts, and takes 50% of the new build time. It runs as a production job (`q.refit = { nid | station,
from }`) and is saved like any job. On completion `stepProduction` changes the ship's type (found by `nid`) or the
planet's `station`. If the ship has left orbit or died, the job is refunded. Refits are reported in
`completed.refits`, not as production (no "produced" story events), and logged as "X refitted as Y". UI: the
**Refits** tab in the designer lists every candidate with a target dropdown, cost, time and a Refit button.

## Space stations

The galactic starbase levels (`DUMMY_STAR_BASE`, `Base_Level`, `Build_Tab_Space_Station`) are designable like ships
(`isDesignableStation`). A station design is offered in the space build tab **beside the stock station of its level**
when that level is the planet's next upgrade, so the planet upgrades into whichever the player picks. Station slots
are size XL (anything fits), and station-only batteries join the catalog as XL, so they fit stations only. Garrison
**ships** (a star base's Tartans and Acclamators) stay as stock. The garrison's **squadrons** are the hangar, with
bays only, because a station replaces its squadrons forever (reserve −1, shown as ∞). Engines don't apply. Existing
stations can be refitted (above).

## Orbital structures

The special structures a planet builds into its orbit (`DUMMY_ORBITAL_STRUCTURE` in the `Behavior` list, `Build_Tab_Special_Structures`:
a mod's defense satellites, gun platforms, Golans) are designable like stations (`isDesignableStructure`): their swappable
weapons can be changed, placed mounts added, shields and armor tuned; size XL, no engines, no added abilities, no hangar
unless the structure came with one. The designer lists them under **Orbital structures**. A design is a variant of the
structure, so the per-planet limit (`Build_Max_Instances_Per_Planet`), the structure slots, the starbase requirement and
any income or tech effects the structure has carry over (`planetLimited` counts a design as its structure), and a ship
that needs the structure in `Required_Special_Structures` is satisfied by a design of it (`hasStructures`).
A structure that other types **require** is not offered (scripts and requirement lists find it by name). The base game
has no armed orbital structure (its satellites carry no hardpoints), so the designer shows none there; Awakening of the
Rebellion and Dark Times have about twenty. Not done: refitting a standing structure, AI choosing a structure design, and
**ground** structures (the turbolaser towers): they fight in land battles, which the land designer owns.

## Land designer (phase 1: infantry platoons)

`landdesign.js` (data and rules), `landview.js` (the 3D view) and `landdesignpanel.js` (the **Ground units** tab of the
Design Bureau). It replaces the shelved ground designer's approach (swapping weapon fields on a unit) with one that
follows how the game builds a platoon, so it works with mods. AotCW is the primary test mod
(`SWR_TEST_MOD=<workshop 3387971722> node tools/test-landdesign.mjs`).

**What a platoon is, in the data** (identical in the base game and AotCW):
- A platoon (company) lists its soldiers in `Company_Units`; a land battle cuts that list, in order, into squads of
  `Max_Squad_Size` (`land.js`, where a company is spawned). So "how many squads" and "what is in each squad" are the
  list and the squad size.
- AotCW's platoons list one **spawner**; `Company_Spawner.lua` spawns the type named like the spawner with `_SPAWNER` replaced
  by `_DUMMY`, and that type holds the real list. `rosterOf` follows the same rule, and a design registers all three types
  (company, spawner, roster) so the script finds the designed roster. Platoons built of nested team spawners (the 501st) are
  not designable yet.
- A soldier carries its weapons as hardpoints (`Fire_Projectile_Type`, `Fire_Range_Distance`, recharge, pulses,
  `Fire_Category_Restrictions`; `Model_To_Attach` on a bone such as `B_Gun`), or in the base game as `Projectile_Types` on the
  unit. A soldier is infantry or a droid by its categories and never a vehicle, aircraft or hero.

**What a design is:** `{ kind: 'land', id, owner, base, name, squads: [[{ unit, count }]] }`, the soldier in each slot of each
squad. It goes through the shared design registry (`registerDesign`, saves, retire/delete, `designInUse`-style check
`landInUse`) and becomes a variant of the platoon (`designHull` sees through it).
- **Soldiers offered:** those of the platoon and of the faction's other designable platoons that share a model with it (one
  infantry family: rifle, carbine, grenadier, rocketeer, officer ...). Soldiers identical in everything the data shows
  (model, health, armor, shields, speed, weapons, abilities) are one entry: the platoon's own version, else the one the game
  values highest; the card says which platoons field it.
- **Squads:** 1 to 1.5 × the stock platoon's (`SQUAD_CAP`). Each squad has 1 to the platoon's squad size soldiers: a −/+ pair
  beside each squad's count adds or removes one, an empty slot shows as a dashed +, and any slot can be dragged onto another to
  swap them. The battle normally cuts the soldier list into equal squads (only the last short), so a design with a short squad
  anywhere else also lists its sizes (`Squad_Sizes` on the roster, read by `landsquads.js` through a small hook in `land.js`).
  A design shaped like the engine's own cut lists nothing.
- **Squad abilities:** each squad can be given up to `MAX_SQUAD_ABILITIES` (3) abilities from any the faction's soldiers carry now
  (the same platoons the window offers, so the build gate applies). The land battle adds a soldier's abilities to its squad as it
  spawns and most abilities act on the soldiers that carry them, so a design gives a squad an ability by giving **every soldier
  of that squad** a variant type (`..._Qn_k`, a variant of the soldier, which still counts as it for buffs and locks) that
  carries the stock abilities plus the added `Unit_Ability` and the spec it names, copied from a donor soldier (the key is
  `DONOR_TYPE:KIND`). Only abilities that need nothing from the soldier are offered (`portableAbility`): the engine's generic ones
  (take cover, hunt, stealth, stim, mines, sensor ping, thermal detonators, stun and heal bursts, hack, repair, invulnerability)
  and any plain stat buff made of `Mod_Multiplier` lines (AotCW's sprint, rush down, boost engine power). Left out: Force powers, abilities
  tied to a model's animations, a weapon or a vehicle, pairs (remote bombs), and anything that must be bought on the black
  market. Each added ability costs `ABILITY_COST` (8%) of its squad's share of the price. The window (`landsquadabilities.js`,
  kept out of the battle worker's module graph) shows what each squad's soldiers carry, what the design added (✕ removes it) and a
  list to add from.
- **Price, build time, population:** the stock platoon's, scaled by the soldiers' combat power (`AI_Combat_Power`) against
  the stock platoon's; population by soldier count, rounded up, never below stock. A stock design costs exactly the stock price.
- **Weapons as words:** range, damage per second when the shot itself carries damage, otherwise shot kind and cooldown (grenades,
  launchers and missiles work through their effect), and what the weapon cannot hit, all from the data.

**Which platoons:** only those the player's planets can train **now**: `buildableNowGate` takes the union of the planets' ground build
  menus, so the game's own rules apply (the barracks standing on the planet, tech level, and the lock lists a mod's story scripts
  fill as the campaign runs: AotCW locks its Phase 2 platoons behind tech buildings that way). Nothing about a mod is hard-coded.
  With no planet of the faction yet it falls back to "could ever build". A saved design stays valid whatever is researched later.

**The window:** platoons on the left (the ones above), the soldiers in 3D in the
middle (their hardpoint models on their bones, idle animation, the formation a land battle makes; click a soldier to select
its slot; "This squad" or "Whole platoon"), the squads as a strip of slots under the view, and on the right the price, the
soldier cards and fill-squad / fill-every-squad. The camera stays where the player put it when soldiers are swapped, added or
removed; it reframes only for a new platoon, the squad/platoon switch, or a squad added or removed in the platoon view.
`public/landdesign-dev.html` opens the tab on a real campaign's galaxy (`campaign=`), but the mod's story scripts do not run
there, so `lock=Type1,Type2` stands in for their locks; use a real campaign to see the true list.

**Tests:** `tools/test-landdesign.mjs` (any data: every designable platoon's stock design equals the stock platoon, the squad
rules, price, registry, saves, the galaxy build tab, and a made-up modded weapon and soldier) and
`tools/test-landdesign-battle.mjs` (a designed platoon arriving in a headless land battle, through the spawner script on AotCW).

**Not yet (later phases):** vehicles and walkers, hardpoint-level editing (a different weapon on the same soldier), armor and
speed levels, abilities, refits for platoons, the AI using it, multiplayer (like ship designs, single-player only).

## Ground designer (companies) — shelved

Shelved on 2026-12-04. Everything is in `shelved/ground-designer/`; see its README. The land designer above is the new start.

## Persistent ship damage (galactic conquest)

`shipcondition.js`. A ship in a galaxy fleet may carry `cond: { hull, hp: [...] }`: its hull and each hardpoint as a share
of full health (0 = destroyed). Shields aren't kept, since they recharge. Undamaged ships have no `cond`, so their
saves look exactly as before.

- **Battles:** the space battle's unit list carries `cond`. The spawned ship starts with that hull, and its destroyed
  hardpoints go through the game's own `destroyHardpoint` with the explosion and sound muted. `battleResult` hands
  back every fielded ship's condition by galaxy id (`condition`), applied before the dead are dropped. A record whose
  hardpoint count no longer matches the ship (e.g. after a mod update) leaves the hardpoints alone.
- **Auto-resolve:** a damaged ship's strength is scaled by its condition. Survivors take half their side's lost
  strength as hull damage (`AUTO_DAMAGE_SHARE`).
- **Repairs**, once per galactic day (fiscal cycle): 5% at your own planet without a station; 10% at your station at
  level 1, +5% per level (30% at level 5). Nothing while travelling or at a planet you don't own. Destroyed hardpoints
  are rebuilt only at a station. A fully repaired ship loses its record.
- **Refits** rebuild the ship: it comes out undamaged.
- **AI:** once a day, a computer player's fleet averaging below 50% that is sitting at a planet without its own station
  heads for its nearest planet with one (`fallBack`, through the game's `moveFleet`). Its plans may send it out again;
  the rule repeats daily. Not in network games yet.
- **On screen:** a damaged ship's icon in the planet overview has a small health bar under it, filled to its hull
  share and colored green (≥ 75%), yellow (≥ 40%) or red. Undamaged ships show none; a stacked slot shows its worst
  ship. Hovering the bar spells out the hull %, destroyed hardpoints, and where repairs happen.
- **Reinforcements** called in from the reserve arrive with the damage of the galaxy ship they stand for (paired the
  way the battle result pairs them), and their new damage goes back to that ship.
- **Multiplayer galactic conquest:** battles carry damage both ways (the shared result keeps only well-formed
  conditions for ships that fought); repairs run in lockstep on every peer. The AI fall-back is off there.
- **Not yet:** stations aren't tracked (they aren't fleet ships); no color on the galaxy map's fleet markers yet.
- Tested in `tools/test-shipcondition.mjs`, including the real `placeCampaignBattle` / `battleResult` path.

## Directional shields

`shieldarcs.js`. Every shielded ship, from the base game or any mod, has four shield **arcs**: fore, aft, port
and starboard. A hit drains only the arc facing it, picked from the hit point (or the attacker) against the ship's
heading. Once an arc is down, hits from that side reach the hull and hardpoints even while the other arcs hold.

- **Strengths:** fore = the ship's maximum shield (`Shield_Points` with its upgrades and ability bonuses). The
  other arcs are fore × a ratio. The default calculation, by class (`ARC_RATIOS`), as fore / aft / port /
  starboard: capital and super 1 / 0.5 / 0.75 / 0.75, frigate 1 / 0.6 / 0.8 / 0.8, corvette and smaller
  1 / 0.75 / 0.9 / 0.9. **To be tuned.**
- **Per-ship override** for mods or data: `<Shield_Arc_Ratios>1.0, 0.4, 0.7, 0.7</Shield_Arc_Ratios>` (fore, aft,
  port, starboard). The original game ignores the tag.
- **Recharge:** the ship's normal refresh (rate, generators, abilities, energy) applies to each arc × its share, so
  every arc refills in the time a single shield of its size would.
- **Not affected:** fighters and bombers, stations and structures keep one shield.
- **Compatibility:** the unit's `shield` / `maxShield` stay the **total** of the arcs, so the HUD bars, AI, threat
  estimates, saves, ion storms, ion pulses, Leech Shields and mod scripts all work on the total unchanged. When any of
  them changes the total, the arcs follow in proportion (`syncArcs`). Arcs are picked with the same cos/sin the
  simulation already uses, so lockstep multiplayer stays in agreement.
- **Balance note:** a ship's total shield is now fore × (1 + aft + port + starboard), e.g. 3× for a capital ship.
  Fire from one side still meets at most the stock shield.
- **On screen** (`shieldhud.js`): beside the bars of the selected ship and the ship under the cursor, the ship's own
  top-down **silhouette**, flattened once from its model and cached, outlined in four parts (fore/aft/port/starboard),
  each blue → yellow → red and fading as its arc drains, grey when down. It turns with the ship as the camera sees it
  and has a bow tick. A model that can't be read gets a four-part ring instead. The battle thread sends the arcs with
  every step (`arcs` in the step message). Multiplayer clients still see the split follow the total. A save keeps
  the total, not the split. Dev page: `shieldhud-dev.html`.
- Tested in `tools/test-shieldarcs.mjs`: strengths, arc picking on a turned ship, aft-only drain and
  break-through, recharge, sync with outside changes, upgrades, mod override, and a fight (a Mon Calamari cruiser
  astern of an ISD for 20 s: fore 100%, aft 3%, sides 100%).

## Computer players' designs

`aidesign.js`. A computer player keeps a **ledger** of its last 8 battles (tactical and auto-resolved): its ships by hull
with the dead, the enemy's ship types with the fighters their squadrons and hangars bring (`spawnList`), and each side's
strength lost. When its lost share of strength is 10% above the enemy's over at least 2 battles, it is **losing**. Then,
once a day, for the 2 hulls that died most (a hull not changed in the last 6 days):

1. The enemy it met becomes a **threat list**: each enemy type's share of the enemy strength, newer battles weighing more.
2. A **hill-climb** from the stock loadout takes the single slot swap that raises the score most, until none helps. At
   most half the open slots change, only slot swaps (no placed mounts), only weapons the faction's buildable hulls
   carry now (`componentCatalog`), inside the designer's tonnage budget and at most 125% of the stock price.
3. The **score** is, over the threat list, the share of that enemy × the square root of how fast the design would
   destroy one of it, against the time stock firepower with perfect aim would need. The square root keeps one enemy
   type from deciding the design.
4. The new design must beat the one in use by 8% against the current threat, or nothing changes. It is registered, kept
   in `player.designs` (so it saves), named for the role it adds, and the old one is retired (kept working, no longer
   built). At most 3 designs per hull are kept. A line in `player.aiDesign.log` says what changed and why.
5. `queueAIProduction` builds the variant where the AI's plans asked for the stock hull. The AI's plans count a design as
   its hull (`ownedCount`, `queuedCount`, `productionSnapshot`, the task force lines in `aiplans.js`, the galactic
   unit-type mask), so they neither build more of it than they meant to nor leave it out of their fleets.

**No weapon is known by name.** A weapon is measured from the same data the combat sim reads, so a mod's weapons are
understood when loaded:

| What | From |
|---|---|
| Can it fire at this target? | `Fire_Category_Restrictions` (the sim refuses those targets: a proton torpedo is blocked from fighters, bombers, transports) |
| How many shots land? | `Fire_Inaccuracy_Distance` for the target's category (the first the target has, as the sim picks it), and whether the projectile category scatters at all (`aimsOff`: missiles do not); a target's size class gives its hit radius |
| What does a hit do? | the game's own `Damage_To_Armor_Mod` table (in `GameConstants.xml`, which mods change): the weapon's damage type against the target's `Armor_Type` for the hull and `Shield_Armor_Type` for the shields; `Projectile_Does_Shield_Damage` and `Projectile_Does_Hitpoint_Damage` (a weapon with no shield damage goes through shields; one with no hull damage, an ion cannon, only wears them down) |
| How much? | `componentDps`: damage × pulses ÷ recharge |
| Target's toughness | `Shield_Points`; hull from the hardpoints that keep the ship alive, or `Tactical_Health` |

`weaponRole(hardpoint)` reads the role **back** from those numbers: how a weapon's damage splits over small craft,
mid-size ships and capitals, against every ship in the loaded data, compared with the average swappable weapon of that
data. It is `anti-fighter`, `anti-frigate` or `anti-capital` where it beats the average by 12 points, `shield-breaker`
when it does no hull damage, else `general`. In the base game: the Tartan laser, the Interdictor laser and the
concussion missile read anti-fighter; turbolasers anti-frigate; proton torpedoes anti-capital; ion cannons shield-breakers.
The only constants are the hit radii of the engine's own size classes (`HIT_RADIUS`) and the tuning numbers at the top.

The test (`tools/test-aidesign.mjs`) makes up a flak gun, a lance, a damage type and an armor type nothing has heard
of and checks that their roles, and the search's choice, follow the data, and that changing the damage table changes the
role. Switch it off for a campaign with `galaxy.aiDesignOff = true` (saved). Not in network games.

## Tests

- `tools/test-shipdesign.mjs`: slots, stock price/time, swapped-slot geometry, validation, register/unregister.
- `tools/test-shipdesign-battle.mjs`: headless space battle. Swapped guns fire from the old mounts. A placed mount
  sits exactly where it was placed and fires. Budget and faction rules hold.
- `tools/test-shipdesign-galaxy.mjs`: a real campaign. The design is in Kuat's build list and queues with the same
  planet discount as the stock ISD. Save/load keeps the design and the queued ship. A new campaign forgets it.
- Checked by hand in Edge, in a real Rebel campaign: the button opens the designer, the galaxy pauses, a saved design
  appears in the build bar at Naboo, Kamino and Mon Calamari, and the galaxy resumes on close.
- Full suite: 216 pass. 2 fail on the untouched upstream code too (`test-planet-portraits`, `test-tactical-movies`:
  they need a browser).

## Not done yet

0. Hangar: per-tech-level complements. Balance check on the 10 t / 4 t hangar weights.

1. **Multiplayer:** the button is disabled in network games. Designs need to go out as a lockstep command so every
   client registers the same type, and the order of `db.types` iteration should be checked for lockstep safety.
2. **AI designs:** v1 is in (see "Computer players' designs"). Still to do: refitting its existing ships, armor and shield levels, hangars, stations, and lockstep so it can run in network games.
3. **Battle in the worker, end to end:** the hook is in place and the sim is tested headless, but a galactic battle
   with a design hasn't been played through in the browser yet.
5. **Moving a mount:** for now it's remove and re-place.
7. Station garrison **ships** editable (needs a rule for what a ship slot weighs). AI picking station designs.
6. Tuning (above). Encyclopedia text for designs.
8. Orbital structures: refit a standing one, battle-test one with a real mod's model, ground structures (turbolaser towers).

## Fleet rosters

A fourth tab lists everything the player has in space: ship, individual name, design (or Stock), planet or destination, and
condition. Squadrons, stations and orbital structures are included; troop transports are not (`shiproster.js`).

## Telling units apart

A variant's icon carries a diamond in the top left corner, colored by design (six colors in turn). Hovering a unit at a
planet adds live lines to its description: name, combat strength (less when damaged) and damage.

## Choosing a ship

In a campaign space battle the reinforcement menu keeps one entry per type. Right-click it to list those ships with name,
strength and damage, and pick one to place; a plain click brings the strongest. Ships without a listed name are numbered
by hull, and Fleet rosters can rename any of your ships. Single player only.

## Experience

Individual ships only. 50 XP for coming out of a battle alive, 30 per population point of each enemy ship destroyed (150
for a station), shared by the damage each ship and its fighters did to it; auto-resolve gives the survival points only. Veteran at 100, Elite at 300, Legendary at 700, each rank
+5% fire rate and shield recharge. XP stays through refits and is lost with the ship. The AI earns it too. Rank shows as
stars on planet and reinforcement icons, and in hover text, Fleet rosters and the ship list.

## Ship descriptions

Space ships and stations show their numbers in place of the game's description, in both the galaxy and battle popups:
hull, shield, weapons with counts, and fighters as launched/reserve at the player's tech level. Fighter squadrons and
ground units keep their own text.

## Fleet reinforcements

`inbound.js`. In single-player galactic conquest, a fleet of either side that is already travelling to a planet joins a
space battle there if it is at most 30 seconds of galaxy travel away. Each of those seconds is 10 seconds of battle, so
the last jump in 5 minutes after the start. The three numbers are at the top of the file.

- Ships jump in behind where their side started. Over the population cap they wait in the reinforcement pool.
- A countdown is shown for your own fleets only (`inboundhud.js`).
- Fleets that are further away, or that the battle ends before, stay in transit and arrive on the galaxy map as usual.
  That includes a side that has lost every ship on the field: its late fleet does not keep the battle going.
- Auto-resolve has no clock: only fleets at most 5 seconds away take part.
- The original rule (the first fleet to arrive pulls every other one in at once) is now kept only in network games.
- Not covered: land battles, story-linked missions, superweapons.
- Tested headless in `tools/test-inbound.mjs`.

## Deployment (defensive space battles)

Instead of one heap at the defending marker, the human defender places the fleet. Single player only for now; the layout
is plain data so a network game can send it later.

**The screen** (`shipdeploypanel.js`). In single-player galactic conquest, when you defend a planet and fight the battle
(not auto-resolve), the galaxy pauses just before the battle starts and a top-down plan opens: the enemy arrives from the
top, a dashed ring is the zone you may use, and each ship is drawn as its own top-down silhouette at its real size (the
same flattening of the model as the shield display; a squadron shows its fighters in their formation, drawn at least
11 px each so a flight stays readable; a ship whose model cannot be read is a box), with a mark ahead of the bow. Formation buttons:
**Standard** (what the battle always did), **Battle line**, **Wedge**, **Forward screen**, **All-round** (ringed, facing
outward) and **Hold back**. Or place by hand: drag a ship, drag empty space to select several (shift-click adds), **Q** and
**E** turn 15°, arrow keys nudge, the wheel zooms, and *Face the enemy* / *Face outward* set headings. A ship dropped or
turned onto a neighbour pushes it aside (exact box overlap, headings included). **Deploy and fight** starts the battle;
**Skip** or **Esc** starts it with the standard arrangement; a stalled load (20 s) or any error does the same. `?nodeploy`
in the page address turns the screen off.

**Who fights.** The right-hand column lists the whole fleet in two groups, *In the fight* and *In reserve*, each ship with
a **−** (hold it back) or **+** (send it in), its population cost, and its hull % if damaged. A meter shows population used
against the faction's cap (`Space_Tactical_Unit_Cap`: 20 for the Empire and 25 for the Rebels in the base game, 300 in
Thrawn's Revenge); **+** is disabled for a ship that would not fit, and the last ship cannot be held back. **Auto** goes back
to who the battle would send on its own. Ships that cost no population always fight, and a company carried aboard the
flagship is not part of the choice, and neither is anything when a pathfinder is set (the game then starts that ship alone,
so the screen does not open). Choosing a different fleet re-lays a named formation for the ships now in the fight; a
hand-made layout keeps its ships where they are and puts a joining ship at its standard place, pushing the others aside.
Reserve ships come as reinforcements, as they do for ships over the cap.

**The data** (`shipdeploy.js`, no game or page imports, so the battle thread loads it). A layout is
`{ v: 1, preset, spots: { [gid]: { f, l, h } }, fight?: [gid, …] }` in the fleet's own frame: `f` units ahead of the defending marker toward
where the enemy arrives, `l` to its left, `h` degrees of heading off facing the enemy (+ turns to port). It is saved as
`defender.deploy` in the battle setup (`setup.campaign`), so it goes through the page change like the rest of the setup.
`cleanDeploy` is the check anything must pass before use: known ships only, finite places, inside the zone, headings
wrapped. The zone is 42% of the distance from the defending marker to the nearest attacker entry (more if this fleet's
standard arrangement needs it, never past 60%), so it cannot reach the attacker. On the base game maps that distance runs
from 2,645 to 8,401 units; ships are 40 to 550 across.

**In the battle.** `placeCampaignBattle`'s `side()` does two things with `s.deploy`. First `chosenField(splitForCap(...), cap, s.deploy, …)`
decides who starts: with `deploy.fight` the field is those ships, as many as the cap holds, in the battle's own order, and
the rest wait as reinforcements (free ships and flagship riders stay where the battle put them; a set pathfinder, an empty
or unknown choice all give the battle's own split back). Then `deployed(arrange(...), s.deploy, ...)`: a ship with a place
in the layout stands there with its chosen heading, every other ship keeps its standard place, and with no layout the list
comes back unchanged. Both sides honour `deploy`; the screen offers it to the defender only. The screen asks the same
`chosenField` (through `startingFleet`) what the battle will do, so what it shows is what the battle does.

**Files.** `shipdeploy.js` (presets, `cleanDeploy`, `deployed`, `separate`, `zoneLimit`), `shipdeployunits.js` (which ships
are placed and their sizes, the standard arrangement as spots), `shipdeploysilhouette.js` (each ship's silhouette, built once
per model around the model's real pivot), `shipdeploypanel.js` (the screen and `offerDeployment`),
`public/shipdeploy-dev.html` (the screen on its own: `npm start`, then `/shipdeploy-dev.html?faction=Rebel&map=…`).

**Hooks in upstream files:** `campaignbattle.js` (import, `chosenField` around `splitForCap`, and the loop in `side()`), `galactic.js` (import, and
`advanceBattle`: `offerDeployment` before `stageStart`).

**Tests.** `tools/test-shipdeploy.mjs`: the presets (every ship placed, inside the zone, no overlaps), the layout check
(unknown ships, non-finite numbers, huge numbers, `__proto__`), `separate` (including a ship turned into a neighbour),
`deployed`, `chosenField` (the cap, free ships, riders, a pathfinder, bad input), and a real `placeCampaignBattle` on a
campaign map: chosen ships land where the layout says with the chosen heading, the others do not move, bad layouts never
give a bad position, each preset lands where the screen showed it, and with more ships than the cap the chosen ones start,
the rest wait, the cap holds, and the screen's starting fleet is the battle's.

**Multiplayer, later.** The layout is already data: the defending player would send it to the host as a lockstep command
before the battle, the host runs `cleanDeploy` on it, and every peer places ships from the same checked layout. Both
players deploying at once needs a time limit on the screen so one cannot stall the other.

**Not done yet.** The computer defender always uses the standard arrangement and the battle's own split (it could pick a preset
and a fleet by makeup).
No attacker approach formation. Station and orbital structures are not placed by the player. The plan does not show the
station, asteroid fields or other obstacles, so a ship may be put inside one (the map's own marker for the defenders is
clear of them; ships placed away from it may not be).
## Territory borders (proof of concept)

Faction borders on the galaxy map and the radar, drawn as lines only, each faction in its own colour (no shared ally
colours). `galacticterritory.js`. Every planet whose owner the player knows projects influence that fades with distance
(a planet with a bigger station reaches a little farther, up to 15%); each map cell belongs to whichever faction has the most
influence there, and a cell too far from every planet belongs to nobody. Each faction's ground is then traced as closed
outlines (marching squares) over its *margin*: its own influence minus the strongest rival's (or the open-space floor), which
is zero exactly on its border. Each point is placed by interpolation where the margin crosses zero, so a border can fall
anywhere between two cells instead of stepping from cell to cell (an earlier version traced a plain owner-per-cell mask and
shared borders came out as staircases). Two factions' margins mirror each other, so both trace the same line. Two rounds of
corner cutting round off what is left and the curve is drawn as a thin sharp
line plus nine faint, widening strokes that make a soft glow. Every stroke is clipped to the faction's own ground, so only
the inside half shows: a crisp line with a glow fading into the territory, and along a shared border each faction keeps its
own line and the two never overlap. Holes (ground around another faction) and separate islands are separate loops, filled
with the even-odd rule. Reach is 2.1 times the typical gap between neighbouring planets, so it scales with the map. The whole
calculation took 14 to 31 ms for the 160 planets of a Thrawn's Revenge galaxy (on the 400-cell grid of the first version; the
map now uses 420 cells across and the radar 130, and the outlines are drawn once), and only runs when a planet's owner (or
station level, or what the player knows) changes, checked four times a second.

It shows only what the player knows, as the lanes do: undiscovered planets add nothing, and a planet whose owner is not
currently known shows the remembered owner (`connectionOwner`). Colours come from `factionColor`, so the relative and
simplified colour settings apply. On the map the lines are a 2048 px texture on a flat plane just under the lowest planet,
below the lanes and planets, so it tilts and zooms with the camera. On the radar they are a canvas under the planet blips, in
the radar's own pixels. `?noterritory` in the page address turns both off. Any error switches the borders off for that view
and logs a warning; it cannot stop the galaxy or the radar.

Tested in `tools/test-galacticterritory.mjs` (owners, open space, borders, a capture moving a border, stations reaching
farther, a diagonal shared border lying on the line where the influences are equal to a twentieth of a cell, and that every line is drawn in its own faction's colour on the right row) and by starting a real galactic conquest
in headless Edge. **Not done yet:** no growth animation when a planet changes hands, no on/off button, no hover information,
no faction labels, and the line width, glow depth and strength (`MAP_STYLE`, `RADAR_STYLE`, `GLOW`) are a first guess. Where a faction holds
scattered planets the borders come out as separate islands.
