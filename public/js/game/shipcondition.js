// Persistent ship damage in galactic conquest. Each ship in a galaxy fleet may carry `cond`: its hull and every
// hardpoint as a share of full health (a hardpoint at 0 is destroyed). Shields are left out: they recharge anyway.
// A ship at full strength has no `cond`, so undamaged fleets and saves look exactly as before.
//
//   battle start  applyCondition   — the spawned ship starts with that hull and those hardpoints
//   battle end    battleConditions — read back from the survivors (in the battle result as `condition`)
//   auto-resolve  conditionOf / spreadAutoDamage — damaged ships count for less; survivors take part of the losses
//   each day      stepRepairs      — repairs at your planets, faster at a station and its higher levels; the AI pulls
//                                    badly damaged fleets back to a station
//   on screen     conditionColor / conditionBadge — no color at full strength, then green, yellow, red
import { isHumanFaction } from './galaxy.js';
import { humanPath } from './fleets.js';
import { earnsXp, experienceFor, takeRank, rankName, rankOf, stars, SURVIVE_XP } from './shipxp.js';

// Repair per galactic day, as a share of full health: an owned planet without a station, a station at level 1,
// and each station level above that. Destroyed hardpoints are rebuilt only at a station.
export const REPAIR = { planet: 0.05, station: 0.1, perLevel: 0.05 };
// Auto-resolve: survivors take this share of their side's lost strength as hull damage.
export const AUTO_DAMAGE_SHARE = 0.5;
// The AI pulls a fleet back to a station when its average condition is below this.
export const FALL_BACK_BELOW = 0.5;
// Colors: none at full strength; green ≥ 75%; yellow ≥ 40%; red below.
export const COLOR_BANDS = [
  [0.999, null],
  [0.75, '#5fe067'],
  [0.4, '#f2c744'],
  [0, '#ff5a4d']
];

const round = v => Math.round(v * 1000) / 1000;
const clamp = v => Math.max(0, Math.min(1, v));

// A ship's overall condition (its hull share): 1 when undamaged.
export const conditionOf = rec => (rec && rec.cond && Number.isFinite(rec.cond.hull) ? rec.cond.hull : 1);
// What the battle needs to know about a ship's condition (nothing when undamaged).
export const conditionField = rec => ({
  ...(rec && rec.cond ? { cond: { hull: rec.cond.hull, ...(rec.cond.hp ? { hp: rec.cond.hp.slice() } : {}) } } : {}),
  ...(rec && rec.xp ? { xp: rec.xp } : {})
});

// ---- battles ----
const MUTE = new Proxy(function () {}, { get: () => MUTE, apply: () => undefined });

// Start a freshly spawned ship with its recorded condition. Destroyed hardpoints go through the game's own
// destroyHardpoint (turret model hidden, damage decal and smoke shown, weapons, engines, shield generators lost),
// with its explosion and sound muted since the damage is old.
export function applyCondition(w, e, cond) {
  if (!cond || !e || e.dead || e.isSquad || !e.hardpoints) return;
  if (Array.isArray(cond.hp) && cond.hp.length === e.hardpoints.length) {
    const fx = w.fx,
      audio = w.audio;
    w.fx = MUTE;
    w.audio = MUTE;
    try {
      e.hardpoints.forEach((h, i) => {
        if (!h.destroyable) return;
        const f = cond.hp[i];
        if (!(f > 0)) {
          if (h.alive) w.destroyHardpoint(e, h, null);
        } else h.health = h.maxHealth * clamp(f);
      });
    } finally {
      w.fx = fx;
      w.audio = audio;
    }
  }
  if (Number.isFinite(cond.hull) && e.maxHealth > 0) e.health = Math.max(1, e.maxHealth * clamp(cond.hull));
}

// A ship's condition at the end of a battle (null when it is unharmed).
export function readCondition(e) {
  if (!e || e.isSquad || e.fighters || !(e.maxHealth > 0) || !e.hardpoints) return null;
  const hull = clamp(e.health / e.maxHealth),
    hp = e.hardpoints.map(h => (!h.destroyable ? 1 : h.alive && h.health > 0 ? clamp(h.health / h.maxHealth) : 0));
  if (hull >= 0.999 && hp.every(x => x >= 0.999)) return null;
  return { hull: round(hull), hp: hp.map(round) };
}

// Every ship that was on the field, with its entity, by galaxy id.
function fieldedShips(book, w) {
  const out = new Map();
  for (const [gid, e] of book.entity || []) {
    if (!e || e.isSquad || e.fighters) continue;
    out.set(gid, e);
  }
  // Reinforcements called in from the reserve: paired with their galaxy ships the way battleResult pairs them (by
  // type, in order; the first of a type still in reserve stay there, the called ones match the rest).
  if (w && book.waiting?.length) {
    for (const team of new Set(book.waiting.map(u => u.team))) {
      const t = w.teams[team],
        left = new Map(),
        matched = new Set();
      for (const p of t?.players || []) for (const ty of p.reinforcements || []) left.set(ty.name, (left.get(ty.name) || 0) + 1);
      for (const u of book.waiting.filter(x => x.team === team)) {
        const n = u.type.name;
        if ((left.get(n) || 0) > 0) {
          left.set(n, left.get(n) - 1);
          continue; // never came: its record stays as it was
        }
        const e = book.called?.get(team)?.find(x => x.type === u.type && !matched.has(x));
        if (!e) continue;
        matched.add(e);
        if (!e.isSquad && !e.fighters && (!e.dead || e.retreated)) out.set(u.gid, e);
      }
    }
  }
  return out;
}

// For the battle result: each fielded ship's condition. A ship missing from it (not fielded) keeps its record as it
// was; null means unharmed.
export const battleConditions = (book, w = null) => Object.fromEntries([...fieldedShips(book, w)].map(([gid, e]) => [gid, readCondition(e)]));

// And the experience of each ship that came out alive.
export const battleExperience = (book, w = null) =>
  Object.fromEntries([...fieldedShips(book, w)].filter(([, e]) => !e.dead || e.retreated).map(([gid, e]) => [gid, experienceFor(e)]));

// Adds experience to a galaxy ship; a new rank is told to its owner.
function addExperience(record, points, owner, game) {
  if (!earnsXp(record) || !(points > 0)) return;
  const before = rankOf(record.xp);
  record.xp = (record.xp || 0) + points;
  if (rankOf(record.xp) > before && owner === (game?.localFaction ?? game?.me))
    game?.galacticLog?.message(`${record.unitName || 'A ship'} is now ${rankName(record.xp)} ${stars(record.xp)}`, {
      urgent: false,
      color: [255, 215, 56],
      kind: 'production'
    });
}

// What the battle's saved reserve list must keep of a ship. The battle thread starts from that list.
export const reserveFields = u => ({
  ...conditionField(u),
  ...(u.unitName ? { unitName: u.unitName } : {}),
  ...(u.eid !== undefined ? { eid: u.eid, arrival: u.arrival } : {})
});

// How strong a ship is now, and the order the reserve gives its ships up in: strongest first.
export const shipStrength = u => Math.round((u.type?.num?.('AI_Combat_Power', 0) || 0) * conditionOf(u));
export const byStrength = (a, b) => shipStrength(b) - shipStrength(a) || conditionOf(b) - conditionOf(a) || (b.xp || 0) - (a.xp || 0);

// A reinforcement arrives from the reserve: it is the ship the player picked (w.wantedShip), else the strongest of its
// type, and starts with that ship's condition. Returns the galaxy ship's id.
//
// The battle result pairs reserve ships with arrivals by type and order (the first of a type are taken to be still in
// reserve, the rest match the arrivals as they were called), so the list is put in that order here.
export function conditionReinforcement(book, w, e, team) {
  if (!book || !e || e.isSquad || e.fighters) return null;
  const left = (book.waiting || []).filter(u => u.team === team && u.type && u.type.name === e.type.name && u.eid === undefined);
  const u = left.find(x => x.gid === w.wantedShip) || left.sort(byStrength)[0];
  if (!u) return null;
  u.eid = e.id ?? null;
  u.arrival = 1 + Math.max(0, ...book.waiting.map(x => x.arrival || 0));
  book.waiting.sort((a, b) => (a.arrival || 0) - (b.arrival || 0));
  applyCondition(w, e, u.cond);
  takeRank(e, u);
  return u.gid;
}

// The galaxy takes the result: before it drops the dead, while battle ids ("fleet:unit") still match its fleets.
export function applyBattleConditions(g, r, game = null) {
  for (const [gid, points] of Object.entries(r?.experience || {})) {
    const [fi, ui] = String(gid).split(':').map(Number),
      f = g.fleets[fi];
    if (f?.units[ui]) addExperience(f.units[ui], points, f.units[ui].owner ?? f.owner, game);
  }
  const c = r && r.condition;
  if (!c) return;
  for (const [gid, cond] of Object.entries(c)) {
    const [fi, ui] = String(gid).split(':').map(Number);
    if (!Number.isInteger(fi) || !Number.isInteger(ui)) continue;
    const u = g.fleets[fi] && g.fleets[fi].units[ui];
    if (!u) continue;
    if (cond) u.cond = cond;
    else delete u.cond;
  }
}

// Auto-resolve: survivors on each side take part of that side's lost strength as hull damage (their hardpoints
// follow in the next battle, which keeps hull and hardpoints within the game's own margin of each other).
export function spreadAutoDamage(result) {
  // an auto-resolved battle gives experience for coming through it, not for kills
  for (const side of result.sides || [])
    for (const u of side.alive) if (u.record && !u.station && !u.transport && earnsXp(u.record)) u.record.xp = (u.record.xp || 0) + SURVIVE_XP;
  (result.sides || []).forEach((side, i) => {
    const before = result.initial?.[i]?.[0]?.power,
      after = result.remaining?.[i]?.[0]?.power;
    if (!(before > 0)) return;
    const hit = clamp(1 - Math.max(0, after) / before) * AUTO_DAMAGE_SHARE;
    if (!(hit > 0)) return;
    for (const u of side.alive) {
      const rec = u.record;
      if (!rec || u.station || u.transport || !rec.type || rec.carries || rec.type.list('Squadron_Units').length) continue;
      rec.cond = { ...(rec.cond || {}), hull: round(Math.max(0.05, conditionOf(rec) * (1 - hit))) };
    }
  });
}

// ---- repairs ----
// The repair rate of a fleet where it is: none travelling or away from its own planets.
export function repairRate(g, f) {
  if (!f || f.leg) return 0;
  const p = g.planets[f.planet];
  if (!p || p.owner !== f.owner) return 0;
  const level = p.station && (p.stationOwner || p.owner) === f.owner ? Math.max(1, p.spaceLevel || 1) : 0;
  return level ? REPAIR.station + REPAIR.perLevel * (level - 1) : REPAIR.planet;
}
const atStation = (g, f) => {
  const p = !f.leg && g.planets[f.planet];
  return !!p && !!p.station && (p.stationOwner || p.owner) === f.owner && p.owner === f.owner;
};

export function repairDay(g) {
  for (const f of g.fleets) {
    const rate = repairRate(g, f);
    if (!(rate > 0)) continue;
    const station = atStation(g, f);
    for (const u of f.units) {
      const c = u.cond;
      if (!c) continue;
      c.hull = round(Math.min(1, conditionOf(u) + rate));
      if (Array.isArray(c.hp)) c.hp = c.hp.map(x => round(x > 0 ? Math.min(1, x + rate) : station ? rate : 0));
      if (c.hull >= 0.999 && (!c.hp || c.hp.every(x => x >= 0.999))) delete u.cond;
    }
  }
}

// Called every galactic step: repairs once per galactic day (fiscal cycle) that has passed, then the AI rule.
export function stepRepairs(g, game = null) {
  const cycle = g.fiscal?.cycle ?? 0;
  if (g.repairCycle === undefined || g.repairCycle > cycle) {
    g.repairCycle = cycle;
    return;
  }
  let days = 0;
  while (g.repairCycle < cycle && days < 30) {
    repairDay(g);
    g.repairCycle++;
    days++;
  }
  g.repairCycle = cycle;
  if (days && game) fallBack(g, game);
}

// ---- AI ----
export const fleetCondition = f => {
  const ships = f.units.filter(u => u.type && !u.type.list('Squadron_Units').length && !u.carries);
  return ships.length ? ships.reduce((a, u) => a + conditionOf(u), 0) / ships.length : 1;
};
// A computer player's fleet below half strength, idle at a planet without its own station, heads for the nearest
// of its planets that has one. (Not in network games yet: orders there go through lockstep.)
export function fallBack(g, game) {
  if (game.net || typeof game.moveFleet !== 'function') return [];
  const sent = [];
  for (const f of g.fleets) {
    if (f.leg || isHumanFaction(g, f.owner) || atStation(g, f)) continue;
    if (!(fleetCondition(f) < FALL_BACK_BELOW)) continue;
    let best = null,
      bestLen = Infinity;
    for (const p of g.planets) {
      if (p.owner !== f.owner || !p.station || (p.stationOwner || p.owner) !== f.owner || p.index === f.planet) continue;
      const path = humanPath(g, f, p.index);
      if (path && path.length < bestLen) {
        best = p;
        bestLen = path.length;
      }
    }
    if (best && game.moveFleet(f, best.index)) sent.push([f, best.index]);
  }
  return sent;
}

// ---- on screen ----
export function conditionColor(value) {
  for (const [at, color] of COLOR_BANDS) if (value >= at) return color;
  return COLOR_BANDS[COLOR_BANDS.length - 1][1];
}
// What a ship's condition means, in words, for the hover text.
export function conditionText(recs) {
  const worst = recs.reduce((a, r) => Math.min(a, conditionOf(r)), 1);
  const destroyed = recs.reduce((a, r) => a + (r.cond?.hp ? r.cond.hp.filter(x => !(x > 0)).length : 0), 0);
  const parts = [`${recs.length > 1 ? 'Most damaged ship: hull' : 'Hull'} ${Math.round(worst * 100)}%`];
  if (destroyed) parts.push(`${destroyed} hardpoint${destroyed > 1 ? 's' : ''} destroyed (rebuilt only at a space station)`);
  parts.push('Repairs each day at your planets, faster at a space station (more at higher levels); not in deep space or enemy territory');
  return parts.join(' · ');
}

// The planet overview's unit icons: a small health bar along the bottom of a damaged ship's icon, filled to its
// condition and colored green / yellow / red (the worst ship of a stacked slot). Undamaged ships show none. Hovering
// the bar says what it means.
function rankBadge(slot, recs) {
  const best = recs.reduce((a, r) => Math.max(a, r.xp || 0), 0);
  let el = slot.rankEl;
  if (!rankOf(best)) {
    if (el) el.hidden = true;
    return;
  }
  if (!el) {
    el = slot.rankEl = document.createElement('div');
    el.style.cssText = 'position:absolute;z-index:3;color:#ffd738;font:bold 11px sans-serif;text-shadow:0 0 2px #000,0 0 2px #000;pointer-events:none';
    slot.el.appendChild(el);
  }
  el.hidden = false;
  el.textContent = stars(best);
  const host = el.offsetParent || slot.el,
    img = slot.img.getBoundingClientRect(),
    box = host.getBoundingClientRect(),
    sx = host.offsetWidth ? box.width / host.offsetWidth : 1,
    sy = host.offsetHeight ? box.height / host.offsetHeight : 1;
  el.style.left = Math.max(0, (img.right - box.left) / sx - el.offsetWidth) + 'px';
  el.style.top = (img.top - box.top) / sy + 'px';
}

export function conditionBadge(slot, record, stack = null) {
  if (!slot || !slot.img || typeof document === 'undefined') return;
  const recs = record ? stack || [record] : [];
  rankBadge(slot, recs);
  const worst = recs.reduce((a, r) => Math.min(a, conditionOf(r)), 1);
  const color = conditionColor(worst);
  slot.img.style.outline = '';
  if (!color) {
    if (slot.conditionEl) slot.conditionEl.hidden = true;
    return;
  }
  let bar = slot.conditionEl;
  if (!bar) {
    bar = slot.conditionEl = document.createElement('div');
    Object.assign(bar.style, {
      position: 'absolute',
      height: '5px',
      background: 'rgba(0,0,0,0.75)',
      border: '1px solid rgba(0,0,0,0.9)',
      boxSizing: 'border-box',
      zIndex: 3,
      cursor: 'help'
    });
    bar.appendChild(document.createElement('div')).style.height = '100%';
    slot.el.appendChild(bar);
  }
  bar.hidden = false;
  // Right under the icon, in the slot's own coordinates (the icon may sit inside nested boxes).
  const host = bar.offsetParent || slot.el,
    a = slot.img.getBoundingClientRect(),
    h = host.getBoundingClientRect(),
    sx = host.offsetWidth ? h.width / host.offsetWidth : 1,
    sy = host.offsetHeight ? h.height / host.offsetHeight : 1;
  bar.style.left = (a.left - h.left) / sx + 1 + 'px';
  bar.style.width = Math.max(10, a.width / sx - 2) + 'px';
  bar.style.top = (a.bottom - h.top) / sy - 2 + 'px';
  bar.firstChild.style.width = Math.round(worst * 100) + '%';
  bar.firstChild.style.background = color;
  bar.title = conditionText(recs);
}

// Multiplayer galactic battles: the result goes to every player, so only well-formed conditions for ships that were
// in the battle get through (the same values on every peer).
export function cleanConditions(c, roster) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return undefined;
  const out = {};
  for (const id of Object.keys(c).sort()) {
    if (!roster.has(id)) continue;
    const v = c[id];
    if (v === null) out[id] = null;
    else if (v && Number.isFinite(v.hull)) {
      const hp = Array.isArray(v.hp) && v.hp.length <= 512 && v.hp.every(Number.isFinite) ? v.hp.map(x => round(clamp(x))) : null;
      out[id] = { hull: round(clamp(v.hull)), ...(hp ? { hp } : {}) };
    }
  }
  return out;
}
