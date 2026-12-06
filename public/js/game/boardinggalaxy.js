// Boarding in the galaxy: ships captured in a battle join their captors at that planet, damage and all.
import { db } from '../gamedata.js';
import { placeStartingForce } from './galaxy.js';

export function joinCaptured(g, planet, r) {
  for (const c of r.captured || []) {
    const type = db.type(c.type);
    if (!type || !g.players.some(p => p.faction === c.owner)) continue;
    const rec = placeStartingForce(planet, c.owner, type, g.fleets);
    if (rec && c.cond) rec.cond = c.cond;
  }
}
