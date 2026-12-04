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

## Why conflicts are rare

Almost everything is in **new files** that upstream never touches:

| New file | What |
|---|---|
| `public/js/game/shipdesign.js` | Designs → game types: slots, mounts, hangars, systems, abilities, stations, registry |
| `public/js/game/shiprefit.js` | Refits |
| `public/js/game/shipbuilderpanel.js` | The designer window (and the HUD button) |
| `public/shipbuilder-dev.html` | Dev page |
| `tools/test-shipdesign*.mjs`, `tools/shipbuilder-slots.mjs`, `tools/shipbuilder-sync.mjs` | Tests and tools |
| `docs/shipbuilder/` | Docs |
| `shelved/ground-designer/` | The shelved ground designer |

Upstream files carry only **small hooks** (about 140 lines in 11 files). Every hook is marked with a comment that
mentions the ship builder, a design, or `Ship_Design_Id`, so `git grep -n -i "ship builder\|design"` in a
conflicted file finds them quickly.

## The hooks (what to re-apply if a conflict drops one)

| Upstream file | Hook | Why |
|---|---|---|
| `public/js/gamedata.js` | `db.typesVersion`; `designHull(type)`; `typeListed(list, type)`; `registerRuntimeTypes` / `unregisterRuntimeTypes` (after `readObjects`) | Add and remove types while the game runs; a design counts as its hull |
| `public/js/model.js` | `addMountBones(inst, mounts)` (before `getModelData`) | Placed mounts as bones on one model instance |
| `public/js/game/sim.js` | import `addMountBones`; in `takeModelShape`, after `this.obj.add(this.model.root)`: add the `Ship_Design_Mounts` bones | Mounts exist in battle |
| `public/js/game/galacticproduction.js` | import `designHull`; `discount()` matches the design's hull name; `prerequisite()` and `aiTypeBlocked()` use `designHull` for lock/disabled lists; `candidatesVersion` reset in `availableUnits`; `refitRecord`; the `q.refit` branch in `stepProduction` after `list.shift()` | Discounts, research locks, build-list refresh, refits |
| `public/js/game/galaxy.js` | import `clearDesigns, registerDesigns`; `clearDesigns()` in `startingGalaxy`; `designs` in the player snapshot; `clearDesigns()` + `registerDesigns(player.designs)` in `applyGalaxy` before planets/fleets | Designs in saves |
| `public/js/game/galactic.js` | import `attachShipBuilder`; `this.shipBuilder = attachShipBuilder(this, this.ui)` after `new GalacticBar`; the `completed.refits` log lines before `completed.interrupted` | The HUD button; refit log |
| `public/js/game/galactichud.js` | import `typeListed`; `disabled = t => typeListed(player?.disabledTypes, t)` and `disabled(t)` | Designs grey out with their hull (mod research) |
| `public/js/game/spacemirror.js` | import `activeDesigns`; `designs: activeDesigns()` in the worker `run` message | The battle thread knows the designs |
| `public/js/game/spacebattleworker.js` | import `registerDesigns`; `registerDesigns(m.designs)` after `loadGameData` in `setUp` | Same |
| `public/js/game/combatmods.js` | `bonusTypeFits`: also match the design's hull name | Hero auras / buffs that name ships |
| `public/js/game/abilities.js` | import `designHull`; `validTarget`: also match the hull name | Ability targets that name ships |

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
