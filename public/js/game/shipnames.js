// Ship builder: telling your own ships apart. A ship the game's name lists give no name gets its hull's name and a
// number that stays with it ("Imperial Star Destroyer #2"), and any of your ships can be renamed in Fleet rosters.
// The name is the unit's own unitName, so it is saved with the campaign. Counters: player.shipNumbers.
import { db } from '../gamedata.js';
import { designHull } from './shiphooks.js';

export const MAX_NAME = 30;

export const isShip = u => !!u?.type && !u.carries && !u.type.list('Squadron_Units').length;

function numbered(player, type) {
  const hull = designHull(type),
    counts = (player.shipNumbers ||= {}),
    n = (counts[hull.name] = (counts[hull.name] || 0) + 1);
  return `${db.t(hull.str('Text_ID')) || hull.name} #${n}`;
}

// unitName is undefined until the game has looked for a listed name, and null when it has none: only those are numbered.
export function numberShips(g, faction) {
  const player = g.players?.find(p => p.faction === faction);
  if (!player) return;
  for (const f of g.fleets || []) {
    if (f.owner !== faction) continue;
    for (const u of f.units) if (u.unitName === null && isShip(u)) u.unitName = numbered(player, u.type);
  }
}

// An empty name goes back to a number.
export function renameShip(player, record, name) {
  const clean = String(name ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, MAX_NAME);
  record.unitName = clean || numbered(player, record.type);
}
