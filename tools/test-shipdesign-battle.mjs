// Ship builder: a registered design spawns in a space battle with its weapons on the slot's bones and fights.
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
const sd = await import('../public/js/game/shipdesign.js');

const hull = db.type('Star_Destroyer'),
  foeType = db.type('Calamari_Cruiser');
if (!hull || !foeType) {
  console.log('no Star_Destroyer / Calamari_Cruiser in this data: skipped');
  process.exit(0);
}
const open = sd.hullSlots(hull).filter(s => !s.locked);
const ion = open.filter(s => s.type === 'HARD_POINT_WEAPON_ION_CANNON');
const laser = open.find(s => s.type === 'HARD_POINT_WEAPON_LASER').stock;
const design = {
  id: 'BATTLE',
  owner: 'Empire',
  hull: hull.name,
  name: 'Gunline',
  slots: Object.fromEntries(ion.map(s => [s.index, laser]))
};
const custom = sd.registerDesign(design);

const names = new Set(),
  seen = new Set();
for (const t of [hull, custom, foeType]) S.modelsForType(t, null, names, seen);
await preloadModels([...names].filter(Boolean));
const mapName = ['_MP_SPACE_ALDERAAN.TED', '_MP_SPACE_ATRAVIS_MADNESS.TED'].find(n => [...archive.index.keys()].some(k => k.endsWith(n)));
assert(mapName, 'a space map to fight on');
const map = await loadMap(mapName);
const nothing = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => undefined });
const DT = 1 / 30;
const near = (x, y, why) => assert.ok(Math.abs(x - y) < 1e-3, `${why}: ${x} vs ${y}`);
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

// The design spawns with the hull's slots, the swapped slots now lasers sitting where the ion cannons were.
{
  const { w, a } = setup();
  const stockShip = w.spawn(hull, a, -4000, 0, 0),
    ship = w.spawn(custom, a, 4000, 0, 0);
  assert.equal(ship.hardpoints.length, stockShip.hardpoints.length, 'same number of hardpoints as the stock hull');
  for (const s of ion) {
    const mine = ship.hardpoints[s.index],
      stock = stockShip.hardpoints[s.index];
    assert.equal(stock.kind, 'HARD_POINT_WEAPON_ION_CANNON');
    assert.equal(mine.kind, 'HARD_POINT_WEAPON_LASER', 'the slot now holds a turbolaser');
    assert.ok(mine.isWeapon && mine.proj === db.type(db.hardpoint(laser).str('Fire_Projectile_Type')), 'it fires the laser projectile');
    assert.ok(mine.local && stock.local, 'the mount bone resolved on the hull model');
    for (const k of ['x', 'y', 'z'])
      assert.ok(Math.abs(mine.local[k] - stock.local[k]) < 1e-6, 'mounted on the ion cannon slot, axis ' + k);
  }
}

// It fights: against a Mon Calamari cruiser the swapped turbolasers fire and do damage.
{
  const { w, a, b } = setup(9);
  const ship = w.spawn(custom, a, -700, 0, 0),
    foe = w.spawn(foeType, b, 700, 0, Math.PI);
  const start = foe.health + foe.hardpoints.reduce((s, h) => s + h.health, 0);
  const swapped = ion.map(s => ship.hardpoints[s.index]);
  const fired = new Set();
  const cool = swapped.map(h => h.cooldown);
  for (let t = 0; t < 40; t += DT) {
    w.update(DT);
    swapped.forEach((h, i) => {
      if (h.cooldown > cool[i] + 1e-6) fired.add(i); // the cooldown jumps back up after a shot
      cool[i] = h.cooldown;
    });
  }
  const end = foe.health + foe.hardpoints.reduce((s, h) => s + h.health, 0);
  assert.ok(end < start, `the cruiser took damage (${start.toFixed(0)} -> ${end.toFixed(0)})`);
  assert.ok(fired.size > 0, 'at least one swapped turbolaser fired');
  console.log(
    `ship design battle ok: Mon Cal ${start.toFixed(0)} -> ${end.toFixed(0)}, swapped guns fired ${fired.size}/${swapped.length}`
  );
}
sd.unregisterDesign(design);

// A player-placed mount: a weapon on top of the hull where no stock hardpoint sits. It attaches at the placed point,
// fires and counts against the tonnage budget.
{
  const { w, a, b } = setup(13);
  const probe = w.spawn(hull, a, -6000, 0, 0);
  const box = probe.model.box;
  const top = [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z];
  const small = sd.componentCatalog('Empire').find(c => c.id === 'HP_Acclamator_Weapon_BL') || sd.componentCatalog('Empire')[0];
  const mounted = {
    id: 'MOUNTED',
    owner: 'Empire',
    hull: hull.name,
    name: 'Topside',
    slots: { [ion[0].index]: null },
    mounts: [{ p: top, yaw: 0, pitch: 0, arc: 360, component: small.id }]
  };
  const stats = sd.designStats(mounted);
  assert.ok(stats.valid, stats.problems.join('; '));
  const stock = sd.designStats({ id: 's', hull: hull.name, slots: { [ion[0].index]: null } });
  assert.equal(
    stats.tonnage - stock.tonnage,
    sd.mountTonnage(db.hardpoint(small.id), 360) + sd.mountOverhead(stock.capacity),
    'a mount weighs its weapon × arc plus overhead'
  );
  assert.ok(stats.cost > stock.cost, 'and costs more than without it');

  // A heavy capital battery on top of a full stock loadout is over budget.
  const heavy = { ...mounted, id: 'HEAVY', slots: {}, mounts: [{ ...mounted.mounts[0], component: 'HP_Star_Destroyer_Weapon_FL' }] };
  assert.ok(!sd.designStats(heavy).valid, 'an extra capital battery does not fit a stock ISD');
  // A Rebel weapon is not on the Empire's list.
  assert.ok(!sd.designStats({ ...mounted, id: 'X', mounts: [{ ...mounted.mounts[0], component: 'HP_Calamari_Cruiser_Weapon_BL' }] }).valid);

  const t = sd.registerDesign(mounted);
  await preloadModels([...S.modelsForType(t)].filter(Boolean));
  const ship = w.spawn(t, a, -700, 0, 0),
    foe = w.spawn(foeType, b, 700, 0, Math.PI);
  const hp = ship.hardpoints.at(-1);
  assert.equal(ship.hardpoints.length, probe.hardpoints.length + 1, 'the removed ion cannon stays as inert art, plus the mount');
  assert.ok(hp.def.name.endsWith('_MT00') && hp.isWeapon, 'the mount is a weapon hardpoint');
  const s = ship.scale;
  near(hp.local.x, -top[1] * s, 'mounted at the placed point (x)');
  near(hp.local.y, top[0] * s, 'mounted at the placed point (y)');
  near(hp.local.z, top[2] * s, 'mounted at the placed point (z)');
  let shots = 0,
    last = hp.cooldown;
  for (let t2 = 0; t2 < 40; t2 += DT) {
    w.update(DT);
    if (hp.cooldown > last + 1e-6) shots++;
    last = hp.cooldown;
  }
  assert.ok(shots > 0, 'the placed mount fired');
  console.log(`placed mount ok: ${stats.tonnage}/${stats.capacity} t, ${stats.cost}cr, fired ${shots}x`);
  sd.unregisterDesign(mounted);
}

// A removed slot keeps its turret model but is inert: it never fires and never takes damage, and the hull around it
// doesn't look destroyed (the part model is still attached). A custom hangar launches its own squadrons.
{
  const h = sd.hullHangar(hull);
  const squads = sd.availableSquadrons({ faction: 'Empire', tech: 5, unlockedTypes: [], lockedTypes: [] });
  const pick = squads.find(t => !h.stock.some(e => e.type.toUpperCase() === t.name.toUpperCase())) || squads[0];
  const design = {
    id: 'CARRIER',
    owner: 'Empire',
    hull: hull.name,
    name: 'Carrier',
    slots: Object.fromEntries(ion.map(s => [s.index, null])),
    hangar: [{ type: pick.name, start: h.launch, reserve: h.capacity - h.launch }]
  };
  const t = sd.registerDesign(design);
  const names = new Set();
  S.modelsForType(t, null, names, new Set());
  await preloadModels([...names].filter(Boolean));
  const { w, a, b } = setup(17);
  const stockShip = w.spawn(hull, a, -6000, 3000, 0),
    ship = w.spawn(t, a, -700, 0, 0),
    foe = w.spawn(foeType, b, 700, 0, Math.PI);
  const partNames = u => u.hardpoints.filter(h => h.part).map(h => h.def.str('Model_To_Attach'));
  assert.deepEqual(partNames(ship), partNames(stockShip), 'every turret model is still on the hull');
  const inert = ion.map(s => ship.hardpoints[s.index]);
  for (const hp of inert) {
    assert.equal(hp.kind, 'HARD_POINT_DUMMY_ART');
    assert.ok(!hp.isWeapon && !hp.targetable && !hp.destroyable, 'inert: no weapon, not a target, not destroyable');
    assert.ok(hp.part, 'its turret model is attached');
  }
  const before = inert.map(hp => hp.health);
  let launched = 0;
  for (let s = 0; s < 40; s += DT) {
    w.update(DT);
    launched = Math.max(
      launched,
      ship.garrison.reduce((n, g) => n + g.live.filter(q => !q.dead).length, 0)
    );
  }
  inert.forEach((hp, i) => {
    assert.ok(hp.alive && hp.health === before[i], 'the inert turrets took no damage');
  });
  assert.ok(launched >= 1, `the carrier launched ${pick.name}`);
  assert.ok(launched <= h.launch, 'no more at once than its bays launch');
  assert.deepEqual(
    ship.garrison.map(g => g.type),
    [pick],
    'it carries only the chosen squadron, none of the stock ones'
  );
  console.log(`removed slots + hangar ok: launched up to ${launched} × ${pick.name}, inert turrets untouched`);
  sd.unregisterDesign(design);
}

// A hangar added to a hull that never had one: a Mon Calamari cruiser with a placed hangar bay launches fighters,
// and stops once that bay is destroyed.
{
  const mc = db.type('Calamari_Cruiser');
  const sq = sd.availableSquadrons({ faction: 'Rebel', tech: 5, unlockedTypes: [], lockedTypes: [] })[0];
  const bay = sd.bayTemplate('Rebel');
  const design = {
    id: 'MCCARRIER',
    owner: 'Rebel',
    hull: mc.name,
    name: 'Home One Lite',
    slots: Object.fromEntries(
      sd
        .hullSlots(mc)
        .filter(s => !s.locked)
        .slice(0, 2)
        .map(s => [s.index, null])
    ),
    hangarSize: { launch: 2, capacity: 6 },
    hangar: [{ type: sq.name, start: 2, reserve: 4 }],
    mounts: [{ p: [0, 0, 60], yaw: 0, arc: 180, component: bay.name }]
  };
  const t = sd.registerDesign(design);
  const names = new Set();
  S.modelsForType(t, null, names, new Set());
  await preloadModels([...names].filter(Boolean));
  const { w, b } = setup(23);
  const ship = w.spawn(t, b, 0, 0, 0);
  const bayHp = ship.hardpoints.find(h => h.kind === 'HARD_POINT_FIGHTER_BAY');
  assert.ok(bayHp && bayHp.local, 'the placed bay is a fighter bay on its bone');
  let most = 0;
  const live = () => ship.garrison.reduce((n, g) => n + g.live.filter(q => !q.dead).length, 0);
  for (let s = 0; s < 30; s += DT) {
    w.update(DT);
    most = Math.max(most, live());
  }
  assert.ok(most >= 1 && most <= 2, `the cruiser launched ${most} × ${sq.name} (bays: 2)`);
  // knock out the bay: no more launches
  const launchedBefore = ship.garrison.reduce((n, g) => n + (g.spawned || 0), 0);
  for (const g of ship.garrison) for (const q of g.live) q.dead = true;
  w.destroyHardpoint(ship, bayHp, null);
  for (let s = 0; s < 20; s += DT) w.update(DT);
  assert.equal(
    ship.garrison.reduce((n, g) => n + (g.spawned || 0), 0),
    launchedBefore,
    'no launches after the bay is gone'
  );
  console.log(`added hangar ok: Mon Cal launched up to ${most} × ${sq.name}, none after losing its bay`);
  sd.unregisterDesign(design);
}

// Systems in battle: the spawned ship carries the scaled shields, speed, hull and hardpoint health.
{
  const design = { id: 'SYSTEMS', owner: 'Empire', hull: hull.name, name: 'Bulwark', slots: {}, systems: { shields: 1, armor: 1, engines: -2 } };
  const st = sd.designStats(design);
  if (!st.valid) design.hangarSize = { launch: 0, capacity: 0 }; // make room if needed
  const t = sd.registerDesign(design);
  const { w, a } = setup(29);
  const stockShip = w.spawn(hull, a, -3000, 0, 0),
    ship = w.spawn(t, a, 3000, 0, 0);
  near(ship.maxShield, stockShip.maxShield * 1.15, 'shield points');
  near(ship.shieldRate, stockShip.shieldRate * 1.15, 'shield recharge');
  near(ship.maxSpeed, stockShip.maxSpeed * 0.8, 'speed');
  near(ship.turnRate, stockShip.turnRate * 0.8, 'turn rate');
  near(ship.baseHealth, stockShip.baseHealth * 1.15, 'hull health');
  const sum = u => u.hardpoints.reduce((n, h) => n + h.maxHealth, 0);
  near(sum(ship), sum(stockShip) * 1.15, 'hardpoint health');
  console.log(`systems ok: shields ×1.15, armor ×1.15, engines ×0.8 (AI power ${t.num('AI_Combat_Power')} vs ${hull.num('AI_Combat_Power')})`);
  sd.unregisterDesign(design);
}

// A placed mount shows the battery model its weapon came with, scaled from its own ship to this hull.
{
  const vsd = db.type('Victory_Destroyer');
  const comp = db.hardpoint('HP_Acclamator_Weapon_BL');
  if (vsd && comp?.str('Model_To_Attach')) {
    const look = sd.mountLook(comp, vsd);
    const design = { id: 'LOOK', owner: 'Empire', hull: vsd.name, name: 'Look', slots: {}, hangarSize: { launch: 0, capacity: 0 }, mounts: [{ p: [0, 0, 60], yaw: 0, arc: 180, component: comp.name }] };
    const st = sd.designStats(design);
    assert.ok(st.valid, st.problems.join('; '));
    const t = sd.registerDesign(design);
    const names = new Set();
    S.modelsForType(t, null, names, new Set());
    assert.ok(names.has(look.model) || [...names].some(n => n.toUpperCase() === look.model.toUpperCase()), 'the battery model is preloaded');
    await preloadModels([...names].filter(Boolean));
    const { w, a } = setup(31);
    const ship = w.spawn(t, a, 0, 0, 0);
    const hp = ship.hardpoints.at(-1);
    assert.ok(hp.part, 'the mount carries a battery model');
    const m = new THREE.Matrix4().copy(hp.part.matrix),
      sc = new THREE.Vector3();
    m.decompose(new THREE.Vector3(), new THREE.Quaternion(), sc);
    near(sc.x, look.scale, 'battery model scaled from its own ship to this hull');
    console.log(`mount model ok: ${look.model} at ×${look.scale} on the ${vsd.name}`);
    sd.unregisterDesign(design);
  }
}

// Ability modules in battle: the ship has exactly its chosen abilities and an added one works.
{
  const { useAbility } = await import('../public/js/game/abilities.js');
  const ptw = sd.abilityCatalog('Empire').find(e => e.kind === 'POWER_TO_WEAPONS');
  const design = { id: 'ABIL', owner: 'Empire', hull: hull.name, name: 'Hammer', slots: {}, abilities: ['STAR_DESTROYER:TRACTOR_BEAM', ptw.key] };
  const st = sd.designStats(design);
  assert.ok(st.valid, st.problems.join('; '));
  const t = sd.registerDesign(design);
  const { w, a } = setup(37);
  const ship = w.spawn(t, a, 0, 0, 0),
    stockShip = w.spawn(hull, a, 4000, 0, 0);
  const kinds = u => (u.abilities || []).map(s => s.def.kind);
  assert.deepEqual(kinds(stockShip), ['TRACTOR_BEAM']);
  assert.deepEqual(kinds(ship).sort(), ['POWER_TO_WEAPONS', 'TRACTOR_BEAM']);
  const r = useAbility(w, ship, 'POWER_TO_WEAPONS');
  assert.ok(!r || typeof r !== 'string', 'power to weapons switches on: ' + r);
  for (let s = 0; s < 1; s += DT) w.update(DT);
  assert.ok(ship.abilities.find(s => s.def.kind === 'POWER_TO_WEAPONS').on || ship.abilities.find(s => s.def.kind === 'POWER_TO_WEAPONS').active, 'and is running');
  console.log(`abilities ok: ${kinds(ship).join(' + ')} on the ISD`);
  sd.unregisterDesign(design);
}

// A station design in battle: its hardpoints, shields and garrison (ships kept, squadrons replaced forever).
{
  const sb = db.type('Empire_Star_Base_3');
  const sq = sd.availableSquadrons({ faction: 'Empire', tech: 5, unlockedTypes: [], lockedTypes: [] }).find(t => /Defender/i.test(t.name)) ||
    sd.availableSquadrons({ faction: 'Empire', tech: 5, unlockedTypes: [], lockedTypes: [] }).at(-1);
  const design = { id: 'SBX', owner: 'Empire', hull: sb.name, name: 'Bastion', slots: {}, systems: { shields: 2, armor: -1 }, hangar: [{ type: sq.name, start: 2, reserve: -1 }], hangarSize: { launch: 2, capacity: 2 } };
  const st = sd.designStats(design);
  assert.ok(st.valid, st.problems.join('; '));
  const t = sd.registerDesign(design);
  const names = new Set();
  S.modelsForType(t, null, names, new Set());
  await preloadModels([...names].filter(Boolean));
  const { w, a } = setup(41);
  const stock = w.spawn(sb, a, -5000, 0, 0),
    base = w.spawn(t, a, 5000, 0, 0);
  near(base.maxShield, stock.maxShield * 1.3, 'station shields +2');
  const types = base.garrison.map(g => g.type.name);
  assert.ok(types.includes(sq.name) && types.includes('Tartan_Patrol_Cruiser'), 'its squadrons and its garrison ship: ' + types.join(','));
  assert.equal(base.garrison.find(g => g.type === sq).remaining, -1, 'squadrons replaced forever');
  console.log(`station ok: ${t.name} garrison ${types.join(', ')}`);
  sd.unregisterDesign(design);
}
