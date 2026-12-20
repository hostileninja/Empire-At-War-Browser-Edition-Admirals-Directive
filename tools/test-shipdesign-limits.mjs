// Ship builder: hulls with a per-player build limit can be designed, and the limit stays the hull's; orbital structures
// (defense satellites, platforms) can be designed too. The base game has neither a limited designable hull nor an armed
// structure, so the test makes both as runtime variants (a mod such as Awakening of the Rebellion / Dark Times has many).
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openGame } from './megfs.mjs';
const modPath = process.env.SWR_TEST_MOD;
const archive = openGame(fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url)), modPath ? modPath.split(';').filter(Boolean) : []);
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
const { startingGalaxy, loadCampaignData, placeStartingForce, stampIds } = await import('../public/js/game/galaxy.js');
const refit = await import('../public/js/game/shiprefit.js');
const { availableUnits, queueUnit, stepProduction, aiTypeBlocked } = await import('../public/js/game/galacticproduction.js');
const sd = await import('../public/js/game/shipdesign.js');

const data = await loadCampaignData();
const campaign = [...data.campaigns.values()].find(
  c => c.list('Locations').some(n => /^kuat$/i.test(n)) && /EMPIRE/i.test(c.name) && !/TUTORIAL|STORY|ACT/i.test(c.name)
);
const isd = db.type('Star_Destroyer');
if (!campaign || !isd) {
  console.log('no Empire campaign with Kuat / no Star_Destroyer in this data: skipped');
  process.exit(0);
}
const g = startingGalaxy(data, campaign);
const player = g.players.find(p => /^empire$/i.test(p.faction));
const owner = player.faction;
const kuat = g.planets.find(p => /^kuat$/i.test(p.type.name));
Object.assign(kuat, { owner, stationOwner: owner, spaceLevel: 5 });
kuat.station = kuat.station || { type: null };
kuat.production = { space: [], ground: [] };
g.fleets = g.fleets.filter(f => f.planet !== kuat.index);
player.tech = player.maxTech = 5;
player.credits = 1e7;
const variant = (name, parent, props, tag = parent.tag) => {
  const t = new ObjType(tag, name);
  t.parent = parent;
  t.props.set('variant_of_existing_type', [parent.name]);
  for (const [k, v] of Object.entries(props)) t.props.set(k.toLowerCase(), Array.isArray(v) ? v.map(String) : [String(v)]);
  registerRuntimeTypes({ types: [t], hardpoints: [], text: {} });
  return t;
};
const queue = () => kuat.production.space.splice(0);
const ships = type => g.fleets.reduce((n, f) => n + f.units.filter(u => u.type === type).length, 0);
const clearShips = () => (g.fleets = g.fleets.filter(f => f.planet !== kuat.index));

// ---- A limited hull ----
const limited = variant('TEST_LIMITED_ISD', isd, { Build_Limit_Current_Per_Player: 1, Build_Limit_Lifetime_Per_Player: 2 });
assert.ok(sd.isDesignableHull(limited), 'a hull with a build limit is designable');
const never = variant('TEST_NEVER_ISD', isd, { Build_Limit_Current_Per_Player: 0 });
assert.ok(!sd.isDesignableHull(never), 'a hull that can never be built is not');
assert.ok(sd.designableHulls(player).includes(limited), 'the player is offered it');

const dA = { id: 'LA', owner, hull: limited.name, name: 'Cap A', slots: {} },
  dB = { id: 'LB', owner, hull: limited.name, name: 'Cap B', slots: { [sd.hullSlots(limited).find(s => !s.locked).index]: null } };
assert.ok(sd.designStats(dA).valid && sd.designStats(dB).valid, 'its designs are valid');
const tA = sd.registerDesign(dA),
  tB = sd.registerDesign(dB);
assert.equal(tA.num('Build_Limit_Current_Per_Player'), 1, 'a design inherits the limit');

// nothing built: the stock hull and both designs are on offer
let offered = availableUnits(g, kuat.index, owner, 'space');
assert.ok([limited, tA, tB].every(t => offered.includes(t)), 'hull and designs all buildable at first');
// one queued (as a design): the hull's one slot is taken for all of them
assert.equal(queueUnit(g, kuat.index, owner, tA), null);
offered = availableUnits(g, kuat.index, owner, 'space');
assert.ok(![limited, tA, tB].some(t => offered.includes(t)), 'a queued design uses up the hull’s limit');
assert.ok(queueUnit(g, kuat.index, owner, tB), 'and a different design is refused');
assert.ok(queueUnit(g, kuat.index, owner, limited), 'so is the stock hull');
queue();
// one standing (placed as a design) counts the same
const rec = placeStartingForce(kuat, owner, tA, g.fleets);
stampIds(g);
assert.ok(rec, 'a design ship in orbit');
offered = availableUnits(g, kuat.index, owner, 'space');
assert.ok(![limited, tA, tB].some(t => offered.includes(t)), 'a standing design counts against the hull');
assert.ok(queueUnit(g, kuat.index, owner, limited), 'the stock hull is refused while a design stands');
// the AI is held to the same limit
{
  const humans = g.humans;
  g.humans = [];
  assert.ok(aiTypeBlocked(g, owner, tB) && aiTypeBlocked(g, owner, limited), 'a computer player is blocked too');
  g.humans = humans;
}
// a ship at the limit can still be refitted into another variant (it is not a new ship)
{
  const mine = refit.refitCandidates(g, kuat.index, owner).find(c => c.record === rec);
  assert.ok(mine?.options.some(o => o.type === tB) && mine.options.some(o => o.type === limited), 'refit options at the limit: ' + mine?.options.map(o => o.type.name));
  assert.equal(refit.queueRefit(g, kuat.index, owner, rec, tB), null, 'and the refit queues');
  queue();
}
clearShips();
// lifetime cap: counted on the hull whichever design was built
assert.equal(queueUnit(g, kuat.index, owner, tA), null);
let built = [];
for (let s = 0; s < 600 && !built.length; s++) built = stepProduction(g, 1);
assert.ok(built.some(c => c.type === tA), 'the design was built');
assert.equal(player.builtCounts[limited.name], 1, 'the build is counted on the hull');
assert.ok(!player.builtCounts[tA.name], 'not on the design');
clearShips();
assert.equal(queueUnit(g, kuat.index, owner, tB), null, 'one more is allowed (lifetime 2)');
for (let s = 0, n = built.length; s < 600 && n === built.length; s++) n = stepProduction(g, 1).length ? 0 : n;
clearShips();
queue();
assert.equal(player.builtCounts[limited.name], 2, 'two built in all, as two different designs');
offered = availableUnits(g, kuat.index, owner, 'space');
assert.ok(![limited, tA, tB].some(t => offered.includes(t)), 'the lifetime cap closes the hull and every design');
// a special-case planet: a hull that needs initial placement is built only where it was placed
{
  const placed = variant('TEST_PLACED_ISD', isd, { Build_Requires_Initial_Placement: 'Yes' });
  const dP = { id: 'LP', owner, hull: placed.name, name: 'Placed', slots: {} };
  const tP = sd.registerDesign(dP);
  kuat.specialProduction = [];
  assert.ok(!availableUnits(g, kuat.index, owner, 'space').includes(tP), 'not built on an ordinary planet');
  kuat.specialProduction = [placed.name.toUpperCase()];
  const offered = availableUnits(g, kuat.index, owner, 'space');
  assert.ok(offered.includes(placed) && offered.includes(tP), 'a design is built wherever its hull is');
  delete kuat.specialProduction;
}

// ---- A defensive structure ----
const satellite = db.type('Empire_Defense_Satellite_Laser');
if (satellite) {
  const guns = isd.list('HardPoints').filter(n => sd.SWAPPABLE.has(String(db.hardpoint(n)?.str('Type')).toUpperCase())).slice(0, 4);
  const platform = variant('TEST_GUN_PLATFORM', satellite, {
    Build_Cost_Credits: 2000,
    Build_Time_Seconds: 20,
    Build_Tab_Special_Structures: 'Yes',
    Build_Max_Instances_Per_Planet: 1,
    Behavior: 'DUMMY_ORBITAL_STRUCTURE, SELECTABLE',
    Required_Star_Base_Level: 1,
    Tech_Level: 0,
    Affiliation: 'Empire',
    HardPoints: guns
  }, 'SpecialStructure'); // the tag the game's own special structures carry
  assert.ok(sd.isOrbitalStructure(platform) && sd.isDesignableStructure(platform), 'an armed orbital structure is designable');
  assert.ok(!sd.isDesignableStructure(satellite), 'an unarmed one is not');
  assert.ok(sd.isDesignable(platform) && !sd.isDesignableHull(platform) && !sd.isDesignableStation(platform));
  assert.equal(sd.hullSize(platform), 'XL', 'a platform takes any weapon');
  assert.ok(sd.designableHulls(player).includes(platform), 'it is offered in the designer');
  assert.ok(sd.componentCatalog(owner).length > 0);
  // a structure that another type requires stays as it is
  variant('TEST_NEEDS_PLATFORM', isd, { Required_Special_Structures: platform.name });
  assert.ok(!sd.isDesignableStructure(platform), 'a structure other types require is not designed (they find it by name)');
  unregisterRuntimeTypes({ types: ['TEST_NEEDS_PLATFORM'], hardpoints: [], text: [] });
  assert.ok(sd.isDesignableStructure(platform), 'and it is designable again once nothing requires it');

  const slot = sd.hullSlots(platform).find(s => !s.locked);
  const dS = { id: 'PL1', owner, hull: platform.name, name: 'Picket', slots: { [slot.index]: null } };
  const st = sd.designStats(dS);
  assert.ok(st.valid, st.problems.join('; '));
  assert.ok(st.cost < platform.num('Build_Cost_Credits'), 'a gun fewer is cheaper');
  assert.ok(!sd.designStats({ ...dS, hangarSize: { launch: 1, capacity: 3 } }).valid, 'no hangar on a platform');
  assert.ok(!sd.hangarLimits(platform).launch, 'the hangar limit is zero');
  const tS = sd.registerDesign(dS);
  assert.equal(tS.parent, platform);
  assert.ok(sd.isOrbitalStructure(tS), 'the design is still an orbital structure');
  assert.equal(tS.num('Build_Max_Instances_Per_Planet'), 1);

  const list = availableUnits(g, kuat.index, owner, 'space');
  assert.ok(list.includes(platform) && list.includes(tS), 'stock and designed structure are in the build list');
  assert.equal(queueUnit(g, kuat.index, owner, tS), null, 'the design queues');
  assert.ok(queueUnit(g, kuat.index, owner, platform), 'and the per-planet limit counts it as the platform');
  assert.ok(sd.designInUse(g, dS), 'a queued structure design is in use');
  let done = [];
  for (let s = 0; s < 400 && !done.length; s++) done = stepProduction(g, 1);
  assert.ok(kuat.orbitalStructures.some(u => u.type === tS), 'it was built into the planet’s orbit: ' + kuat.orbitalStructures.map(u => u.type.name));
  assert.ok(sd.designInUse(g, dS), 'a standing one is in use');
  assert.ok(!availableUnits(g, kuat.index, owner, 'space').includes(platform), 'at one per planet, neither is offered again');
  // a retired design leaves the structures tab
  sd.registerDesign({ ...dS, retired: true });
  assert.ok(!db.type(tS.name).bool('Build_Tab_Special_Structures'), 'retired: off the build list');
  // the requirement lists see a design as its structure: a ship that needs the platform can be built beside the design
  const needs = variant('TEST_NEEDS_PLATFORM2', isd, { Required_Special_Structures: platform.name, Build_Limit_Current_Per_Player: -1 });
  assert.ok(availableUnits(g, kuat.index, owner, 'space').includes(needs), 'a design of the required structure meets the requirement');
  kuat.orbitalStructures = [];
  assert.ok(!availableUnits(g, kuat.index, owner, 'space').includes(needs), '…and without it the ship is not offered');
  console.log('structures ok: ' + tS.name + ' built at Kuat for ' + st.cost + ' cr');
} else console.log('no Empire_Defense_Satellite_Laser in this data: structure part skipped');
console.log('build limits ok: designs share their hull’s current, lifetime and placement limits');
