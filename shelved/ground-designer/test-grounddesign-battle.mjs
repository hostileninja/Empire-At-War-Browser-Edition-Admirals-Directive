// Ground designer in a real (headless) land battle: a designed company arrives with its squads, members, armor,
// weapon and abilities.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { openGame } from './megfs.mjs';
const archive = openGame(fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url)));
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
const gd = await import('../public/js/game/grounddesign.js');
const sd = await import('../public/js/game/shipdesign.js');
globalThis.Worker = class {
  postMessage() {}
  terminate() {}
  addEventListener() {}
};
const out = quiet;
const storm = db.type('Imperial_Stormtrooper_Squad');
if (!storm) {
  out('no stormtroopers: skipped');
  process.exit(0);
}
const empire = { faction: 'Empire', tech: 5, unlockedTypes: [], lockedTypes: [], disabledTypes: [] };
const infWeapon = gd.weaponCatalog('Empire', empire).find(w => w.cls === 'infantry' && w.donor !== 'Squad_Stormtrooper');
const infAbility =
  gd.groundAbilityCatalog('Empire', empire).find(a => a.cls === 'infantry' && a.kind !== 'SPREAD_OUT') ||
  gd.groundAbilityCatalog('Empire', empire).find(a => a.cls === 'infantry');
const design = {
  kind: 'ground',
  id: 'LB',
  owner: 'Empire',
  base: storm.name,
  name: 'Shock Platoon',
  squadSize: 4,
  members: [{ unit: 'Squad_Stormtrooper', count: 12, systems: { armor: 2 }, weapon: infWeapon.donor, abilities: [infAbility.key] }]
};
const st = gd.groundStats(design);
assert.ok(st.valid, st.problems.join('; '));
const t = sd.registerDesign(design);

const maps = [...archive.index.keys()].filter(n => /MAPS.*_LAND.*\.TED$/i.test(n)).map(n => n.split(String.fromCharCode(92)).pop());
const mapFile = maps.filter(m => m.toUpperCase().includes('TATOOINE')).sort()[0] || maps.sort()[0];
const setup = {
  mode: 'land',
  mapFile,
  credits: 20000,
  popCap: 0,
  fog: false,
  preBuilt: true,
  teamFactions: ['Empire', 'Rebel'],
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
process.stderr.write('starting\n');
await g.start();
process.stderr.write('started\n');
const w = g.world;
const own = w.squads.filter(q => q.side === 0 && !q.dead && q.members[0] && !q.structure);
const home = own.length ? own[0].members[0] : { x: 1000, y: 1000 };
const at = w.nearestOpen ? w.nearestOpen(home.x + 200, home.y) || home : home;
await Promise.resolve(w.spawn(t.name, at.x, at.y, 0, 0));
process.stderr.write('spawned\n');
for (let f = 0; f < 90; f++) {
  g.owed = 1 / 30;
  await g.pump();
  await new Promise(r => setTimeout(r, 0));
}
const squads = w.squads.filter(q => q.type === t && !q.dead);
const troops = squads.flatMap(q => q.members);
assert.equal(troops.length, 12, `twelve troopers arrived (${troops.length})`);
assert.ok(
  squads.every(q => q.members.length <= 4) && squads.length === 3,
  `in three squads of four (${squads.map(q => q.members.length)})`
);
const variant = db.type(`${gd.groundTypeName(design)}_M0`);
assert.ok(
  troops.every(u => u.type === variant),
  'every trooper is the designed variant'
);
const stock = db.type('Squad_Stormtrooper');
assert.ok(Math.abs(variant.num('Tactical_Health') - stock.num('Tactical_Health') * 1.3) < 1e-6, 'armor +2');
const u0 = troops[0];
const projs = (u0.weapons || []).filter(Boolean).map(x => x.proj.name);
assert.deepEqual(
  projs,
  db
    .type(infWeapon.donor)
    .list('Projectile_Types')
    .map(n => db.type(n).name),
  `fires ${infWeapon.donor}'s weapon (${projs})`
);
const kinds = [...(u0.abilities || []), ...(squads[0].abilities || [])].map(a => a.def?.kind || a.kind).filter(Boolean);
assert.ok(kinds.includes(infAbility.kind), `has ${infAbility.kind} (${kinds})`);
out(`ground battle ok: ${troops.length} × ${variant.name} in ${squads.length} squads, ${projs.join('+')}, ${infAbility.kind}`);
process.exit(0);
