// Ground designer: company composition, squad size, member weapons/systems/abilities, price, and the galaxy.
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
const { db, loadGameData, designHull } = await import('../public/js/gamedata.js');
await loadGameData();
const gd = await import('../public/js/game/grounddesign.js');
const sd = await import('../public/js/game/shipdesign.js');
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-3 * Math.max(1, Math.abs(b)), `${why}: ${a} vs ${b}`);

const storm = db.type('Imperial_Stormtrooper_Squad');
if (!storm) {
  console.log('no Imperial_Stormtrooper_Squad: skipped');
  process.exit(0);
}
assert.ok(gd.isDesignableCompany(storm) && gd.companyClass(storm) === 'infantry');
const empire = { faction: 'Empire', tech: 5, unlockedTypes: [], lockedTypes: [], disabledTypes: [] };
assert.ok(gd.designableCompanies(empire).includes(storm), 'stormtroopers are designable');
assert.ok(!gd.designableCompanies(empire).some(t => t.bool('Is_Named_Hero')), 'no hero units');

// stock: same price
const stock = gd.groundStats({ kind: 'ground', id: 'S', owner: 'Empire', base: storm.name });
assert.ok(stock.valid, stock.problems.join('; '));
assert.equal(stock.cost, storm.num('Build_Cost_Credits'), 'a stock company costs the stock price');
assert.equal(stock.count, storm.list('Company_Units').length);

// mixed infantry: stormtroopers + another Empire infantry type, squads of 6
const cat = gd.memberCatalog('Empire', empire);
const inf = cat.filter(m => m.cls === 'infantry');
const other = inf.find(m => m.unit !== 'Squad_Stormtrooper');
assert.ok(other, 'another Empire infantry type to mix in');
const mixed = {
  kind: 'ground',
  id: 'MIX',
  owner: 'Empire',
  base: storm.name,
  name: 'Assault Platoon',
  squadSize: 6,
  members: [
    { unit: 'Squad_Stormtrooper', count: 12, systems: { armor: 1 } },
    { unit: other.unit, count: 4 }
  ]
};
const ms = gd.groundStats(mixed);
assert.ok(ms.valid, ms.problems.join('; '));
const built = gd.buildGroundTypes(mixed);
const list = built.type.list('Company_Units');
assert.equal(list.length, 16, 'sixteen soldiers');
assert.equal(built.type.num('Max_Squad_Size'), 6, 'in squads of six');
assert.ok(
  ms.cost > stock.cost && built.type.num('Population_Value') > storm.num('Population_Value', 1),
  'a stronger company costs more and takes more population'
);
const variant = built.types.find(t => t !== built.type);
assert.ok(variant && list.filter(n => n === variant.name).length === 12, 'the armored stormtroopers are one variant');
near(variant.num('Tactical_Health'), db.type('Squad_Stormtrooper').num('Tactical_Health') * 1.15, 'armor +1');
assert.equal(list.filter(n => n === db.type(other.unit).name).length, 4, 'the unchanged ones are their stock unit');
assert.equal(designHull(variant), db.type('Squad_Stormtrooper'), 'the variant counts as a stormtrooper for buffs and locks');

// rules: class, size, strength, squad size
const vehicle = cat.find(m => m.cls === 'vehicle');
assert.ok(!gd.groundStats({ ...mixed, members: [{ unit: vehicle.unit, count: 2 }] }).valid, 'no tanks in an infantry company');
assert.ok(!gd.groundStats({ ...mixed, members: [{ unit: 'Squad_Stormtrooper', count: 999 }] }).valid, 'size is capped');
assert.ok(!gd.groundStats({ ...mixed, squadSize: 0 }).valid && !gd.groundStats({ ...mixed, squadSize: 99 }).valid, 'squad size 1..12');
assert.ok(
  gd.groundStats({ ...mixed, members: [{ unit: 'Squad_Stormtrooper', count: 12, systems: { armor: 3, engines: 3 } }] }).cost >
    stock.cost * 0.9,
  'upgrades cost'
);

// a weapon from another infantry unit, an infantry ability; a vehicle ability is refused
const weapons = gd.weaponCatalog('Empire', empire).filter(w => w.cls === 'infantry' && w.donor !== 'Squad_Stormtrooper');
const abil = gd.groundAbilityCatalog('Empire', empire);
const infAb = abil.find(a => a.cls === 'infantry'),
  vehAb = abil.find(a => a.cls === 'vehicle');
assert.ok(weapons.length && infAb && vehAb, 'weapons and abilities to pick from');
const armed = {
  ...mixed,
  id: 'ARM',
  members: [{ unit: 'Squad_Stormtrooper', count: 12, weapon: weapons[0].donor, abilities: [infAb.key] }]
};
const as = gd.groundStats(armed);
assert.ok(as.valid, as.problems.join('; '));
const av = gd.buildGroundTypes(armed).types[1];
assert.deepEqual(av.list('Projectile_Types'), db.type(weapons[0].donor).list('Projectile_Types'), 'fires the other unit’s weapon');
assert.deepEqual(
  av
    .sub('Unit_Abilities_Data')
    .flatMap(b => b.all('Unit_Ability'))
    .map(u => u.val('Type').toUpperCase()),
  [infAb.kind]
);
assert.ok(
  !gd.groundStats({ ...armed, members: [{ unit: 'Squad_Stormtrooper', count: 12, abilities: [vehAb.key] }] }).valid,
  'no vehicle abilities on infantry'
);

// vehicles: an armor company with speed traded for armor
const armorCo = gd.designableCompanies(empire).find(t => gd.companyClass(t) === 'vehicle');
const tank = gd.stockMembers(armorCo)[0];
const tanky = {
  kind: 'ground',
  id: 'TNK',
  owner: 'Empire',
  base: armorCo.name,
  members: [{ ...tank, systems: { armor: 2, engines: -2 } }]
};
assert.ok(gd.groundStats(tanky).valid, gd.groundStats(tanky).problems.join('; '));
const tv = gd.buildGroundTypes(tanky).types[1];
near(tv.num('Max_Speed'), db.type(tank.unit).num('Max_Speed') * 0.8, 'slower');
assert.ok(!gd.groundStats({ ...tanky, squadSize: 3 }).valid, 'vehicles keep their squad size');

// through the shared registry: registered, unregistered, ground production in a galaxy
const t = sd.registerDesign(mixed);
assert.equal(db.type(t.name), t);
assert.ok(db.type(variant.name), 'member variants registered too');
const { startingGalaxy, loadCampaignData } = await import('../public/js/game/galaxy.js');
const { availableUnits, queueUnit } = await import('../public/js/game/galacticproduction.js');
const data = await loadCampaignData();
const campaign = [...data.campaigns.values()].find(c => /EMPIRE/i.test(c.name) && /SANDBOX/i.test(c.name));
if (campaign) {
  const g = startingGalaxy(data, campaign);
  sd.registerDesign(mixed);
  const player = g.players.find(p => /^empire$/i.test(p.faction));
  player.tech = 5;
  player.credits = 1e6;
  const p = g.planets.find(q => q.owner === player.faction && availableUnits(g, q.index, player.faction, 'ground').includes(storm));
  assert.ok(p, 'a planet that trains stormtroopers');
  const designType = db.type(t.name);
  assert.ok(availableUnits(g, p.index, player.faction, 'ground').includes(designType), 'the company is in the ground build tab');
  assert.equal(queueUnit(g, p.index, player.faction, designType), null, 'and queues');
}
sd.unregisterDesign(mixed);
assert.equal(db.type(t.name), undefined);
assert.equal(db.type(variant.name), undefined, 'member variants go too');
console.log(`ground design ok: ${storm.name} stock ${stock.cost}cr; mixed platoon ${ms.count} in squads of 6 for ${ms.cost}cr`);
