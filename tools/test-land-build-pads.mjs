// A structure going up on a build pad can be shot: the unfinished one stands there with its own health and armor. Shot
// down, the build and its price are lost; finished or called off, it goes. (Before, the pad only counted down.)
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { openGame } from './megfs.mjs';
const modPath = process.env.SWR_TEST_MOD;
const archive = openGame(fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url)), modPath ? modPath.split(';') : []);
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
globalThis.Worker = class {
  postMessage() {}
  terminate() {}
  addEventListener() {}
};
const audio = new Proxy(
  {},
  { get: (t, k) => (k === 'then' ? undefined : k === 'audioXml' || k === 'useAudioMode' ? () => Promise.resolve(null) : nothing) }
);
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
const g = new LandGame(setup, { audio, progress() {} });
await g.start();
const w = g.world;
const step = async ticks => {
  for (let f = 0; f < ticks; f++) {
    g.owed = 1 / 30;
    await g.pump();
    await new Promise(r => setTimeout(r, 0));
  }
};
await step(60);

// a pad that offers side 0 a turret
const offers = s => {
  if (s.structure || s.building) return null;
  if (s.point) s.point.side = 0;
  return w.siteOptions(s, 0).find(t => /TACTICAL_UNDER_CONSTRUCTION/i.test(t.str('Behavior')) && /turret/i.test(t.name));
};
const site = w.sites.find(offers);
if (!site) {
  quiet('no build pad offers a turret on ' + mapFile + ': skipped');
  process.exit(0);
}
const uc = offers(site);
w.credits[0] = 100000;

// going up: a unit of the pad's side that can be targeted and hurt
assert.equal(w.startSite(site, uc, 0), null);
const paid = w.credits[0];
await step(10);
const unit = site.building.unit;
assert.ok(unit && w.units.includes(unit) && unit.side === 0, 'the unfinished turret is in the world');
assert.equal(unit.health, uc.num('Tactical_Health', 0), 'with its own health');
assert.equal(site.structure, null, 'it is not yet the pad structure');
w.hurt(unit, 1, null);
assert.ok(unit.health < unit.maxHealth, 'it takes damage');

// destroyed: the build is gone and not refunded
w.hurt(unit, 1e7, null);
await step(5);
assert.equal(site.building, null, 'the build is lost');
assert.equal(site.structure, null, 'and nothing stands on the pad');
assert.ok(w.credits[0] <= paid + 100, 'with no refund (passive income aside)');

// finished: the turret replaces the scaffold
site.readyAt = 0;
assert.equal(w.startSite(site, uc, 0), null);
await step(10);
const second = site.building.unit;
site.building.left = 0.01;
await step(30);
assert.ok(site.structure, 'the turret stands');
assert.ok(second.gone && !second.squad.members.length, 'and the scaffold is gone');

// called off: refunded, and the scaffold goes with it
const another = w.sites.find(s => s !== site && offers(s));
if (another) {
  assert.equal(w.startSite(another, offers(another) || uc, 0), null);
  await step(10);
  const third = another.building.unit,
    before = w.credits[0];
  w.cancelSite(another);
  assert.ok(w.credits[0] > before, 'calling it off refunds it');
  assert.ok(third.gone, 'and takes the scaffold away');
}
quiet('ok land build pads on ' + mapFile);
process.exit(0);
