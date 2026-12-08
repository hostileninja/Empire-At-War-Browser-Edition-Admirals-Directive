// Ship builder in galactic conquest: a design shows in the space build list of a planet that can build its hull,
// queues like a stock ship, and survives a galaxy save and load (and a fresh campaign forgets it).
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
const { typeListed } = await import('../public/js/game/shiphooks.js');
await loadGameData();
const { startingGalaxy, loadCampaignData, snapshotGalaxy, applyGalaxy, placeStartingForce, stampIds } = await import(
  '../public/js/game/galaxy.js'
);
const refit = await import('../public/js/game/shiprefit.js');
const { stepProduction } = await import('../public/js/game/galacticproduction.js');
const { availableUnits, queueUnit, productionCost, aiTypeBlocked } = await import('../public/js/game/galacticproduction.js');
const sd = await import('../public/js/game/shipdesign.js');

const data = await loadCampaignData();
// An Empire campaign that has Kuat (the ISD needs one of its shipyard planets).
const campaign = [...data.campaigns.values()].find(
  c => c.list('Locations').some(n => /^kuat$/i.test(n)) && /EMPIRE/i.test(c.name) && !/TUTORIAL|STORY|ACT/i.test(c.name)
);
if (!campaign || !db.type('Star_Destroyer')) {
  console.log('no Empire campaign with Kuat / no Star_Destroyer in this data: skipped');
  process.exit(0);
}
const g = startingGalaxy(data, campaign);
const player = g.players.find(p => /^empire$/i.test(p.faction));
assert(player, 'the Empire plays in ' + campaign.name);
const owner = player.faction;
const kuat = g.planets.find(p => /^kuat$/i.test(p.type.name));
// Give the Empire Kuat with a full starbase and top tech, so the ISD is buildable there.
kuat.owner = owner;
kuat.station = kuat.station || { type: null };
kuat.stationOwner = owner;
kuat.spaceLevel = 5;
player.tech = player.maxTech = 5;
player.credits = 1e6;
const stockList = availableUnits(g, kuat.index, owner, 'space');
assert.ok(
  stockList.some(t => t.name === 'Star_Destroyer'),
  'the ISD is buildable at Kuat: ' + stockList.map(t => t.name).join(',')
);
assert.ok(
  sd.designableHulls(player).some(t => t.name === 'Star_Destroyer'),
  'the ISD is offered to the designer'
);

// The designer's hull gate (set by the panel) narrows the list; see test-shipdesign-hull-gate.mjs for the real rule.
{
  const can = new Set(availableUnits(g, kuat.index, owner, 'space'));
  const all = sd.designableHulls(player);
  sd.setHullGate(t => can.has(t));
  const gated = sd.designableHulls(player);
  const ships = list => list.filter(sd.isDesignableHull); // stations are not gated: they are only buildable at their next level
  assert.ok(ships(gated).length && ships(gated).every(t => can.has(t)), 'gated designer ships are all buildable at an owned planet');
  assert.ok(gated.length <= all.length, 'the gate only narrows the list');
  sd.setHullGate(t => t !== db.type('Star_Destroyer'));
  assert.ok(!sd.designableHulls(player).some(t => t.name === 'Star_Destroyer'), 'a hull the gate refuses is not offered');
  sd.setHullGate(() => false);
  assert.equal(ships(sd.designableHulls(player)).length, 0, 'with no buildable ship none is offered, so the palette has no ship weapons');
  sd.setHullGate(null);
  assert.equal(sd.designableHulls(player).length, all.length, 'clearing the gate restores the list');
}

const slots = sd.hullSlots(db.type('Star_Destroyer')).filter(s => !s.locked);
const design = {
  id: 'G1',
  owner,
  hull: 'Star_Destroyer',
  name: 'Kuat Special',
  slots: { [slots.find(s => s.type === 'HARD_POINT_WEAPON_ION_CANNON').index]: null },
  mounts: [{ p: [0, 0, 100], yaw: 90, pitch: 0, arc: 120, component: 'HP_Acclamator_Weapon_BL' }]
};
player.designs = [design];
const type = sd.registerDesign(design);
const list = availableUnits(g, kuat.index, owner, 'space');
assert.ok(list.includes(type), 'the design appears in the space build list once registered');
assert.equal(queueUnit(g, kuat.index, owner, type), null, 'and queues');
assert.equal(kuat.production.space.at(-1).type, type);
// At the design price, with the same planet discounts a stock ISD gets there (Kuat's shipyard bonus, tech, …).
const ratio = productionCost(g, kuat, owner, db.type('Star_Destroyer')) / db.type('Star_Destroyer').num('Build_Cost_Credits');
assert.ok(
  Math.abs(kuat.production.space.at(-1).cost - sd.designStats(design).cost * ratio) <= 1,
  `at the design price with the planet discount: ${kuat.production.space.at(-1).cost} vs ${sd.designStats(design).cost} × ${ratio}`
);

// Research and story gating (what mods such as Awakening of the Rebellion / Clone Wars use) applies to a design
// exactly as to its hull: these lists name the hull, never the design.
{
  const keep = { d: player.disabledTypes, l: player.lockedTypes, u: player.unlockedTypes };
  // greyed out (DISABLE_BUILDABLE): still listed, but the build bar disables it
  player.disabledTypes = ['Star_Destroyer'];
  assert.ok(typeListed(player.disabledTypes, type), 'a disabled hull greys out its designs in the build bar');
  assert.ok(!typeListed(player.disabledTypes, db.type('Victory_Destroyer')), 'and nothing else');
  player.ai = true;
  const human = g.humans;
  g.humans = [];
  assert.ok(aiTypeBlocked(g, owner, type), 'an AI player cannot build a design of a disabled hull either');
  player.disabledTypes = [];
  assert.ok(!aiTypeBlocked(g, owner, type), '…and can once it is enabled (so the block above came from the hull)');
  g.humans = human;
  delete player.ai;
  player.disabledTypes = keep.d || [];
  // locked (LOCK_UNIT / Lock_Tech): gone from the build list with its hull
  player.lockedTypes = ['Star_Destroyer'];
  assert.ok(!availableUnits(g, kuat.index, owner, 'space').includes(type), 'a locked hull hides its designs');
  player.lockedTypes = keep.l || [];
  // initially locked until researched: unlocking the hull (unlockedTypes) unlocks the design
  const hull = db.type('Star_Destroyer'),
    was = hull.props.get('build_initially_locked');
  hull.props.set('build_initially_locked', ['Yes']);
  for (const t of [hull, type]) for (const c of ['_bool', '_raw']) t[c]?.clear?.();
  player.unlockedTypes = [];
  assert.ok(!availableUnits(g, kuat.index, owner, 'space').includes(type), 'not researched: no design either');
  player.unlockedTypes = ['Star_Destroyer'];
  assert.ok(availableUnits(g, kuat.index, owner, 'space').includes(type), 'researching the hull unlocks its designs');
  if (was) hull.props.set('build_initially_locked', was);
  else hull.props.delete('build_initially_locked');
  for (const t of [hull, type]) for (const c of ['_bool', '_raw']) t[c]?.clear?.();
  player.unlockedTypes = keep.u || [];
}

// Another faction never sees it.
const rival = g.players.find(p => p !== player);
if (rival) assert.ok(!availableUnits(g, kuat.index, rival.faction, 'space').includes(type));

// Refits: a stock ISD in orbit of Kuat becomes the design; one that leaves orbit before the job ends is refunded.
{
  const keepQueue = kuat.production.space.splice(0); // put back after (the save test below expects it)
  const pay = player.credits;
  const rec = placeStartingForce(kuat, owner, db.type('Star_Destroyer'), g.fleets);
  stampIds(g);
  assert.ok(rec?.nid, 'a stock ISD in orbit with an id');
  const cands = refit.refitCandidates(g, kuat.index, owner);
  const mine = cands.find(c => c.record === rec);
  assert.ok(mine && mine.options.some(o => o.type === type), 'it can be refitted into the design here');
  const quote = mine.options.find(o => o.type === type);
  assert.ok(quote.cost > 0 && quote.time > 0, 'for a price and some time');
  const why = refit.queueRefit(g, kuat.index, owner, rec, type);
  assert.equal(why, null, 'queued: ' + why);
  const job = kuat.production.space.at(-1);
  assert.ok(job.refit && job.type === type);
  if (!job.payg) assert.equal(Math.round(pay - player.credits), quote.cost, 'paid up front');
  assert.equal(refit.queueRefit(g, kuat.index, owner, rec, type), 'Already being refitted');
  assert.ok(!refit.refitCandidates(g, kuat.index, owner).some(c => c.record === rec), 'no second refit offered meanwhile');
  // save and load mid-refit keeps the job
  const mid = JSON.parse(JSON.stringify(snapshotGalaxy(g)));
  assert.ok(
    mid.planets[kuat.index].production.space.some(q => q.refit?.nid === rec.nid),
    'the refit job is saved'
  );
  const unitsBefore = g.fleets.reduce((n, f) => n + f.units.length, 0);
  let done = null;
  for (let s = 0; s < quote.time + 2 && !done; s += 1) {
    const c = stepProduction(g, 1);
    assert.ok(!c.some(x => x.type === type), 'a refit is not reported as production');
    done = c.refits?.[0] || null;
  }
  assert.ok(done && done.ok, 'the refit completed');
  assert.equal(rec.type, type, 'the same ship is now the design');
  assert.equal(
    g.fleets.reduce((n, f) => n + f.units.length, 0),
    unitsBefore,
    'no ship was added'
  );
  // refit back to stock, but the ship leaves orbit first: refunded
  const back = refit.refitCandidates(g, kuat.index, owner).find(c => c.record === rec);
  assert.ok(
    back.options.some(o => o.type.name === 'Star_Destroyer'),
    'a design can be refitted back to stock'
  );
  const credits = player.credits;
  assert.equal(refit.queueRefit(g, kuat.index, owner, rec, db.type('Star_Destroyer')), null);
  const f = g.fleets.find(x => x.units.includes(rec));
  f.leg = { from: kuat.index, to: kuat.index, t: 0 };
  let gone = null;
  for (let s = 0; s < 200 && !gone; s += 1) gone = stepProduction(g, 1).refits?.[0] || null;
  assert.ok(gone && !gone.ok, 'the job ends without its ship');
  assert.equal(rec.type, type, 'the ship is unchanged');
  assert.ok(Math.abs(player.credits - credits) < 1, 'and the refit was refunded');
  delete f.leg;
  for (const fl of g.fleets) fl.units = fl.units.filter(u => u !== rec);
  kuat.production.space.push(...keepQueue);
}

// Stations: a station design is offered when its level is next, builds as the planet's station, and a station can
// be refitted into a design of its own level. Garrison ships stay; squadrons are the hangar.
{
  const keep = { station: kuat.station, owner: kuat.stationOwner, level: kuat.spaceLevel, queue: kuat.production.space.splice(0) };
  // the game won't build a station with enemies in orbit; this test took Kuat over by hand, so clear its orbit
  const enemies = g.fleets.filter(f => f.planet === kuat.index && f.owner !== owner);
  g.fleets = g.fleets.filter(f => !enemies.includes(f));
  const sb4 = db.type('Empire_Star_Base_4'),
    sb5 = db.type('Empire_Star_Base_5');
  assert.ok(sd.isDesignableStation(sb4) && sd.isDesignableStation(sb5), 'Imperial star bases are designable');
  assert.ok(sd.designableHulls(player).includes(sb5), 'offered in the designer');
  const lim = sd.hangarLimits(sb4);
  assert.ok(lim.stock.fixed.length > 0, 'its garrison ships are kept apart from the hangar');
  kuat.station = sb4;
  kuat.stationOwner = owner;
  kuat.spaceLevel = 4;
  // a level-5 design: shown as the next upgrade, beside the stock one
  const up5 = { id: 'SB5', owner, hull: sb5.name, name: 'Fortress Kuat', slots: {}, systems: { shields: 1, armor: -1 } };
  assert.ok(sd.designStats(up5).valid, sd.designStats(up5).problems.join('; '));
  const t5 = sd.registerDesign(up5);
  const list = availableUnits(g, kuat.index, owner, 'space');
  assert.ok(list.includes(t5) && list.includes(sb5), 'the design and the stock upgrade are both offered');
  assert.equal(queueUnit(g, kuat.index, owner, t5), null, 'and it queues as the upgrade');
  for (let s = 0; s < 400 && kuat.station !== t5; s++) stepProduction(g, 1);
  assert.equal(kuat.station, t5, 'Kuat now has the designed station');
  assert.ok(
    spawnList(t5, 4).some(e => e.type.name === 'Acclamator_Assault_Ship'),
    'with its garrison ships'
  );
  // refit a stock level-4 station into a level-4 design (and nothing of another level)
  const d4 = { id: 'SB4', owner, hull: sb4.name, name: 'Picket Base', slots: {}, hangarSize: { launch: 0, capacity: 0 } };
  const t4 = sd.registerDesign(d4);
  kuat.station = sb4;
  const cand = refit.refitCandidates(g, kuat.index, owner).find(c => c.record.station);
  assert.ok(cand, 'the station can be refitted');
  assert.ok(cand.options.some(o => o.type === t4) && !cand.options.some(o => o.type === t5), 'into a design of its own level only');
  assert.equal(refit.queueRefit(g, kuat.index, owner, cand.record, t4), null);
  let r = null;
  for (let s = 0; s < 400 && !r; s++) r = stepProduction(g, 1).refits?.[0] || null;
  assert.ok(r?.ok && kuat.station === t4, 'refitted');
  assert.ok(spawnList(t4, 4).every(e => !sd.isSquadron(e.type)) && spawnList(t4, 4).length > 0, 'no squadrons, garrison ships kept');
  sd.unregisterDesign(up5);
  sd.unregisterDesign(d4);
  Object.assign(kuat, { station: keep.station, stationOwner: keep.owner, spaceLevel: keep.level });
  kuat.production.space.push(...keep.queue);
  g.fleets.push(...enemies);
}

// Save and load: the design is registered again before the queue is restored.
const snap = JSON.parse(JSON.stringify(snapshotGalaxy(g)));
assert.deepEqual(snap.players.find(p => p.faction === owner).designs, [design], 'the save holds the design');
sd.clearDesigns();
assert.equal(db.type(type.name), undefined, 'cleared');
const loaded = startingGalaxy(data, campaign);
applyGalaxy(loaded, snap);
const again = db.type(type.name);
assert.ok(again, 'registered again on load');
const lk = loaded.planets[kuat.index];
assert.equal(lk.production.space.at(-1).type, again, 'the queued design is restored with its type');
assert.deepEqual(loaded.players.find(p => p.faction === owner).designs, [design]);
assert.ok(
  sd.activeDesigns().some(d => d.id === 'G1'),
  'the battle thread will be sent it'
);

// A save from before the ground designer was shelved still loads: its ground designs stay in the save, unbuilt.
{
  const old = JSON.parse(JSON.stringify(snap));
  const ground = { kind: 'ground', id: 'OLD1', owner, base: 'Imperial_Stormtrooper_Squad', name: 'Old Platoon', members: [{ unit: 'Squad_Stormtrooper', count: 12 }] };
  old.players.find(p => p.faction === owner).designs.push(ground);
  const g2 = startingGalaxy(data, campaign);
  applyGalaxy(g2, old);
  assert.ok(db.type(type.name), 'the ship design still loads');
  assert.deepEqual(g2.players.find(p => p.faction === owner).designs.at(-1), ground, 'the ground design is kept in the save');
  assert.ok(![...db.types.keys()].some(k => k.includes('_OLD1')), 'but not built');
  assert.ok(!sd.designStats(ground).valid, 'and reported as shelved');
}

// A new campaign starts without it.
startingGalaxy(data, campaign);
assert.equal(db.type(type.name), undefined, 'a fresh campaign forgets old designs');
console.log(`ship design galaxy ok: ${campaign.name}, ${type.name} queued at Kuat for ${sd.designStats(design).cost}cr`);
