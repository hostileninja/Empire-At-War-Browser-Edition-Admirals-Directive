// Ship builder research: unlocks what only the designer adds (system upgrades, extra placed weapons, added abilities,
// boarding craft, and each ion cannon, missile and torpedo launcher fitted where a hull did not have it). It never unlocks
// hulls or weapons: which exist for a player still follows the game's or mod's own research.
// State on the galaxy player: research = { done: [id], active: [{ id, left }], off } (saved with the campaign).
import { db } from '../gamedata.js';
import * as sd from './shipdesign.js';
import { adjustCredits } from './galacticeconomy.js';

export const SLOTS = 3; // projects at once
// placed weapons a ship may carry at each hardpoint tier (none before the first; hangar bays are not weapons)
export const MOUNT_TIERS = [2, 4, 8, sd.MAX_MOUNTS];

const chain = (branch, list) =>
  list.map(([id, name, text, cost, days], tier) => ({ id, branch, tier, name, text, cost, days, needs: tier ? list[tier - 1][0] : null }));
const system = (key, label, effect) =>
  chain(
    label,
    [
      [1, 'I', 1000, 3],
      [2, 'II', 2000, 5],
      [3, 'III', 3500, 8]
    ].map(([level, numeral, cost, days]) => [key + level, `${label} ${numeral}`, `Allows +${level} ${effect}`, cost, days])
  );

// Weapon groups come from each hardpoint's Type in the game's or mod's XML. Lasers and mass drivers (which mods use for
// light cannons and flak) are the basic guns and need nothing.
const GROUPS = { ion: 'Ion cannons', missile: 'Missile launchers', torpedo: 'Torpedo launchers' };
export const weaponGroup = h => {
  const type = String(h?.str('Type') || '').toUpperCase();
  if (type === 'HARD_POINT_WEAPON_ION_CANNON') return 'ion';
  if (type === 'HARD_POINT_WEAPON_MISSILE') return 'missile';
  return type === 'HARD_POINT_WEAPON_TORPEDO' ? 'torpedo' : null;
};
const WEAPON_PRICE = { S: [600, 2], M: [900, 3], L: [1300, 4], XL: [1800, 5] };
const PER_ROW = 4;

export const NODES = [
  ...system('shields', 'Shields', 'shields'),
  ...system('armor', 'Armor', 'armor'),
  ...system('engines', 'Engines', 'engines'),
  ...chain(
    'Weapon mounts',
    [
      ['I', 1000, 3],
      ['II', 1500, 4],
      ['III', 2500, 6],
      ['IV', 3500, 8]
    ].map(([numeral, cost, days], i) => [
      'mounts' + (i + 1),
      `Hardpoints ${numeral}`,
      `Allows ${MOUNT_TIERS[i]} placed weapons a ship`,
      cost,
      days
    ])
  ),
  ...chain('Modules', [
    ['abilities', 'Ability integration', 'Allows abilities the hull does not come with', 2500, 6],
    ['boarding', 'Boarding operations', 'Allows boarding craft in the hangar', 3000, 6]
  ])
];
export const nodeById = id => NODES.find(n => n.id === id);

// A faction's ion, missile and torpedo weapons as the game data has them, one for each name the designer shows.
const arsenals = new Map();
export function arsenalOf(faction) {
  if (!arsenals.has(faction)) {
    const found = new Map();
    for (const c of sd.componentCatalog(faction)) {
      const group = weaponGroup(db.hardpoint(c.id));
      if (!group) continue;
      const key = group + '|' + c.label,
        have = found.get(key);
      const price = WEAPON_PRICE[c.size] || WEAPON_PRICE.M;
      // variants under one name share a project: the id is the first of them by name, the size the smallest
      if (!have || c.id < have.hardpoint)
        found.set(key, { id: 'w:' + c.id, hardpoint: c.id, group, label: c.label, size: c.size, cost: price[0], days: price[1] });
    }
    const order = w => sd.SIZE_ORDER.indexOf(w.size);
    arsenals.set(faction, [...found.values()].sort((a, b) => order(a) - order(b) || a.label.localeCompare(b.label)));
  }
  return arsenals.get(faction);
}

// The tree a player sees, each node with its place (col, row). Weapons come in rows of PER_ROW beside a heading for
// their group; one whose ship the player cannot build yet is unavailable.
export function nodesFor(player) {
  const rows = [...new Set(NODES.map(n => n.branch))];
  const out = NODES.map(n => ({ ...n, col: n.tier, row: rows.indexOf(n.branch) }));
  const arsenal = arsenalOf(player.faction),
    buildable = new Set(sd.componentCatalog(player.faction, player).map(c => weaponGroup(db.hardpoint(c.id)) + '|' + c.label));
  let row = rows.length;
  for (const [group, title] of Object.entries(GROUPS)) {
    const list = arsenal.filter(w => w.group === group);
    if (!list.length) continue;
    const heading = { id: 'group:' + group, heading: true, name: title, col: 0, row };
    out.push(heading);
    list.forEach((w, i) =>
      out.push({
        ...w,
        weapon: true,
        name: w.label,
        text: `Fit the ${w.label} where a hull did not have it`,
        needs: null,
        available: buildable.has(group + '|' + w.label),
        col: 1 + (i % PER_ROW),
        row: row + Math.floor(i / PER_ROW),
        from: heading
      })
    );
    row += Math.ceil(list.length / PER_ROW);
  }
  return out;
}

export const researchRequired = player => !player.research?.off;
export const researched = (player, id) => !researchRequired(player) || !!player.research?.done.includes(id);
const stateOf = player => (player.research ||= { done: [], active: [] });

export function setResearchRequired(player, on) {
  stateOf(player).off = !on;
}

// 'done', 'active', 'ready' (can be started) or 'locked' (needs the one before it, or the ship that carries it).
export function nodeStatus(player, node) {
  const r = player.research;
  if (r?.done.includes(node.id)) return 'done';
  if (r?.active.some(a => a.id === node.id)) return 'active';
  if (node.weapon && !node.available) return 'locked';
  return !node.needs || r?.done.includes(node.needs) ? 'ready' : 'locked';
}

// Pays and starts a project; the reason it cannot, or null.
export function startResearch(g, player, id) {
  const node = nodesFor(player).find(n => n.id === id && !n.heading);
  const status = node && nodeStatus(player, node);
  if (status !== 'ready') {
    if (status !== 'locked') return 'Not available';
    return node.weapon ? 'You cannot build the ship that carries it yet' : `Research ${nodeById(node.needs).name} first`;
  }
  const r = stateOf(player);
  if (r.active.length >= SLOTS) return `${SLOTS} projects are already under way`;
  if (Math.trunc(player.credits || 0) < node.cost) return 'Not enough credits';
  adjustCredits(g, player.faction, -node.cost);
  r.active.push({ id, left: node.days });
  return null;
}

const projectOf = (player, id) => nodeById(id) || arsenalOf(player.faction).find(w => w.id === id);

// Stops a project and pays back the share not yet worked.
export function cancelResearch(g, player, id) {
  const r = player.research,
    i = r?.active.findIndex(a => a.id === id) ?? -1;
  if (i < 0) return;
  const node = projectOf(player, id),
    refund = node ? Math.round(node.cost * (r.active[i].left / node.days)) : 0;
  r.active.splice(i, 1);
  // not income: the faction's income multiplier must not grow a refund
  adjustCredits(g, player.faction, refund / (player.creditMultiplier ?? 1));
}

function researchDay(player) {
  const r = player.research,
    done = [];
  if (!r?.active.length) return done;
  for (const a of r.active) if (--a.left <= 0) done.push(a.id);
  r.active = r.active.filter(a => a.left > 0);
  r.done.push(...done);
  return done.map(id => projectOf(player, id)).filter(Boolean);
}

// One day of work for every income cycle that has passed. Finished projects go to the player's log.
export function stepResearch(g, game = null) {
  const cycle = g.fiscal?.cycle ?? 0;
  if (g.researchCycle === undefined || g.researchCycle > cycle) g.researchCycle = cycle;
  for (let days = 0; g.researchCycle < cycle && days < 30; days++, g.researchCycle++)
    for (const player of g.players)
      for (const node of researchDay(player))
        if (player.faction === (game?.localFaction ?? game?.me))
          game.galacticLog?.message(`Research complete: ${node.name || node.label}`, { urgent: false, color: [0, 193, 91], kind: 'production' });
  g.researchCycle = cycle;
}

// What a design uses that the player has not researched, as lines for the designer.
export function researchProblems(design, player) {
  if (!researchRequired(player)) return [];
  const out = [],
    need = (id, what) => researched(player, id) || out.push(`${what} needs research: ${nodeById(id).name}`);
  for (const key of Object.keys(sd.SYSTEMS)) {
    const level = Math.min(sd.SYSTEM_MAX, design.systems?.[key] ?? 0);
    if (level > 0) need(key + level, `${sd.SYSTEMS[key].label} +${level}`);
  }
  const mounts = (design.mounts || []).filter(m => !sd.isBay(db.hardpoint(m.component))).length;
  const tier = MOUNT_TIERS.findIndex(n => mounts <= n);
  if (mounts) need('mounts' + ((tier < 0 ? MOUNT_TIERS.length - 1 : tier) + 1), `${mounts} placed weapon${mounts > 1 ? 's' : ''}`);
  const hull = db.type(design.hull);
  // weapons: a hull's own weapon in its own slot is free; any other of these needs that weapon's research
  const slots = hull ? sd.hullSlots(hull) : [],
    fitted = new Set();
  const fit = (id, stock) => {
    const h = id && db.hardpoint(id),
      group = weaponGroup(h);
    if (!group) return;
    const own = db.hardpoint(stock);
    const label = sd.componentLabel(h);
    if (own && weaponGroup(own) === group && sd.componentLabel(own) === label) return;
    const w = arsenalOf(player.faction).find(x => x.group === group && x.label === label);
    if (w && !researched(player, w.id)) fitted.add(label);
  };
  for (const [i, id] of Object.entries(design.slots || {})) fit(id, slots[i]?.stock);
  for (const m of design.mounts || []) fit(m.component);
  for (const label of fitted) out.push(`${label} needs weapon research`);
  if (hull && design.abilities) {
    const own = sd.hullAbilities(hull);
    const added = sd.abilityStats(design, hull, 0).list.filter(e => !own.some(o => o.kind === e.kind && o.ua === e.ua));
    if (added.length) need('abilities', added[0].label);
  }
  if (design.boarding > 0) need('boarding', 'Boarding craft');
  return out;
}
