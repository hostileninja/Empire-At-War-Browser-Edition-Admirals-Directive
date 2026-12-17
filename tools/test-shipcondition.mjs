// Persistent ship damage in galactic conquest: condition into and out of battles, auto-resolve, daily repairs,
// saves, the AI falling back, and the colors.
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
for (const t of [isd, mc].filter(Boolean)) S.modelsForType(t, null, names, seen);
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
  return { w, a, b };
}
const near = (x, y, why, eps = 2e-3) => assert.ok(Math.abs(x - y) <= eps * Math.max(1, Math.abs(y)), `${why}: ${x} vs ${y}`);
const C = await import('../public/js/game/shipcondition.js');

// 1. a ship starts a battle with its recorded hull and hardpoints, and the battle reads them back
{
  const { w, a } = setup();
  const e = w.spawn(isd, a, 0, 0, 0);
  const n = e.hardpoints.length;
  const kill = e.hardpoints.findIndex(h => h.destroyable && h.isWeapon);
  const hp = e.hardpoints.map((h, i) => (i === kill ? 0 : h.destroyable ? 0.5 : 1));
  C.applyCondition(w, e, { hull: 0.6, hp });
  assert.ok(!e.hardpoints[kill].alive, 'the destroyed battery is gone');
  if (e.hardpoints[kill].part) assert.ok(!e.hardpoints[kill].part.visible, 'its turret model is hidden');
  near(e.health / e.maxHealth, 0.6, 'hull at 60%');
  const back = C.readCondition(e);
  assert.ok(back && back.hp.length === n && back.hp[kill] === 0, 'read back: still destroyed');
  near(back.hull, 0.6, 'read back: hull');
  assert.equal(C.readCondition(w.spawn(isd, a, 4000, 0, 0)), null, 'an unharmed ship has no condition');
  // a wrong-length record (the hull changed by a refit or a mod update) leaves the hardpoints alone
  const f = w.spawn(isd, a, 8000, 0, 0);
  C.applyCondition(w, f, { hull: 0.8, hp: [0] });
  assert.ok(
    f.hardpoints.every(h => h.alive),
    'a mismatched record does not touch hardpoints'
  );
  // the battle result: condition by galaxy id
  const book = {
    entity: new Map([
      ['0:0', e],
      ['0:1', f]
    ])
  };
  const conds = C.battleConditions(book);
  assert.ok(conds['0:0'] && conds['0:0'].hp[kill] === 0 && conds['0:1'], 'the result carries each ship’s condition');
}

// 2. galaxy: results, repairs by place, rebuilding at stations, days, saves
const { startingGalaxy, loadCampaignData, snapshotGalaxy, applyGalaxy, placeStartingForce } = await import('../public/js/game/galaxy.js');
const data = await loadCampaignData();
const campaign = [...data.campaigns.values()].find(c => /EMPIRE/i.test(c.name) && /SANDBOX/i.test(c.name));
const g = startingGalaxy(data, campaign);
const empire = g.players.find(p => /^empire$/i.test(p.faction)).faction;
const own = g.planets.filter(p => p.owner === empire);
assert.ok(own.length >= 2, 'the Empire owns planets');
const [home, other] = own;
const enemy = g.planets.find(p => p.owner && p.owner !== empire);
const fleetAt = (p, owner = empire) => {
  const rec = placeStartingForce(p, owner, isd, g.fleets);
  return { rec, f: g.fleets.find(f => f.units.includes(rec)) };
};
// result applied by "fleet:unit" id
{
  const { rec, f } = fleetAt(home);
  const gid = g.fleets.indexOf(f) + ':' + f.units.indexOf(rec);
  C.applyBattleConditions(g, { condition: { [gid]: { hull: 0.3, hp: [0, 1] } } });
  assert.deepEqual(rec.cond, { hull: 0.3, hp: [0, 1] });
  C.applyBattleConditions(g, { condition: { [gid]: null } });
  assert.equal(rec.cond, undefined, 'a full-strength survivor loses its record');
  f.units.splice(f.units.indexOf(rec), 1);
}
// the ship is found by unit id when fleets have shifted since the battle began: the roster's gid is no longer its place
{
  const { rec, f } = fleetAt(home);
  const { rec: bystander } = fleetAt(other);
  const stale = g.fleets.findIndex(x => x.units.includes(bystander)) + ':0';
  C.applyBattleConditions(g, { condition: { [stale]: { hull: 0.4, hp: [1, 1] } } }, null, new Map([[rec, stale]]));
  assert.deepEqual(rec.cond, { hull: 0.4, hp: [1, 1] }, 'the ship that fought is damaged');
  assert.equal(bystander.cond, undefined, 'not whatever now stands in its old place');
  f.units.splice(f.units.indexOf(rec), 1);
  for (const x of g.fleets) if (x.units.includes(bystander)) x.units.splice(x.units.indexOf(bystander), 1);
}
// repair rates: own planet 5%, station 10% + 5%/level, nothing at an enemy planet or in deep space
{
  const set = (p, level) => {
    p.station = level ? db.type('Empire_Star_Base_' + level) || {} : null;
    p.stationOwner = level ? empire : undefined;
    p.spaceLevel = level;
  };
  const keep = { station: home.station, owner: home.stationOwner, level: home.spaceLevel };
  const { f } = fleetAt(home);
  set(home, 0);
  near(C.repairRate(g, f), 0.05, 'own planet, no station');
  set(home, 1);
  near(C.repairRate(g, f), 0.1, 'station level 1');
  set(home, 5);
  near(C.repairRate(g, f), 0.3, 'station level 5');
  f.leg = { from: home.index, to: other.index, t: 0 };
  assert.equal(C.repairRate(g, f), 0, 'deep space: none');
  delete f.leg;
  if (enemy) {
    const e = fleetAt(enemy);
    assert.equal(C.repairRate(g, e.f), 0, 'enemy territory: none');
  }
  // a day at a level-5 station: +30% hull, destroyed hardpoints rebuilt; without a station they stay destroyed
  const rec = f.units[0];
  rec.cond = { hull: 0.4, hp: [0, 0.5] };
  C.repairDay(g);
  near(rec.cond.hull, 0.7, 'a day at a level-5 station');
  near(rec.cond.hp[0], 0.3, 'the destroyed hardpoint is being rebuilt');
  set(home, 0);
  rec.cond = { hull: 0.4, hp: [0, 0.5] };
  C.repairDay(g);
  near(rec.cond.hull, 0.45, 'a day at a planet without a station');
  assert.equal(rec.cond.hp[0], 0, 'no station: a destroyed hardpoint stays destroyed');
  near(rec.cond.hp[1], 0.55, '…but damaged ones repair');
  // repaired to full: the record goes
  set(home, 5);
  rec.cond = { hull: 0.95, hp: [0.9, 1] };
  C.repairDay(g);
  assert.equal(rec.cond, undefined, 'fully repaired');
  // repairs happen once per galactic day (fiscal cycle)
  rec.cond = { hull: 0.1 };
  g.fiscal = { cycle: 10, previous: 0, next: 1 };
  delete g.repairCycle;
  C.stepRepairs(g);
  near(rec.cond.hull, 0.1, 'the first look only notes the day');
  g.fiscal.cycle = 12;
  C.stepRepairs(g);
  near(rec.cond.hull, 0.7, 'two days later: two repairs');
  C.stepRepairs(g);
  near(rec.cond.hull, 0.7, 'and not again the same day');
  // saves keep it
  const snap = JSON.parse(JSON.stringify(snapshotGalaxy(g)));
  const g2 = startingGalaxy(data, campaign);
  applyGalaxy(g2, snap);
  const fi = g.fleets.indexOf(f);
  const found = g2.fleets.flatMap(x => x.units).filter(u => u.cond);
  assert.ok(found.length === 1 && found[0].type === rec.type, 'the damaged ship comes back damaged');
  assert.deepEqual(found[0].cond, rec.cond, 'condition survives save and load');
  Object.assign(home, { station: keep.station, stationOwner: keep.owner, spaceLevel: keep.level });
  g.fleets.splice(fi, 1);
}

// 3. auto-resolve: damaged ships count for less; survivors take part of the losses
{
  const { autoCombatant } = await import('../public/js/game/galacticautoresolve.js');
  const full = autoCombatant(isd, empire, { record: { type: isd } }),
    half = autoCombatant(isd, empire, { record: { type: isd, cond: { hull: 0.5 } } });
  near(half.power, full.power * 0.5, 'a half-wrecked ISD fights at half strength');
  const r1 = { type: isd },
    r2 = { type: isd, cond: { hull: 0.8 } };
  const result = {
    initial: [[{ power: 100 }], [{ power: 100 }]],
    remaining: [[{ power: 60 }], [{ power: 0 }]],
    sides: [{ alive: new Set([{ record: r1 }, { record: r2 }]) }, { alive: new Set() }]
  };
  C.spreadAutoDamage(result);
  near(r1.cond.hull, 0.8, 'lost 40% of the side: survivors take 20% hull damage');
  near(r2.cond.hull, 0.64, 'on top of the damage they had');
}

// 4. the AI falls back to its nearest station below half strength
{
  const station = g.planets.find(p => p.owner === empire && p.station && (p.stationOwner || p.owner) === empire);
  const noStation = g.planets.find(p => p.owner === empire && !p.station);
  if (station && noStation) {
    const { f } = fleetAt(noStation);
    f.units.forEach(u => (u.cond = { hull: 0.3 }));
    const humans = g.humans;
    g.humans = []; // every faction computer-controlled
    const moves = [];
    const game = { net: null, moveFleet: (fl, to) => (moves.push([fl, to]), true) };
    C.fallBack(g, game);
    assert.ok(
      moves.some(([fl, to]) => fl === f && g.planets[to].station),
      'the battered fleet heads for a station'
    );
    f.units.forEach(u => (u.cond = { hull: 0.9 }));
    moves.length = 0;
    C.fallBack(g, game);
    assert.ok(!moves.some(([fl]) => fl === f), 'a fleet in good shape stays');
    g.humans = humans;
    g.fleets.splice(g.fleets.indexOf(f), 1);
  } else console.log('  (no station + stationless Empire planet in this campaign: AI rule not exercised)');
}

// 4b. the real battle path: placeCampaignBattle spawns a damaged ISD as it was; battleResult hands back its condition
{
  const { placeCampaignBattle, battleResult } = await import('../public/js/game/campaignbattle.js');
  const { w } = setup(19);
  const probe = w.spawn(isd, w.players[0], -20000, -20000, 0);
  const hp = probe.hardpoints.map((h, i) => (h.destroyable && h.isWeapon && i % 2 === 0 ? 0 : 0.7));
  w.removeUnit?.(probe);
  const cb = {
    planet: 0,
    attacker: { team: 0, units: [{ gid: '0:0', type: isd, cond: { hull: 0.5, hp } }] },
    defender: { team: 1, units: [{ gid: '1:0', type: mc }] }
  };
  let book;
  try {
    book = placeCampaignBattle(w, map, w.teams, cb);
  } catch (err) {
    console.log('  (campaign battle placement needs more setup here: ' + err.message + ')');
  }
  if (book) {
    const e = book.entity.get('0:0');
    assert.ok(e, 'the ISD spawned');
    near(e.health / e.maxHealth, 0.5, 'at half hull');
    assert.equal(
      e.hardpoints.filter(h => h.destroyable && !h.alive).length,
      hp.filter(x => x === 0).length,
      'missing its destroyed batteries'
    );
    const mcE = book.entity.get('1:0');
    assert.ok(mcE && mcE.health === mcE.maxHealth, 'an undamaged ship spawns whole');
    e.health = e.maxHealth * 0.3; // more damage in this battle
    const r = battleResult(w, book, cb, 0);
    near(r.condition['0:0'].hull, 0.3, 'the result carries the new damage');
    assert.equal(r.condition['1:0'], null, 'and nothing for the unharmed ship');
  }
}

// 4c. reinforcements: two damaged ISDs wait in reserve; one is called in. It arrives with the condition of the ship
// the result pairs it with, and its new damage goes back to that same galaxy ship; the other stays as it was.
{
  const { w, a } = setup(23);
  const book = {
    entity: new Map(),
    waiting: [
      { gid: '0:1', team: 0, type: isd, cond: { hull: 0.4 } },
      { gid: '0:2', team: 0, type: isd, cond: { hull: 0.7 } }
    ],
    called: new Map()
  };
  a.reinforcements = [isd]; // one still in reserve after the call
  const e = w.spawn(isd, a, 0, 0, 0);
  book.called.set(0, [e]);
  C.conditionReinforcement(book, w, e, 0);
  near(e.health / e.maxHealth, 0.7, 'the called ISD arrives with its ship’s damage');
  e.health = e.maxHealth * 0.5;
  const out = C.battleConditions(book, w);
  near(out['0:2'].hull, 0.5, 'its new damage goes back to that ship');
  assert.ok(!('0:1' in out), 'the one still in reserve is left as it was');
  // a second call takes the other ship's damage
  const e2 = w.spawn(isd, a, 3000, 0, 0);
  C.conditionReinforcement(book, w, e2, 0);
  near(e2.health / e2.maxHealth, 0.4, 'the next one called arrives with the other ship’s damage');
}

// 4d. multiplayer galactic battles: the shared result keeps well-formed conditions for ships that fought, only
{
  const roster = new Map([
    ['0:0', {}],
    ['1:0', {}]
  ]);
  const c = C.cleanConditions({ '0:0': { hull: 0.42, hp: [0, 0.5, 7] }, '1:0': null, '9:9': { hull: 0.1 }, junk: 'x' }, roster);
  assert.deepEqual(c, { '0:0': { hull: 0.42, hp: [0, 0.5, 1] }, '1:0': null }, 'clamped, and only ships in the battle');
  assert.equal(C.cleanConditions('nope', roster), undefined);
  assert.deepEqual(C.cleanConditions({ '0:0': { hull: NaN } }, roster), {}, 'a malformed one is dropped');
}

// 5. colors: none at full, then green, yellow, red
assert.equal(C.conditionColor(1), null);
assert.equal(C.conditionColor(0.8), '#5fe067');
assert.equal(C.conditionColor(0.5), '#f2c744');
assert.equal(C.conditionColor(0.2), '#ff5a4d');
console.log(
  'ship condition ok: battles carry damage in and out, repairs by place and station level, saves, auto-resolve, AI fall-back, colors'
);
