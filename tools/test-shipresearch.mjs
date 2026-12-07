// Ship builder research: what it gates, paying for it, the days passing, saving it.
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
const { db, loadGameData } = await import('../public/js/gamedata.js');
await loadGameData();
const sd = await import('../public/js/game/shipdesign.js');
const sr = await import('../public/js/game/shipresearch.js');
const hull = db.type('Star_Destroyer');
if (!hull) {
  console.log('no Star_Destroyer in this data: skipped');
  process.exit(0);
}
const player = { faction: 'Empire', credits: 8000 },
  g = { players: [player], planets: [], fiscal: { cycle: 0 } };
const design = { id: 'r', owner: 'Empire', hull: hull.name, slots: {}, mounts: [], systems: { armor: 2 } };
assert.deepEqual(sr.researchProblems({ ...design, systems: { armor: -1 } }, player), [], 'downgrades are free');
assert.match(sr.researchProblems(design, player)[0], /Armor II/);
assert.match(sr.researchProblems({ ...design, boarding: 1, systems: {} }, player)[0], /Boarding/);
const mount = { p: [0, 0, 0], component: sd.hullSlots(hull).find(s => !s.locked).stock };
const mounted = n => ({ ...design, systems: {}, mounts: Array(n).fill(mount) });
assert.deepEqual(sr.researchProblems(mounted(0), player), []);
for (const [n, tier] of [[1, 'I'], [2, 'I'], [3, 'II'], [4, 'II'], [5, 'III'], [8, 'III'], [9, 'IV'], [12, 'IV']])
  assert.ok(sr.researchProblems(mounted(n), player)[0].endsWith('Hardpoints ' + tier), n + ' mounts need ' + tier);

// each ion cannon, missile and torpedo launcher the data has is its own project
{
  const open = sd.hullSlots(hull).filter(s => !s.locked);
  const lasers = open.filter(s => s.type === 'HARD_POINT_WEAPON_LASER'),
    ions = open.filter(s => s.type === 'HARD_POINT_WEAPON_ION_CANNON');
  const arsenal = sr.arsenalOf('Empire');
  assert.ok(['ion', 'missile', 'torpedo'].every(g => arsenal.some(w => w.group === g)), 'all three kinds found');
  assert.equal(new Set(arsenal.map(w => w.id)).size, arsenal.length);
  const torpedo = arsenal.find(w => w.group === 'torpedo');
  const swap = (slot, id) => sr.researchProblems({ ...design, systems: {}, slots: { [slot.index]: id } }, player);
  assert.deepEqual(swap(ions[0], ions[1].stock), [], 'the same cannon the slot had');
  assert.deepEqual(swap(ions[0], lasers[0].stock), [], 'basic guns anywhere');
  assert.deepEqual(swap(ions[0], null), []);
  assert.match(swap(lasers[0], ions[0].stock)[0], /needs weapon research/);
  assert.equal(swap(lasers[0], torpedo.hardpoint)[0], torpedo.label + ' needs weapon research');

  const buyer = { faction: 'Empire', credits: 5000, tech: 5, unlockedTypes: [...db.types.keys()] },
    gb = { players: [buyer], planets: [], fiscal: { cycle: 0 } };
  const nodes = sr.nodesFor(buyer);
  assert.equal(nodes.filter(n => n.weapon).length, arsenal.length);
  assert.equal(new Set(nodes.map(n => n.col + ',' + n.row)).size, nodes.length, 'no two nodes in one place');
  const pick = nodes.find(n => n.weapon && n.available);
  assert.equal(sr.startResearch(gb, buyer, pick.id), null);
  assert.equal(buyer.credits, 5000 - pick.cost);
  sr.stepResearch(gb);
  gb.fiscal.cycle = pick.days;
  sr.stepResearch(gb);
  assert.deepEqual(buyer.research.done, [pick.id]);
  // a weapon whose ship cannot be built yet cannot be researched
  const early = { faction: 'Empire', credits: 5000, tech: 0 };
  const shut = sr.nodesFor(early).find(n => n.weapon && !n.available);
  if (shut) assert.match(sr.startResearch(gb, early, shut.id), /cannot build/);
  assert.ok(!sr.nodesFor({ faction: 'Nobody' }).some(n => n.weapon || n.heading));
}

// paying, the order of tiers, three at once
assert.match(sr.startResearch(g, player, 'armor2'), /Armor I first/);
assert.equal(sr.startResearch(g, player, 'armor1'), null);
assert.equal(player.credits, 7000);
assert.equal(sr.startResearch(g, player, 'shields1'), null);
assert.equal(sr.startResearch(g, player, 'engines1'), null);
assert.match(sr.startResearch(g, player, 'mounts1'), /already under way/);
sr.cancelResearch(g, player, 'engines1');
assert.equal(player.credits, 6000, 'cancelled before any work: all of it back');

// days pass with the income cycles
sr.stepResearch(g);
g.fiscal.cycle = 2;
sr.stepResearch(g);
assert.deepEqual(player.research.done, []);
g.fiscal.cycle = 3;
sr.stepResearch(g);
assert.deepEqual(player.research.done.sort(), ['armor1', 'shields1']);
assert.equal(sr.startResearch(g, player, 'armor2'), null);
g.fiscal.cycle = 5;
sr.stepResearch(g);
sr.cancelResearch(g, player, 'armor2');
assert.equal(player.credits, 6000 - 2000 + 1200, 'two of five days worked');
player.research.done.push('armor2');
assert.deepEqual(sr.researchProblems(design, player), []);
player.credits = 10;
assert.match(sr.startResearch(g, player, 'mounts1'), /Not enough/);

// switched off, nothing is asked for
sr.setResearchRequired(player, false);
assert.deepEqual(sr.researchProblems({ ...mounted(12), boarding: 3 }, player), []);

// saved with the campaign
const { startingGalaxy, loadCampaignData, snapshotGalaxy, applyGalaxy } = await import('../public/js/game/galaxy.js');
if (snapshotGalaxy && applyGalaxy) {
  const data = await loadCampaignData();
  const campaign = [...data.campaigns.values()].find(c => /EMPIRE/i.test(c.name) && /SANDBOX/i.test(c.name));
  const a = startingGalaxy(data, campaign);
  const me = a.players.find(p => /^empire$/i.test(p.faction));
  me.research = { done: ['shields1'], active: [{ id: 'armor1', left: 2 }] };
  const saved = JSON.parse(JSON.stringify(snapshotGalaxy(a)));
  const b = startingGalaxy(data, campaign);
  applyGalaxy(b, saved);
  assert.deepEqual(b.players.find(p => p.faction === me.faction).research, me.research);
}
console.log('designer research ok: gates, payment, days, switch, save data');
