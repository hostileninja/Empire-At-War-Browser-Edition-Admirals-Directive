// The hangar's squadron list on a mod that sets Tech_Level 99 on its fighters (Thrawn's Revenge): its carriers, not the
// squadron's own tech level, say which fighters a tech tier flies, and each fighter comes in Half (6 craft), standard (12)
// and Double (24) sizes that list one Build_Cost_Credits. Base game: the list is still the faction's, cheapest first.
// With SWR_TEST_MOD pointing at Thrawn's Revenge it also checks the New Republic (REBEL) hangar. A submod is given
// after its base mod, separated by a semicolon (Awakening of the Rebellion;Dark Times).
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openGame } from './megfs.mjs';
const modPath = process.env.SWR_TEST_MOD;
const archive = openGame(fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url)), modPath ? modPath.split(';') : []);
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
const player = (faction, tech) => ({ faction, tech, lockedTypes: [], disabledTypes: [], unlockedTypes: [] });

// Any game: a squadron costs what it lists unless it is a Half / Double of a standard squadron, and the list is cheapest first.
for (const f of db.factions.values()) {
  const list = sd.availableSquadrons(player(f.name, 5)).map(t => sd.squadronCost(t));
  assert.deepEqual(list, [...list].sort((a, b) => a - b), `${f.name}: squadrons are listed cheapest first`);
}

// Any game: no carrier files a flying squadron under "garrison ships" (Thrawn's Revenge's tech 99 and a mod's unpriced
// carrier-only droids both did, and the ship then showed no hangar), and an unpriced squadron is not free.
for (const t of db.types.values()) {
  const h = sd.hullHangar(t);
  for (const e of h?.fixed || [])
    assert.ok(!db.type(e.type).list('Squadron_Units').length || db.type(e.type).bool('Is_Named_Hero'), `${t.name}: ${e.type} is a squadron, not a garrison ship`);
}
for (const t of db.types.values()) if (sd.isSquadron(t)) assert.ok(sd.squadronCost(t) > 0 || ![...db.types.values()].some(x => sd.isSquadron(x) && x.num('Build_Cost_Credits', 0) > 0), `${t.name} has a price`);

// Any game: a hull's own loadout is always a valid design for every faction that flies the hull. Dark Times arms its
// carriers with Neutral and other factions' fighters (the CIS Providence's Vulture droids), which were then rejected.
const stockHangarProblems = (faction, hull) =>
  sd.designStats({ owner: faction, hull: hull.name, slots: {}, mounts: [] }).problems.filter(p => p.startsWith('Hangar'));
let checked = 0;
for (const f of db.factions.values())
  for (const t of db.types.values()) {
    if (!t.list('Affiliation').includes(f.name) || !sd.isDesignableHull(t) || !sd.hullHangar(t)?.stock.length) continue;
    assert.deepEqual(stockHangarProblems(f.name, t), [], `${f.name} ${t.name}: its own hangar`);
    checked++;
  }
assert.ok(checked > 0, 'some carriers were checked');

// The same on any data: the Star Destroyer's own fighters, made Neutral, are still its own.
if (!modPath) {
  const isd = db.type('Star_Destroyer'),
    own = sd.hullHangar(isd).stock.map(e => db.type(e.type));
  const was = own.map(t => t.props.get('affiliation'));
  own.forEach(t => t.props.set('affiliation', ['Neutral']));
  assert.deepEqual(stockHangarProblems('Empire', isd), [], 'a stock squadron of another affiliation is allowed on its hull');
  // a Rebel hull has no claim to them: it never flew them, and no Rebel carrier does
  const other = db.type('Calamari_Cruiser');
  if (other) {
    const design = { owner: 'Rebel', hull: other.name, slots: {}, mounts: [], hangarSize: { launch: 1, capacity: 1 }, hangar: [{ type: own[0].name, start: 1, reserve: 0 }] };
    assert.ok(sd.designStats(design).problems.some(p => /does not fly/.test(p)), 'another side may not borrow them');
  }
  own.forEach((t, i) => (was[i] ? t.props.set('affiliation', was[i]) : t.props.delete('affiliation')));
}

if (db.type('X_Wing_Squadron_Half') && db.type('X_Wing_Squadron_Double')) {
  const half = db.type('X_Wing_Squadron_Half'),
    std = db.type('X_Wing_Squadron'),
    dbl = db.type('X_Wing_Squadron_Double');
  assert.ok(half.num('Tech_Level', 0) > 5, 'Thrawn’s Revenge lists its fighters above the tech levels a player reaches');
  assert.deepEqual([half, std, dbl].map(sd.squadronCraft), [6, 12, 24]);
  assert.deepEqual(
    [half, std, dbl].map(sd.squadronCost),
    [0.5, 1, 2].map(k => k * std.num('Build_Cost_Credits', 0)),
    'a Half squadron costs half and a Double twice the standard squadron, though they list the same price'
  );
  // The hull's own stock fighters are squadrons: they used to read as a garrison and left the Nebulon with no hangar.
  const nebulon = sd.hullHangar(db.type('Nebulon_B_Frigate'));
  assert.ok(nebulon.stock.length >= 2 && !nebulon.fixed.length, 'the Nebulon’s X-Wings and Y-Wings are its hangar');
  assert.ok(nebulon.launch > 0 && nebulon.capacity >= nebulon.launch, 'the Nebulon launches and carries squadrons');
  // The New Republic is offered the fighters its carriers fly, not just the two with a real tech level.
  const offered = sd.availableSquadrons(player('REBEL', 4)).map(t => t.name);
  for (const n of ['X_Wing_Squadron', 'X_Wing_Squadron_Half', 'X_Wing_Squadron_Double', 'Y_Wing_Squadron', 'B_Wing_Squadron', 'E_Wing_Squadron'])
    assert.ok(offered.includes(n), `the New Republic is offered ${n}`);
  assert.ok(offered.length > 10, 'more than the Shielded TIE and the A9');
  // A fighter no carrier of the faction flies is not offered just because its tech level is 99.
  assert.ok(!sd.availableSquadrons(player('REBEL', 4)).some(t => t.bool('Is_Named_Hero')), 'no hero squadrons');
  assert.ok(!offered.includes('X_Wing_Squadron_Buildable'), 'the shipyard copies are not hangar squadrons');
  console.log(`squadrons ok on Thrawn's Revenge: the New Republic is offered ${offered.length} at tech 4`);
} else console.log(`squadrons ok${modPath ? ' on the mod' : ' on the base game'}. Set SWR_TEST_MOD to Thrawn’s Revenge for the Half / Double check.`);
