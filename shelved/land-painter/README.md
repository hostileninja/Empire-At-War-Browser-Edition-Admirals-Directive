# Land designer painter (shelved proof of concept)

Shelved on 2026-12-09, to come back to. A proof of concept for recolouring single pieces of a soldier model in one flat
colour (a helmet, a shoulder plate, the rifle) inside the land designer's 3D view. `proof-of-concept.png` shows it working
on AotCW's Clone Phase 2 troopers.

## What is here

| File | What it is |
|---|---|
| `landpaint.js` | The painter. Belongs in `public/js/game/`. Cuts a soldier instance's meshes into pieces by bone (each vertex of these rigidly skinned models belongs to one bone, found through the mesh's bone palette `inst.skins[].boneMap`), lists the hardpoint models (rifle, plates, backpack) as pieces too, and paints a piece by giving it its own material copy with a 1x1 flat-colour texture in place of its base texture. The new meshes are added to `inst.skins`, so they animate. No engine or shader change. |
| `wiring.patch` | The small additions to `landview.js` (paint map, `piecesFor`, `setPieceColor`, apply after a soldier is built) and `landdesignpanel.js` (a "Paint pieces" block with a colour box per piece). `git apply` it onto the files as they were at commit `5e06336`; later edits may need it applied by hand. |
| `proof-of-concept.png` | The result. |

## Bringing it back

1. Move `landpaint.js` to `public/js/game/` and apply `wiring.patch`.
2. Open `public/landdesign-dev.html?faction=Empire&platoon=Rep_Clonetrooper_Ph2_Platoon` and expand "Paint pieces".

## Known limits and the plan

- The colours are not saved with the design and do not show in battle. Saving: a scheme on the design (per model, per squad or whole
  platoon); showing it in a land battle needs one more small hook in `land.js` where a soldier's model is built. The battle draws
  soldiers in shared batches, so painted soldiers will not share a batch with stock ones.
- A flat colour drops the texture's panel lines and wear. A tinted copy of the texture would keep them (not tried; it needs the
  decoded texture's pixels).
- Only the clone trooper was tried. Droid and other models may cut differently.
- The list is long (32 pieces on a clone); hide pieces nobody can see (most of the Suit under the armour) and group them.
- No highlight of the selected piece in the view yet; colour boxes are plain browser pickers (a palette would be nicer).
- Colours apply to every soldier of the same model, so officers (a different model) are painted separately.
