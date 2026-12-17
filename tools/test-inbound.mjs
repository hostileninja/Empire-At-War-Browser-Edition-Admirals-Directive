// Fleet reinforcements: fleets on their way to a planet join its space battle late, by how far out they are.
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
const I = await import('../public/js/game/inbound.js');
const { inboundLines } = await import('../public/js/game/inboundhud.js');
const { stepFleets, orderMove, LOGIC_FPS } = await import('../public/js/game/fleets.js');
const { startingGalaxy, loadCampaignData, snapshotGalaxy, applyGalaxy, placeStartingForce } = await import('../public/js/game/galaxy.js');
const { placeCampaignBattle, battleResult } = await import('../public/js/game/campaignbattle.js');

const isd = db.type('Star_Destroyer'),
  mc = db.type('Calamari_Cruiser');
if (!isd || !mc) {
  console.log('no Star_Destroyer / Calamari_Cruiser: skipped');
  process.exit(0);
}

const data = await loadCampaignData();
const campaign = [...data.campaigns.values()].find(c => /EMPIRE/i.test(c.name) && /SANDBOX/i.test(c.name));
const g = startingGalaxy(data, campaign);
const empire = g.players.find(p => /^empire$/i.test(p.faction)).faction,
  rebel = g.players.find(p => /^rebel$/i.test(p.faction)).faction;
g.fleets.length = 0;

// a planet next to two Empire-reachable neighbours
const target = g.planets.find(p => (g.links[p.index] || []).length >= 2);
const from = g.links[target.index][0].to;
const send = owner => {
  const rec = placeStartingForce(g.planets[from], owner, isd, g.fleets);
  const f = g.fleets.find(x => x.units.includes(rec));
  assert.ok(orderMove(g, f, target.index, null, null, { free: true, path: [target.index] }), 'the fleet sets off');
  return { f, rec };
};

// 1. travel time: matches when the galaxy actually brings the fleet in
const a = send(empire);
const eta = I.etaTo(g, a.f, target.index);
assert.ok(eta > 0 && Number.isFinite(eta), 'a travelling fleet has an arrival time');
{
  const copy = structuredClone({ leg: a.f.leg, pos: a.f.pos, path: a.f.path });
  const ghost = { owner: empire, units: a.f.units, planet: -1, dest: target.index, ...copy };
  const world = { ...g, fleets: [ghost] };
  let frames = 0;
  while (ghost.leg && frames < 1e6) stepFleets(world, 1, () => {}), frames++;
  assert.ok(Math.abs(frames / LOGIC_FPS - eta) < 0.1, `arrival time ${eta}s vs actual ${frames / LOGIC_FPS}s`);
}
assert.equal(I.etaTo(g, a.f, from), Infinity, 'not headed there');

// put the fleet a chosen number of seconds out
const putAt = (f, seconds) => {
  f.leg.t = 0;
  f.leg.t = (I.etaTo(g, f, target.index) - seconds) * LOGIC_FPS;
};

// 2. the battle set-up: close fleets are listed with their time, far ones are not
const b = { p: target.index, attacker: rebel, defender: empire, mode: 'space' };
const game = { galaxy: g, net: null };
// slow the leg so there is room both inside and outside the window
a.f.leg.speed /= Math.max(1, 90 / eta);
putAt(a.f, 12);
let field = I.inboundField(game, b);
assert.equal(field.inbound.length, 1);
assert.equal(field.inbound[0].side, 'defender');
assert.ok(Math.abs(field.inbound[0].at - 120) <= 1, '12 galaxy seconds become 120 battle seconds: ' + field.inbound[0].at);
assert.equal(field.inbound[0].units[0].gid, g.fleets.indexOf(a.f) + ':0');
putAt(a.f, I.JOIN_WINDOW + 10);
assert.deepEqual(I.inboundField(game, b), {}, 'too far out');
putAt(a.f, 12);
assert.deepEqual(I.inboundField({ galaxy: g, net: {} }, b), {}, 'not in network games');
assert.deepEqual(I.inboundField(game, { ...b, mode: 'land' }), {}, 'not in land battles');

// 3. the battle: nothing until the time comes, then the ship jumps in with its damage, and the result says so
const names = new Set(),
  seen = new Set();
for (const t of [isd, mc]) S.modelsForType(t, null, names, seen);
await preloadModels([...names].filter(Boolean));
const mapName = ['_MP_SPACE_ALDERAAN.TED', '_MP_SPACE_ATRAVIS_MADNESS.TED'].find(n => [...archive.index.keys()].some(k => k.endsWith(n)));
const map = await loadMap(mapName);
const nothing = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => undefined });
S.resetEntityIds();
seedSim(11);
const w = new S.World({ scene: new THREE.Scene(), fx: nothing, audio: nothing, map });
w.modelOpts = { headless: true };
w.artReady = () => true;
w.onEvent = () => {};
w.fog = false;
[empire, rebel].forEach((f, i) => w.addPlayer(new S.Player(i, w.addTeam(new S.Team(i, f)), { credits: 1e6, human: i === 1 })));

a.rec.cond = { hull: 0.5 };
field = I.inboundField(game, b);
const cb = {
  planet: target.index,
  ...field,
  attacker: { team: 0, units: [{ gid: '90:0', type: mc }] },
  defender: { team: 1, units: [{ gid: '91:0', type: mc }] }
};
const book = placeCampaignBattle(w, map, w.teams, cb);
assert.ok(cb.inbound[0].entry && Number.isFinite(cb.inbound[0].entry.x), 'a jump-in point is chosen');
const battle = { world: w, setup: { campaign: cb }, campaignBook: book, over: false, tacticalVictory: {} };
const gid = field.inbound[0].units[0].gid,
  at = field.inbound[0].at;
w.time = at - 1;
I.stepInbound(battle);
assert.ok(!book.entity.has(gid), 'not yet');
assert.deepEqual(inboundLines(cb, 1, w.time), ['Reinforcements in 0:01 (1 unit)']);
assert.deepEqual(inboundLines(cb, 0, w.time), [], 'the enemy is not told');
assert.equal(battleResult(w, book, cb, 0).arrived, undefined, 'a battle over early: nobody arrived');
w.time = at;
I.stepInbound(battle);
const ship = book.entity.get(gid);
assert.ok(ship && !ship.dead, 'the ISD is there');
assert.ok(Math.abs(ship.health / ship.maxHealth - 0.5) < 0.01, 'with the damage it had');
assert.equal(ship.player.team.id, 1, 'on the defending side');
const count = w.units.length;
I.stepInbound(battle);
assert.equal(w.units.length, count, 'only once');
const result = battleResult(w, book, cb, 1);
assert.deepEqual(result.arrived, [gid]);
assert.ok(result.alive.includes(gid), 'it survived');
assert.ok(Math.abs(result.condition[gid].hull - 0.5) < 0.01);

// 4. no room under the population cap: it waits in the reinforcement pool, and still counts as arrived and alive
{
  const wave = { ...structuredClone(field.inbound[0]), entry: cb.inbound[0].entry };
  wave.units[0].gid = '77:0';
  const full = { campaign: { ...cb, inbound: [wave], defender: { team: 1, units: [] } } };
  const held = { entity: new Map(), waiting: [], absent: [], called: new Map() };
  const p = w.teams[1].players[0],
    room = w.popRoom;
  w.popRoom = () => 0;
  I.stepInbound({ world: w, setup: full, campaignBook: held, over: false, tacticalVictory: {} });
  w.popRoom = room;
  assert.equal(held.entity.size, 0);
  assert.equal(held.waiting.length, 1);
  assert.ok(p.reinforcements.includes(isd), 'ready to be called in');
}

// 5. the galaxy: an arrived fleet is put in orbit; one that never made it keeps flying
{
  const late = send(empire);
  const index = g.fleets.indexOf(a.f);
  const moved = I.landArrived({ galaxy: g }, { mode: 'space', planet: target.index, arrived: [index + ':0'] });
  assert.deepEqual(moved, [a.f]);
  assert.ok(!a.f.leg && a.f.planet === target.index, 'in orbit now');
  assert.ok(late.f.leg && late.f.planet === -1, 'the other is still on its way');
  g.fleets.splice(g.fleets.indexOf(late.f), 1);
}

// 5b. found by unit id when the fleet list has shifted since the battle began
{
  const late = send(empire);
  const moved = I.landArrived({ galaxy: g }, { mode: 'space', planet: target.index, arrived: ['99:0'] }, new Map([[late.f.units[0], '99:0']]));
  assert.deepEqual(moved, [late.f]);
  g.fleets.splice(g.fleets.indexOf(late.f), 1);
}

// 6. auto-resolve takes only fleets about to arrive
{
  const near = send(empire),
    far = send(rebel);
  for (const x of [near, far]) x.f.leg.speed /= Math.max(1, 90 / I.etaTo(g, x.f, target.index));
  putAt(near.f, I.AUTO_WINDOW - 2);
  putAt(far.f, I.AUTO_WINDOW + 8);
  const moved = I.joinNearby({ galaxy: g, net: null }, target.index, [rebel, empire]);
  assert.deepEqual(moved, [near.f]);
  assert.ok(far.f.leg, 'the further one is not there yet');
}

// 7. a travelling fleet comes through a save still travelling (the battle returns to the galaxy through one)
{
  const snap = JSON.parse(JSON.stringify(snapshotGalaxy(g)));
  const g2 = startingGalaxy(data, campaign);
  applyGalaxy(g2, snap);
  assert.equal(g2.fleets.length, g.fleets.length, 'same fleets, same order');
  const i = g.fleets.findIndex(f => f.leg);
  assert.ok(Math.abs(I.etaTo(g2, g2.fleets[i], target.index) - I.etaTo(g, g.fleets[i], target.index)) < 0.1);
}

console.log('fleet reinforcements ok: travel time, join window, jump-in with damage, population cap, galaxy, auto-resolve, saves');
process.exit(0);
