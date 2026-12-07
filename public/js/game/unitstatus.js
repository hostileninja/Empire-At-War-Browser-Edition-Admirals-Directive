// Ship builder: the live lines under a unit's description when you hover over it at a planet: its combat strength and
// condition as they are now. The tooltip rebuilds whenever these lines change.
import { conditionOf } from './shipcondition.js';
import { earnsXp, rankOf, rankName, progress, RANKS } from './shipxp.js';

const typeOf = u => u.carries || u.type;
const percent = v => Math.round(v * 100);

// The units the hovered icon stands for: those of its type in the same fleet or garrison.
export function stackOf(g, record) {
  if (!record.pathfinder)
    for (const list of [...(g.fleets || []).map(f => f.units), ...(g.planets || []).map(p => p.garrison || [])])
      if (list.includes(record))
        return list.filter(u => !u.dead && !u.pathfinder && typeOf(u) === typeOf(record) && u.owner === record.owner);
  return [record];
}

// A damaged ship counts for less, as it does when a battle is auto-resolved.
export const combatStrength = u => Math.round(typeOf(u).num('AI_Combat_Power', 0) * conditionOf(u));

export function unitStatus(g, record) {
  const units = stackOf(g, record),
    lines = [];
  const now = units.reduce((a, u) => a + combatStrength(u), 0),
    full = units.reduce((a, u) => a + typeOf(u).num('AI_Combat_Power', 0), 0);
  if (full > 0)
    lines.push(
      `Combat strength: ${now}${now < full ? ` of ${full}` : ''}${units.length > 1 ? ` (${units.length} units together)` : ''}`
    );
  const ranked = units.filter(u => (g.fleets || []).some(f => f.units.includes(u)) && earnsXp(u));
  if (units.length === 1 && ranked.length) lines.push(`Rank: ${rankName(record.xp)} (${progress(record.xp)})`);
  else if (ranked.some(u => rankOf(u.xp)))
    lines.push(
      'Ranks: ' +
        RANKS.map((name, i) => [name, ranked.filter(u => rankOf(u.xp) === i).length])
          .slice(1)
          .filter(([, n]) => n)
          .reverse()
          .map(([name, n]) => `${n} ${name}`)
          .join(', ')
    );
  const destroyed = u => u.cond?.hp?.filter(x => !(x > 0)).length || 0;
  const damaged = units.filter(u => conditionOf(u) < 0.999 || destroyed(u));
  if (units.length === 1) {
    if (record.unitName) lines.unshift(`Name: ${record.unitName}`);
    const lost = destroyed(record);
    if (damaged.length)
      lines.push(`Hull ${percent(conditionOf(record))}%${lost ? `, ${lost} hardpoint${lost > 1 ? 's' : ''} destroyed` : ''}`);
  } else if (damaged.length)
    lines.push(`${damaged.length} damaged, worst hull ${percent(Math.min(...damaged.map(conditionOf)))}%`);
  return lines;
}
