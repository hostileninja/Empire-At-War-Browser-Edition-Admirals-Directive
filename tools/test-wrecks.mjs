// Wrecks: destroyed large ships stay on the field, stop shots and turn routes aside (headless space battle).
// With SWR_TEST_MOD set to a mod folder, runs on that mod's ships and death animations.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { openGame } from './megfs.mjs';
let gameDir = fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url));
for (let up = new URL('../../../', import.meta.url); !existsSync(gameDir) && up.pathname.split('/').length > 3; up = new URL('../', up))
  gameDir = fileURLToPath(new URL('Star Wars Empire at War', up));
const mod = process.env.SWR_TEST_MOD;
const archive = openGame(gameDir, mod ? [mod] : []);
globalThis.fetch = async input => {
  const path = String(input);
  if (path.startsWith('api/find?q=')) {
    const re = new RegExp(decodeURIComponent(path.slice(11)), 'i');
    return new Response(JSON.stringify([...archive.index.keys()].filter(n => re.test(n))));
  }
  const key = archive.resolve(decodeURIComponent(path.replace(/^asset\//, '').split('?')[0])),
    bytes = key && archive.read(key);
  return new Response(bytes ? new Uint8Array(bytes) : null, { status: bytes ? 200 : 404 });
};
const THREE = await import('../public/vendor/three/build/three.module.js');
const { db, loadGameData } = await import('../public/js/gamedata.js');
await loadGameData();
const S = await import('../public/js/game/sim.js');
const W = await import('../public/js/game/wreck.js');
const { loadMap } = await import('../public/js/ted.js');
const { preloadModels, getModelData } = await import('../public/js/model.js');
const { loadALA, animName } = await import('../public/js/ala.js');
const { seedSim } = await import('../public/js/game/simrandom.js');
const { execute } = await import('../public/js/game/commands.js');

const pick = (...names) => names.map(n => db.type(n)).find(Boolean);
const big = pick('Rep_Venator_Star_Destroyer', 'Star_Destroyer'),
  foe = pick('CIS_Providence_Cruiser', 'Calamari_Cruiser'),
  frigate = pick('Rep_Arquitens_Light_Cruiser', 'Nebulon_B_Frigate'),
  small = pick('Corellian_Corvette', 'Tartan_Patrol_Cruiser');
if (!big || !foe || !frigate) {
  console.log('ships not found: skipped');
  process.exit(0);
}
const types = [big, foe, frigate, small].filter(Boolean);
const names = new Set(),
  seen = new Set();
for (const t of types) S.modelsForType(t, null, names, seen);
const clonesOf = t => t.list('Death_Clone').filter((_, i) => i % 2).map(n => db.type(n)).filter(Boolean);
for (const t of types) for (const c of clonesOf(t)) if (c.str('Space_Model_Name')) names.add(c.str('Space_Model_Name'));
await preloadModels([...names].filter(Boolean));
for (const t of types)
  for (const c of clonesOf(t)) if (c.str('Space_Model_Name')) await Promise.resolve(loadALA(animName(c.str('Space_Model_Name'), 'DIE'))).catch(() => null);

const mapName = ['_MP_SPACE_ALDERAAN.TED', '_MP_SPACE_ATRAVIS_MADNESS.TED'].find(n => [...archive.index.keys()].some(k => k.endsWith(n)));
const map = await loadMap(mapName);
const nothing = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => undefined });

function setup(seed = 7) {
  S.resetEntityIds();
  seedSim(seed);
  const w = new S.World({ scene: new THREE.Scene(), fx: nothing, audio: nothing, map });
  w.modelOpts = { headless: true };
  w.artReady = () => true;
  w.onEvent = () => {};
  w.fog = false;
  w.fields = [];
  const [a, b] = ['Empire', 'Rebel'].map((f, i) => w.addPlayer(new S.Player(i, w.addTeam(new S.Team(i, f)), { credits: 1e6, human: false })));
  return { w, a, b };
}
const quiet = u => {
  u.noGarrison = true;
  for (const h of u.hardpoints) if (h.isWeapon) h.cooldown = 1e9;
};
const run = (w, seconds, each) => {
  for (let t = 0; t < seconds; t += 1 / 30) {
    w.update(1 / 30);
    each?.();
  }
};

// the route threads load pathcore.js; its wreck import must not drag the battle in
assert.ok(!/^import /m.test(readFileSync(new URL('../public/js/game/wreckroute.js', import.meta.url), 'utf8')), 'wreckroute.js stays free of imports');

// who leaves one
{
  const { w, a } = setup();
  const u = w.spawn(big, a, 0, 0, 0),
    f = w.spawn(frigate, a, 3000, 3000, 0);
  const c = small && w.spawn(small, a, -3000, -3000, 0);
  w.kill(u);
  w.kill(f);
  if (c && S.sizeClass(small) === 'CORVETTE') w.kill(c);
  assert.equal(w.wrecks.length, 2, 'the capital ship and the frigate leave wrecks, the corvette none');
  const h = w.wrecks[0];
  assert.ok(h.slices.length >= 3, 'the hull has slices');
  const fore = Math.max(...h.slices.map(s => s[0] + s[3])),
    aft = Math.min(...h.slices.map(s => s[0] - s[3]));
  assert.ok(fore - aft > 100, 'the slices span the hull: ' + (fore - aft));
  assert.ok(w.wreckCircles.length >= 6, 'routes know about them');
  console.log(`wrecks: ${w.wrecks.map(x => `${x.body} drop ${x.drop} over ${x.sink.toFixed(0)}s`).join(', ')}`);

  // a shot across the hulk stops on it; one well above, or one starting inside, passes
  const mid = h.slices[Math.floor(h.slices.length / 2)],
    side = [-Math.sin(h.heading), Math.cos(h.heading)],
    along = [Math.cos(h.heading), Math.sin(h.heading)],
    cx = h.x + along[0] * mid[0] + side[0] * mid[1],
    cy = h.y + along[1] * mid[0] + side[1] * mid[1],
    z = h.z + mid[2];
  const across = (fromS, toS, up = 0) =>
    W.wreckStrike(w, cx + side[0] * fromS, cy + side[1] * fromS, z + up, cx + side[0] * toS, cy + side[1] * toS, z + up);
  assert.ok(across(2000, -2000) > 0, 'a shot across the hull stops on it');
  assert.equal(across(2000, -2000, 3000), -1, 'a shot far above passes');
  assert.equal(across(0, -2000), -1, 'a shot from inside passes');
}

// the cap
{
  const { w, a } = setup();
  for (let i = 0; i < W.MAX_WRECKS + 5; i++) w.kill(w.spawn(frigate, a, i * 400 - 4000, 0, 0));
  assert.equal(w.wrecks.length, W.MAX_WRECKS);
  assert.equal(w.wrecks[0].id, 6, 'the oldest went first');
  const saved = JSON.parse(JSON.stringify(W.wreckSave(w)));
  const next = setup().w;
  W.wreckRestore(next, saved);
  assert.equal(next.wrecks.length, W.MAX_WRECKS, 'a save keeps them');
  assert.equal(next.wreckSeq, w.wreckSeq);
  assert.deepEqual(next.wreckCircles, w.wreckCircles);
}

// shots fired in a battle stop on the hulk
{
  const damageThrough = blocked => {
    const { w, a, b } = setup();
    const shooter = w.spawn(big, a, -900, 0, 0),
      target = w.spawn(foe, b, 900, 0, Math.PI);
    quiet(target);
    shooter.noGarrison = true;
    if (blocked) {
      const wall = w.spawn(big, b, 0, 0, Math.PI / 2);
      w.kill(wall);
      assert.equal(w.wrecks.length, 1);
      w.wrecks[0].drop = 0; // stays in the way
    }
    for (const u of [shooter, target]) u.maxSpeed = u.speed = 0;
    const health = () => (target.health ?? 0) + target.shield + target.hardpoints.reduce((n, h) => n + (h.health || 0), 0);
    const before = health();
    w.update(1 / 30);
    execute(w, a, { c: 'attack', u: [shooter.id], t: target.id });
    run(w, 15);
    return before - health();
  };
  const open = damageThrough(false),
    behind = damageThrough(true);
  assert.ok(open > 0, 'in the open the target is hit');
  assert.ok(behind < open * 0.6, `the hulk shields the target: ${behind.toFixed(0)} damage against ${open.toFixed(0)}`);
  console.log(`shots: ${open.toFixed(0)} damage in the open, ${behind.toFixed(0)} behind a wreck`);
}

// a ship ordered past a hulk goes round it
{
  const closest = blocked => {
    const { w, a, b } = setup();
    if (blocked) {
      w.kill(w.spawn(big, b, 0, 0, Math.PI / 2));
      w.wrecks[0].drop = 0;
    }
    const u = w.spawn(frigate, a, -2200, 0, 0);
    quiet(u);
    execute(w, a, { c: 'move', u: [u.id], x: 2200, y: 0 });
    let near = Infinity;
    run(w, 120, () => {
      for (const c of w.wreckCircles || []) near = Math.min(near, Math.hypot(u.x - c.x, u.y - c.y) - c.r);
    });
    return { near, x: u.x, y: u.y };
  };
  const open = closest(false),
    around = closest(true);
  assert.ok(open.x > 1500, 'the order moves the ship: reached ' + open.x.toFixed(0));
  assert.ok(around.x > 1500, 'the ship gets past the wreck: reached ' + around.x.toFixed(0) + ',' + around.y.toFixed(0));
  assert.ok(around.near > 0, 'and never flies through it: closest ' + around.near.toFixed(0));
  console.log(`routes: passed the wreck with ${around.near.toFixed(0)} to spare`);
}

// ordered onto a hulk, a ship stops beside it
{
  const { w, a, b } = setup();
  w.kill(w.spawn(big, b, 0, 0, Math.PI / 2));
  w.wrecks[0].drop = 0;
  const u = w.spawn(frigate, a, -2200, 0, 0);
  quiet(u);
  execute(w, a, { c: 'move', u: [u.id], x: 0, y: 0 });
  const gap = () => Math.min(...w.wreckCircles.map(c => Math.hypot(u.x - c.x, u.y - c.y) - c.r));
  let near = Infinity;
  run(w, 100, () => (near = Math.min(near, gap())));
  const at = [u.x, u.y];
  run(w, 20, () => (near = Math.min(near, gap())));
  assert.ok(near > 0, 'it stays out of the hulk: closest ' + near.toFixed(0));
  assert.ok(Math.hypot(u.x, u.y) < 1200, 'it arrives beside it: ' + Math.hypot(u.x, u.y).toFixed(0));
  assert.ok(Math.hypot(u.x - at[0], u.y - at[1]) < 100, 'and comes to rest: moved ' + Math.hypot(u.x - at[0], u.y - at[1]).toFixed(0));
}

// guns look past a hulk for a target in the clear
{
  const { w, a, b } = setup();
  const shooter = w.spawn(big, a, -900, 0, 0),
    hidden = w.spawn(foe, b, 900, 0, Math.PI);
  quiet(hidden);
  shooter.noGarrison = true;
  w.kill(w.spawn(big, b, 0, 0, Math.PI / 2));
  w.wrecks[0].drop = 0;
  w.update(1 / 30);
  const gun = shooter.hardpoints.find(h => h.isWeapon);
  assert.ok(W.wreckBlocks(w, gun, hidden), 'the hulk is between them');
  assert.ok(!W.wreckBlocks({ ...w, wrecks: [] }, gun, hidden));
}

// a hulk that sinks out of the fighting stops blocking
{
  const { w, a } = setup();
  w.kill(w.spawn(big, a, 0, 0, 0));
  const h = w.wrecks[0];
  h.drop = -2000;
  h.sink = 20;
  assert.ok(W.blocksRoutes(h, w.time), 'in the way at first');
  run(w, 22);
  assert.ok(!W.blocksRoutes(h, w.time), 'out of the way once it has sunk');
  assert.equal(w.wreckCircles.length, 0, 'routes are told');
}

console.log('wrecks ok');
