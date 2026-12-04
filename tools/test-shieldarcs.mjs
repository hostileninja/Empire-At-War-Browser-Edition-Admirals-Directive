// Directional shields: four arcs (fore, aft, port, starboard), fore = the ship's maximum shield, the rest by class
// ratio. A hit drains only the arc facing it; the shield total that the rest of the game reads stays in step.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { openGame } from './megfs.mjs';
let gameDir = fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url));
for (let up = new URL('../../../', import.meta.url); !existsSync(gameDir) && up.pathname.split('/').length > 3; up = new URL('../', up))
  gameDir = fileURLToPath(new URL('Star Wars Empire at War', up));
const archive = openGame(gameDir);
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
const { loadMap } = await import('../public/js/ted.js');
const { preloadModels } = await import('../public/js/model.js');
const { seedSim } = await import('../public/js/game/simrandom.js');
const SA = await import('../public/js/game/shieldarcs.js');
const { ObjType } = await import('../public/js/gamedata.js');

const isd = db.type('Star_Destroyer'),
  mc = db.type('Calamari_Cruiser'),
  corvette = db.type('Corellian_Corvette'),
  station = db.type('Empire_Star_Base_3'),
  tie = db.type('TIE_Fighter_Squadron');
if (!isd || !mc) {
  console.log('no Star_Destroyer / Calamari_Cruiser: skipped');
  process.exit(0);
}
const names = new Set(),
  seen = new Set();
for (const t of [isd, mc, corvette, station, tie].filter(Boolean)) S.modelsForType(t, null, names, seen);
await preloadModels([...names].filter(Boolean));
const mapName = ['_MP_SPACE_ALDERAAN.TED', '_MP_SPACE_ATRAVIS_MADNESS.TED'].find(n => [...archive.index.keys()].some(k => k.endsWith(n)));
const map = await loadMap(mapName);
const nothing = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => undefined });
const DT = 1 / 30;
const near = (x, y, why, eps = 1e-3) => assert.ok(Math.abs(x - y) <= eps * Math.max(1, Math.abs(y)), `${why}: ${x} vs ${y}`);
function setup(seed = 7) {
  S.resetEntityIds();
  seedSim(seed);
  const w = new S.World({ scene: new THREE.Scene(), fx: nothing, audio: nothing, map });
  w.modelOpts = { headless: true };
  w.artReady = () => true;
  w.onEvent = () => {};
  w.fog = false;
  const [a, b] = ['Empire', 'Rebel'].map((f, i) =>
    w.addPlayer(new S.Player(i, w.addTeam(new S.Team(i, f)), { credits: 1e6, human: false }))
  );
  return { w, a, b };
}
const step = (w, s) => {
  for (let t = 0; t < s; t += DT) w.update(DT);
};
const sp = isd.num('Shield_Points');

// 1. strengths: fore = the maximum shield, the rest by the capital-ship ratio; the total is what the game reads
{
  const { w, a } = setup();
  const u = w.spawn(isd, a, 0, 0, 0);
  assert.ok(u.arcs, 'a Star Destroyer has shield arcs');
  const r = SA.ARC_RATIOS.capital;
  u.arcs.max.forEach((m, i) => near(m, sp * r[i], SA.ARCS[i] + ' maximum'));
  near(u.maxShield, sp * (r[0] + r[1] + r[2] + r[3]), 'the total maximum is the four arcs');
  near(u.shield, u.maxShield, 'it starts full');
  const f = w.spawn(mc, a, 3000, 0, 0);
  assert.deepEqual(f.arcs.ratio, SA.arcRatios(mc));
  if (corvette) assert.deepEqual(SA.arcRatios(corvette), SA.ARC_RATIOS.corvette, 'a corvette spreads its shields more evenly');
  if (station) assert.ok(!w.spawn(station, a, -6000, 0, 0).arcs, 'a station keeps one shield');
  if (tie) {
    const q = w.spawn(tie, a, 0, 4000, 0);
    const craft = (q.fighters || q.members || [q]).filter(Boolean);
    assert.ok(
      craft.every(c => !c.arcs),
      'fighters keep one shield'
    );
  }
}

// 2. which arc a hit strikes, on a ship turned 90° (bow toward +y): port is -x, starboard +x
{
  const { w, a } = setup();
  const u = w.spawn(isd, a, 0, 0, Math.PI / 2);
  u.heading = Math.PI / 2;
  assert.equal(SA.arcAt(u, 0, 100), SA.FORE, 'ahead');
  assert.equal(SA.arcAt(u, 0, -100), SA.AFT, 'astern');
  assert.equal(SA.arcAt(u, -100, 0), SA.PORT, 'port');
  assert.equal(SA.arcAt(u, 100, 0), SA.STARBOARD, 'starboard');
  assert.equal(SA.arcAt(u, 30, 100), SA.FORE, 'more ahead than aside is still fore');
}

// 3. a hit drains only its arc; an empty arc lets the hull take hits from that side while the others hold
{
  const { w, a } = setup();
  const u = w.spawn(isd, a, 0, 0, 0);
  u.heading = 0;
  const hull0 = u.health + u.hardpoints.reduce((n, h) => n + h.health, 0);
  const aft = u.arcs.max[SA.AFT];
  w.damage(u, aft * 0.5, { x: u.x - 500, y: u.y, damageType: 'Damage_Default' });
  near(u.arcs.cur[SA.AFT], aft * 0.5, 'half the aft arc is gone');
  near(u.arcs.cur[SA.FORE], u.arcs.max[SA.FORE], 'the bow is untouched');
  near(
    u.shield,
    u.arcs.cur.reduce((x, y) => x + y),
    'the total follows'
  );
  w.damage(u, aft, { x: u.x - 500, y: u.y, damageType: 'Damage_Default' });
  assert.equal(u.arcs.cur[SA.AFT], 0, 'the aft arc is down');
  const hull1 = u.health + u.hardpoints.reduce((n, h) => n + h.health, 0);
  assert.ok(hull1 < hull0, 'the overflow reached the hull');
  w.damage(u, 500, { x: u.x - 500, y: u.y, damageType: 'Damage_Default' });
  const hull2 = u.health + u.hardpoints.reduce((n, h) => n + h.health, 0);
  assert.ok(hull2 < hull1, 'hits from astern now reach the hull');
  near(u.arcs.cur[SA.FORE], u.arcs.max[SA.FORE], 'while the bow still holds');
  assert.ok(u.shield > 0, 'and the ship still shows shields');
  // 4. recharge: the empty arc refills, at its own share of the rate
  step(w, 30);
  assert.ok(u.arcs.cur[SA.AFT] > 0, 'the aft arc recharges');
  assert.ok(u.arcs.cur[SA.AFT] <= u.arcs.max[SA.AFT] && u.arcs.cur[SA.FORE] <= u.arcs.max[SA.FORE] + 1e-6, 'never past its maximum');
  // 5. something outside sets the total (an ion pulse, a save): the arcs follow
  u.shield = 0;
  SA.syncArcs(u);
  assert.ok(
    u.arcs.cur.every(c => c === 0),
    'zeroing the total empties every arc'
  );
  const hullA = u.health + u.hardpoints.reduce((n, h) => n + h.health, 0);
  w.damage(u, 50, { x: u.x + 500, y: u.y, damageType: 'Damage_Default' });
  assert.ok(u.health + u.hardpoints.reduce((n, h) => n + h.health, 0) < hullA, 'so a hit on the bow now reaches the hull');
  u.shield = u.maxShield * 0.5;
  SA.syncArcs(u);
  near(
    u.arcs.cur.reduce((x, y) => x + y),
    u.maxShield * 0.5,
    'a restored total is spread over the arcs'
  );
}

// 6. upgrades and abilities that raise the maximum raise every arc
{
  const { w, a } = setup();
  const u = w.spawn(isd, a, 0, 0, 0);
  const before = u.arcs.max.slice();
  SA.rescaleArcs(u, sp * 1.5);
  u.arcs.max.forEach((m, i) => near(m, before[i] * 1.5, SA.ARCS[i] + ' scaled'));
  near(u.shield, u.maxShield, 'the extra strength comes with it');
}

// 7. a mod's own split, from its XML
{
  const v = new ObjType(isd.tag, 'ARC_TEST_ISD');
  v.parent = isd;
  v.props.set('shield_arc_ratios', ['1.0, 0.25, 0.5, 0.5']);
  assert.deepEqual(SA.arcRatios(v), [1, 0.25, 0.5, 0.5]);
  const bad = new ObjType(isd.tag, 'ARC_TEST_ISD_BAD'); // (types cache their values once read: a fresh one)
  bad.parent = isd;
  bad.props.set('shield_arc_ratios', ['nonsense']);
  assert.deepEqual(SA.arcRatios(bad), SA.ARC_RATIOS.capital, 'a bad value falls back to the class split');
}

// 8. in a fight: a Mon Calamari cruiser behind an ISD wears down its aft arc first
{
  const { w, a, b } = setup(11);
  const u = w.spawn(isd, a, 0, 0, 0);
  const foe = w.spawn(mc, b, -900, 0, 0);
  u.heading = 0;
  for (let t = 0; t < 20; t += DT) {
    w.update(DT);
    u.heading = 0;
  }
  const f = SA.arcFractions(u);
  assert.ok(f[SA.AFT] < f[SA.FORE], `the aft arc took the fire (fore ${f[SA.FORE].toFixed(2)}, aft ${f[SA.AFT].toFixed(2)})`);
  console.log(
    `shield arcs ok: ISD fore ${sp} / aft ${u.arcs.max[SA.AFT]} / sides ${u.arcs.max[SA.PORT]}; after 20 s under fire from astern: fore ${(f[0] * 100).toFixed(0)}%, aft ${(f[1] * 100).toFixed(0)}%, port ${(f[2] * 100).toFixed(0)}%, starboard ${(f[3] * 100).toFixed(0)}%`
  );
}

// 9. the HUD: each ship's own top-down silhouette, and the screen frame the ring/shape turns with
{
  const H = await import('../public/js/game/shieldhud.js');
  const { getModelData } = await import('../public/js/model.js');
  const t = H.silhouetteTriangles(getModelData(isd.str('Space_Model_Name')));
  assert.ok(t.length > 600, 'the ISD silhouette has triangles');
  let f0 = Infinity, f1 = -Infinity, l0 = Infinity, l1 = -Infinity;
  for (let i = 0; i < t.length; i += 2) {
    f0 = Math.min(f0, t[i]);
    f1 = Math.max(f1, t[i]);
    l0 = Math.min(l0, t[i + 1]);
    l1 = Math.max(l1, t[i + 1]);
  }
  assert.ok(f1 - f0 > l1 - l0, 'longer than it is wide');
  // a wedge: the stern third is wider than the bow third
  const width = (a, b) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < t.length; i += 2) if (t[i] >= a && t[i] <= b) (lo = Math.min(lo, t[i + 1])), (hi = Math.max(hi, t[i + 1]));
    return hi - lo;
  };
  const third = (f1 - f0) / 3;
  assert.ok(width(f0, f0 + third) > width(f1 - third, f1) * 1.5, 'an ISD is a wedge, wide at the stern and narrow at the bow');
  // a top-down camera (screen y down): bow toward +x on screen when heading 0, port up
  const ui = { r: { project: (x, y, z, out) => ((out.x = x), (out.y = -y), (out.behind = false), out) } };
  const fr = H.screenFrame(ui, { x: 0, y: 0, z: 0, heading: 0, visualRadius: 100 });
  near(fr.fore, 0, 'bow to the right');
  const ang = H.arcAngles(fr);
  near(Math.sin(ang[SA.PORT]), -1, 'port up the screen (heading 0 means port is world +y, screen up)');
  const fr2 = H.screenFrame(ui, { x: 0, y: 0, z: 0, heading: Math.PI / 2, visualRadius: 100 });
  near(Math.sin(fr2.fore), -1, 'turned to world +y: the bow points up the screen');
  console.log(`shield HUD ok: ISD silhouette ${t.length / 6} triangles, ${(f1 - f0).toFixed(0)} long × ${(l1 - l0).toFixed(0)} wide`);
}
