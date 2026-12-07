// Boarding actions: a design with boarding craft takes an enemy capital ship in a headless space battle.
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
const sd = await import('../public/js/game/shipdesign.js');
const B = await import('../public/js/game/boarding.js');
const { execute } = await import('../public/js/game/commands.js');
const { loadMap } = await import('../public/js/ted.js');
const { preloadModels } = await import('../public/js/model.js');
const { seedSim } = await import('../public/js/game/simrandom.js');

const isd = db.type('Star_Destroyer'),
  mc = db.type('Calamari_Cruiser');
if (!isd || !mc) {
  console.log('no Star_Destroyer / Calamari_Cruiser: skipped');
  process.exit(0);
}

// the design: boarding wings take hangar berths
const stock = sd.hullHangar(isd);
const design = { id: 'BRD1', owner: 'Empire', hull: isd.name, name: 'Boarder', slots: {}, mounts: [], boarding: 3 };
assert.ok(!sd.designStats(design).valid, 'a full stock hangar has no berth to spare');
design.hangar = stock.stock.map(e => ({ ...e }));
design.hangar[0].reserve -= 3;
const stats = sd.designStats(design);
assert.ok(stats.valid, stats.problems?.join('; '));
assert.equal(stats.hangar.carried, stock.capacity, 'wings fill the freed berths');
const boarder = sd.registerDesign(design);
assert.equal(boarder.num('Boarding_Craft', 0), 3);
assert.ok(db.type(sd.BOARDING_CRAFT), 'the craft type is registered');

const names = new Set(),
  seen = new Set();
for (const t of [boarder, mc, db.type(sd.BOARDING_CRAFT)]) S.modelsForType(t, null, names, seen);
await preloadModels([...names].filter(Boolean));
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
  const [a, b] = ['Empire', 'Rebel'].map((f, i) =>
    w.addPlayer(new S.Player(i, w.addTeam(new S.Team(i, f)), { credits: 1e6, human: false }))
  );
  const us = w.spawn(boarder, a, 0, 0, 0),
    them = w.spawn(mc, b, 1500, 0, Math.PI);
  // neither side shoots, so only the boarding is tested
  for (const u of [us, them]) {
    u.noGarrison = true;
    for (const h of u.hardpoints) if (h.isWeapon) h.cooldown = 1e9;
  }
  return { w, a, b, us, them };
}
const order = (s, target = s.them) => execute(s.w, s.a, { c: 'board', u: [s.us.id], t: target.id });
const dropShields = u => {
  u.shield = 0;
  if (u.arcs) u.arcs.cur.fill(0);
  u.shieldRate = 0;
};
const run = (w, seconds, until) => {
  for (let t = 0; t < seconds; t += 1 / 30) {
    w.update(1 / 30);
    if (until?.()) return t;
  }
  return null;
};

// 1. the gates
{
  const s = setup();
  assert.match(order(s).why, /Shields/);
  dropShields(s.them);
  s.them.x = 9000;
  assert.match(order(s).why, /Too far/);
  s.them.x = 1500;
  assert.deepEqual(order(s), {});
  assert.equal(B.wingsLeft(s.us), 2, 'one wing spent');
  assert.match(order(s).why, /Readying/);
}

// 1b. the first breach needs the shield down; later craft follow through it even once it is back up
{
  const s = setup();
  dropShields(s.them);
  order(s);
  assert.ok(
    run(s.w, 60, () => s.w.boarding.list[0]?.boarders > 0),
    'the first wave is in'
  );
  const b = s.w.boarding.list[0];
  s.them.shield = s.them.maxShield;
  if (s.them.arcs) s.them.arcs.cur.splice(0, 4, ...s.them.arcs.max);
  s.us.boardingReady = 0;
  assert.deepEqual(order(s), {}, 'a second wave may follow');
  assert.ok(
    run(s.w, 60, () => b.craft.length === 4 && b.craft.every(c => c.in || c.unit.dead)),
    'and docks'
  );
}

// 2. capture: the ship is held still, rooms fall, it changes sides with its damage
let capturedType;
{
  const s = setup();
  dropShields(s.them);
  s.them.health = s.them.maxHealth * 0.3;
  const gun = s.them.hardpoints.findIndex(h => h.destroyable && h.isWeapon);
  s.w.destroyHardpoint(s.them, s.them.hardpoints[gun], null);
  order(s);
  s.w.update(1 / 30);
  s.us.boardingReady = 0;
  order(s);
  s.them.setOrder({ kind: 'move', x: 3000, y: 2000 });
  assert.ok(
    run(s.w, 60, () => s.w.boarding.list[0]?.lock),
    'the craft dock'
  );
  const at = [s.them.x, s.them.y, s.them.heading];
  assert.ok(
    run(s.w, 40, () => s.w.boarding.list[0]?.taken > 0),
    'a room falls'
  );
  assert.deepEqual([s.them.x, s.them.y, s.them.heading], at, 'held in place');
  const rows = B.boardingRows(s.w);
  assert.equal(rows.ships.length, 1);
  assert.ok(
    run(s.w, 240, () => s.them.dead),
    'the fight is decided'
  );
  const taken = s.w.boarding.captured[0];
  assert.ok(taken && taken.player === s.a && taken.type === mc, 'captured');
  assert.ok(!taken.hardpoints[gun].alive, 'its destroyed gun stays destroyed');
  assert.ok(taken.health < taken.maxHealth * 0.35, 'and its hull damage');
  assert.equal(s.w.boarding.list.length, 0);
  assert.ok(
    s.w.units.every(u => u.dead || u.type.name !== sd.BOARDING_CRAFT),
    'craft are gone'
  );
  const list = B.capturedShips(s.w);
  assert.equal(list.length, 1);
  assert.equal(list[0].owner, 'Empire');
  capturedType = list[0];
}

// 3. pushed back by a healthy crew; the ship is free again
{
  const s = setup();
  dropShields(s.them);
  order(s);
  run(s.w, 60, () => s.w.boarding.list[0]?.lock);
  s.w.boarding.list[0].crew = s.w.boarding.list[0].crew0 = 200;
  assert.ok(
    run(s.w, 240, () => s.w.boarding.list.length === 0),
    'repelled'
  );
  assert.ok(!s.them.dead && s.them.player === s.b, 'still theirs');
}

// 4. sunk from outside, or craft shot down before docking
{
  const s = setup();
  dropShields(s.them);
  order(s);
  for (const c of s.w.boarding.list[0].craft) s.w.kill(c.unit, s.b);
  s.w.update(1 / 30);
  assert.equal(s.w.boarding.list.length, 0, 'no craft, no boarding');
  s.us.boardingReady = 0;
  order(s);
  run(s.w, 60, () => s.w.boarding.list[0]?.lock);
  s.w.kill(s.them, s.a);
  s.w.update(1 / 30);
  assert.equal(s.w.boarding.list.length, 0, 'the boarders die with the ship');
}

// 4b. the fleet retreats: a boarded ship stays behind, and the fight is settled when the rest have gone
{
  const { spaceRetreat } = await import('../public/js/game/spacecampaign.js');
  for (const [crew, takenExpected] of [
    [3, true],
    [500, false]
  ]) {
    const s = setup();
    const escort = s.w.spawn(mc, s.b, 2500, 800, 0);
    const game = { world: s.w, setup: {}, tacticalVictory: { request() {} }, audio: nothing };
    const retreat = spaceRetreat(game, { attacker: { team: 0 }, defender: { team: 1 }, sides: null });
    dropShields(s.them);
    order(s);
    retreat.begin(s.b); // the countdown starts before the craft arrive
    assert.ok(retreat.state.list.has(s.them));
    run(s.w, 60, () => s.w.boarding.list[0]?.lock);
    assert.ok(!retreat.state.list.has(s.them) && retreat.state.list.has(escort), 'held out of the retreat');
    const b = s.w.boarding.list[0];
    run(s.w, 30, () => b.boarders > 0);
    b.crew = b.crew0 = crew;
    retreat.flight = { player: s.b, list: [escort] };
    retreat.finish();
    assert.ok(escort.retreated, 'the escort got away');
    assert.equal(s.w.boarding.list.length, 0);
    if (takenExpected) assert.equal(s.w.boarding.captured.length, 1, 'taken as its fleet left');
    else assert.ok(s.them.retreated && !s.w.boarding.captured.length, 'boarders lost: it escapes');
  }
}

// 5. save data round trip mid-boarding
{
  const s = setup();
  dropShields(s.them);
  order(s);
  run(s.w, 60, () => s.w.boarding.list[0]?.boarders > 0);
  const ids = new Map(s.w.units.map(u => [u.id, u]));
  const saved = JSON.parse(JSON.stringify(B.boardingSave(s.w, u => u.id)));
  const before = s.w.boarding.list[0];
  s.w.boarding = null;
  B.boardingRestore(s.w, saved, id => ids.get(id));
  const after = s.w.boarding.list[0];
  assert.equal(after.boarders, before.boarders);
  assert.equal(after.target, s.them);
  assert.equal(after.craft.length, before.craft.length);
  assert.equal(B.wingsLeft(s.us), 2);
}

// 6. the galaxy: the captured ship joins the captor's fleet at that planet
{
  const { startingGalaxy, loadCampaignData } = await import('../public/js/game/galaxy.js');
  const { joinCaptured } = await import('../public/js/game/boardinggalaxy.js');
  const data = await loadCampaignData();
  const campaign = [...data.campaigns.values()].find(c => /EMPIRE/i.test(c.name) && /SANDBOX/i.test(c.name));
  const g = startingGalaxy(data, campaign);
  const empire = g.players.find(p => /^empire$/i.test(p.faction)).faction;
  const planet = g.planets.find(p => p.owner === empire);
  const count = () => g.fleets.filter(f => f.planet === planet.index && f.owner === empire).flatMap(f => f.units);
  const had = count().length;
  joinCaptured(g, planet, { captured: [capturedType] });
  const mine = count();
  assert.equal(mine.length, had + 1);
  const rec = mine.find(u => u.type === mc);
  assert.deepEqual(rec.cond, capturedType.cond, 'with its damage');
}
console.log('boarding ok: gates, capture with damage, repelled, destroyed, save data, galaxy hand-over');
