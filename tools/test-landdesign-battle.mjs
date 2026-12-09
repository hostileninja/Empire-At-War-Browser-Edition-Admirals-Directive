// Land designer in a real (headless) land battle: a designed platoon arrives in the squads it was designed with, each
// soldier the type its slot names. Base game by default; with SWR_TEST_MOD set (AotCW) it runs on that mod, where the
// platoon is made by the company spawner script.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { openGame } from './megfs.mjs';
const modPath = process.env.SWR_TEST_MOD;
const archive = openGame(fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url)), modPath ? [modPath] : []);
const serve = path => {
  const key = archive.resolve(decodeURIComponent(path.replace(/^asset\//, '').split('?')[0])),
    data = key && archive.read(key);
  return new Response(data ? new Uint8Array(data) : null, { status: data ? 200 : 404 });
};
globalThis.fetch = async input => {
  const path = String(input);
  if (path.startsWith('file:')) {
    try {
      return new Response(readFileSync(fileURLToPath(path.split('?')[0])));
    } catch {
      return new Response(null, { status: 404 });
    }
  }
  if (path.startsWith('api/find?q=')) {
    const re = new RegExp(decodeURIComponent(path.slice(11)), 'i');
    return new Response(JSON.stringify([...archive.index.keys()].filter(n => re.test(n))));
  }
  return serve(path);
};
const nothing = new Proxy(function () {}, {
  get: (t, k) =>
    k === Symbol.toPrimitive
      ? h => (h === 'string' ? 'WebGL 2.0' : 0)
      : k === 'then'
        ? undefined
        : k === Symbol.iterator
          ? function* () {}
          : k === 'length'
            ? 0
            : nothing,
  apply: () => nothing,
  construct: () => nothing,
  set: () => true
});
const quiet = console.log;
console.log = () => {};
console.warn = () => {};
console.info = () => {};
const errorOut = console.error;
console.error = (...x) => errorOut(...x.map(v => (v && v.stack) || v));
globalThis.window = globalThis;
globalThis.document = nothing;
globalThis.location = { search: '?nomenu&nowarm', href: 'http://localhost/play.html', pathname: '/play.html' };
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};
globalThis.devicePixelRatio = 1;
globalThis.innerWidth = 1280;
globalThis.innerHeight = 720;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.sessionStorage = globalThis.localStorage;
globalThis.Image = class {
  set src(v) {
    setTimeout(() => this.onerror?.(), 0);
  }
};
globalThis.ImageData = class {
  constructor(d, w, h) {
    this.data = d;
    this.width = w;
    this.height = h;
  }
};
globalThis.HTMLCanvasElement = class {};
globalThis.HTMLElement = class {};
globalThis.Element = class {};
{
  const m = await import('fengari');
  globalThis.fengari = m.default || m;
}
const { db, loadGameData } = await import('../public/js/gamedata.js');
await loadGameData();
const { LandGame } = await import('../public/js/game/landgame.js');
const ld = await import('../public/js/game/landdesign.js');
const sd = await import('../public/js/game/shipdesign.js');
globalThis.Worker = class {
  postMessage() {}
  terminate() {}
  addEventListener() {}
};
const out = quiet;
const up = s => String(s).toUpperCase();
const player = faction => ({ faction, tech: 5, unlockedTypes: [], lockedTypes: [], disabledTypes: [], designs: [] });
// a platoon to work with: two or more squads and more than one soldier type; on a mod, one made by the spawner script
const factions = [...new Set([...db.types.values()].flatMap(t => (t.has('Company_Units') ? t.list('Affiliation') : [])))].sort();
let pick = null;
for (const f of factions) {
  const p = player(f);
  for (const b of ld.designablePlatoons(p).sort((a, b) => a.name.localeCompare(b.name))) {
    const squads = ld.stockSquads(b).length,
      kinds = ld.loadoutsFor(b, p).length,
      spawner = !!ld.rosterOf(b).spawner;
    const score =
      (squads >= 3 ? 2 : squads >= 2 ? 1 : 0) +
      (kinds >= 2 ? 2 : 0) +
      (modPath && spawner ? 4 : 0) +
      ld
        .stockSquads(b)
        .flat()
        .reduce((n, m) => n + m.count, 0) /
        1000; // the biggest of the best
    if (squads >= 2 && (!pick || score > pick.score)) pick = { f, b, score };
  }
}
if (!pick) {
  out('no platoon with two squads: skipped');
  process.exit(0);
}
const { f: owner, b: base } = pick;
const mine = player(owner);
const stock = ld.stockDesign(base, owner);
const size = ld.squadSizeOf(ld.rosterOf(base).roster);
const names = ld.expandSquads(stock);
// the design: one squad fewer, and its first soldier a different type when the family has one
const other = ld.loadoutsFor(base, mine).find(l => up(l.unit) !== up(names[0][0]));
const squads = names.slice(0, names.length > 2 ? names.length - 1 : names.length);
if (other) squads[0] = [other.unit, ...squads[0].slice(1)];
// and a short squad first, so the platoon is not the engine's own cut (full squads, the last one short)
if (squads[0].length > 1) squads[0] = squads[0].slice(0, -1);
// and one ability the first squad's soldiers do not all have, from the abilities the faction's soldiers carry
const { abilityPool } = await import('../public/js/game/landsquadabilities.js');
const sq0Types = squads[0].map(n => db.type(n));
const gift = abilityPool(base, mine).find(a => !sq0Types.every(t => ld.soldierKinds(t).has(a.kind)));
const design = {
  kind: 'land',
  id: 'LB',
  owner,
  base: base.name,
  name: 'Battle Platoon',
  squads: squads.map(ld.compressSquad),
  ...(gift ? { abilities: [[gift.key]] } : {})
};
const st = ld.landStats(design);
assert.ok(st.valid, st.problems.join('; '));
const t = sd.registerDesign(design);

const maps = [...archive.index.keys()].filter(n => /MAPS.*_LAND.*\.TED$/i.test(n)).map(n => n.split(String.fromCharCode(92)).pop());
const mapFile = maps.filter(m => m.toUpperCase().includes('TATOOINE')).sort()[0] || maps.sort()[0];
const other2 = factions.find(x => x !== owner) || owner;
const setup = {
  mode: 'land',
  mapFile,
  credits: 20000,
  popCap: 0,
  fog: false,
  preBuilt: true,
  teamFactions: [owner, other2],
  seed: 7,
  players: [
    { human: true, peer: 0, name: 'A', team: 0, color: '#ff0000' },
    { human: true, peer: 0, name: 'B', team: 1, color: '#0000ff' }
  ],
  net: { session: { id: 0, on: () => () => {}, send() {}, broadcast() {} }, me: 0 },
  headless: { ui: nothing, cine: nothing, cam: { start: 1200 } }
};
const audio = new Proxy(
  {},
  { get: (t2, k) => (k === 'then' ? undefined : k === 'audioXml' || k === 'useAudioMode' ? () => Promise.resolve(null) : nothing) }
);
const g = new LandGame(setup, { audio, progress() {} });
await g.start();
const w = g.world;
// the map's own starting forces spawn over the first moments (a faction's pre-placed platoon may be of the same types):
// let them settle, then count only what the designed platoon brings
for (let f = 0; f < 150; f++) {
  g.owed = 1 / 30;
  await g.pump();
  await new Promise(r => setTimeout(r, 0));
}
const before = new Set(w.squads);
const own = w.squads.filter(q => q.side === 0 && !q.dead && q.members[0] && !q.structure);
const home = own.length ? own[0].members[0] : { x: 1000, y: 1000 };
const at = w.nearestOpen ? w.nearestOpen(home.x + 200, home.y) || home : home;
await Promise.resolve(w.spawn(t.name, at.x, at.y, 0, 0));
const want = st.names.length;
const mineTypes = new Set(st.typeNames.map(up));
// the platoon's own squads: new, on our side, and made of its soldier types
const arrived = () =>
  w.squads.filter(
    q =>
      !before.has(q) && q.side === 0 && !q.dead && !q.structure && q.members.length && q.members.every(u => mineTypes.has(up(u.type.name)))
  );
for (let f = 0; f < 600 && arrived().flatMap(q => q.members).length < want; f++) {
  g.owed = 1 / 30;
  await g.pump();
  await new Promise(r => setTimeout(r, 0));
}
// let the last soldiers of a big platoon arrive
for (let f = 0; f < 120; f++) {
  g.owed = 1 / 30;
  await g.pump();
  await new Promise(r => setTimeout(r, 0));
}
const made = arrived();
assert.ok(made.length, 'the platoon arrived');
const companies = new Map();
for (const q of made) companies.set(q.company, [...(companies.get(q.company) || []), q]);
const tally = list => [...list.reduce((m, n) => m.set(up(n), (m.get(up(n)) || 0) + 1), new Map())].sort();
assert.equal(companies.size, 1, `one platoon arrived (${companies.size} companies)`);
for (const [id, squadsOf] of companies) {
  const troops = squadsOf.flatMap(q => q.members);
  assert.equal(troops.length, want, `company ${id}: ${want} soldiers arrived (${troops.length})`);
  assert.deepEqual(tally(troops.map(u => u.type.name)), tally(st.typeNames), `company ${id}: each soldier is the type its slot names`);
  assert.deepEqual(
    squadsOf.map(q => q.members.length),
    st.sizes,
    `company ${id}: in squads of exactly the designed sizes`
  );
  assert.ok(
    squadsOf.every(q => q.members.length <= size),
    `company ${id}: no squad larger than ${size}`
  );
  if (gift)
    squadsOf.forEach((q, i) => {
      // every soldier of the squad that was given the ability carries it and the squad can use it; the others only if their own soldiers do
      const stockHas = squads[i].some(n => ld.soldierKinds(db.type(n)).has(gift.kind));
      if (i === 0) {
        assert.ok(
          q.members.every(u => u.abilityKinds.has(gift.kind)),
          `company ${id}: every soldier of squad 1 carries ${gift.kind}`
        );
        assert.ok(q.abilityState(gift.kind), `company ${id}: squad 1 can use ${gift.kind}`);
      } else
        assert.equal(
          q.members.some(u => u.abilityKinds.has(gift.kind)),
          stockHas,
          `company ${id}: squad ${i + 1} has ${gift.kind} only if its own soldiers do`
        );
    });
  const armed = troops.filter(u => (u.weapons || []).some(Boolean) || u.weapon);
  assert.ok(armed.length >= troops.length * 0.9, 'the soldiers carry weapons into the fight');
}
out(
  `land design battle ok${modPath ? ' on the mod' : ''}: ${companies.size} × ${want} soldiers of ${t.name} in ${st.squads} squads of ${size} (${other ? 'a swapped soldier, ' : ''}${gift ? `squad 1 given ${gift.label}, ` : ''}${base.name})`
);
process.exit(0);
