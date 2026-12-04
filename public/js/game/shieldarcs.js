// Directional shields: a ship's shield is four arcs — fore, aft, port, starboard — each with its own strength. A hit
// drains only the arc facing it; once that arc is down, hits from that side reach the hull even while the others
// hold. Works for every shielded ship of the game or a mod: no data changes needed.
//
// Strengths: fore = the ship's maximum shield (Shield_Points with its upgrades and ability bonuses); the other arcs
// are fore × a ratio (see arcRatios). The unit's `shield` / `maxShield` stay the TOTAL of the arcs, so everything else
// (HUD bars, AI, saves, ion storms, abilities, mod scripts) keeps working on the total; when something outside this
// module changes the total, the arcs follow it in proportion (syncArcs).
//
// Lockstep-safe: arcs are picked with the same cos/sin of the heading the simulation already uses, no atan2.

export const ARCS = ['fore', 'aft', 'port', 'starboard'];
export const FORE = 0,
  AFT = 1,
  PORT = 2,
  STARBOARD = 3;

// Turn the mechanic off here (or per game later) to get the original single shield back.
export const SHIELD_ARCS_ENABLED = true;

// The calculation for the other arcs, by hull class: [fore, aft, port, starboard] as a share of the maximum shield.
// Capital ships armor their bows and are weakest astern; small ships spread their shields more evenly.
export const ARC_RATIOS = {
  capital: [1, 0.5, 0.75, 0.75],
  frigate: [1, 0.6, 0.8, 0.8],
  corvette: [1, 0.75, 0.9, 0.9]
};
// A mod (or the ship builder later) can set its own split per ship with an XML tag, e.g.
//   <Shield_Arc_Ratios>1.0, 0.4, 0.7, 0.7</Shield_Arc_Ratios>   (fore, aft, port, starboard)
export function arcRatios(type) {
  const own = type.str('Shield_Arc_Ratios');
  if (own) {
    const v = own
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number);
    if (v.length === 4 && v.every(n => Number.isFinite(n) && n >= 0)) return v;
  }
  const c = type.categories();
  if (c.has('SUPER') || c.has('CAPITAL')) return ARC_RATIOS.capital;
  if (c.has('FRIGATE')) return ARC_RATIOS.frigate;
  return ARC_RATIOS.corvette;
}

// Which units get arcs: shielded ships. Fighters and bombers (squadron craft) keep one shield, as do stations and
// other structures, which don't turn to face a threat.
export function hasArcs(u) {
  if (!SHIELD_ARCS_ENABLED || !u || u.isSquad || u.isFighter || u.squad || u.isStation || !(u.maxShield > 0)) return false;
  const c = u.type.categories();
  return !c.has('FIGHTER') && !c.has('BOMBER') && !c.has('STRUCTURE') && !u.type.behaviors().has('DUMMY_STAR_BASE');
}

const sum = a => a[0] + a[1] + a[2] + a[3];

// Set or rescale the arcs from the ship's maximum shield (`base`: Shield_Points with bonuses). Called whenever the
// game recomputes the maximum (spawn, upgrades, abilities). Returns the new total maximum.
export function rescaleArcs(u, base) {
  const ratio = u.arcs?.ratio || arcRatios(u.type);
  const max = ratio.map(r => base * r);
  if (!u.arcs) {
    u.arcs = { ratio, max, cur: max.slice() };
  } else {
    syncArcs(u);
    const { cur } = u.arcs;
    for (let i = 0; i < 4; i++) {
      const was = u.arcs.max[i];
      if (max[i] > was) cur[i] += max[i] - was; // a raised maximum comes with its extra strength, as for one shield
      cur[i] = Math.min(cur[i], max[i]);
    }
    u.arcs.max = max;
  }
  u.maxShield = sum(u.arcs.max);
  u.shield = sum(u.arcs.cur);
  return u.maxShield;
}

// Something outside this module changed the total (ion pulse, ion storm, leech, a save, a script): spread it back
// over the arcs in proportion to what they held (or to their maximums if all were empty).
export function syncArcs(u) {
  const a = u.arcs;
  if (!a) return;
  const have = sum(a.cur),
    want = Math.max(0, Math.min(u.shield || 0, sum(a.max)));
  if (Math.abs(have - want) < 1e-6) return;
  const by = have > 1e-9 ? a.cur : a.max,
    total = sum(by);
  for (let i = 0; i < 4; i++) a.cur[i] = total > 0 ? Math.min(a.max[i], (want * by[i]) / total) : 0;
}

// The arc a hit at (x, y) strikes: the side of the ship that faces the point. Without a point, the attacker's
// position; without either, the bow.
export function arcAt(u, x, y) {
  const dx = x - u.x,
    dy = y - u.y;
  if (!(Math.abs(dx) + Math.abs(dy) > 1e-9)) return FORE;
  const c = Math.cos(u.heading),
    s = Math.sin(u.heading);
  const ahead = dx * c + dy * s, // along the bow
    left = -dx * s + dy * c; // toward port
  if (Math.abs(ahead) >= Math.abs(left)) return ahead >= 0 ? FORE : AFT;
  return left >= 0 ? PORT : STARBOARD;
}

// A hit of `d` shield damage: drained from the facing arc only. Returns how much the shield took; the rest goes on
// to the hull. Keeps the unit's total in step.
export function absorbArc(u, d, x, y, from) {
  syncArcs(u);
  const a = u.arcs;
  let px = x,
    py = y;
  if (px === undefined || py === undefined) {
    px = from && from.x !== undefined ? from.x : u.x + Math.cos(u.heading);
    py = from && from.y !== undefined ? from.y : u.y + Math.sin(u.heading);
  }
  const i = arcAt(u, px, py);
  const took = Math.min(d, a.cur[i]);
  a.cur[i] -= took;
  if (a.cur[i] < 1e-9) a.cur[i] = 0;
  a.lastHit = i;
  u.shield = sum(a.cur);
  return took;
}

// Recharge: the game worked out how much the (single) shield would gain this tick from the ship's refresh rate,
// generators and abilities. Each arc recharges at that rate × its own share, so every arc refills in the same time
// a single shield of its size would. Returns the new total.
export function regenArcs(u, gain) {
  syncArcs(u);
  const a = u.arcs;
  if (gain > 0) for (let i = 0; i < 4; i++) a.cur[i] = Math.min(a.max[i], a.cur[i] + gain * a.ratio[i]);
  else if (gain < 0) {
    const total = sum(a.cur);
    if (total > 0) for (let i = 0; i < 4; i++) a.cur[i] = Math.max(0, a.cur[i] + (gain * a.cur[i]) / total);
  }
  return sum(a.cur);
}

// The battle thread sends each step a small array alongside the unit records: [id, fore, aft, port, starboard] per
// ship with arcs (each a share of its maximum), so the page can draw them. Where it isn't sent (a multiplayer
// client's own stream), the page's arcs follow the shield total instead (syncArcs).
export function arcRows(w) {
  let n = 0;
  for (const u of w.units) if (u.arcs && !u.dead) n++;
  const out = new Float32Array(n * 5);
  let o = 0;
  for (const u of w.units) {
    if (!u.arcs || u.dead) continue;
    out[o] = u.id;
    for (let i = 0; i < 4; i++) out[o + 1 + i] = u.arcs.max[i] > 0 ? u.arcs.cur[i] / u.arcs.max[i] : 0;
    o += 5;
  }
  return out;
}
export function applyArcRows(byId, rows) {
  if (!rows || !byId) return;
  for (let o = 0; o + 4 < rows.length; o += 5) {
    const e = byId.get(rows[o]);
    if (!e?.arcs) continue;
    for (let i = 0; i < 4; i++) e.arcs.cur[i] = rows[o + 1 + i] * e.arcs.max[i];
  }
}

// For the HUD and tests: each arc's strength as a share of its maximum.
export const arcFractions = u => (u.arcs ? u.arcs.cur.map((c, i) => (u.arcs.max[i] > 0 ? c / u.arcs.max[i] : 0)) : null);
