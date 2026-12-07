// Ship builder: design codes survive the round trip and refuse what a player may not use.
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
const { encodeDesign, decodeDesign, codeBlock } = await import('../public/js/game/shipcode.js');
const hull = db.type('Star_Destroyer');
if (!hull) {
  console.log('no Star_Destroyer in this data: skipped');
  process.exit(0);
}
const open = sd.hullSlots(hull).filter(s => !s.locked);
const laser = open.find(s => s.type === 'HARD_POINT_WEAPON_LASER').stock;
const ion = open.filter(s => s.type === 'HARD_POINT_WEAPON_ION_CANNON');
const design = {
  id: 'abc',
  owner: 'Empire',
  hull: 'Star_Destroyer',
  name: 'Line Breaker <b>',
  slots: { [ion[0].index]: laser, [ion[1].index]: null },
  mounts: [],
  systems: { shields: 1, engines: -2 }
};
assert.ok(sd.designStats(design).valid, sd.designStats(design).problems.join('; '));

const code = await encodeDesign(design);
assert.match(code, /^EAWSHIP1\.[\w-]+$/);
const back = await decodeDesign(code.replace(/(.{20})/g, '$1\n  ')); // as a forum might wrap it
const { id, ...rest } = design;
assert.deepEqual(back, rest, 'the same design, without the id');
assert.equal(sd.designStats(back).cost, sd.designStats(design).cost);

const player = { faction: 'Empire', tech: 5, unlockedTypes: [], lockedTypes: [] };
assert.match(codeBlock(back, player), /needs research: Shields I/, 'upgrades need the player’s research');
player.research = { done: ['shields1'], active: [] };
assert.equal(codeBlock(back, player), null);
assert.match(codeBlock(back, { ...player, faction: 'Rebel' }), /Empire design/);
assert.match(codeBlock({ ...back, hull: 'No_Such_Ship' }, player), /has no/);
assert.match(codeBlock(back, { ...player, disabledTypes: ['Star_Destroyer'] }), /yet/);
assert.match(codeBlock({ ...back, mounts: [{ p: [0, 0, 0], yaw: 0, pitch: 0, arc: 180, component: 'HP_Nothing' }] }, player), /no weapon/);
assert.match(codeBlock({ ...back, systems: { shields: 99 } }, player), /Shields/);

for (const junk of ['', 'hello', 'EAWSHIP1.', 'EAWSHIP1.!!!!', code.slice(0, -8), 'EAWSHIP1.' + 'A'.repeat(20000)])
  await assert.rejects(decodeDesign(junk), /design code/);
// a hand-made code with markup in a part name is not read
const { deflateRawSync } = await import('node:zlib');
const forged = 'EAWSHIP1.' + deflateRawSync(JSON.stringify({ ...rest, slots: { 0: '<img src=x>' } })).toString('base64url');
await assert.rejects(decodeDesign(forged), /design code/);
console.log(`design codes ok: ${code.length} characters`);
