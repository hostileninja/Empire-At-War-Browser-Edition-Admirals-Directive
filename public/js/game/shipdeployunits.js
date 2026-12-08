import { db } from '../gamedata.js';
import { arrange, footprint, flagshipRecord, ridesFlagship, shipClass, spacePop, splitForCap } from './campaignbattle.js';
import { tacticalTransportType } from './invasion.js';
import { chosenField, nominalSize } from './shipdeploy.js';

// The ground the choice of who fights stands on, worked out the way placeCampaignBattle's side() does.
// `units`: the setup's records for one side ({ gid, type: name, company?, unitName?, … }), `faction`: that side's name.
// Returns { roster, auto, cap, pathfinder, rider }: every unit as the battle sees it, the battle's own split into
// field and waiting, the faction's population cap, whether a pathfinder is set (the game then starts that ship alone, so
// there is no choice to make) and `rider(u)`, true for a company carried aboard the flagship.
export function fleetChoice(units, faction) {
  const roster = (units || [])
    .map(u => ({ ...u, type: db.type(u.type) }))
    .filter(u => u.type)
    .map(u => {
      const company = u.company && db.type(u.company);
      if (company) return { ...u, companyType: company };
      const type = tacticalTransportType(u);
      return type === u.type ? u : { ...u, type, companyType: u.type };
    });
  const cap = db.faction(faction)?.num('Space_Tactical_Unit_Cap', 0) || 0;
  return {
    roster,
    auto: splitForCap(roster, cap, null),
    cap,
    pathfinder: roster.some(u => u.pathfinder),
    rider: u => !!u.companyType && ridesFlagship(u.companyType)
  };
}

// Who starts in the fight under a choice: `fight` is a Set of gids (null: the battle's own split), through the same
// `chosenField` the battle runs. Returns { placed, reserve }: `placed` stand on the field (not counting ships carried
// aboard the flagship) and `reserve` are the records that wait as reinforcements.
export function startingFleet(choice, fight = null) {
  const { field, waiting } = chosenField(choice.auto, choice.cap, fight ? { fight: [...fight] } : null, t => spacePop(t), choice.rider);
  const lead = flagshipRecord(field),
    aboard = lead ? field.filter(u => u.companyType && ridesFlagship(u.companyType)) : [];
  return { placed: field.filter(r => !aboard.includes(r)), reserve: waiting };
}

// The battle's own split, as { placed, waiting }: `waiting` is a count.
export function placedUnits(units, faction) {
  const { placed, reserve } = startingFleet(fleetChoice(units, faction));
  return { placed, waiting: reserve.length };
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
