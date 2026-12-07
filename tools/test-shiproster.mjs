// Ship builder: the fleet roster lists a player's space units with their design, place and condition.
import assert from 'node:assert/strict';
const { fleetRoster } = await import('../public/js/game/shiproster.js');

const type = (name, parent = null) => ({ name, parent, str: k => (k === 'Ship_Design_Id' && parent ? 'd1' : '') });
const isd = type('Star_Destroyer'),
  mine = type('Line Breaker', isd),
  tie = type('TIE_Squadron'),
  station = type('Station'),
  transport = type('Transport');
const g = {
  planets: [
    { name: 'Kuat', owner: 'Empire', station, orbitalStructures: [] },
    { name: 'Abregado', owner: 'Rebel', station: type('Rebel_Station'), orbitalStructures: [] }
  ],
  fleets: [
    {
      owner: 'Empire',
      planet: 0,
      units: [
        { type: mine, unitName: 'Devastator', cond: { hull: 0.5, hp: [1, 0, 0] } },
        { type: tie },
        { type: transport, carries: type('Stormtroopers') },
        { type: isd, dead: true }
      ]
    },
    { owner: 'Empire', planet: -1, leg: { a: 0, b: 1 }, dest: 1, units: [{ type: isd }] },
    { owner: 'Rebel', planet: 1, units: [{ type: isd }] }
  ]
};
const rows = fleetRoster(g, 'Empire');
assert.equal(rows.length, 4, 'two ships, a squadron and a station; no transports, wrecks or enemy ships');
const flag = rows.find(r => r.name === 'Devastator');
const { record: flagRecord, ...flagRow } = flag;
assert.equal(flagRecord, g.fleets[0].units[0]);
assert.deepEqual(flagRow, { ship: 'Star_Destroyer', name: 'Devastator', design: 'Line Breaker', location: 'Kuat', xp: 0, hull: 0.5, lost: 2 });
const { record, ...first } = rows[0];
assert.deepEqual(first, { ship: 'Star_Destroyer', name: '', design: '', location: 'In transit to Abregado', xp: 0, hull: 1, lost: 0 });
assert.ok(rows.some(r => r.ship === 'Station' && r.location === 'Kuat'));
assert.deepEqual(fleetRoster({ planets: [], fleets: [] }, 'Empire'), []);
console.log('fleet roster ok: ships, squadrons, stations, transit and damage');
