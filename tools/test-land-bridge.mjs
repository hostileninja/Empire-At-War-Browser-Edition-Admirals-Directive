// Ground with no texture is a hole and impassable, except under a prop that makes a floor there: Awakening of the
// Rebellion's Nevarro draws its bridges over such ground, so no infantry or tank could cross its lava.
import assert from 'node:assert/strict';

const { LandWorld } = await import('../public/js/game/land.js');
const { TERRAIN } = await import('../public/js/game/landtables.js');
const { CELL } = await import('../public/js/game/terrain.js');

const n = 20,
  world = () => {
    const passability = new Uint32Array(n * n).fill(TERRAIN.CLEAR);
    // the whole grid is untextured ground the map paints walkable, but for one cell it paints impassable
    passability[10 * n + 12] = TERRAIN.IMPASSABLE;
    const holes = new Set();
    for (let i = 0; i < n * n; i++) if (!(passability[i] & TERRAIN.IMPASSABLE)) holes.add(i);
    return Object.assign(Object.create(LandWorld.prototype), {
      n,
      terrain: { heights: new Float32Array(n * n), passability },
      holes,
      baseKind: new Uint16Array(n * n).fill(TERRAIN.IMPASSABLE),
      kind: new Uint16Array(n * n).fill(TERRAIN.IMPASSABLE),
      wet: new Uint8Array(n * n),
      occ: new Map(),
      groundVer: 0,
      roomDirty: true
    });
  };
// a flat square deck 120 across, at the given height
const deck = z => ({
  bones: [],
  meshes: [
    {
      name: 'Bridge',
      subs: [{ geometry: { indices: [0, 1, 2, 0, 2, 3], nVerts: 4, vertices: { pos: [-60, -60, z, 60, -60, z, 60, 60, z, -60, 60, z] } } }]
    }
  ]
});
const at = (x, y) => y * n + x;
const prop = { type: { num: (key, or) => or }, pos: [10 * CELL, 10 * CELL, 0], rot: [0, 0, 0], scale: 1 };

{
  const w = world();
  assert.ok(w.floorProp(prop, deck(0)) > 0, 'a deck at ground level opens the cells under it');
  assert.equal(w.kind[at(10, 10)], TERRAIN.CLEAR, 'under the deck: walkable');
  assert.equal(w.kind[at(16, 10)], TERRAIN.IMPASSABLE, 'beside it: still a hole');
  assert.equal(w.kind[at(12, 10)], TERRAIN.IMPASSABLE, 'painted impassable stays so, deck or not');
}
{
  const w = world();
  assert.equal(w.floorProp(prop, deck(-500)), 0, 'scenery far below the ground is no floor');
  assert.equal(w.floorProp(prop, deck(500)), 0, 'nor is anything far overhead');
}
console.log('ok land bridge floor');
