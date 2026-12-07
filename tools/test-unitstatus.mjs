// Ship builder: hover lines follow a unit's current strength and damage; variant marks are painted where expected.
import assert from 'node:assert/strict';
const { unitStatus } = await import('../public/js/game/unitstatus.js');
const { paintMark, markColor, MARK_COLORS } = await import('../public/js/game/shipicons.js');

const type = (power, wing = []) => ({ num: () => power, list: () => wing });
const isd = type(1000),
  tie = type(50, ['TIE']);
const flag = { type: isd, unitName: 'Devastator' },
  wing = [{ type: tie }, { type: tie }];
const g = { fleets: [{ units: [flag, ...wing] }], planets: [] };

assert.deepEqual(unitStatus(g, flag), ['Name: Devastator', 'Combat strength: 1000/1000', 'Rank: Regular (0 of 100 XP)']);
flag.cond = { hull: 0.4, hp: [1, 0] };
assert.deepEqual(unitStatus(g, flag), ['Name: Devastator', 'Combat strength: 400/1000', 'Rank: Regular (0 of 100 XP)', 'Damaged: hull at 40%, 1 hardpoint destroyed']);
assert.deepEqual(unitStatus(g, wing[0]), ['Combat strength: 100/100 (2 units together)']);
wing[1].cond = { hull: 0.5 };
assert.deepEqual(unitStatus(g, wing[0]), ['Combat strength: 75/100 (2 units together)', '1 damaged, worst hull 50%']);

const pair = [
  { type: isd, unitName: 'Avenger', xp: 120 },
  { type: isd, unitName: 'Tyrant' }
];
assert.equal(unitStatus({ fleets: [{ units: pair }], planets: [] }, pair[0])[0], 'Ships: Avenger ★, Tyrant');

const data = new Uint8ClampedArray(52 * 52 * 4);
paintMark(data, 52, 52, 52, [1, 2, 3]);
const at = (x, y) => [...data.subarray((y * 52 + x) * 4, (y * 52 + x) * 4 + 4)];
assert.deepEqual(at(10, 10), [1, 2, 3, 255], 'colored middle');
assert.deepEqual(at(1, 10), [0, 0, 0, 255], 'dark rim');
assert.deepEqual(at(40, 40), [0, 0, 0, 0], 'the rest of the icon is left alone');
assert.notEqual(markColor('g1'), markColor('g2'));
assert.ok(MARK_COLORS[markColor('g13')]);
console.log('unit status ok: live strength and damage, variant mark');
