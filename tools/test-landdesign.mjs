// Land designer (infantry platoons): what a platoon is made of, the squad rules, price, registry, the galaxy's build tab,
// and mods. Runs on the base game; with SWR_TEST_MOD set to a mod (AotCW is the one it was built around) it runs on that.
// Nothing is checked against a unit or weapon name: every expectation is computed from the loaded data, and a made-up
// modded weapon and soldier prove that new data is read the same way.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openGame } from './megfs.mjs';
const modPath = process.env.SWR_TEST_MOD;
const archive = openGame(fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url)), modPath ? [modPath] : []);
globalThis.fetch = async input => {
  const path = String(input);
  if (path.startsWith('api/find?q=')) {
    const re = new RegExp(decodeURIComponent(path.slice(11)), 'i');
    return new Response(JSON.stringify([...archive.index.keys()].filter(n => re.test(n))));
  }
  const key = archive.resolve(decodeURIComponent(path.replace(/^asset\//, '').split('?')[0])),
    data = key && archive.read(key);
  return new Response(data ? new Uint8Array(data) : null, { status: data ? 200 : 404 });
};
const { db, loadGameData, ObjType, registerRuntimeTypes, unregisterRuntimeTypes } = await import('../public/js/gamedata.js');
await loadGameData();
const ld = await import('../public/js/game/landdesign.js');
const { squadSizes, seat, sequentialSizes } = await import('../public/js/game/landsquads.js');
assert.deepEqual(sequentialSizes(10, 4), [4, 4, 2]);
assert.deepEqual(
  [0, 3, 4, 5, 8].map(p => seat([3, 2, 4], p)),
  [
    { gi: 0, i: 0, inGroup: 3 },
    { gi: 1, i: 0, inGroup: 2 },
    { gi: 1, i: 1, inGroup: 2 },
    { gi: 2, i: 0, inGroup: 4 },
    { gi: 2, i: 3, inGroup: 4 }
  ]
);
const sd = await import('../public/js/game/shipdesign.js');
const { designHull } = await import('../public/js/game/shiphooks.js');
const up = s => String(s).toUpperCase();
const player = faction => ({ faction, tech: 5, unlockedTypes: [], lockedTypes: [], disabledTypes: [], designs: [] });

// every faction that has platoons to design
const factions = [...new Set([...db.types.values()].flatMap(t => (t.has('Company_Units') ? t.list('Affiliation') : [])))];
const byFaction = new Map(factions.map(f => [f, ld.designablePlatoons(player(f))]).filter(([, l]) => l.length));
assert.ok(byFaction.size, 'some faction can design a platoon');
const everyPlatoon = [...new Set([...byFaction.values()].flat())];

// 1. A stock design is the stock platoon: same soldiers, same squads, same price, time and population.
let spawnerPlatoons = 0;
for (const base of everyPlatoon) {
  const { roster, spawner } = ld.rosterOf(base);
  if (spawner) spawnerPlatoons++;
  const soldiers = ld.soldiersOf(roster);
  assert.ok(soldiers.length && soldiers.every(ld.isSoldier), `${base.name}: every member is a soldier`);
  const owner = base.list('Affiliation')[0];
  const stock = { ...ld.stockDesign(base, owner), id: 'S' };
  assert.deepEqual(
    stock.squads.flatMap(s => s.flatMap(m => Array(m.count).fill(m.unit))),
    soldiers.map(t => t.name),
    `${base.name}: the stock squads hold the roster in order`
  );
  const size = ld.squadSizeOf(roster);
  assert.ok(
    stock.squads.every((s, i) => s.reduce((a, m) => a + m.count, 0) === size || i === stock.squads.length - 1),
    `${base.name}: the stock cut is full squads and a short last one`
  );
  const st = ld.landStats(stock);
  assert.ok(st.valid, `${base.name}: ${st.problems.join('; ')}`);
  assert.equal(st.cost, base.num('Build_Cost_Credits'), `${base.name}: stock price`);
  assert.equal(st.time, Math.max(1, Math.round(base.num('Build_Time_Seconds'))), `${base.name}: stock time`);
  assert.equal(st.pop, base.num('Population_Value', 1), `${base.name}: stock population`);
}

// 2. Pick a platoon with several soldier types to work with.
const owner =
  [...byFaction.keys()].find(f => byFaction.get(f).some(b => ld.loadoutsFor(b, player(f)).length >= 3)) || [...byFaction.keys()][0];
const mine = player(owner);
const base = byFaction.get(owner).reduce((best, b) => (ld.loadoutsFor(b, mine).length > ld.loadoutsFor(best, mine).length ? b : best));
const pool = ld.loadoutsFor(base, mine);
const { roster } = ld.rosterOf(base);
const size = ld.squadSizeOf(roster);
const stockDesign = { ...ld.stockDesign(base, owner), id: 'T1', name: 'Test Platoon' };
const stockStats = ld.landStats(stockDesign);
assert.ok(
  pool.some(l => up(l.unit) === up(ld.soldiersOf(roster)[0].name)),
  "the platoon's own soldiers are offered"
);
assert.ok(
  pool.every(l => ld.isSoldier(l.type) && l.weapons.length),
  'every offered soldier is armed'
);
// identical soldiers are one entry: no two entries look the same, and the ones merged all share the entry's signature
assert.equal(new Set(pool.map(l => l.sig)).size, pool.length, 'no two offered soldiers are identical');
for (const l of pool)
  assert.ok(
    l.alts.includes(l.unit) && l.alts.every(n => ld.soldierInfo(db.type(n)).sig === l.sig),
    `${l.unit}: the soldiers it stands for are identical`
  );
for (const t of ld.soldiersOf(roster))
  assert.ok(
    pool.some(l => l.alts.some(n => up(n) === up(t.name))),
    `${t.name}: the platoon's own soldier has an entry`
  );
assert.ok(
  pool.every(l => l.from.length),
  'each entry says which platoons field it'
);

// 3. How many squads: copy the first full squad; the price follows the soldiers' combat power.
const full = ld.expandSquads(stockDesign).find(s => s.length === size) || ld.expandSquads(stockDesign)[0];
const more = { ...stockDesign, squads: [...stockDesign.squads, ld.compressSquad(full)] };
const plus = ld.landStats(more);
if (stockStats.squads < stockStats.maxSquads) {
  assert.ok(plus.valid, plus.problems.join('; '));
  assert.equal(plus.squads, stockStats.squads + 1);
  assert.ok(plus.cost > stockStats.cost && plus.count > stockStats.count, 'another squad costs more and adds soldiers');
}
const tooMany = { ...stockDesign, squads: Array.from({ length: stockStats.maxSquads + 1 }, () => ld.compressSquad(full)) };
assert.ok(!ld.landStats(tooMany).valid, 'a platoon cannot have more squads than the cap');
assert.ok(!ld.landStats({ ...stockDesign, squads: [] }).valid, 'a platoon needs a squad');
// any squad may be short, from one soldier up to the squad size, and the engine is told the sizes when they are not its own cut
assert.ok(!ld.landStats({ ...stockDesign, squads: [[]] }).valid, 'an empty squad is refused');
assert.ok(
  !ld.landStats({ ...stockDesign, squads: [ld.compressSquad([...full, full[0]])] }).valid,
  'a squad cannot be bigger than the platoon’s squad size'
);
assert.deepEqual(ld.landStats(stockDesign).sizes, stockStats.sizes);
if (stockStats.squads >= 2 && size > 1) {
  const short = { ...stockDesign, id: 'T9', squads: [ld.compressSquad(full.slice(0, size - 1)), ...stockDesign.squads.slice(1)] };
  const ss = ld.landStats(short);
  assert.ok(ss.valid, ss.problems.join('; '));
  assert.equal(ss.sizes[0], size - 1, 'the first squad is one short');
  assert.ok(ss.cost < stockStats.cost && ss.count === stockStats.count - (stockStats.sizes[0] - (size - 1)), 'fewer soldiers cost less');
  const t9 = sd.registerDesign(short),
    rosterOf9 = ld.rosterOf(t9).roster;
  assert.deepEqual(rosterOf9.list('Squad_Sizes').map(Number), ss.sizes, 'the roster lists the squad sizes');
  assert.deepEqual(squadSizes(rosterOf9, ss.count), ss.sizes, 'and the battle reads them');
  assert.deepEqual(
    [...Array(ss.count).keys()].map(p => seat(ss.sizes, p).gi).filter((g, i, a) => a.indexOf(g) === i).length,
    ss.sizes.length,
    'every squad gets soldiers'
  );
  sd.unregisterDesign(short);
}
// the stock cut needs no list
{
  const t8 = sd.registerDesign({ ...stockDesign, id: 'T8' });
  assert.equal(ld.rosterOf(t8).roster.list('Squad_Sizes').length, 0, 'a stock-shaped design lists no squad sizes');
  sd.unregisterDesign({ ...stockDesign, id: 'T8' });
}
assert.ok(!ld.landStats({ ...stockDesign, squads: [[{ unit: 'No_Such_Soldier', count: size }]] }).valid, 'unknown soldiers are refused');
const foreign = [...db.types.values()].find(
  t => !t.categories().has('INFANTRY') && !t.categories().has('DROID') && t.has('Land_Model_Name')
);
if (foreign)
  assert.ok(!ld.landStats({ ...stockDesign, squads: [[{ unit: foreign.name, count: size }]] }).valid, 'a vehicle is not a soldier');

// 4. Which soldier fills a slot: the cost is the stock price scaled by combat power, exactly.
const other = pool.find(l => up(l.unit) !== up(full[0]));
if (other) {
  const swapped = {
    ...stockDesign,
    squads: stockDesign.squads.map((s, i) => (i === 0 ? ld.compressSquad([other.unit, ...ld.expandSquads(stockDesign)[0].slice(1)]) : s))
  };
  const sw = ld.landStats(swapped);
  assert.ok(sw.valid, sw.problems.join('; '));
  const power = n => Math.max(1, db.type(n).num('AI_Combat_Power', 1));
  const stockPower = ld.soldiersOf(roster).reduce((a, t) => a + power(t.name), 0);
  assert.equal(
    sw.cost,
    Math.max(1, Math.round((base.num('Build_Cost_Credits') * sw.names.reduce((a, n) => a + power(n), 0)) / stockPower)),
    'price follows combat power'
  );
}

// 4b. Squad abilities: given from the abilities the faction's soldiers carry, to every soldier of the squad.
const { abilityPool } = await import('../public/js/game/landsquadabilities.js');
const { landAbilities, FORCE } = await import('../public/js/game/landabilities.js');
for (const k of FORCE)
  assert.ok(ld.abilityKinds.engine.has(k) && !ld.abilityKinds.portable.has(k), `${k}: a Force power cannot be given to other soldiers`);
for (const k of ld.abilityKinds.portable) assert.ok(ld.abilityKinds.engine.has(k), `${k} is a kind the engine codes`);
const abilityPoolNow = abilityPool(base, mine);
assert.ok(
  abilityPoolNow.every(a => a.key && a.label && a.kind),
  'every offered ability is described'
);
assert.ok(
  abilityPoolNow.every(a => !ld.abilityKinds.engine.has(a.kind) || ld.abilityKinds.portable.has(a.kind)),
  'only portable abilities are offered'
);
const squadTypes = ld.expandSquads(stockDesign)[0].map(n => db.type(n));
const gift = abilityPoolNow.find(a => !squadTypes.every(t => ld.soldierKinds(t).has(a.kind)));
let abilitiesChecked = 'no ability to give here';
if (gift) {
  const given = { ...stockDesign, id: 'TA', name: 'Gifted', abilities: [[gift.key]] };
  const gs = ld.landStats(given);
  assert.ok(gs.valid, gs.problems.join('; '));
  assert.ok(gs.cost > stockStats.cost, 'an added ability costs');
  const sq0 = ld.expandSquads(given)[0],
    sq0Power = sq0.reduce((a, n) => a + Math.max(1, db.type(n).num('AI_Combat_Power', 1)), 0);
  const expectedRise = (base.num('Build_Cost_Credits') * ld.ABILITY_COST * sq0Power) / stockStats.stockPower;
  assert.ok(
    Math.abs(gs.cost - stockStats.cost - expectedRise) <= 1,
    `the rise is the ability's share of the squad's price (${gs.cost - stockStats.cost} vs ${expectedRise.toFixed(1)})`
  );
  const inSquad0 = gs.typeNames.slice(0, sq0.length),
    rest = gs.typeNames.slice(sq0.length);
  assert.deepEqual(rest, stockStats.names.slice(sq0.length), 'the other squads keep their own soldiers');
  assert.ok(
    inSquad0.every((n, i) => n === sq0[i] || gs.plan.some(p => p.name === n && up(p.base) === up(sq0[i]))),
    'squad 1 uses variants of its soldiers'
  );
  const registered = sd.registerDesign(given),
    rosterOfGift = ld.rosterOf(registered).roster;
  assert.deepEqual(
    ld.soldiersOf(rosterOfGift).map(t => t.name),
    gs.typeNames,
    'the roster holds the variants in squad order'
  );
  for (const p of gs.plan) {
    const v = db.type(p.name),
      stock = db.type(p.base);
    assert.ok(v && designHull(v) === stock, `${p.name} counts as its soldier`);
    const kinds = landAbilities(v).map(d => d.kind);
    assert.ok(kinds.includes(gift.kind), `${p.name} carries ${gift.kind}`);
    for (const d of landAbilities(stock)) assert.ok(kinds.includes(d.kind), `${p.name} keeps ${d.kind}`);
    const shape = t => ld.weaponsOf(t).map(w => [w.projectile, w.range, w.recharge, w.pulses].join('/'));
    assert.deepEqual(shape(v), shape(stock), 'and its weapons');
  }
  sd.unregisterDesign(given);
  assert.ok(
    gs.plan.every(p => !db.type(p.name)),
    'the variants unregister with the design'
  );
  // refusals
  const bad = a => ld.landStats({ ...stockDesign, id: 'TB', abilities: a });
  assert.ok(!bad([['NO_SUCH_SOLDIER:SPRINT']]).valid, 'an unknown ability is refused');
  assert.ok(!bad([[gift.key, gift.key]]).valid, 'the same ability twice is refused');
  assert.ok(!bad(Array.from({ length: stockStats.squads + 1 }, () => [])).valid, 'abilities for a squad that does not exist are refused');
  const heavy = [...db.types.values()]
    .flatMap(t => (ld.isSoldier(t) ? [t] : []))
    .flatMap(t => landAbilities(t).map(d => ({ t, d })))
    .find(({ d }) => ld.abilityKinds.engine.has(d.kind) && !ld.abilityKinds.portable.has(d.kind));
  if (heavy) assert.ok(!bad([[`${up(heavy.t.name)}:${heavy.d.kind}`]]).valid, `${heavy.d.kind} (tied to its soldier) is refused`);
  const many = abilityPoolNow.filter(a => !squadTypes.every(t => ld.soldierKinds(t).has(a.kind)));
  const kindsSeen = new Set(),
    distinct = many.filter(a => !kindsSeen.has(a.kind) && kindsSeen.add(a.kind));
  if (distinct.length > ld.MAX_SQUAD_ABILITIES)
    assert.ok(!bad([distinct.slice(0, ld.MAX_SQUAD_ABILITIES + 1).map(a => a.key)]).valid, 'a squad has a limit on added abilities');
  abilitiesChecked = `${gift.label} on squad 1 for +${gs.cost - stockStats.cost}cr, ${gs.plan.length} soldier variants`;
}

// 5. The types it registers (through the shared design registry), saves and loads, retires and unregisters.
const design = { ...(other ? { ...stockDesign } : stockDesign), id: 'T2', name: 'Registered Platoon' };
if (other) design.squads = [ld.compressSquad([other.unit, ...ld.expandSquads(stockDesign)[0].slice(1)]), ...stockDesign.squads.slice(1)];
const t = sd.registerDesign(design);
assert.equal(db.type(t.name), t, 'the platoon is a game type');
assert.equal(sd.designTypeName(design), t.name);
assert.equal(designHull(t), base, 'it counts as its platoon for buffs and locks');
assert.equal(t.num('Build_Cost_Credits'), ld.landStats(design).cost, 'it costs what the window said');
assert.equal(db.t(t.str('Text_ID')), design.name, 'it has its own name');
const rosterType = ld.rosterOf(t).roster;
assert.deepEqual(
  ld.soldiersOf(rosterType).map(s => s.name),
  ld.landStats(design).names,
  'its roster is the designed soldiers, in squad order'
);
assert.equal(ld.squadSizeOf(rosterType), size, 'squads keep the platoon’s size');
const spawnerChain = !!ld.rosterOf(base).spawner;
if (spawnerChain) {
  // AotCW's company spawner script spawns the type named like the spawner with _DUMMY for _SPAWNER: that must be ours
  const spawner = db.type(t.list('Company_Units')[0]);
  assert.ok(spawner && /_SPAWNER$/i.test(spawner.name), 'a spawner platoon keeps a spawner');
  assert.equal(db.type(up(spawner.name).replace(/_SPAWNER$/, '_DUMMY')), rosterType, 'the spawner script finds the designed roster');
  assert.equal(designHull(spawner), ld.rosterOf(base).spawner, 'the spawner counts as the stock spawner');
}
// saves round-trip: a structured clone registers the same types
const copy = structuredClone(design);
sd.unregisterDesign(design);
assert.equal(db.type(t.name), undefined, 'unregistered');
assert.equal(db.type(up(t.name) + '_DUMMY'), undefined, 'and its roster too');
sd.registerDesigns([copy]);
assert.ok(db.type(t.name), 'a saved design registers again');
sd.registerDesign({ ...copy, retired: true });
assert.equal(db.type(t.name).bool('Build_Tab_Land_Units'), false, 'a retired platoon leaves the build tab');
sd.registerDesign(copy);

// 6. The galaxy: a planet that can train a platoon offers the design beside it, and queues it. Any campaign, any faction
// with a planet that trains one of the platoons it can design.
const { startingGalaxy, loadCampaignData } = await import('../public/js/game/galaxy.js');
const { availableUnits, queueUnit } = await import('../public/js/game/galacticproduction.js');
const data = await loadCampaignData();
sd.unregisterDesign(copy);
let galaxyChecked = '';
search: for (const campaign of [...data.campaigns.values()].slice(0, 80)) {
  let g;
  try {
    g = startingGalaxy(data, campaign);
  } catch {
    continue;
  }
  for (const p0 of g.players) {
    const plats = [...byFaction].find(([f]) => up(f) === up(p0.faction))?.[1];
    if (!plats) continue;
    p0.tech = 5;
    p0.credits = 1e7;
    for (const planet of g.planets.filter(q => q.owner === p0.faction)) {
      const avail = availableUnits(g, planet.index, p0.faction, 'ground'),
        stockPlatoon = plats.find(b => avail.includes(b));
      if (!stockPlatoon) continue;
      // the window offers what this player's planets can train now: nothing locked, no barracks missing
      ld.setPlatoonGate(null);
      const ungated = ld.designablePlatoons(p0);
      ld.setPlatoonGate(ld.buildableNowGate(g, p0.faction, availableUnits));
      const now = ld.designablePlatoons(p0);
      assert.ok(now.includes(stockPlatoon) && now.every(t => ungated.includes(t)), 'the gate only narrows the list');
      const trains = t => g.planets.some(q => q.owner === p0.faction && availableUnits(g, q.index, p0.faction, 'ground').includes(t));
      assert.ok(now.every(trains), 'every platoon offered can be trained at one of the player’s planets');
      assert.ok(
        ungated.filter(t => !now.includes(t)).every(t => !trains(t)),
        'every platoon left out cannot be trained anywhere yet'
      );
      p0.lockedTypes = [...(p0.lockedTypes || []), stockPlatoon.name]; // what a story script's Lock_Unit does
      ld.setPlatoonGate(ld.buildableNowGate(g, p0.faction, availableUnits));
      assert.ok(!ld.designablePlatoons(p0).includes(stockPlatoon), 'a locked platoon is not offered');
      p0.lockedTypes.pop();
      ld.setPlatoonGate(null);
      const galaxyDesign = { ...ld.stockDesign(stockPlatoon, p0.faction), id: 'T3', name: 'Galaxy Platoon' };
      sd.registerDesign(galaxyDesign); // a new galaxy starts with no designs; a loaded save registers the player's list
      const type = db.type(sd.designTypeName(galaxyDesign));
      assert.ok(availableUnits(g, planet.index, p0.faction, 'ground').includes(type), 'the design is in the ground build tab');
      assert.equal(queueUnit(g, planet.index, p0.faction, type), null, 'and queues');
      assert.ok(ld.landInUse(g, galaxyDesign), 'a queued platoon is in use (retire, do not delete)');
      sd.unregisterDesign(galaxyDesign);
      galaxyChecked = `${stockPlatoon.name} at ${planet.name || planet.index} (${campaign.name})`;
      break search;
    }
  }
}
assert.ok(galaxyChecked, 'some campaign planet trains a platoon that can be designed');

// 7. Mods: a weapon and a soldier the loader has never seen. The window describes them from their data.
const prop = (o, k, v) => o.props.set(k.toLowerCase(), Array.isArray(v) ? v.map(String) : [String(v)]);
const shot = new ObjType('Projectile', 'MOD_PLASMA_BOLT');
prop(shot, 'Projectile_Damage', 12);
prop(shot, 'Projectile_Category', 'MISSILE');
prop(shot, 'Projectile_Does_Shield_Damage', 'No');
const gun = new ObjType('HardPoint', 'HP_MOD_PLASMA_CASTER_ATTACH');
for (const [k, v] of Object.entries({
  Type: 'HARD_POINT_WEAPON_LASER',
  Fire_Projectile_Type: 'MOD_PLASMA_BOLT',
  Fire_Min_Recharge_Seconds: 3,
  Fire_Max_Recharge_Seconds: 5,
  Fire_Pulse_Count: 2,
  Fire_Range_Distance: 777,
  Fire_Category_Restrictions: 'Air, Wall, Droid',
  Model_To_Attach: 'MOD_PLASMA_CASTER.ALO',
  Attachment_Bone: 'B_Gun'
}))
  prop(gun, k, v);
const stockSoldier = ld.soldiersOf(roster)[0];
const modSoldier = new ObjType(stockSoldier.tag, 'MOD_PLASMA_TROOPER');
modSoldier.parent = stockSoldier;
prop(modSoldier, 'Variant_Of_Existing_Type', stockSoldier.name);
prop(modSoldier, 'HardPoints', ['HP_MOD_PLASMA_CASTER_ATTACH']);
prop(modSoldier, 'AI_Combat_Power', 40);
const modPlatoon = new ObjType(base.tag, 'MOD_PLASMA_PLATOON');
modPlatoon.parent = ld.rosterOf(base).spawner ? ld.rosterOf(base).roster : base;
prop(modPlatoon, 'Variant_Of_Existing_Type', modPlatoon.parent.name);
prop(modPlatoon, 'Company_Units', [
  'MOD_PLASMA_TROOPER',
  ...ld
    .soldiersOf(roster)
    .slice(1)
    .map(s => s.name)
]);
registerRuntimeTypes({ types: [shot, modSoldier, modPlatoon], hardpoints: [gun], text: {} });
try {
  const w = ld.weaponsOf(modSoldier);
  assert.equal(w.length, 1, 'the modded soldier carries one weapon');
  assert.equal(w[0].range, 777);
  assert.equal(w[0].damage, 12);
  assert.equal(w[0].pulses, 2);
  assert.equal(w[0].recharge, 4, 'cooldown is the middle of its min and max');
  assert.ok(Math.abs(w[0].dps - (12 * 2) / 4) < 1e-9, 'damage per second from damage, pulses and cooldown');
  assert.ok(w[0].direct && w[0].shot === 'MISSILE' && w[0].shields === false, 'shot kind and shield flag from the projectile');
  assert.deepEqual(w[0].blocked, ['Air', 'Droid'], 'what it cannot hit comes from Fire_Category_Restrictions');
  assert.deepEqual(
    ld.attachmentsOf(modSoldier),
    [{ hp: 'HP_MOD_PLASMA_CASTER_ATTACH', model: 'MOD_PLASMA_CASTER.ALO', bone: 'B_Gun' }],
    'its model goes on its bone'
  );
  assert.ok(ld.isSoldier(modSoldier));
  // a platoon that fields it makes it a soldier the faction's platoons may use
  const inPool = ld.loadoutsFor(base, mine).find(l => l.unit === 'MOD_PLASMA_TROOPER');
  if (modPlatoon.list('Affiliation').some(a => up(a) === up(owner)) && ld.isDesignablePlatoon(modPlatoon))
    assert.ok(inPool, 'a modded soldier appears in the family');
} finally {
  unregisterRuntimeTypes({
    types: ['MOD_PLASMA_TROOPER', 'MOD_PLASMA_PLATOON', 'MOD_PLASMA_BOLT'],
    hardpoints: ['HP_MOD_PLASMA_CASTER_ATTACH'],
    text: []
  });
}

console.log(
  `land designer ok${modPath ? ' on the mod' : ' on the base game'}: ${everyPlatoon.length} platoons in ${byFaction.size} factions (${spawnerPlatoons} through spawners); ` +
    `${base.name}: ${stockStats.squads} squads of ${size}, ${pool.length} soldier types, stock ${stockStats.cost}cr; abilities: ${abilitiesChecked}` +
    `; build tab ok (${galaxyChecked})`
);
