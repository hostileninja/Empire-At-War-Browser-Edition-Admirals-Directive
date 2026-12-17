// Ship builder: computer players adapt their ship designs to what they fight.
//
// A computer player keeps a ledger of its recent battles: who it fought (the enemy's ship types, and the fighters their
// carriers launch) and what it lost. When it loses more than it should, it works out which of its hulls die most and
// looks for a better loadout of that hull against the enemy it actually met, then builds that variant from then on.
//
// Nothing here knows a weapon by name. What a weapon is good for is *measured* from the same data the combat sim reads,
// so a mod's weapons are understood the moment they are loaded:
//   - what it can fire at       Fire_Category_Restrictions (the sim refuses those targets)
//   - how well it hits          Fire_Inaccuracy_Distance by target category, and whether the projectile scatters at all
//   - what it does to a target  the game's own Damage_To_Armor_Mod table: the weapon's damage type against the target's
//                               armor type (hull) and shield armor type (shields), Projectile_Does_Shield/Hitpoint_Damage
//   - how much                  projectile damage, pulses, recharge (the designer's own componentDps)
// A weapon's "role" (anti-fighter, anti-capital, shield-breaker) is read back from those numbers (weaponRole), never
// the other way round. The only constants are the sizes of the engine's own target classes (HIT_RADIUS).
//
// Slot swaps only (no placed mounts), and only weapons the faction's buildable hulls carry now, inside the designer's
// own tonnage budget. Not in network games: a design made mid-game would have to go through lockstep.
import { db, spawnList } from '../gamedata.js';
import { battleGid } from './battleunits.js';
import * as sd from './shipdesign.js';
import { CAT, aimsOff } from './projflight.js';
import { isHumanFaction } from './galaxy.js';
import { designHull } from './shiphooks.js';

const up = s =>
  String(s ?? '')
    .trim()
    .toUpperCase();

// ---- tuning ----
export const MIN_BATTLES = 2; // battles in the ledger before the player judges how it is doing
export const WINDOW = 8; // battles it remembers
export const UNDERPERFORM = 0.1; // its lost share of strength above the enemy's lost share, to count as losing
export const COOLDOWN_DAYS = 6; // between changes to one hull
export const MIN_GAIN = 1.08; // a new design must beat the one in use by this factor against the current threat
export const MAX_COST = 1.25; // of the stock price
export const KEEP_PER_HULL = 3; // designs kept per hull; older unused ones are deleted
const DECAY = 0.8; // older battles count less
const MAX_THREATS = 40;
const LOG_KEEP = 20;

// The engine's target size classes, in the order the sim looks them up (sim.js sizeClass).
const SIZE_CLASSES = ['FIGHTER', 'BOMBER', 'TRANSPORT', 'CORVETTE', 'FRIGATE', 'CAPITAL', 'SUPER', 'STRUCTURE'];
// A class's hit radius in world units, about what the sim derives from a model of that class (0.55 of its radius).
// A weapon that scatters by `spread` at its maximum range, at 70% of that range, hits a sphere of radius r with
// probability about π/4 (r / (0.7 spread))², capped at 1.
const HIT_RADIUS = { FIGHTER: 10, BOMBER: 14, TRANSPORT: 30, CORVETTE: 35, FRIGATE: 80, CAPITAL: 200, SUPER: 500, STRUCTURE: 300 };
const ENGAGE_AT = 0.7;

export function sizeOf(type) {
  const cats = type.categories();
  for (const c of SIZE_CLASSES) if (cats.has(c)) return c;
  const klass = up(type.str('Ship_Class'));
  return SIZE_CLASSES.includes(klass) ? klass : 'FRIGATE';
}

// ---- weapons ----
const profiles = new WeakMap();
export function weaponProfile(h) {
  let p = profiles.get(h);
  if (p) return p;
  const proj = db.type(h.str('Fire_Projectile_Type'));
  p = {
    id: h.name,
    dps: sd.componentDps(h),
    range: h.num('Fire_Range_Distance', 0),
    damageType: h.str('Damage_Type') || (proj ? proj.str('Damage_Type') : '') || 'Damage_Default',
    shields: proj ? proj.bool('Projectile_Does_Shield_Damage', true) : true,
    hull: proj ? proj.bool('Projectile_Does_Hitpoint_Damage', true) : true,
    restrict: new Set(h.list('Fire_Category_Restrictions').map(up)),
    spread: h.tuples('Fire_Inaccuracy_Distance').map(([c, v]) => [up(c), parseFloat(v) || 0]),
    // not categoryOf(): it caches on the type, in the slot a unit type keeps its category set in
    scatters: proj ? aimsOff(CAT[up(proj.str('Projectile_Category'))] ?? 0) : true
  };
  profiles.set(h, p);
  return p;
}

// What a target is, as far as a weapon is concerned.
const targets = new WeakMap();
export function targetOf(type) {
  let t = targets.get(type);
  if (t) return t;
  const hps = type
    .list('HardPoints')
    .map(n => db.hardpoint(n))
    .filter(h => h && h.bool('Is_Destroyable', true) && h.bool('Is_Targetable', true) && up(h.str('Type')) !== 'HARD_POINT_DUMMY_ART');
  const hpHealth = hps.reduce((s, h) => s + h.num('Health', 0), 0),
    tactical = type.num('Tactical_Health', 0);
  // as the sim: a hull that has destroyable hardpoints lives and dies by them
  const health =
    hpHealth > 0 && type.bool('Should_Be_Destroyed_When_All_Hardpoints_Destroyed', true) ? hpHealth : tactical || hpHealth || 100;
  t = {
    type,
    name: type.name,
    cls: sizeOf(type),
    cats: type.categories(),
    armor: type.str('Armor_Type', 'Armor_Default'),
    shieldArmor: type.str('Shield_Armor_Type', 'Shield_Default'),
    shield: type.num('Shield_Points', 0),
    health
  };
  targets.set(type, t);
  return t;
}

// Whether the weapon may fire at this target at all (the sim's own check).
export function canFire(w, target) {
  if (!w.restrict.size) return true;
  if (w.restrict.has(target.cls)) return false;
  for (const c of target.cats) if (w.restrict.has(c)) return false;
  return true;
}

// The share of shots that land: the weapon's scatter for this target's category (the first category of the weapon's
// list that the target has, as the sim picks it) against the target's size.
export function hitChance(w, target) {
  if (!w.scatters) return 1;
  let spread = 0;
  for (const [c, v] of w.spread)
    if (target.cats.has(c)) {
      spread = v;
      break;
    }
  if (!(spread > 0)) return 1;
  const r = HIT_RADIUS[target.cls] ?? HIT_RADIUS.FRIGATE;
  return Math.min(1, (Math.PI / 4) * (r / (ENGAGE_AT * spread)) ** 2);
}

// Damage per second this weapon lands on the target's hull and on its shields (0 when it cannot).
export function effectiveness(w, target) {
  if (!canFire(w, target)) return { hull: 0, shield: 0 };
  const k = w.dps * hitChance(w, target);
  return {
    hull: w.hull ? k * db.damageMod(w.damageType, target.armor) : 0,
    shield: w.shields ? k * db.damageMod(w.damageType, target.shieldArmor) : 0,
    // a weapon that does no shield damage goes through the shield to the hull
    pierce: !w.shields && w.hull
  };
}

// Seconds for a set of weapons to destroy one target: shields first (only shield-damaging weapons wear them down;
// those that do no shield damage go through to the hull meanwhile), then the hull.
export function timeToKill(weapons, target) {
  let shieldRate = 0,
    pierce = 0,
    hullRate = 0;
  for (const w of weapons) {
    const e = effectiveness(w, target);
    if (e.pierce) pierce += e.hull;
    else {
      if (w.shields) shieldRate += e.shield;
      if (w.hull) hullRate += e.hull;
    }
  }
  const through = pierce + hullRate;
  if (!(target.shield > 0)) return through > 0 ? target.health / through : Infinity;
  const down = shieldRate > 0 ? target.shield / shieldRate : Infinity;
  if (down === Infinity) return pierce > 0 ? target.health / pierce : Infinity;
  const left = Math.max(0, target.health - pierce * down);
  if (!(left > 0)) return target.health / pierce;
  return through > 0 ? down + left / through : Infinity;
}

// ---- what a weapon is for, read back from the numbers ----
const GROUPS = { FIGHTER: 'small', BOMBER: 'small', TRANSPORT: 'mid', CORVETTE: 'mid', FRIGATE: 'mid', CAPITAL: 'large', SUPER: 'large' };
export const ROLE_MARGIN = 0.12; // share above the average weapon's, to have a role
const ROLE_NAMES = { small: 'anti-fighter', mid: 'anti-frigate', large: 'anti-capital' };
let universe = null,
  universeFor = -1;
// Every ship class of the loaded game or mod, with the units that belong to each.
function shipsByClass() {
  if (universe && universeFor === (db.typesVersion || 0)) return universe;
  universe = new Map();
  universeFor = db.typesVersion || 0;
  for (const t of db.types.values()) {
    if (!t.str('Space_Model_Name') || t.str('Ship_Design_Id') || !(t.num('AI_Combat_Power', 0) > 0)) continue;
    const target = targetOf(t);
    if (!(target.cls in GROUPS)) continue;
    (universe.get(target.cls) || universe.set(target.cls, []).get(target.cls)).push(target);
  }
  return universe;
}

// How a weapon's damage splits over small craft, mid-size ships and capitals (shares, summing to 1), over every ship
// of the loaded game or mod; with shield-only damage left out (it does none to a hull).
function shares(w) {
  const out = { small: 0, mid: 0, large: 0 };
  for (const [cls, list] of shipsByClass()) {
    if (!list.length) continue;
    let sum = 0;
    for (const t of list) sum += effectiveness(w, t).hull;
    out[GROUPS[cls]] += sum / list.length;
  }
  const total = out.small + out.mid + out.large;
  if (total > 0) for (const k of Object.keys(out)) out[k] /= total;
  return out;
}
// What an average swappable weapon of the loaded data does, to compare a weapon with.
let baseline = null,
  baselineFor = -1;
function baselineShares() {
  if (baseline && baselineFor === (db.typesVersion || 0)) return baseline;
  baselineFor = db.typesVersion || 0;
  const seen = new Set(),
    sum = { small: 0, mid: 0, large: 0 };
  let n = 0;
  for (const t of db.types.values()) {
    if (!sd.isDesignable(t)) continue;
    for (const name of t.list('HardPoints')) {
      const h = db.hardpoint(name);
      if (!h || !sd.SWAPPABLE.has(up(h.str('Type')))) continue;
      const key = sd.signature(h);
      if (seen.has(key)) continue;
      seen.add(key);
      const s = shares(weaponProfile(h));
      if (!(s.small + s.mid + s.large > 0)) continue;
      for (const k of Object.keys(sum)) sum[k] += s[k];
      n++;
    }
  }
  baseline = n ? { small: sum.small / n, mid: sum.mid / n, large: sum.large / n } : { small: 1 / 3, mid: 1 / 3, large: 1 / 3 };
  return baseline;
}

// What a weapon is for, read back from the numbers: { role, small, mid, large, shieldBreaker, blocked }. small, mid and
// large are its damage shares; the role is the group where it beats the average weapon of the loaded data by a clear
// margin (a weapon that does no hull damage but wears down shields is a shield-breaker whatever its aim).
export function weaponRole(h) {
  const w = weaponProfile(h),
    s = shares(w),
    base = baselineShares(),
    out = { ...s, role: 'general', shieldBreaker: !w.hull && w.shields, blocked: [...w.restrict] };
  if (out.shieldBreaker) return Object.assign(out, { role: 'shield-breaker' });
  const [best] = ['small', 'mid', 'large'].sort((x, y) => s[y] - base[y] - (s[x] - base[x]));
  if (s[best] - base[best] >= ROLE_MARGIN) out.role = ROLE_NAMES[best];
  return out;
}

// ---- threats: the enemy ship types a player met, with how much of their strength each had ----
const powerOf = t => Math.max(0, t.num('AI_Combat_Power', 0));
// A type as the targets it puts in a battle: itself, its squadron's fighters, the fighters its hangar launches.
function expand(type, tech, depth = 0) {
  const out = [];
  const members = type
    .list('Squadron_Units')
    .map(n => db.type(n))
    .filter(Boolean);
  if (members.length) {
    for (const m of members) out.push({ type: m, power: powerOf(m) || powerOf(type) / members.length });
  } else if (type.str('Space_Model_Name')) out.push({ type, power: powerOf(type) });
  if (depth < 2)
    for (const s of spawnList(type, tech))
      for (const e of expand(s.type, tech, depth + 1)) out.push({ type: e.type, power: e.power * Math.max(1, s.start) });
  return out;
}

// ---- the ledger ----
export const stateOf = player => (player.aiDesign ||= { ledger: [], changed: {}, log: [] });
const cycleOf = g => g.fiscal?.cycle ?? 0;

// One battle, from every computer player's side. sides: [{ owner, units: [{ type, dead }] }].
export function noteBattle(g, planet, sides, winnerOwner = null) {
  if (g.aiDesignOff || sides.length < 2) return;
  const tech = owner => g.players.find(p => up(p.faction) === up(owner))?.tech ?? 5;
  for (const me of sides) {
    if (isHumanFaction(g, me.owner)) continue;
    const player = g.players.find(p => up(p.faction) === up(me.owner));
    if (!player) continue;
    const foes = sides.filter(s => s !== me);
    const rec = {
      cycle: cycleOf(g),
      planet,
      won: winnerOwner ? up(winnerOwner) === up(me.owner) : null,
      mine: {},
      mineTotal: 0,
      mineLost: 0,
      theirTotal: 0,
      theirLost: 0,
      threats: {}
    };
    for (const u of me.units) {
      if (!u.type) continue;
      const hull = designHull(u.type),
        power = powerOf(u.type),
        row = (rec.mine[hull.name] ||= { n: 0, dead: 0 });
      row.n++;
      rec.mineTotal += power;
      if (u.dead) {
        row.dead++;
        rec.mineLost += power;
      }
    }
    for (const foe of foes)
      for (const u of foe.units) {
        if (!u.type) continue;
        const power = powerOf(u.type);
        rec.theirTotal += power;
        if (u.dead) rec.theirLost += power;
        for (const e of expand(u.type, tech(foe.owner))) rec.threats[e.type.name] = (rec.threats[e.type.name] || 0) + e.power;
      }
    if (!(rec.mineTotal > 0)) continue;
    const st = stateOf(player);
    st.ledger.push(rec);
    while (st.ledger.length > WINDOW) st.ledger.shift();
  }
}

// A tactical battle's result as the galaxy gets it (galactic.js), taken before the dead are dropped.
export function noteTacticalBattle(game, r, shipOwner, gids = null) {
  const g = game.galaxy;
  if (g.aiDesignOff || game.net || !r?.sides || !r.winner || r.mode === 'land') return;
  const alive = new Set(r.alive || []),
    bySide = new Map(r.sides.map(o => [up(o), { owner: o, units: [] }]));
  g.fleets.forEach((f, fi) => {
    if (f.planet !== r.planet || f.leg || !game.inBattle(f, r)) return;
    f.units.forEach((u, ui) => {
      const gid = battleGid(gids, u, fi + ':' + ui);
      if (gid === undefined || !game.shipInBattle(u, f, r)) return;
      const side = bySide.get(up(shipOwner(u, f)));
      if (side) side.units.push({ type: u.carries || u.type, dead: !alive.has(gid) });
    });
  });
  const sides = [...bySide.values()].filter(s => s.units.length);
  noteBattle(g, r.planet, sides, r.winner === 'attacker' ? r.sides[0] : r.sides[1]);
}

// An auto-resolved battle: the rosters the resolver used and who it left alive.
export function noteAutoBattle(g, planet, owners, rosters, result) {
  if (g.aiDesignOff || !result?.sides) return;
  const sides = rosters.map((roster, i) => ({
    owner: owners[i],
    units: roster.filter(u => u.type && !u.groundBase && !u.station).map(u => ({ type: u.type, dead: !result.sides[i].alive.has(u) }))
  }));
  noteBattle(
    g,
    planet,
    sides.filter(s => s.units.length),
    owners[result.winner === 0 ? 0 : 1]
  );
}

// How the player is doing: its lost share of strength above the enemy's, over the ledger (battles of more strength
// count more). Positive: losing more than it takes.
export function underperformance(st) {
  let diff = 0,
    weight = 0;
  for (const b of st.ledger) {
    const w = b.mineTotal + b.theirTotal;
    if (!(w > 0) || !(b.mineTotal > 0) || !(b.theirTotal > 0)) continue;
    diff += w * (b.mineLost / b.mineTotal - b.theirLost / b.theirTotal);
    weight += w;
  }
  return { value: weight ? diff / weight : 0, battles: st.ledger.length };
}

// The enemy as the player met it: target -> weight (summing to 1), newer battles counting more.
export function threatsOf(st) {
  const sum = new Map();
  let age = 0;
  for (let i = st.ledger.length - 1; i >= 0; i--, age++) {
    const k = DECAY ** age,
      b = st.ledger[i],
      total = Object.values(b.threats).reduce((a, x) => a + x, 0);
    if (!(total > 0)) continue;
    for (const [name, power] of Object.entries(b.threats)) sum.set(name, (sum.get(name) || 0) + (k * power) / total);
  }
  const list = [...sum.entries()]
    .map(([name, w]) => ({ target: db.type(name) && targetOf(db.type(name)), w }))
    .filter(x => x.target && x.w > 0)
    .sort((a, b) => b.w - a.w)
    .slice(0, MAX_THREATS);
  const total = list.reduce((a, x) => a + x.w, 0);
  for (const x of list) x.w /= total || 1;
  return list;
}

// What share of the threat each size group is, for the log.
export function threatShares(threats) {
  const out = { small: 0, mid: 0, large: 0 };
  for (const { target, w } of threats) out[GROUPS[target.cls] || 'mid'] += w;
  return out;
}

// ---- scoring and the search ----
const weaponsOf = (stats, design) =>
  stats.slots
    .filter(s => !s.locked)
    .map(s => {
      const pick = design.slots?.[s.index];
      const id = pick === undefined ? s.stock : pick;
      const h = id && db.hardpoint(id);
      return h ? weaponProfile(h) : null;
    })
    .filter(Boolean);

// How well a design's guns do against the threat: for each enemy type, the speed it would destroy one (against the
// time stock firepower with perfect aim would need), square-rooted so no single enemy decides the design, weighted by
// how much of the enemy that type was.
export function score(stats, design, threats) {
  const guns = weaponsOf(stats, design);
  const stock = stats.slots.filter(s => !s.locked).reduce((a, s) => a + weaponProfile(db.hardpoint(s.stock)).dps, 0) || 1;
  let total = 0;
  for (const { target, w } of threats) {
    const reference = (target.shield + target.health) / stock,
      ttk = timeToKill(guns, target);
    total += w * Math.sqrt(ttk === Infinity ? 0 : Math.min(4, reference / ttk));
  }
  return total;
}

const designOf = (player, hull, slots) => ({ owner: player.faction, hull: hull.name, name: '', slots, mounts: [] });

// Hill-climb from the stock loadout: each step takes the single slot swap that raises the score most, until none helps.
// At most half of the open slots change, so a hull keeps what it was good at.
export function optimise(player, hull, threats, catalog = sd.componentCatalog(player.faction, player)) {
  const open = sd.hullSlots(hull).filter(s => !s.locked);
  const stockCost = hull.num('Build_Cost_Credits', 0);
  const room = Math.max(1, Math.ceil(open.length / 2));
  const evaluate = slots => {
    const d = designOf(player, hull, slots),
      s = sd.designStats(d);
    return s.valid && s.cost <= stockCost * MAX_COST ? { d, s, v: score(s, d, threats) } : null;
  };
  // only weapons that hurt something in the threat are worth trying
  const useful = catalog.filter(c => {
    const w = weaponProfile(db.hardpoint(c.id));
    return threats.some(({ target }) => {
      const e = effectiveness(w, target);
      return e.hull > 0 || e.shield > 0;
    });
  });
  let slots = {},
    best = evaluate(slots);
  if (!best) return null;
  const base = best.v;
  for (let pass = 0; pass < open.length * 2; pass++) {
    let move = null;
    for (const slot of open) {
      const current = slots[slot.index] ?? slot.stock;
      for (const c of useful) {
        if (up(c.id) === up(current) || !sd.fits(c, slot)) continue;
        const next = { ...slots };
        if (up(c.id) === up(slot.stock)) delete next[slot.index];
        else next[slot.index] = c.id;
        if (Object.keys(next).length > room) continue;
        const e = evaluate(next);
        if (e && e.v > (move ? move.e.v : best.v) * 1.005) move = { next, e };
      }
    }
    if (!move) break;
    slots = move.next;
    best = move.e;
  }
  return { slots, design: best.d, stats: best.s, value: best.v, gain: base > 0 ? best.v / base : best.v > 0 ? Infinity : 1 };
}

// ---- keeping the designs ----
const labelOf = hull => db.t(hull.str('Text_ID')) || hull.name;
const swaps = (hull, slots) =>
  sd
    .hullSlots(hull)
    .filter(s => !s.locked && slots[s.index] !== undefined && up(slots[s.index]) !== up(s.stock))
    .map(s => ({ index: s.index, from: db.hardpoint(s.stock), to: db.hardpoint(slots[s.index]) }));

// A weapon as the log shows it: its name, what it does and how far.
const describe = h =>
  `${sd.componentLabel(h)} [${Math.round(sd.componentDps(h))} dps, range ${Math.round(h.num('Fire_Range_Distance', 0))}]`;
const same = (a, b) => JSON.stringify(a || {}) === JSON.stringify(b || {});
const current = (player, hullName) => {
  const st = stateOf(player),
    id = st.current?.[hullName];
  return id ? (player.designs || []).find(d => d.id === id && !d.retired) || null : null;
};

// The design a computer player builds in place of a stock hull, when it has made one that is buildable.
export function aiDesignFor(g, owner, type) {
  if (g.aiDesignOff || !type || type.str('Ship_Design_Id')) return null;
  const player = g.players.find(p => up(p.faction) === up(owner));
  if (!player?.aiDesign || isHumanFaction(g, owner)) return null;
  const design = current(player, type.name);
  return design ? db.type(sd.designTypeName(design)) || null : null;
}

function retire(g, player, hullName, except) {
  const list = (player.designs ||= []);
  for (const d of list)
    if (d.hull === hullName && d !== except && !d.retired) {
      d.retired = true;
      sd.registerDesign(d);
    }
  // keep a few; delete the oldest nobody uses
  const mine = list.filter(d => d.hull === hullName);
  for (const d of mine) {
    if (mine.length <= KEEP_PER_HULL) break;
    if (d === except || !d.retired || sd.designInUse(g, d)) continue;
    sd.unregisterDesign(d);
    list.splice(list.indexOf(d), 1);
    mine.splice(mine.indexOf(d), 1);
  }
}

const say = (st, cycle, text) => {
  st.log.push(`day ${cycle}: ${text}`);
  while (st.log.length > LOG_KEEP) st.log.shift();
};

// One player looks at how its battles went and, if it is losing, changes the designs of the hulls that die most.
export function adapt(g, player, game = null) {
  const st = stateOf(player),
    cycle = cycleOf(g),
    perf = underperformance(st);
  if (perf.battles < MIN_BATTLES || perf.value < UNDERPERFORM) return [];
  const threats = threatsOf(st);
  if (!threats.length) return [];
  const known = new Set(sd.designableHulls(player).map(t => t.name));
  const lost = new Map();
  for (const b of st.ledger)
    for (const [hull, row] of Object.entries(b.mine)) if (row.dead) lost.set(hull, (lost.get(hull) || 0) + row.dead);
  const hulls = [...lost.entries()]
    .filter(([name]) => known.has(name) && db.type(name) && sd.isDesignableHull(db.type(name)))
    .filter(([name]) => cycle - (st.changed[name] ?? -Infinity) >= COOLDOWN_DAYS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);
  const made = [];
  const catalog = sd.componentCatalog(player.faction, player);
  for (const [name, dead] of hulls) {
    const hull = db.type(name),
      found = optimise(player, hull, threats, catalog);
    if (!found || !Object.keys(found.slots).length) continue;
    const have = current(player, name);
    let haveScore = null;
    if (have) {
      const stats = sd.designStats(have);
      if (stats.valid) haveScore = score(stats, have, threats);
    } else haveScore = score(sd.designStats(designOf(player, hull, {})), designOf(player, hull, {}), threats);
    if (have && same(have.slots, found.slots)) continue;
    if (haveScore !== null && !(found.value >= haveScore * MIN_GAIN)) continue;
    const changes = swaps(hull, found.slots);
    // named for what the swaps add: a role the weapons they replace did not have
    const roles = [
      ...new Set(changes.map(c => weaponRole(c.to).role).filter(r => r !== 'general' && !changes.some(c => weaponRole(c.from).role === r)))
    ];
    const serial = (stateOf(player).serial = (stateOf(player).serial || 0) + 1);
    const design = {
      ...found.design,
      id: sd.newDesignId(player),
      name: `${labelOf(hull)} ${roles.length ? roles.map(r => r.replace(/^./, c => c.toUpperCase())).join('/') : 'Revised'} Mk ${serial}`
    };
    if (!sd.designStats(design).valid) continue;
    try {
      sd.registerDesign(design);
    } catch (e) {
      console.warn('computer player design skipped:', design.name, e.message);
      continue;
    }
    (player.designs ||= []).push(design);
    (st.current ||= {})[name] = design.id;
    st.changed[name] = cycle;
    retire(g, player, name, design);
    const shares = threatShares(threats),
      pct = x => Math.round(x * 100) + '%';
    say(
      st,
      cycle,
      `${design.name}: ${changes.map(c => `${describe(c.from)} -> ${describe(c.to)} (${weaponRole(c.to).role})`).join(', ')}; ` +
        `lost ${dead} of them; enemy small craft ${pct(shares.small)}, mid-size ${pct(shares.mid)}, capital ${pct(shares.large)}; ` +
        `${found.gain === Infinity ? 'now able to hurt it' : 'x' + found.gain.toFixed(2) + ' against it'}`
    );
    made.push(design);
  }
  return made;
}

// Every galactic day: each computer player's turn to adapt.
export function stepAIDesigns(g, game = null) {
  if (g.aiDesignOff || game?.net) return;
  const cycle = cycleOf(g);
  if (g.aiDesignCycle === undefined || g.aiDesignCycle > cycle) g.aiDesignCycle = cycle;
  if (g.aiDesignCycle === cycle) return;
  g.aiDesignCycle = cycle;
  for (const player of g.players) if (!isHumanFaction(g, player.faction)) adapt(g, player, game);
}
