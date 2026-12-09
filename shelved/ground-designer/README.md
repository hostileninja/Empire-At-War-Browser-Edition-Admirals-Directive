# Ground unit designer (shelved)

> Superseded as a starting point by the land designer (`public/js/game/landdesign.js`, `docs/shipbuilder/DESIGN.md`, "Land designer"), which follows how platoons, squads and hardpoints are built in the data and works with AotCW. Kept for its ideas (vehicles, abilities, per-unit levels).

Shelved on 2026-12-04. It worked (tests passed, including a headless lockstep land battle), but ground units need
a lot more before this is a real feature, so it is out of the live game for now. Nothing here is loaded, served or
run by the test runner.

## What is here

| File | What it is |
|---|---|
| `grounddesign.js` | The engine: company composition, squad size, per-unit weapon / armor / speed / shields / abilities, price, population, building the variant types. Belongs in `public/js/game/`. |
| `test-grounddesign.mjs` | Rules, price, population, registry and galaxy build-tab tests. Belongs in `tools/`. |
| `test-grounddesign-battle.mjs` | A headless lockstep land battle where a designed company arrives with its squads, weapon and ability. Belongs in `tools/`. |
| `DESIGN-ground.md` | The design notes (rules and numbers) as they were. |
| `reference/shipdesign.with-ground.js` | `public/js/game/shipdesign.js` as it was with the ground hooks in. |
| `reference/shipbuilderpanel.with-ground.js` | `public/js/game/shipbuilderpanel.js` as it was with the ground editor in. |

## Bringing it back

1. Move `grounddesign.js` back to `public/js/game/` and the two tests back to `tools/`.
2. Re-add the hooks. Diff the reference copies against the current files to see them; they are small:
   - **shipdesign.js:** import from `./grounddesign.js`; in `designStats` / `buildDesignTypes` dispatch
     `isGround(design)` to `groundStats` / `buildGroundTypes`; `designTypeName` → `groundTypeName`;
     `unregisterDesign` unregisters `groundTypeNames(design)` and `groundTextId(design)`; `designInUse` also checks
     planet garrisons (`p.garrison`). `registerDesign` already accepts `built.types`.
   - **shipbuilderpanel.js:** `import * as gd`; `this.companies = gd.designableCompanies(player)` in `show()` and a
     "Ground units" group in the hull list; the `setMode` / `startGround` / `refreshGround` / `renderGround` /
     `stepButton` block; the `data-ground` container and its `.sb-ground` / `.sb-card` / `.sb-gr` / `.sb-step` /
     `.sb-chip` styles; ground branches in `startDesign`, `refresh`, `resetStock` and `save`; and listing ground
     designs again in "Your designs".
3. Run `node tools/test-grounddesign.mjs` and `node tools/test-grounddesign-battle.mjs`.

Saves: ground designs (`kind: 'ground'`) made before shelving stay in the save file untouched. While shelved they
are not built and not listed (`shipdesign.js` skips them). Once this is back they register again.

## Ideas noted for when it comes back

- Vehicle hardpoints (T4-B, 2-M) editable like ship slots.
- Refits for companies on a planet.
- Transport choice and garrison behaviour.
- Testing with mods (AotCW and others).
