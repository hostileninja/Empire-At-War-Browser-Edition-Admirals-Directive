# Keeping the ship builder on top of upstream updates

The ship builder lives on the **`shipbuilder` branch**. Glenn332's repository is the remote **`upstream`**
(https://github.com/Glenn332/Empire-At-War-Browser-Edition). Updates from there are merged in; our work is never
mixed into upstream's own files beyond the small hooks listed below.

## Updating (the usual case)

```
node tools/shipbuilder-sync.mjs
```

It fetches upstream, shows what is new, merges `upstream/main` into `shipbuilder`, and on a clean merge runs the
ship builder tests and the module-graph check. If a merge stops on a conflict, it lists the files and points here.

By hand, it is the same as:

```
git checkout shipbuilder
git fetch upstream
git merge upstream/main
node tools/test-shipdesign.mjs && node tools/test-shipdesign-battle.mjs && node tools/test-shipdesign-galaxy.mjs && node tools/test-module-graph.mjs
```

`README.md` and the description in `package.json` are the mod's own. If a merge conflicts there, keep ours.
`.github/workflows/pages.yml` publishes the mod's site from `shipbuilder`; keep those changes too.

## Why conflicts are rare

Almost everything is in **new files** that upstream never touches:

| New file | What |
|---|---|
| `public/js/game/shipdesign.js` | Designs → game types: slots, mounts, hangars, systems, abilities, stations, registry |
| `public/js/game/shiprefit.js` | Refits |
| `public/js/game/aidesign.js` | Computer players adapt their designs to what they fight: weapon roles measured from the game data, the battle ledger, the search (hooks: `galacticproduction.js`, `galactic.js`, `galacticbattles.js`, `galaxy.js`, `aiplans.js`, `galacticai.js`) |
| `public/js/game/landsquads.js` | Squads of different sizes: reads a roster's `Squad_Sizes` and seats soldiers by them (hook: `land.js`; no imports, the battle loads it) |
| `public/js/game/landsquadabilities.js` | The land designer window's list of abilities a squad can be given, described by the engine's own ability reader (no hook) |
| `public/js/game/landdesign.js` | Land designer: platoons, squads and soldiers read from the game data, price, the types a design registers (hooks: `shipdesign.js`, ours) |
| `public/js/game/landview.js`, `public/js/game/landdesignpanel.js`, `public/landdesign-dev.html` | The land designer's 3D view, its **Ground units** tab and a dev page (hook: `shipbuilderpanel.js`, ours) |
| `public/js/game/shieldarcs.js` | Directional shields (fore/aft/port/starboard arcs) |
| `public/js/game/shipcondition.js` | Persistent ship damage: condition into/out of battles, auto-resolve, daily repairs, AI fall-back, colors |
| `public/js/game/shieldhud.js` | The shield display: the ship's own silhouette (or a ring) split into the four arcs |
| `public/js/game/shiphooks.js` | The helpers upstream files call (`designHull`, `typeListed`, `addMountBones`), kept out of upstream files |
| `public/js/game/shipbuilderpanel.js` | The designer window (and the HUD button) |
| `public/js/game/shipresearch.js` | Designer research: the tree, its costs and what it gates |
| `public/js/game/shipicons.js` | The mark on a variant's icon (hooks: one line at the end of `icons.js`) |
| `public/js/game/unitstatus.js` | Strength and damage lines on hover (hooks: `galactic.js`, `galacticencyclopedia.js`) |
| `public/js/game/shipstats.js` | Ship descriptions as numbers (hooks: `hud.js`, `galacticencyclopedia.js`) |
| `public/js/game/shipxp.js` | Ship experience and rank (hooks: `sim.js`, `savegame.js`, `campaignbattle.js`, `galaxy.js`) |
| `public/js/game/shipchoice.js` | Choosing which ship arrives (hooks: `hud.js`, `ui.js`, `commands.js`, `spacecampaignworker.js`) |
| `public/js/game/shipnames.js` | Numbering and renaming your ships (hooks: `galactic.js`, `galaxy.js`) |
| `public/js/game/shiproster.js` | Fleet rosters: the list of a player's units in space |
| `public/js/game/shipcode.js` | Design codes |
| `public/js/game/shipdeploy.js` | Deployment layouts: presets, the check, `deployed` (no imports: the battle thread loads it) |
| `public/js/game/shipdeployunits.js` | Which defending ships are placed, their sizes, the standard arrangement as spots |
| `public/js/game/shipdeploysilhouette.js` | Each ship's top-down silhouette for the deployment plan (uses `shieldhud.js`'s `silhouetteTriangles`) |
| `public/js/game/shipdeploypanel.js` | The deployment screen (hooks: `campaignbattle.js`, `galactic.js`) |
| `public/shipdeploy-dev.html` | Deployment screen dev page |
| `public/js/game/galacticterritory.js` | Faction territory borders on the galaxy map and the radar (hooks: `galactic.js`, `galacticradar.js`) |
| `public/shipbuilder-dev.html` | Dev page |
| `tools/test-shipdesign*.mjs`, `tools/shipbuilder-slots.mjs`, `tools/shipbuilder-sync.mjs` | Tests and tools |
| `docs/shipbuilder/` | Docs |
| `shelved/ground-designer/` | The shelved ground designer |

Upstream files carry only **small hooks** (about 120 lines in 10 files). Each hook import is its **own line at the very top of the file** (in `spacebattleworker.js` right after `import './workeroverlay.js'`, which must load first). Never edit an upstream import line, and keep away from the rest of the import list, where upstream adds its own: in a rehearsal merging 100 real upstream commits (75 of them touching hooked files) this layout merged with **no conflicts**; code that needs nothing private lives in our own files instead. Every hook is marked with a comment that
mentions the ship builder, a design, or `Ship_Design_Id`, so `git grep -n -i "ship builder\|design"` in a
conflicted file finds them quickly.

## The hooks (what to re-apply if a conflict drops one)

Designer research adds two more: `galaxy.js` saves and restores `player.research` beside `designs`; `galactic.js`
imports `stepResearch` and calls it after `stepRepairs`.

| Upstream file | Hook | Why |
|---|---|---|
| `public/js/gamedata.js` | `registerRuntimeTypes` / `unregisterRuntimeTypes` **at the end of the file** (they need the private name cache and `crc32`); they also bump `db.typesVersion` | Add and remove types while the game runs |
| `public/js/game/sim.js` | `import { addMountBones } from ./shiphooks.js` and `import { hasArcs, rescaleArcs, absorbArc, regenArcs } from ./shieldarcs.js` (top of file); in `takeModelShape`, after `this.obj.add(this.model.root)`: add the `Ship_Design_Mounts` bones; in `applyBonuses` after `this.maxShield = ...`: `if (hasArcs(this)) rescaleArcs(this, this.maxShield); else` before the old raise/clamp; in `applyDamage`'s shield branch: `took = target.arcs ? absorbArc(target, d, x, y, from || attacker) : ...` and `if (!target.arcs) target.shield -= took`; in the shield recharge: `u.shield = u.arcs ? regenArcs(u, next - u.shield) : next` | Mounts in battle; directional shields |
| `public/js/game/galacticproduction.js` | `import { designHull } from ./shiphooks.js`; `discount()` matches the design's hull name; `prerequisite()` and `aiTypeBlocked()` use `designHull` for lock/disabled lists; `queueAIProduction` builds a computer player's own variant of the hull it chose (`aiDesignFor`); `ownedCount`, `queuedCount` and `productionSnapshot` count a design as its hull; `limitCount`, the lifetime counter (`builtCounts`), `Build_Requires_Initial_Placement`, `planetLimited` and `hasStructures` go through the hull too, and `prerequisite`/`availableUnits` take `ignoreLimits` (refits); `candidatesVersion` reset in `availableUnits` (reads `db.typesVersion || 0`); `refitRecord`; the `q.refit` branch in `stepProduction` after `list.shift()` (a refit also clears `rec.cond`) | Discounts, research locks, build-list refresh, refits |
| `public/js/game/galaxy.js` | `aiDesign` (a computer player's ledger and log) and `aiDesignOff` saved and loaded; import `clearDesigns, registerDesigns`; `clearDesigns()` in `startingGalaxy`; `designs` in the player snapshot; `clearDesigns()` + `registerDesigns(player.designs)` in `applyGalaxy` before planets/fleets; `cond` in each fleet unit's saved flags | Designs and ship damage in saves |
| `public/js/game/galactic.js` | import `attachShipBuilder`; `this.shipBuilder = attachShipBuilder(this, this.ui)` after `new GalacticBar`; the `completed.refits` log lines before `completed.interrupted`; import `conditionField, applyBattleConditions, stepRepairs` from `./shipcondition.js`; in the space battle unit list: `...(type === u.type ? conditionField(u) : {})`; before dropping the dead after a space battle: `applyBattleConditions(g, r)`; after `stepIncome(...)`: `stepRepairs(this.galaxy, this)`; `stepAIDesigns(this.galaxy, this)` after `stepResearch`; `noteTacticalBattle(this, r, shipOwner)` before `applyBattleConditions` | The HUD button; refit log; ship damage and repairs |
| `public/js/game/galactichud.js` | `import { typeListed } from ./shiphooks.js`; `disabled = t => typeListed(player?.disabledTypes, t)` and `disabled(t)` | Designs grey out with their hull (mod research) |
| `public/js/game/spacemirror.js` | import `activeDesigns`; `designs: activeDesigns()` in the worker `run` message; `import { applyArcRows } from ./shieldarcs.js` and `applyArcRows(this.byW, m.arcs)` right after `const U = m.units, ...` in the step handler | The battle thread knows the designs |
| `public/js/game/spacebattlehooks.js` | `import { arcRows } from ./shieldarcs.js` (top); `arcs: arcRows(w)` in the `step` message of `stepRecord` | The page gets the four arc values |
| `public/js/game/ui.js` | `import { drawShieldArcs } from ./shieldhud.js` (top); after the shield bar in `drawOverlay`: `if (showsBars && s.arcs) drawShieldArcs(this, g, s, x, y)` | The shield display for the selected / hovered ship |
| `public/js/game/spacebattleworker.js` | import `registerDesigns`; `registerDesigns(m.designs)` after `loadGameData` in `setUp` | Same |
| `public/js/game/combatmods.js` | `bonusTypeFits`: also match the design's hull name | Hero auras / buffs that name ships |
| `public/js/game/abilities.js` | `import { designHull } from ./shiphooks.js`; `validTarget`: also match the hull name | Ability targets that name ships |
| `public/js/game/campaignbattle.js` | `import { applyCondition, battleConditions } from ./shipcondition.js` (top); in `placeCampaignBattle` after `book.entity.set(u.gid, e)`: `applyCondition(w, e, u.cond)`; in `battleResult`'s returned object: `condition: battleConditions(book, w)` | Damage carried into and out of space battles (reinforcements included) |
| `public/js/game/galacticautoresolve.js` | `import { conditionOf } from ./shipcondition.js` (top); `autoCombatant` power × `conditionOf(record)` when the record has `cond` | Damaged ships count for less |
| `public/js/game/galacticbattles.js` | `import { spreadAutoDamage } from ./shipcondition.js` (top); in `resolve()` after `resolveAutoBattle(...)`: `if (space) spreadAutoDamage(result)`; `import { noteAutoBattle } from ./aidesign.js` and, beside it, `noteAutoBattle(galaxy, p, [attacker, defender], sides, result)` | Auto-resolve survivors come out damaged; computer players learn from it |
| `public/js/game/land.js` | `import { squadSizes, seat } from ./landsquads.js` (top); where a company is spawned: `const sizes = saved || solo ? null : squadSizes(type, pack)`, `packs = sizes ? sizes.length : ...`, and `sizes ? seat(sizes, p++) : { ...the equal cut... }` in the slot list | A platoon design may have a short squad anywhere: its roster lists `Squad_Sizes` and the battle cuts the soldier list by them. A company with no list is cut exactly as before |
| `public/js/game/aiplans.js`, `galacticai.js` | `import { designHull } from ./shiphooks.js`; `fits()` (task force lines) and the galactic unit-type mask also match a design's hull name | A computer player's own design fills the force lines of its hull and counts as it |
| `public/js/game/planetoverview.js` | `import { conditionBadge } from ./shipcondition.js` (top); first line of `badge(slot, record)`'s body after the pointer line: `conditionBadge(slot, record)` | Damage health bars on unit icons |
| `public/js/game/spacecampaignworker.js` | `import { conditionReinforcement } from ./shipcondition.js` (top); in the `'built'` event handler after `called.get(team).push(data.entity)`: `conditionReinforcement(game.campaignBook, w, data.entity, team)` | Reinforcements arrive with their damage |
| `public/js/game/galacticmpbattle.js` | `import { cleanConditions } from ./shipcondition.js` (top); in `checkedResult`'s `out` after `alive`: `condition: cleanConditions(r.condition, roster)` | Multiplayer galactic battles bring damage back |

Boarding actions add these (`docs/boarding/DESIGN.md`):

| Upstream file | Hook |
|---|---|
| `sim.js` | `stepBoarding(this, dt)` in `updateEnd`, before the projectiles |
| `commands.js` | `case 'board'` calling `boardCommand` |
| `spacebattlehooks.js` / `spacemirror.js` | `boarding: boardingRows(w)` in the step message / `applyBoardingRows` |
| `ui.js` | `boardingHud(this, g)` at the start of `drawOverlay` |
| `savegame.js` | `boardingSave` in the space snapshot, `boardingRestore` in `restore` |
| `campaignbattle.js` | `captured: capturedShips(w)` in the battle result |
| `galactic.js` | `joinCaptured(g, pl, r)` after the dead are dropped from the fleets |
| `spacecampaign.js` | in `spaceRetreat`: `!e.boardingLock` in `going`, `settleRetreat` at the top of `remove` |

Fleet reinforcements (`inbound.js`, `inboundhud.js`) add these:

| Upstream file | Hook |
|---|---|
| `galactic.js` | `pullIn` on arrival only in network games; `...inboundField(this, b)` in the space battle set-up; `landArrived` in `applyResult` before the tally, `mergeFleets` after a space result |
| `galacticbattles.js` | `joinNearby` at the top of `space()` |
| `campaignbattle.js` | `placeInbound` at the end of `placeCampaignBattle`; `...inboundResult(book)` in the battle result |
| `spacecampaignworker.js` | `stepInbound(game)` before the victory step |
| `savegame.js` | `book.arrived` saved and restored with a space battle |
| `main.js` | inbound ships' types in the campaign model preload |
| `ui.js` | `inboundHud(this)` in `drawOverlay` |

## Matching ships after a battle

Upstream names the units a battle fought by unit id (`battleunits.js`), because their places in the fleet list can
move before the result comes back. Our hooks do the same: `galactic.js` computes `gids` first and passes it to
`landArrived`, `noteTacticalBattle` and `applyBattleConditions`, and `inbound.js` puts `nid` on each late
ship's roster entry. A new hook that reads a result by `fleet:unit` id must go through `battleGid`.

In a Battlefront conquest, `chosenField` also takes `w.conquestFleet?.placement(team)`, so the deployment choice
keeps to the fighter limit.

## Wreck hooks

New files: `wreck.js` (the battle side), `wreckview.js` (drawing), `wreckroute.js` (route planning; it must have no
imports, or the route threads fail to start). Test: `tools/test-wrecks.mjs`.

| File | Hook |
| --- | --- |
| `sim.js` | `leaveWreck` in `kill` (instead of `deathClone`); `stepWrecks` in the step; `wreckStrike`/`wreckHit` in `updateProjectiles`; `wreckBlocks` in `hardpointTarget` |
| `pathcore.js` | `wreckObstacles` in `fieldsAvoidedOn` and `detourObstacles` |
| `pathfind.js`, `pathworker.js` | `wreckCircles` sent to the route threads |
| `render.js` | `addWreck`/`removeWreck`; hulks do not count towards the death clone limit |
| `savegame.js` | wrecks saved, and restored after the battle clock |

## Deployment hooks

New files: `shipdeploy.js` (it must have no imports: the battle thread loads it), `shipdeployunits.js`,
`shipdeploypanel.js`. Test: `tools/test-shipdeploy.mjs`. Design: `docs/shipbuilder/DESIGN.md`, "Deployment".

| File | Hook |
| --- | --- |
| `campaignbattle.js` | `import { deployed, chosenField } from ./shipdeploy.js` (top); in `placeCampaignBattle`'s `side()`, `const { field, waiting } = splitForCap(roster, cap, linked)` becomes `const cap = …; const { field, waiting } = chosenField(splitForCap(roster, cap, s === cb.attacker ? cb.linked : null), cap, s === cb.attacker && cb.linked ? null : s.deploy, t => spacePop(t), u => !!u.companyType && ridesFlagship(u.companyType))`; and the loop over `arrange(placed, at, facing)` becomes `for (const { u, x, y, heading } of deployed(arrange(placed, at, facing), s.deploy, at, facing, s === cb.attacker ? defend : entry))` and `w.spawn(u.type, p, x, y, heading ?? facing)` |
| `galactic.js` | `import { offerDeployment } from ./shipdeploypanel.js` (top); in `advanceBattle`, `stageStart(this.battleSetup())` becomes `const setup = this.battleSetup(); if (!offerDeployment(this, b, setup, stageStart)) stageStart(setup);` |

## Territory border hooks

New file: `galacticterritory.js`. Test: `tools/test-galacticterritory.mjs`. Design: `docs/shipbuilder/DESIGN.md`, "Territory borders".

| File | Hook |
| --- | --- |
| `galactic.js` | `import { attachTerritory } from ./galacticterritory.js` (top); `this.territory = attachTerritory(this)` right after `this.buildRoutes()`; `this.territory?.update(real)` right after `this.updateRoutes(real, zoom)` |
| `galacticradar.js` | `import { drawRadarTerritory } from ./galacticterritory.js` (top); `drawRadarTerritory(this)` as the first line of `tick(dt)` |

## Resolving a conflict

1. `git status` lists the conflicted files; open each and find the `<<<<<<<` markers.
2. Keep upstream's new code **and** our hook. Use the table above (or `git show shipbuilder~1:path/to/file`,
   meaning our last version of the file) to see exactly what the hook was.
3. If upstream renamed or moved the function a hook lives in, put the hook into the new place. What it does matters
   more than where it was.
4. `git add` the files, `git commit`, then run the tests (the sync script prints the command).

**Never run prettier on upstream files**: it reformats unrelated lines and makes the next merge conflict for no
reason. Format only the new ship builder files.

## A patch file as a fallback

`docs/shipbuilder/upstream-hooks.patch` is a plain diff of all the hooks against upstream. The sync script refreshes
it after every clean merge. If a merge ever goes badly wrong, the hooks can be re-applied to a fresh upstream copy
with `git apply --3way docs/shipbuilder/upstream-hooks.patch`, and the new files copied over.
