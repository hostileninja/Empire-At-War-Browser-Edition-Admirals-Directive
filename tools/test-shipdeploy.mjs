// Ship builder: the defender's own deployment. A layout in the fleet's own frame, checked before it is used, and the
// battle putting each ship where the layout says (and every other ship where it always stood).
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { openGame } from './megfs.mjs';
import { PRESETS, layoutFor, cleanDeploy, chosenField, deployed, separate, boxesOverlap, zoneLimit, nominalSize } from '../public/js/game/shipdeploy.js';

// ---------- the pure part: needs no game data ----------
const mix = [
  [5, 2],
  [4, 2],
  [3, 4],
  [2, 1],
  [0, 3],
  [6, 1]
].flatMap(([cls, n], k) => Array.from({ length: n }, (_, i) => ({ gid: `${k}:${i}`, cls, length: nominalSize(cls)[0], beam: nominalSize(cls)[1] })));
const zone = zoneLimit(4000);
assert.equal(zoneLimit(NaN), zoneLimit(3000), 'an unknown distance falls back to a typical map');
assert.ok(zoneLimit(2645) < 0.5 * 2645 && zoneLimit(2645) >= 500, 'the zone never reaches the attacker, even on the closest map');
assert.ok(zoneLimit(10000, 2000) >= 2300, 'but on a roomy map it holds the standard arrangement of a big fleet');
assert.equal(zoneLimit(2645, 2000), Math.round(0.6 * 2645), 'and on a tight map the attacker’s distance wins, whatever the fleet');

const overlaps = (a, b, ra, rb, circle) =>
  circle
    ? Math.hypot(a.f - b.f, a.l - b.l) < 0.5 * (Math.max(ra.length, ra.beam) + Math.max(rb.length, rb.beam)) - 1
    : Math.abs(a.l - b.l) < (ra.beam + rb.beam) / 2 - 1 && Math.abs(a.f - b.f) < (ra.length + rb.length) / 2 - 1;
for (const p of PRESETS) {
  const spots = layoutFor(p.id, mix, zone);
  if (p.id === 'default') {
    assert.equal(spots, null, 'Standard is the battle’s own arrangement: no spots');
    continue;
  }
  assert.deepEqual(Object.keys(spots).sort(), mix.map(i => i.gid).sort(), `${p.id}: every ship has a place`);
  for (const [gid, s] of Object.entries(spots)) {
    assert.ok(Number.isFinite(s.f) && Number.isFinite(s.l) && Number.isFinite(s.h), `${p.id}: ${gid} is finite`);
    assert.ok(Math.hypot(s.f, s.l) <= zone, `${p.id}: ${gid} stands inside the zone (${Math.hypot(s.f, s.l).toFixed(0)} of ${zone})`);
    assert.ok(s.h >= -180 && s.h <= 180, `${p.id}: heading in range`);
  }
  const ids = mix.map(i => i.gid);
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++)
      assert.ok(!overlaps(spots[ids[i]], spots[ids[j]], mix[i], mix[j], p.id === 'ring'), `${p.id}: ${ids[i]} and ${ids[j]} do not overlap`);
}
const line = layoutFor('line', mix, zone),
  wedge = layoutFor('wedge', mix, zone),
  ring = layoutFor('ring', mix, zone),
  hold = layoutFor('hold', mix, zone);
const meanF = s => Object.values(s).reduce((a, v) => a + v.f, 0) / Object.keys(s).length;
assert.ok(meanF(hold) < meanF(line) - 100, 'Hold back stands well behind the Battle line');
const apex = Object.entries(wedge).sort((a, b) => b[1].f - a[1].f)[0];
assert.equal(mix.find(i => i.gid === apex[0]).cls, 6, 'the wedge is led by the heaviest ship');
assert.ok(Object.values(ring).some(s => Math.abs(s.h) > 20), 'in the ring, ships face outward');
assert.deepEqual(layoutFor('nonsense', mix, zone), null);
assert.deepEqual(layoutFor('line', [], zone), null);

// checking a layout: only what is safe gets through
{
  const known = new Set(['a', 'b', 'c']);
  const clean = cleanDeploy(
    {
      preset: 'custom',
      spots: {
        a: { f: 100.4, l: -50.6, h: 540 },
        b: { f: 1e9, l: 0, h: 0 },
        c: { f: NaN, l: 0, h: 0 },
        z: { f: 1, l: 1, h: 0 },
        __proto__: { f: 1, l: 1 }
      }
    },
    known,
    1000
  );
  assert.deepEqual(Object.keys(clean.spots).sort(), ['a', 'b'], 'unknown ships and non-finite places are dropped');
  assert.deepEqual(clean.spots.a, { f: 100, l: -51, h: -180 }, 'places are rounded and the heading wrapped (540° is 180°)');
  assert.ok(Math.hypot(clean.spots.b.f, clean.spots.b.l) <= 1000, 'a ship is pulled back into the zone');
  assert.equal(cleanDeploy(null, known, 1000), null);
  assert.equal(cleanDeploy({ spots: { z: { f: 0, l: 0, h: 0 } } }, known, 1000), null, 'nothing valid: no layout at all');
  assert.equal(cleanDeploy({ spots: [] }, known, 1000), null);
  assert.equal(cleanDeploy('x', known, 1000), null);
}

// dropping a ship on another pushes the other one aside and leaves the dropped one where it is
{
  const items = [
    { gid: 'a', length: 400, beam: 300, cls: 5 },
    { gid: 'b', length: 400, beam: 300, cls: 5 }
  ];
  const out = separate({ a: { f: 0, l: 0, h: 0 }, b: { f: 0, l: 0, h: 0 } }, items, new Set(['a']), 1500);
  assert.deepEqual([out.a.f, out.a.l], [0, 0], 'the dropped ship stays');
  assert.ok(!boxesOverlap(out.a, items[0], out.b, items[1]), 'the other gives way, clear of its whole box');
  const far = separate({ a: { f: 0, l: 0, h: 0 }, b: { f: 5000, l: 0, h: 0 } }, items, new Set(['a']), 1500);
  assert.ok(Math.hypot(far.b.f, far.b.l) <= 1500, 'and stays in the zone');
  // a long ship turned sideways into a neighbour: its turned box counts, not its old one
  const long = { gid: 'a', length: 600, beam: 60, cls: 5 },
    small = { gid: 'b', length: 100, beam: 100, cls: 3 };
  const before = { a: { f: 0, l: 0, h: 90 }, b: { f: 0, l: 200, h: 0 } };
  assert.ok(boxesOverlap(before.a, long, before.b, small), 'it does swing into it');
  const turned = separate(before, [long, small], new Set(['a']), 1500);
  assert.ok(!boxesOverlap(turned.a, long, turned.b, small), 'and the neighbour is moved clear');
  assert.deepEqual([turned.a.f, turned.a.l, turned.a.h], [0, 0, 90], 'the turned ship stays as turned');
  // ships that start apart are not moved at all
  const apart = { a: { f: 0, l: 0, h: 0 }, b: { f: 900, l: 0, h: 0 } };
  assert.deepEqual(separate(apart, items, new Set(['a']), 1500), apart, 'clear ships stay put');
}

// deployed(): world positions and headings from a layout, the rest untouched
{
  const at = { x: 1000, y: -500 },
    facing = Math.PI / 2, // the enemy is straight up the y axis
    other = { x: 1000, y: 4500 };
  const list = [
    { u: { gid: '1:0' }, x: 1, y: 2 },
    { u: { gid: '1:1' }, x: 3, y: 4 }
  ];
  assert.equal(deployed(list, null, at, facing, other), list, 'no layout: the very same list');
  const out = deployed(list, { spots: { '1:0': { f: 300, l: 100, h: 90 } } }, at, facing, other);
  assert.ok(Math.abs(out[0].x - (1000 - 100)) < 1e-6 && Math.abs(out[0].y - (-500 + 300)) < 1e-6, '300 ahead and 100 to port, facing up the map');
  assert.ok(Math.abs(out[0].heading - (facing + Math.PI / 2)) < 1e-9, '90° off the line to the enemy');
  assert.deepEqual(out[1], list[1], 'a ship the layout does not name keeps its place');
  assert.equal(out[1].heading, undefined, 'and its facing');
  const far = deployed(list, { spots: { '1:0': { f: 1e6, l: 0, h: 0 } } }, at, facing, other)[0];
  assert.ok(Math.hypot(far.x - at.x, far.y - at.y) <= 0.6 * 5000 + 1, 'a layout cannot put a ship near the attacker');
}

// who starts in the fight: the player's choice, never over the population cap
{
  const U = (gid, pop, extra = {}) => ({ gid, type: { pop }, ...extra }),
    pop = t => t.pop,
    A = U('A', 4),
    B = U('B', 4),
    C = U('C', 4),
    D = U('D', 0), // costs nothing: always fights
    E = U('E', 3);
  const auto = { field: [D, A, B], waiting: [C, E] }; // a cap of 10 holds A and B (8), E (3) would make 11
  const names = r => ({ field: r.field.map(u => u.gid), waiting: r.waiting.map(u => u.gid) });
  assert.equal(chosenField(auto, 10, null, pop), auto, 'no choice: the battle’s own split, as it is');
  assert.equal(chosenField(auto, 10, { spots: {} }, pop), auto, 'a layout with no choice does not change who fights');
  assert.deepEqual(names(chosenField(auto, 10, { fight: ['C', 'E', 'A'] }, pop)), { field: ['D', 'A', 'C'], waiting: ['B', 'E'] }, 'the chosen ships fight, up to the cap: A and C fill 8, E would make 11');
  assert.deepEqual(names(chosenField(auto, 10, { fight: ['A', 'B', 'C', 'E'] }, pop)), { field: ['D', 'A', 'B'], waiting: ['C', 'E'] }, 'a choice over the cap is cut at the cap, never past it');
  assert.deepEqual(names(chosenField(auto, 10, { fight: ['E'] }, pop)), { field: ['D', 'E'], waiting: ['A', 'B', 'C'] }, 'a small choice leaves room: ships can be held back under the cap');
  assert.deepEqual(names(chosenField(auto, 0, { fight: ['A', 'B', 'C', 'E'] }, pop)), { field: ['D', 'A', 'B', 'C', 'E'], waiting: [] }, 'cap 0 is no cap');
  assert.equal(chosenField(auto, 10, { fight: ['nope', 7, null] }, pop), auto, 'a choice naming no real ship changes nothing');
  assert.equal(chosenField(auto, 10, { fight: [] }, pop), auto, 'an empty choice would leave nobody to fight: the battle’s own split');
  assert.equal(chosenField(auto, 10, { fight: 'A' }, pop), auto, 'not a list: ignored');
  assert.equal(chosenField({ field: [D, A], waiting: [B, U('P', 4, { pathfinder: true })] }, 10, { fight: ['B'] }, pop).field.length, 2, 'a pathfinder is set: the game’s own rule stands');
  const rider = U('R', 2); // a company aboard the flagship
  const withRider = chosenField({ field: [rider, A, B], waiting: [C] }, 10, { fight: ['C', 'A'] }, pop, u => u === rider);
  assert.deepEqual(names(withRider), { field: ['R', 'A', 'C'], waiting: ['B'] }, 'a ship aboard the flagship stays and counts against the cap: R 2 + A 4 + C 4');
  const aboardWaiting = chosenField({ field: [A], waiting: [rider, C] }, 10, { fight: ['C'] }, pop, u => u === rider);
  assert.deepEqual(names(aboardWaiting), { field: ['C'], waiting: ['A', 'R'] }, 'a company that was waiting is not made to fight by a choice');
  // the layout check carries the choice
  const clean = cleanDeploy({ fight: ['a', 'zzz', 'a', 5], spots: { b: { f: 1, l: 2, h: 0 } } }, new Set(['a', 'b']), 500);
  assert.deepEqual(clean.fight, ['a'], 'the choice keeps only known ships, once each');
  assert.deepEqual(Object.keys(clean.spots), ['b']);
  assert.ok(cleanDeploy({ fight: ['a'] }, new Set(['a']), 500), 'a choice with no places is a layout');
  assert.equal(cleanDeploy({ fight: ['zzz'] }, new Set(['a']), 500), null, 'a choice of nobody known is nothing');
  assert.equal(cleanDeploy({ fight: 'a', spots: {} }, new Set(['a']), 500), null, 'not a list: nothing');
}

// ---------- in a real battle: needs the game data ----------
let gameDir = fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url));
for (let up = new URL('../../../', import.meta.url); !existsSync(gameDir) && up.pathname.split('/').length > 3; up = new URL('../', up))
  gameDir = fileURLToPath(new URL('Star Wars Empire at War', up));
if (!existsSync(gameDir)) {
  console.log('ship deployment ok (pure part only: no game data found for the battle part)');
  process.exit(0);
}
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
const { placeCampaignBattle, markers } = await import('../public/js/game/campaignbattle.js');
const { placedUnits, deployItems, standardSpots } = await import('../public/js/game/shipdeployunits.js');

const kinds = ['Star_Destroyer', 'Star_Destroyer', 'Victory_Destroyer', 'Tartan_Patrol_Cruiser', 'Corellian_Corvette', 'TIE_Fighter_Squadron'];
const types = kinds.map(n => db.type(n));
if (types.some(t => !t) || !db.type('Calamari_Cruiser')) {
  console.log('ship deployment ok (pure part; the base ships are missing for the battle part)');
  process.exit(0);
}
const mn = new Set(),
  seen = new Set();
for (const t of [...types, db.type('Calamari_Cruiser')]) S.modelsForType(t, null, mn, seen);
await preloadModels([...mn].filter(Boolean));
// a campaign space map: the ones with a defending marker and an entry marker (skirmish maps have neither)
let map, defend, entry;
for (const key of [...archive.index.keys()].filter(k => /_SPACE_PLANET_[^\\/]*\.TED$/i.test(k)).sort()) {
  const m = await loadMap(key.split(/[\\/]/).pop()).catch(() => null),
    d = m && markers(m, 'Defending Forces Position')[0],
    e = m && markers(m, 'Attacker Entry Position');
  if (d && e.length) {
    map = m;
    defend = d;
    entry = e.sort((a, b) => Math.hypot(a.x - d.x, a.y - d.y) - Math.hypot(b.x - d.x, b.y - d.y))[0];
    break;
  }
}
assert.ok(map, 'the game has a campaign space map');
const facing = Math.atan2(entry.y - defend.y, entry.x - defend.x);
const nothing = new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => 0 : nothing), apply: () => undefined });

const fight = deploy => {
  S.resetEntityIds();
  seedSim(5);
  const w = new S.World({ scene: new THREE.Scene(), fx: nothing, audio: nothing, map });
  w.modelOpts = { headless: true };
  w.artReady = () => true;
  w.onEvent = () => {};
  w.fog = false;
  ['Empire', 'Rebel'].forEach((f, i) => w.addPlayer(new S.Player(i, w.addTeam(new S.Team(i, f)), { credits: 1e6, human: i === 1 })));
  const cb = {
    planet: 0,
    attacker: { team: 0, units: [{ gid: '90:0', type: db.type('Calamari_Cruiser') }] },
    defender: { team: 1, units: types.map((type, i) => ({ gid: `1:${i}`, type })), ...(deploy ? { deploy } : {}) }
  };
  const book = placeCampaignBattle(w, map, w.teams, cb);
  return Object.fromEntries(types.map((_, i) => [`1:${i}`, book.entity.get(`1:${i}`)]));
};
const spotOf = e => {
  const dx = e.x - defend.x,
    dy = e.y - defend.y;
  return { f: dx * Math.cos(facing) + dy * Math.sin(facing), l: -dx * Math.sin(facing) + dy * Math.cos(facing) };
};

const plain = fight(null),
  layout = { v: 1, preset: 'custom', spots: { '1:0': { f: 300, l: -200, h: 45 }, '1:2': { f: -250, l: 150, h: -90 } } };
const placed = fight(layout);
for (const gid of Object.keys(plain)) assert.ok(plain[gid] && placed[gid], `${gid} was placed both ways`);
for (const [gid, s] of Object.entries(layout.spots)) {
  const got = spotOf(placed[gid]);
  assert.ok(Math.abs(got.f - s.f) < 1 && Math.abs(got.l - s.l) < 1, `${gid} stands at ${s.f} ahead, ${s.l} left: got ${got.f.toFixed(1)}, ${got.l.toFixed(1)}`);
  const turned = ((placed[gid].heading - facing) * 180) / Math.PI;
  assert.ok(Math.abs((((turned - s.h + 180) % 360) + 360) % 360 - 180) < 0.5, `${gid} faces ${s.h}° off the enemy: got ${turned.toFixed(1)}`);
}
for (const gid of ['1:1', '1:3', '1:4', '1:5']) {
  assert.equal(placed[gid].x, plain[gid].x, `${gid} keeps its usual place (x)`);
  assert.equal(placed[gid].y, plain[gid].y, `${gid} keeps its usual place (y)`);
  assert.equal(placed[gid].heading, plain[gid].heading, `${gid} keeps its usual facing`);
}
const bad = fight({ spots: { '1:0': { f: 'x', l: 0 }, '1:1': { f: 1e12, l: 1e12, h: 'north' }, '1:99': { f: 0, l: 0 } } });
for (const e of Object.values(bad)) assert.ok(Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.heading), 'a bad layout never makes a bad position');
assert.ok(Math.hypot(bad['1:1'].x - defend.x, bad['1:1'].y - defend.y) <= 0.6 * Math.hypot(entry.x - defend.x, entry.y - defend.y) + 1, 'and keeps the ship away from the attacker');

// the screen's own view of the fleet matches what the battle will place
const units = types.map((t, i) => ({ gid: `1:${i}`, type: t.name }));
const field = placedUnits(units, 'Empire');
assert.equal(field.placed.length + field.waiting, types.length, 'every ship is placed or waits as a reinforcement');
const items = deployItems(field.placed);
assert.equal(items.length, types.length, 'a small fleet is all listed');
const standard = standardSpots(items);
for (const i of items) assert.ok(standard[i.gid], 'the standard arrangement has a place for each');
for (const [gid, e] of Object.entries(plain)) {
  const s = standard[gid],
    got = spotOf(e);
  assert.ok(Math.abs(got.f - s.f) < 2 && Math.abs(got.l - s.l) < 2, `${gid}: Standard on the screen is where the battle puts it`);
}
const zoneNow = zoneLimit(Math.hypot(entry.x - defend.x, entry.y - defend.y), Math.max(...Object.values(standard).map(s => Math.hypot(s.f, s.l))));
for (const p of PRESETS.filter(p => p.id !== 'default')) {
  const spots = layoutFor(p.id, items, zoneNow),
    battle = fight({ v: 1, preset: p.id, spots });
  for (const [gid, s] of Object.entries(spots)) {
    const got = spotOf(battle[gid]);
    assert.ok(Math.hypot(got.f - s.f, got.l - s.l) < 2, `${p.id}: ${gid} lands where the screen showed it`);
  }
}
// choosing who starts in the fight, in a battle with more ships than the cap holds
{
  const { fleetChoice, startingFleet } = await import('../public/js/game/shipdeployunits.js');
  const { spacePop } = await import('../public/js/game/campaignbattle.js');
  const kinds2 = [...Array(9).fill('Star_Destroyer'), 'Victory_Destroyer', 'Victory_Destroyer'],
    list = kinds2.map((n, i) => ({ gid: `1:${i}`, type: db.type(n) }));
  // team 1 is the defender, and its human player is the second one added below: the Rebel player, so its faction's cap
  const defending = 'Rebel',
    cap = db.faction(defending).num('Space_Tactical_Unit_Cap', 0);
  const run = deploy => {
    S.resetEntityIds();
    seedSim(5);
    const w = new S.World({ scene: new THREE.Scene(), fx: nothing, audio: nothing, map });
    w.modelOpts = { headless: true };
    w.artReady = () => true;
    w.onEvent = () => {};
    w.fog = false;
    ['Empire', 'Rebel'].forEach((f, i) => w.addPlayer(new S.Player(i, w.addTeam(new S.Team(i, f)), { credits: 1e6, human: i === 1 })));
    const cb = {
      planet: 0,
      attacker: { team: 0, units: [{ gid: '90:0', type: db.type('Calamari_Cruiser') }] },
      defender: { team: 1, units: list, ...(deploy ? { deploy } : {}) }
    };
    const book = placeCampaignBattle(w, map, w.teams, cb);
    return { fielded: list.filter(u => book.entity.has(u.gid)).map(u => u.gid), waiting: book.waiting.map(u => u.gid) };
  };
  const popOf = gids => gids.reduce((n, g) => n + spacePop(list.find(u => u.gid === g).type), 0);
  assert.ok(cap > 0 && popOf(list.map(u => u.gid)) > cap, `the fleet is over the cap (${popOf(list.map(u => u.gid))} of ${cap})`);

  const own = run(null);
  assert.ok(own.waiting.length > 0 && popOf(own.fielded) <= cap, 'on its own the battle fields what the cap holds and keeps the rest back');
  assert.deepEqual([...own.fielded, ...own.waiting].sort(), list.map(u => u.gid).sort(), 'every ship is on one list or the other');

  const pick = ['1:6', '1:7', '1:8', '1:9', '1:10'], // three Star Destroyers and both Victories: 12 + 6 = 18
    chosen = run({ v: 1, preset: 'default', spots: {}, fight: pick });
  assert.deepEqual(chosen.fielded.sort(), pick.slice().sort(), 'the ships chosen to fight are the ones that start');
  assert.deepEqual(chosen.waiting.sort(), list.map(u => u.gid).filter(g => !pick.includes(g)).sort(), 'and every other ship waits');
  assert.ok(popOf(chosen.fielded) <= cap, 'within the cap');

  const greedy = run({ v: 1, preset: 'default', spots: {}, fight: list.map(u => u.gid) });
  assert.ok(popOf(greedy.fielded) <= cap && greedy.fielded.length > 0, 'asking for every ship still stops at the cap');
  const few = run({ v: 1, preset: 'default', spots: {}, fight: ['1:3'] });
  assert.deepEqual(few.fielded, ['1:3'], 'one ship can start alone, the rest held back under the cap');
  assert.deepEqual(run({ v: 1, preset: 'default', spots: {}, fight: ['9:9'] }), own, 'a choice naming no real ship is the battle’s own split');

  // the screen shows what the battle will do: same function, same answer
  const choice = fleetChoice(list.map(u => ({ gid: u.gid, type: u.type.name })), defending);
  assert.equal(choice.cap, cap);
  for (const fight of [null, new Set(pick), new Set(['1:3']), new Set(list.map(u => u.gid))]) {
    const shown = startingFleet(choice, fight).placed.map(u => u.gid).sort(),
      real = run(fight ? { v: 1, spots: {}, fight: [...fight] } : null).fielded.sort();
    assert.deepEqual(shown, real, `the screen's starting fleet is the battle's (${fight ? [...fight].length + ' chosen' : 'its own'})`);
  }
  // with places too: the chosen ships stand where the layout says, in the same battle
  const both = run({ v: 1, preset: 'custom', fight: pick, spots: { '1:6': { f: 250, l: 0, h: 0 } } });
  assert.deepEqual(both.fielded.sort(), pick.slice().sort(), 'a layout and a choice work together');
}
console.log('ship deployment ok:', PRESETS.length - 1, 'presets, the layout check, the choice of who fights, and a battle placing', Object.keys(layout.spots).length, 'ships by layout');
