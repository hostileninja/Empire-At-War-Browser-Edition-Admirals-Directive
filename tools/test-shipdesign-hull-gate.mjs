// The ship designer offers only hulls a faction's shipyards could ever build, not every hull that lists the faction in
// Affiliation. Thrawn's Revenge lists a hull under several Imperial factions but ties it to shipyards only some of them can
// build (the Empire of the Hand's Imperial I Star Destroyer), so the designer used to offer hulls a faction can never build.
// Base game: the gate removes nothing. With SWR_TEST_MOD pointing at Thrawn's Revenge: it removes the hulls that cannot be built.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openGame } from './megfs.mjs';
const modPath = process.env.SWR_TEST_MOD;
const archive = openGame(fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url)), modPath ? [modPath] : []);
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
const { buildableByFaction, structureRequirements, yardGate } = await import('../public/js/game/galacticproduction.js');
const sd = await import('../public/js/game/shipdesign.js');

// A player who has researched everything, so only the faction's own rules narrow the list.
const everything = faction => ({
  faction,
  tech: 5,
  maxTech: 5,
  lockedTypes: [],
  disabledTypes: [],
  unlockedTypes: [...db.types.values()].filter(t => t.bool('Build_Initially_Locked')).map(t => t.name)
});
const ships = (player, gated) => {
  sd.setHullGate(gated ? t => buildableByFaction(t, player.faction) : null);
  const list = sd.designableHulls(player).filter(sd.isDesignableHull);
  sd.setHullGate(null);
  return list;
};

// Every faction that has hulls: the gate only ever narrows, and each hull it keeps passes the check.
let narrowed = 0;
for (const f of db.factions.values()) {
  const player = everything(f.name),
    all = ships(player, false),
    kept = ships(player, true);
  assert.ok(
    kept.every(t => all.includes(t) && buildableByFaction(t, f.name)),
    `${f.name}: the gate only keeps hulls its faction can build`
  );
  narrowed += all.length - kept.length;
}

// The panel's gate (yardGate) is never total: a faction that can own none of the yards its hulls want (Awakening of the
// Rebellion's Warlords: Imperial hulls, Empire-only yard) gets them some other way, so it keeps all of them.
for (const f of db.factions.values()) {
  const mine = ships(everything(f.name), false),
    needing = mine.filter(t => structureRequirements(t).length),
    gate = yardGate(f.name, mine);
  if (needing.length) assert.ok(needing.some(gate), `${f.name}: the gate leaves it some hull that needs a shipyard`);
  assert.ok(mine.filter(gate).every(t => !needing.includes(t) || buildableByFaction(t, f.name) || !needing.some(n => buildableByFaction(n, f.name))), `${f.name}: yardGate only narrows a faction that builds some of its hulls`);
}

if (db.type('Imperial_I_Star_Destroyer') && db.faction('EmpireoftheHand')) {
  // Thrawn's Revenge: the Empire of the Hand's list names the Imperial I, but no shipyard it can own builds it.
  const hand = everything('EmpireoftheHand'),
    isd = db.type('Imperial_I_Star_Destroyer');
  assert.ok(ships(hand, false).includes(isd), 'before: the Empire of the Hand is offered the Imperial I Star Destroyer');
  assert.ok(!buildableByFaction(isd, 'EmpireoftheHand'), 'it has no shipyard that can build the Imperial I');
  assert.ok(!ships(hand, true).includes(isd), 'after: the designer no longer offers it');
  assert.ok(buildableByFaction(isd, 'Empire') && ships(everything('Empire'), true).includes(isd), 'the Empire still can build and design it');
  assert.ok(!buildableByFaction(db.type('Munificent'), 'Pentastar'), 'Pentastar cannot build the Corporate Sector market ship, the Munificent');
  assert.ok(narrowed > 0, 'the gate removed hulls on Thrawn\'s Revenge');
  console.log('ship designer hull gate ok on Thrawn\'s Revenge:', narrowed, 'hull entries removed across factions');
} else {
  // Only the base game is known to list no hull its faction cannot build; other mods (Awakening of the Rebellion) do.
  if (!modPath) assert.equal(narrowed, 0, 'the base game has no such hulls: the gate removes nothing');
  console.log('ship designer hull gate ok on the base game (nothing removed). Set SWR_TEST_MOD to Thrawn\'s Revenge for the mod check.');
}
