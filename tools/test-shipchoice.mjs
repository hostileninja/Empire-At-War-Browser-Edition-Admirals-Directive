// Ship builder: the picked ship is the one that arrives, a plain call brings the strongest, the battle result pairs
// arrivals with the right ships, and ships are numbered and renamed.
import assert from 'node:assert/strict';
const { conditionReinforcement, battleConditions, reserveFields } = await import('../public/js/game/shipcondition.js');
const { reserveShips, chosenShip, shipLine } = await import('../public/js/game/shipchoice.js');
const { numberShips, renameShip } = await import('../public/js/game/shipnames.js');

const type = { name: 'Star_Destroyer', parent: null, num: () => 1000, str: () => '', list: () => [] };
const ship = (gid, hull) => ({ gid, type, team: 0, ...(hull < 1 ? { cond: { hull } } : {}) });
const entity = (id, health = 100) => ({ id, type, health, maxHealth: 100, hardpoints: [], player: {} });
const fresh = () => ({ entity: new Map(), waiting: [ship('0:0', 0.4), ship('0:1', 1), ship('0:2', 0.7)], called: new Map([[0, []]]) });

let book = fresh();
assert.deepEqual(reserveShips(book, 0, type).map(u => u.gid), ['0:1', '0:2', '0:0'], 'strongest first');
assert.deepEqual(reserveShips(book, 0, type, new Set(['0:1'])).map(u => u.gid), ['0:2', '0:0']);
assert.equal(shipLine(book.waiting[0]).condition, 'Hull 40%');
assert.equal(shipLine(book.waiting[0]).strength, 400);

// the picked ship arrives with its own damage; the next, unpicked, call brings the strongest left
const w = { wantedShip: '0:0', teams: [] };
const a = entity(11),
  b = entity(12);
assert.equal(conditionReinforcement(book, w, a, 0), '0:0');
assert.equal(a.health, 40);
book.called.get(0).push(a);
w.wantedShip = null;
assert.equal(conditionReinforcement(book, w, b, 0), '0:1');
assert.equal(b.health, 100);
book.called.get(0).push(b);
// at the end: one still in reserve, the two arrivals read back onto the ships that came
a.health = 10;
b.health = 60;
w.teams[0] = { players: [{ reinforcements: [type] }] };
const out = battleConditions(book, w);
assert.deepEqual(Object.keys(out).sort(), ['0:0', '0:1'], 'the ship that stayed keeps its record');
assert.equal(out['0:0'].hull, 0.1);
assert.equal(out['0:1'].hull, 0.6);

// the list handed to the battle thread keeps damage, name and arrivals
assert.deepEqual(reserveFields({ gid: '0:0', cond: { hull: 0.4 }, unitName: 'Judicator' }), { cond: { hull: 0.4 }, unitName: 'Judicator' });
assert.deepEqual(reserveFields({ gid: '0:1', eid: 7, arrival: 2 }), { eid: 7, arrival: 2 });
const savegame = (await import('node:fs')).readFileSync(new URL('../public/js/game/savegame.js', import.meta.url), 'utf8');
assert.match(savegame, /\.\.\.reserveFields\(u\)/, 'the hook in savegame.js');

// a pick travels with one command only, and only for its own type
const ui = { wantedShip: { type, gid: '0:2' } };
assert.deepEqual(chosenShip(ui, {}), {});
assert.deepEqual(chosenShip(ui, type), { ship: '0:2' });
assert.deepEqual(chosenShip(ui, type), {});

// numbering: only ships the game found no name for; numbers are not used again
const squad = { ...type, list: () => ['X'] };
const g = {
  players: [{ faction: 'Empire' }],
  fleets: [
    { owner: 'Empire', units: [{ type, unitName: null }, { type, unitName: 'Devastator' }, { type, unitName: null }] },
    { owner: 'Empire', units: [{ type: squad, unitName: null }, { type }] },
    { owner: 'Rebel', units: [{ type, unitName: null }] }
  ]
};
numberShips(g, 'Empire');
const names = g.fleets.flatMap(f => f.units.map(u => u.unitName));
assert.deepEqual(names, ['Star_Destroyer #1', 'Devastator', 'Star_Destroyer #2', null, undefined, null]);
const [first] = g.fleets[0].units;
renameShip(g.players[0], first, '  Old Faithful\n ');
assert.equal(first.unitName, 'Old Faithful');
renameShip(g.players[0], first, '   ');
assert.equal(first.unitName, 'Star_Destroyer #3');
renameShip(g.players[0], first, 'x'.repeat(99));
assert.equal(first.unitName.length, 30);
console.log('ship choice ok: pick, strongest by default, result pairing, numbering and renaming');
