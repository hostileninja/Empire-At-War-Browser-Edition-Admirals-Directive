// Ship builder: the defending ships the deployment screen lists, worked out the way placeCampaignBattle's side() does.
// Kept apart from shipdeploy.js, which the battle thread loads, because this reads the campaign battle's own helpers.
import { db } from '../gamedata.js';
import { arrange, footprint, flagshipRecord, ridesFlagship, shipClass, splitForCap } from './campaignbattle.js';
import { tacticalTransportType } from './invasion.js';
import { nominalSize } from './shipdeploy.js';

// `units`: the setup's records for one side ({ gid, type: name, company?, unitName?, … }), `faction`: that side's name.
// Returns { placed, waiting }: `placed` stand on the field at the start, in battle order, and `waiting` (a count) are
// those over the faction's unit cap, which come as reinforcements. Ships carried aboard the flagship are in neither.
export function placedUnits(units, faction) {
  const roster = (units || [])
    .map(u => ({ ...u, type: db.type(u.type) }))
    .filter(u => u.type)
    .map(u => {
      const company = u.company && db.type(u.company);
      if (company) return { ...u, companyType: company };
      const type = tacticalTransportType(u);
      return type === u.type ? u : { ...u, type, companyType: u.type };
    });
  const { field, waiting } = splitForCap(roster, db.faction(faction)?.num('Space_Tactical_Unit_Cap', 0) || 0, null);
  const lead = flagshipRecord(field),
    aboard = lead ? field.filter(u => u.companyType && ridesFlagship(u.companyType)) : [];
  return { placed: field.filter(r => !aboard.includes(r)), waiting: waiting.length };
}

// What the screen needs to draw and lay out each ship. A model that is not loaded gives a nominal size by class.
export function deployItems(placed) {
  return placed.map(u => {
    const cls = shipClass(u.type),
      [length, beam] = footprint(u.type),
      nominal = nominalSize(cls);
    return {
      gid: u.gid,
      type: u.type,
      name: u.unitName || '',
      label: db.t(u.type.str('Text_ID')) || u.type.name,
      cls,
      length: length > 61 ? length : nominal[0],
      beam: beam > 61 ? beam : nominal[1],
      unit: u
    };
  });
}

// The standard arrangement as spots, from the same arrange() the battle uses, so "Standard" shows what a battle gives.
export function standardSpots(items) {
  const spots = {};
  for (const o of arrange(
    items.map(i => i.unit),
    { x: 0, y: 0 },
    0
  ))
    spots[o.u.gid] = { f: Math.round(o.x), l: Math.round(o.y), h: 0 };
  return spots;
}
