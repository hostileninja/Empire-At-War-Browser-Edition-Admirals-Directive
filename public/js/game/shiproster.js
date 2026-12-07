// Ship builder: the fleet rosters tab's list of everything a player has in space.
// One row for each ship and squadron in their fleets, their space stations and their orbital structures. Transports
// carrying ground troops are ground forces and are left out; ships still being built are not there yet.
import { db } from '../gamedata.js';
import { designHull } from './shiphooks.js';
import { conditionOf } from './shipcondition.js';

const label = t => db.t(t.str('Text_ID')) || t.name;
const planetName = (g, i) => {
  const p = g.planets[i];
  return p ? db.t(p.type?.str('Text_ID')) || p.name : 'Unknown';
};

// Where a fleet is: at a planet, or on its way to one.
function whereIs(g, f) {
  if (!f.leg) return planetName(g, f.planet);
  const to = f.dest >= 0 ? f.dest : (f.path?.at(-1) ?? f.leg.b);
  return `In transit to ${planetName(g, to)}`;
}

// [{ ship, name, design, location, hull (share of full), lost (hardpoints destroyed) }], by location and then ship.
export function fleetRoster(g, faction) {
  const rows = [];
  const add = (record, location) => {
    const type = record.type,
      hull = designHull(type);
    rows.push({
      ship: label(hull),
      name: record.unitName || '',
      design: hull === type ? '' : label(type),
      location,
      record,
      xp: record.xp || 0,
      hull: conditionOf(record),
      lost: record.cond?.hp?.filter(x => !(x > 0)).length || 0
    });
  };
  for (const f of g.fleets || []) {
    if (f.owner !== faction) continue;
    for (const u of f.units) if (u.type && !u.dead && !u.carries) add(u, whereIs(g, f));
  }
  (g.planets || []).forEach((p, i) => {
    if (p.station && (p.stationOwner || p.owner) === faction) add({ type: p.station }, planetName(g, i));
    for (const s of p.orbitalStructures || []) if (s.type && !s.dead && s.owner === faction) add(s, planetName(g, i));
  });
  return rows.sort((a, b) => a.location.localeCompare(b.location) || a.ship.localeCompare(b.ship) || a.name.localeCompare(b.name));
}
