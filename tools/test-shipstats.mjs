// Ship builder: ship descriptions are hull, shield, weapon counts and fighters (launched/reserve).
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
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
const { db, loadGameData } = await import('../public/js/gamedata.js');
await loadGameData();
const { shipStats } = await import('../public/js/game/shipstats.js');

const isd = db.type('Star_Destroyer');
if (!isd) {
  console.log('no Star_Destroyer in this data: skipped');
  process.exit(0);
}
const lines = shipStats(isd, 3);
assert.match(lines[0], /^Hull: \d+$/);
assert.equal(lines[1], 'Shield: ' + isd.num('Shield_Points'));
assert.ok(lines.includes('Weapons:'));
assert.ok(lines.some(l => /^• Turbo Laser Battery x4$/.test(l)), lines.join('\n'));
const at = lines.indexOf('Fighters (launched/reserve):');
assert.ok(at > 0 && lines.slice(at + 1).every(l => /^• .+ \d+\/(\d+|unlimited)$/.test(l)), lines.join('\n'));
for (const name of ['TIE_Fighter_Squadron', 'Imperial_Stormtrooper_Squad']) if (db.type(name)) assert.equal(shipStats(db.type(name), 3), null, name);
for (const file of ['hud.js', 'galacticencyclopedia.js'])
  assert.match(readFileSync(new URL('../public/js/game/' + file, import.meta.url), 'utf8'), /shipStats\(type, /, 'a hook in ' + file);
// the game's own description is kept; the numbers follow it, never replace it
assert.doesNotMatch(readFileSync(new URL('../public/js/game/galacticencyclopedia.js', import.meta.url), 'utf8'), /stats \? \[\] : type\.list\('Encyclopedia_Text'\)/, 'the encyclopedia keeps the description');
assert.doesNotMatch(readFileSync(new URL('../public/js/game/hud.js', import.meta.url), 'utf8'), /if \(stats\) text = stats\.join/, 'the battle popup keeps the description');
console.log('ship stats ok: hull, shield, weapons, fighters, both popups');
process.exit(0);
