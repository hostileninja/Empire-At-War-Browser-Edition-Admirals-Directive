// Land designer, window side of squad abilities: the abilities a player's soldiers carry (so the ones the faction has now),
// described the way the land engine reads them. The rules and the types a design builds are in landdesign.js (data only);
// this file asks the engine (landabilities.js) for labels, descriptions, cooldowns and icons, so it stays out of the
// battle worker's module graph.
import { landAbilities } from './landabilities.js';
import { db } from '../gamedata.js';
import * as ld from './landdesign.js';

const up = s => String(s || '').toUpperCase();
// What an ability does, from its data and not its name or source: two soldiers' copies with the same numbers are one.
const SKIP = /^(sfx|gui_|alternate_icon|tooltip|description|text|icon)/i;
const nodeSig = n =>
  n
    ? `${n.tag}=${String(n.text || '').trim()}{${(n.children || [])
        .filter(c => !SKIP.test(c.tag))
        .map(nodeSig)
        .join(',')}}`
    : '';

// The abilities that can be given to a squad: every portable ability of the soldiers of the platoon being designed and of
// the platoons the player can train now. Abilities with the same effect are one entry, naming the platoons that field it.
export function abilityPool(base, player) {
  const out = new Map();
  for (const platoon of [base, ...ld.designablePlatoons(player)])
    for (const t of ld.soldiersOf(ld.rosterOf(platoon).roster))
      for (const def of landAbilities(t)) {
        if (!ld.portableAbility(def.node, def.spec)) continue;
        const sig = def.kind + '|' + nodeSig(def.node) + '|' + nodeSig(def.spec);
        let e = out.get(sig);
        if (!e)
          out.set(
            sig,
            (e = {
              key: `${up(t.name)}:${def.kind}`,
              kind: def.kind,
              label: def.label,
              description: def.description,
              recharge: def.recharge,
              duration: def.duration,
              toggle: def.toggle,
              aim: def.aim,
              icon: def.icon,
              from: new Set()
            })
          );
        e.from.add(ld.typeLabel(platoon));
      }
  return [...out.values()].map(e => ({ ...e, from: [...e.from] }));
}

// What a squad's own soldiers already carry, one entry per kind, for showing beside what the design adds.
export function carriedBy(unitNames) {
  const out = new Map();
  for (const n of unitNames) {
    const t = n && db.type(n);
    if (t)
      for (const def of landAbilities(t))
        if (!out.has(def.kind))
          out.set(def.kind, {
            kind: def.kind,
            label: def.label,
            description: def.description,
            recharge: def.recharge,
            duration: def.duration,
            toggle: def.toggle
          });
  }
  return [...out.values()];
}

// Words for an ability's timing, from its data.
export function timing(a) {
  const parts = [];
  if (a.toggle) parts.push('toggle');
  if (a.duration > 0 && a.duration < 1e6) parts.push(`${Math.round(a.duration)} s`);
  if (a.recharge > 0) parts.push(`recharge ${Math.round(a.recharge)} s`);
  return parts.join(' · ');
}
