// Ship builder: a design becomes a registered variant of its hull with the right hardpoints, price and lock state.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openGame } from './megfs.mjs';
const archive = openGame(fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url)));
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
const { db, loadGameData, spawnList } = await import('../public/js/gamedata.js');
await loadGameData();
const sd = await import('../public/js/game/shipdesign.js');
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-3 * Math.max(1, Math.abs(b)), `${why}: ${a} vs ${b}`);
const { modelsForType } = await import('../public/js/game/sim.js');

const hull = db.type('Star_Destroyer');
if (!hull) {
  console.log('no Star_Destroyer in this data: skipped');
  process.exit(0);
}
assert.ok(sd.isDesignableHull(hull), 'the Imperial Star Destroyer is a designable hull');
const slots = sd.hullSlots(hull);
const open = slots.filter(s => !s.locked);
assert.equal(open.length, 6, 'ISD: four turbolaser and two ion cannon slots are swappable');
assert.ok(
  slots.filter(s => s.locked).every(s => !sd.SWAPPABLE.has(s.type)),
  'engines, shields, tractor beam and fighter bay stay locked'
);

// A stock loadout costs and builds exactly like the stock ship.
const stock = sd.designStats({ id: 'stock', hull: 'Star_Destroyer', slots: {} });
assert.ok(stock.valid, stock.problems.join('; '));
assert.equal(stock.cost, hull.num('Build_Cost_Credits'));
assert.equal(stock.time, hull.num('Build_Time_Seconds'));
assert.ok(stock.tonnage <= stock.capacity, 'a stock loadout fits its own hull');

// Swap both ion cannons for the front-left turbolaser.
const ion = open.filter(s => s.type === 'HARD_POINT_WEAPON_ION_CANNON');
const laser = open.find(s => s.type === 'HARD_POINT_WEAPON_LASER').stock;
const design = {
  id: 'T1',
  owner: 'Empire',
  hull: 'Star_Destroyer',
  name: 'Gunline Destroyer',
  slots: Object.fromEntries(ion.map(s => [s.index, laser]))
};
const built = sd.buildDesignTypes(design);
assert.equal(built.hardpoints.length, ion.length, 'one generated hardpoint per changed slot');
for (const [i, h] of built.hardpoints.entries()) {
  const slotHp = db.hardpoint(ion[i].stock),
    comp = db.hardpoint(laser);
  assert.equal(h.str('Type').trim(), comp.str('Type').trim(), 'the weapon type comes from the component');
  assert.equal(h.str('Fire_Projectile_Type'), comp.str('Fire_Projectile_Type'), 'the projectile comes from the component');
  assert.equal(h.str('Attachment_Bone'), slotHp.str('Attachment_Bone'), 'the mount stays on the slot');
  assert.equal(h.str('Fire_Bone_A'), slotHp.str('Fire_Bone_A'), 'the muzzles stay on the slot');
  assert.equal(h.str('Model_To_Attach'), slotHp.str('Model_To_Attach'), 'the turret model stays on the slot');
}
assert.equal(built.type.list('HardPoints').length, slots.length, 'no slot was dropped');
assert.equal(built.type.str('Space_Model_Name'), hull.str('Space_Model_Name'), 'the hull model is inherited');

// Removing every gun and every squadron leaves no warship; removing the guns alone leaves a carrier, which is fine.
const noGuns = { id: 'E', hull: 'Star_Destroyer', slots: Object.fromEntries(open.map(s => [s.index, null])) };
assert.ok(sd.designStats(noGuns).valid, 'a gunless ISD still carries its fighters');
const empty = sd.designStats({ ...noGuns, hangar: [] });
assert.ok(!empty.valid && empty.problems.some(p => /at least one weapon or squadron/.test(p)));
assert.ok(empty.cost < stock.cost, 'an empty hull is cheaper than a stock one');

// A removed slot keeps its turret as inert art: same model and bones, no weapon, not a target, can't be destroyed.
{
  const ml = open.find(s => s.type === 'HARD_POINT_WEAPON_ION_CANNON');
  const built = sd.buildDesignTypes({ id: 'R', hull: 'Star_Destroyer', slots: { [ml.index]: null } });
  assert.equal(built.type.list('HardPoints').length, slots.length, 'a removed slot still has a (placeholder) hardpoint');
  const inert = built.hardpoints[0],
    stockHp = db.hardpoint(ml.stock);
  assert.equal(inert.str('Type'), 'HARD_POINT_DUMMY_ART');
  assert.equal(inert.str('Fire_Projectile_Type'), '', 'no weapon');
  assert.ok(!inert.bool('Is_Targetable', true) && !inert.bool('Is_Destroyable', true), 'not a target, never destroyed');
  for (const k of ['Model_To_Attach', 'Attachment_Bone', 'Damage_Decal'])
    assert.equal(inert.str(k), stockHp.str(k), `keeps the slot's ${k}`);
  assert.equal(sd.designStats({ id: 'R', hull: 'Star_Destroyer', slots: { [ml.index]: null } }).weapons, open.length - 1);
}

// Hangar: the ISD's stock complement, limits from it, swaps priced by squadron cost, and the type flies it.
{
  const h = sd.hullHangar(hull);
  assert.ok(h && h.launch >= 1 && h.capacity >= h.launch, 'the ISD carries fighters');
  assert.equal(sd.hullHangar(db.type('Calamari_Cruiser')), null, 'the Mon Calamari cruiser carries none in the base game');
  const empire = { faction: 'Empire', tech: 5, unlockedTypes: [], lockedTypes: [] };
  const squads = sd.availableSquadrons(empire);
  assert.ok(squads.length >= 2 && squads.every(sd.isSquadron), 'the Empire has squadrons to carry');
  const cheap = squads[0],
    dear = squads.at(-1);
  const fill = t => [{ type: t.name, start: h.launch, reserve: h.capacity - h.launch }];
  const a = sd.designStats({ id: 'HA', owner: 'Empire', hull: hull.name, slots: {}, hangar: fill(cheap) }),
    b = sd.designStats({ id: 'HB', owner: 'Empire', hull: hull.name, slots: {}, hangar: fill(dear) });
  assert.ok(a.valid && b.valid, [...a.problems, ...b.problems].join('; '));
  assert.ok(b.cost > a.cost, 'a hangar of dearer squadrons costs more');
  assert.equal(
    sd.designStats({ id: 'HS', hull: hull.name, slots: {}, hangar: h.stock }).cost,
    stock.cost,
    'the stock complement keeps the stock price'
  );
  const over = sd.designStats({
    id: 'HO',
    owner: 'Empire',
    hull: hull.name,
    slots: {},
    hangar: [{ type: cheap.name, start: h.launch + 1, reserve: 0 }]
  });
  assert.ok(!over.valid && over.problems.some(p => /bays launch/.test(p)), 'no more active squadrons than the bays launch');
  const full = sd.designStats({
    id: 'HF',
    owner: 'Empire',
    hull: hull.name,
    slots: {},
    hangar: [{ type: cheap.name, start: 1, reserve: h.capacity }]
  });
  assert.ok(!full.valid && full.problems.some(p => /room for/.test(p)), 'no more squadrons than the hangar holds');
  const rebel = db.type('X-Wing_Squadron') || squads[0];
  if (rebel && !rebel.list('Affiliation').some(x => /^empire$/i.test(x)))
    assert.ok(
      !sd.designStats({ id: 'HX', owner: 'Empire', hull: hull.name, slots: {}, hangar: [{ type: rebel.name, start: 1, reserve: 0 }] })
        .valid,
      'only your own squadrons'
    );
  // The built type flies the new complement at every tech level (stock tiers can't come back).
  const t = sd.buildDesignTypes({ id: 'HT', owner: 'Empire', hull: hull.name, slots: {}, hangar: fill(dear) }).type;
  for (let tech = 0; tech <= 5; tech++) {
    const spawns = spawnList(t, tech);
    assert.deepEqual(
      spawns.map(e => [e.type.name, e.start, e.remaining]),
      [[dear.name, h.launch, h.capacity]],
      'tech ' + tech + ' spawn list'
    );
  }
  const none = sd.buildDesignTypes({ id: 'HN', owner: 'Empire', hull: hull.name, slots: {}, hangar: [] }).type;
  assert.deepEqual(spawnList(none, 3), [], 'an emptied hangar launches nothing');
  // Galactic fleet strength and auto-resolve count the same complement.
  const { startingSpawns } = await import('../public/js/game/galacticforces.js');
  assert.deepEqual(
    startingSpawns(t, 4).map(e => [e.type.name, e.count]),
    [[dear.name, h.launch]],
    'auto-resolve sees the design hangar'
  );
  assert.deepEqual(startingSpawns(none, 4), [], 'and an empty one');
}

// The designer offers only researched hulls: one a mod still greys out (disabledTypes) stays out of the list.
{
  const p = { faction: 'Empire', tech: 5, unlockedTypes: [], lockedTypes: [], disabledTypes: [] };
  assert.ok(
    sd.designableHulls(p).some(t => t.name === 'Star_Destroyer'),
    'researched: offered'
  );
  p.disabledTypes = ['Star_Destroyer'];
  assert.ok(!sd.designableHulls(p).some(t => t.name === 'Star_Destroyer'), 'not researched yet: not offered');
  assert.ok(sd.designableHulls(p).length > 0, 'the rest still are');
}

// Hangar <-> guns. A stock hangar is in the hull's budget: dropping it frees its tonnage for weapons and lowers the
// price. A hull without one can buy one with tonnage, but needs a placed hangar bay to launch from.
{
  const lim = sd.hangarLimits(hull);
  assert.ok(lim.stockBay && lim.stock, 'the ISD has a stock hangar and bay');
  const bare = { id: 'NH', owner: 'Empire', hull: hull.name, slots: {}, hangarSize: { launch: 0, capacity: 0 } };
  const noHangar = sd.designStats(bare);
  assert.ok(noHangar.valid, noHangar.problems.join('; '));
  assert.equal(stock.tonnage - noHangar.tonnage, sd.hangarTons(lim.stock), 'dropping the hangar frees its tonnage');
  assert.equal(noHangar.capacity, stock.capacity, 'the budget stays');
  assert.ok(noHangar.cost < stock.cost, 'and the ship is cheaper');
  assert.deepEqual(spawnList(sd.buildDesignTypes(bare).type, 4), [], 'it launches nothing');
  // that tonnage buys guns: two capital turbolaser batteries as placed mounts
  const fl = open.find(s => s.type === 'HARD_POINT_WEAPON_LASER').stock;
  const gunship = { ...bare, mounts: [0, 1].map(i => ({ p: [i * 20, 0, 50], yaw: 0, arc: 180, component: fl })) };
  assert.ok(sd.designStats(gunship).valid, 'an ISD without a hangar fits two more batteries');
  assert.ok(!sd.designStats({ ...gunship, hangarSize: undefined }).valid, 'with its hangar it does not');
  // a stock hangar that is shrunk keeps flying whatever still fits, and refuses what doesn't
  const half = sd.designStats({ ...bare, hangarSize: { launch: 2, capacity: 8 } });
  assert.ok(!half.problems.some(p => /active squadrons|room for/.test(p)), 'a smaller hangar drops the stock complement…');
  assert.equal(half.hangar.list.length, 0, '…instead of overfilling');

  const mc = db.type('Calamari_Cruiser');
  if (mc && sd.isDesignableHull(mc)) {
    const mlim = sd.hangarLimits(mc);
    assert.ok(!mlim.stock && !mlim.stockBay, 'the Mon Calamari cruiser has no hangar or bay');
    const xw = sd.availableSquadrons({ faction: 'Rebel', tech: 5, unlockedTypes: [], lockedTypes: [] })[0];
    const bay = sd.bayTemplate('Rebel');
    assert.ok(bay && sd.isBay(bay), 'a fighter bay to copy');
    const carrier = {
      id: 'MCC',
      owner: 'Rebel',
      hull: mc.name,
      slots: Object.fromEntries(
        sd
          .hullSlots(mc)
          .filter(s => !s.locked)
          .slice(0, 2)
          .map(s => [s.index, null])
      ),
      hangarSize: { launch: 2, capacity: 6 },
      hangar: [{ type: xw.name, start: 2, reserve: 4 }]
    };
    const noBay = sd.designStats(carrier);
    assert.ok(
      noBay.problems.some(p => /place a hangar bay/.test(p)),
      'no bay, no launches'
    );
    const withBay = { ...carrier, mounts: [{ p: [0, 100, 20], yaw: 0, arc: 180, component: bay.name }] };
    const ok = sd.designStats(withBay);
    assert.ok(ok.valid, ok.problems.join('; '));
    assert.equal(
      ok.tonnage - sd.designStats({ ...carrier, hangarSize: { launch: 0, capacity: 0 }, hangar: [], mounts: [] }).tonnage,
      sd.hangarTons(carrier.hangarSize),
      'the hangar weighs its bays and berths'
    );
    assert.ok(
      !sd.designStats({ ...withBay, hangarSize: { launch: mlim.launch + 1, capacity: mlim.capacity } }).valid,
      'capped by hull size'
    );
    const built = sd.buildDesignTypes(withBay);
    assert.ok(
      built.hardpoints.some(h => sd.isBay(h) && h.str('Attachment_Bone').endsWith('_MOUNT00')),
      'the bay sits on its placed bone'
    );
    assert.deepEqual(
      spawnList(built.type, 5).map(e => [e.type.name, e.start, e.remaining]),
      [[xw.name, 2, 6]],
      'and it flies its fighters'
    );
  }
}

// Component research: the palette offers weapons only from hulls the player can build now.
{
  const at = tech => ({ faction: 'Empire', tech, unlockedTypes: [], lockedTypes: [], disabledTypes: [] });
  const early = sd.componentCatalog('Empire', at(1)),
    late = sd.componentCatalog('Empire', at(5)),
    all = sd.componentCatalog('Empire');
  assert.ok(early.length < late.length, `fewer weapons early (${early.length}) than late (${late.length})`);
  assert.ok(late.length <= all.length);
  const isd = hull
    .list('HardPoints')
    .map(n => db.hardpoint(n))
    .find(h => h && sd.SWAPPABLE.has(h.str('Type').trim().toUpperCase()));
  const has = (cat, h) => cat.some(c => sd.componentKey(db.hardpoint(c.id)) === sd.componentKey(h));
  if (hull.num('Tech_Level') > 1) assert.ok(!has(early, isd) && has(late, isd), 'the ISD battery comes with the ISD');
  const gated = at(5);
  gated.disabledTypes = ['Star_Destroyer'];
  assert.ok(!has(sd.componentCatalog('Empire', gated), isd), 'a mod greying out the ISD holds its battery back too');
  // a design saved with it stays valid (validation is faction-wide)
  assert.ok(sd.designStats({ id: 'CR', owner: 'Empire', hull: 'Victory_Destroyer', slots: {}, mounts: [] }).valid);
}

// Ability modules: swap, add or remove activated abilities; hardware-bound ones only where the hardware is.
{
  const stockAb = sd.hullAbilities(hull).map(e => e.kind);
  assert.deepEqual(stockAb, ['TRACTOR_BEAM'], 'the ISD has its tractor beam');
  const cat = sd.abilityCatalog('Empire');
  const ptw = cat.find(e => e.kind === 'POWER_TO_WEAPONS'),
    interdict = cat.find(e => e.kind === 'INTERDICT');
  assert.ok(ptw && interdict, 'the Empire catalog has power-to-weapons and the gravity well');
  const base = { id: 'AB', owner: 'Empire', hull: hull.name, slots: {} };
  const per = sd.abilityTons(stock.slots.reduce((a, x) => a + x.tonnage, 0));
  const add = sd.designStats({ ...base, abilities: [`STAR_DESTROYER:TRACTOR_BEAM`, ptw.key] });
  assert.equal(add.tonnage - stock.tonnage, per, 'an added ability weighs its share');
  const swap = sd.designStats({ ...base, abilities: [ptw.key] });
  assert.equal(swap.tonnage, stock.tonnage, 'swapping one for another is free');
  const none = sd.designStats({ ...base, abilities: [] });
  assert.equal(stock.tonnage - none.tonnage, per, 'removing one frees its share');
  assert.ok(!sd.designStats({ ...base, abilities: [interdict.key] }).valid, 'no gravity well on an ISD');
  assert.ok(!sd.designStats({ ...base, abilities: [ptw.key, ptw.key] }).valid, 'each ability once');
  const rebelAb = sd.abilityCatalog('Rebel')[0];
  assert.ok(!sd.designStats({ ...base, abilities: [rebelAb.key] }).valid, 'only your own faction');
  // stations take no added abilities
  const sbase = db.type('Empire_Star_Base_3');
  const st = sd.designStats({ id: 'SBA', owner: 'Empire', hull: sbase.name, slots: {}, abilities: [ptw.key] });
  assert.ok(!st.valid && st.problems.some(p => /Stations cannot be given abilities/.test(p)), 'no abilities on a station');
  assert.ok(sd.designStats({ id: 'SBB', owner: 'Empire', hull: sbase.name, slots: {} }).valid, 'its stock self is fine');
  // the built type carries its own ability blocks
  const t = sd.buildDesignTypes({ ...base, id: 'AB2', abilities: ['STAR_DESTROYER:TRACTOR_BEAM', ptw.key] }).type;
  const kinds = t.sub('Unit_Abilities_Data').flatMap(b => b.all('Unit_Ability')).map(u => u.val('Type').toUpperCase());
  assert.deepEqual(kinds, ['TRACTOR_BEAM', 'POWER_TO_WEAPONS']);
  assert.ok(t.sub('Abilities').flatMap(b => b.children).some(s => /Tractor/i.test(s.attrs.Name)), 'the tractor beam keeps its spec');
  const bare = sd.buildDesignTypes({ ...base, id: 'AB3', abilities: [] }).type;
  assert.equal(bare.sub('Unit_Abilities_Data').flatMap(b => b.all('Unit_Ability')).length, 0, 'a design can drop them all');
  assert.equal(hull.sub('Unit_Abilities_Data').flatMap(b => b.all('Unit_Ability')).length, 1, 'the hull itself is untouched');
}

// Systems: shields, armor and engines trade tonnage for stats; stripping one frees tonnage.
{
  const per = sd.systemTons(stock.slots.reduce((a, x) => a + x.tonnage, 0));
  const base = { id: 'SY', owner: 'Empire', hull: hull.name, slots: {} };
  const up1 = sd.designStats({ ...base, systems: { shields: 1 } });
  assert.equal(up1.tonnage - stock.tonnage, per, 'a level weighs its share of the weapon tonnage');
  assert.ok(up1.cost > stock.cost, 'and costs');
  const stripped = sd.designStats({ ...base, systems: { engines: -2 } });
  assert.equal(stock.tonnage - stripped.tonnage, 2 * per, 'stripping frees tonnage');
  assert.ok(!sd.designStats({ ...base, systems: { armor: sd.SYSTEM_MAX + 1 } }).valid, 'levels are capped');
  assert.ok(!sd.designStats({ ...base, systems: { shields: 3, armor: 3, engines: 3 } }).valid, 'everything maxed is over budget');
  const tough = { ...base, id: 'SY2', systems: { armor: 1, engines: -1 } };
  const s = sd.designStats(tough);
  assert.ok(s.valid, s.problems.join('; '));
  assert.ok(s.ehp > stock.ehp && s.strength > 1, 'more armor: more staying power and a higher combat rating');
  const t = sd.buildDesignTypes(tough).type;
  near(t.num('Tactical_Health'), hull.num('Tactical_Health') * 1.15, 'hull health');
  near(t.num('Max_Speed'), hull.num('Max_Speed') * 0.9, 'speed');
  near(t.num('Shield_Points'), hull.num('Shield_Points'), 'shields untouched');
  for (const [i, n] of t.list('HardPoints').entries()) {
    const stockHp = db.hardpoint(hull.list('HardPoints')[i]);
    near(
      db.hardpoint(n)?.num('Health') ??
        sd
          .buildDesignTypes(tough)
          .hardpoints.find(h => h.name === n)
          .num('Health'),
      stockHp.num('Health') * 1.15,
      `hardpoint ${i} health`
    );
  }
  assert.ok(t.num('AI_Combat_Power') > hull.num('AI_Combat_Power'), 'auto-resolve rates it above stock');
  const noGunsPower = sd.buildDesignTypes({ ...base, id: 'SY3', slots: Object.fromEntries(open.map(x => [x.index, null])) }).type;
  assert.ok(noGunsPower.num('AI_Combat_Power') < hull.num('AI_Combat_Power'), 'and a disarmed one below');
  const shieldless = [...db.types.values()].find(x => sd.isDesignableHull(x) && !sd.systemApplies(x, 'shields'));
  if (shieldless)
    assert.ok(!sd.designStats({ id: 'X', hull: shieldless.name, slots: {}, systems: { shields: 1 } }).valid, 'no shields to overcharge');
}

// Over capacity: put the heaviest Empire weapon that fits into every slot, if that is over the budget.
const catalog = sd.componentCatalog('Empire');
assert.ok(catalog.length > 0, 'the Empire has components to fit');
const heaviest = catalog.filter(c => sd.fits(c, open[0])).sort((a, b) => b.tonnage - a.tonnage)[0];
const heavy = sd.designStats({ id: 'H', hull: 'Star_Destroyer', slots: Object.fromEntries(open.map(s => [s.index, heaviest.id])) });
if (heavy.tonnage > heavy.capacity) assert.ok(!heavy.valid && heavy.problems.some(p => /Over capacity/.test(p)));

// Registering makes it a real type; unregistering removes it.
const name = sd.designTypeName(design);
assert.equal(db.type(name), undefined);
const t = sd.registerDesign(design);
assert.equal(db.type(name), t, 'the lookup sees the new type even after a cached miss');
assert.equal(db.t(t.str('Text_ID')), 'Gunline Destroyer');
assert.deepEqual(t.list('Affiliation'), ['Empire'], 'only the designer can build it');
assert.ok(t.bool('Build_Tab_Space_Units'), 'it shows in the space build tab like its hull');
assert.ok(db.hardpoint(built.hardpoints[0].name), 'generated hardpoints are registered');
assert.ok(modelsForType(t).has(hull.str('Space_Model_Name')), 'the battle preloader finds the hull model');
assert.ok(!sd.isDesignableHull(t), 'a design is not itself offered as a hull');
sd.unregisterDesign(design);
assert.equal(db.type(name), undefined);
assert.equal(db.hardpoint(built.hardpoints[0].name), undefined);

console.log(`ship design ok: ISD stock ${stock.tonnage}/${stock.capacity} t ${stock.cost}cr, ${catalog.length} Empire components`);
