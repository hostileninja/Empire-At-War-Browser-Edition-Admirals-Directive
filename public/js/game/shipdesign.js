import { markedIcon } from './shipicons.js';
// Ship builder: turns a player's design (a base hull plus a component in each slot) into ordinary game types.
// A design becomes a variant of its hull (`parent` = the hull type), and each filled slot becomes a variant of the
// chosen component's template hardpoint that keeps the slot's own model, bones and fire arc. Once registered, the
// production queue, battles and auto-resolve treat the design like any other unit.
// See docs/shipbuilder/DESIGN.md.
import { db, ObjType, registerRuntimeTypes, unregisterRuntimeTypes } from '../gamedata.js';
import { XNode } from '../xml.js';
import { isLand, landStats, buildLandTypes, landTypeNames, landTextId } from './landdesign.js';
// A design is a ship or station (hull), an infantry platoon (kind: 'land', landdesign.js) or an old ground company
// (kind: 'ground', base).
export const isGround = design => design?.kind === 'ground'; // ground designer is shelved (shelved/ground-designer)

const up = s =>
  String(s || '')
    .trim()
    .toUpperCase();

// Hardpoint types a player can swap. Engines, shield generators, fighter bays, tractor beams, gravity wells and
// special weapons stay as they are in v1 (abilities and scripts depend on them).
export const SWAPPABLE = new Set([
  'HARD_POINT_WEAPON_LASER',
  'HARD_POINT_WEAPON_ION_CANNON',
  'HARD_POINT_WEAPON_MISSILE',
  'HARD_POINT_WEAPON_TORPEDO',
  'HARD_POINT_WEAPON_MASS_DRIVER'
]);

// Fields that describe where a hardpoint sits on its hull. They belong to the slot, not to the component.
const SLOT_FIELDS = [
  'Model_To_Attach',
  'Attachment_Bone',
  'Collision_Mesh',
  'Damage_Decal',
  'Damage_Particles',
  'Fire_Bone_A',
  'Fire_Bone_B',
  'Turret_Bone_Name',
  'Barrel_Bone_Name',
  'Fire_Cone_Width',
  'Fire_Cone_Height'
];

// Capacity left over a stock loadout, so a design can upgrade a little without dropping anything.
export const HULL_HEADROOM = 0.1;
// Share of a stock ship's price that is the bare hull; the rest is spread over its swappable weapons by tonnage.
export const BARE_HULL_SHARE = 0.5;

export const SIZE_ORDER = ['S', 'M', 'L', 'XL'];
// A readable name for a weapon with no Tooltip_Text: HARD_POINT_WEAPON_MASS_DRIVER -> Mass Driver.
const typeLabel = type =>
  String(type || 'Weapon')
    .trim()
    .replace(/^HARD_POINT_(WEAPON_)?/i, '')
    .toLowerCase()
    .replace(/(^|_)([a-z])/g, (m, s, c) => (s ? ' ' : '') + c.toUpperCase());
// A weapon's display name: its tooltip text, or a readable form of its hardpoint type.
export const componentLabel = h => (h && db.t(h.str('Tooltip_Text'))) || typeLabel(h?.str('Type'));
export function hullSize(type) {
  if (type.behaviors().has('DUMMY_STAR_BASE') || isOrbitalStructure(type)) return 'XL'; // stations and platforms mount anything
  const c = type.categories();
  if (c.has('SUPER')) return 'XL';
  if (c.has('CAPITAL')) return 'L';
  if (c.has('FRIGATE')) return 'M';
  return 'S';
}

const avgRecharge = h => {
  const lo = h.num('Fire_Min_Recharge_Seconds', 1),
    hi = h.num('Fire_Max_Recharge_Seconds', lo);
  return Math.max(0.1, (lo + hi) / 2);
};

// Damage per second against an unshielded, unarmored target: projectile damage × pulses ÷ recharge.
export function componentDps(h) {
  const proj = db.type(h.str('Fire_Projectile_Type'));
  const dmg = proj ? proj.num('Projectile_Damage', 0) : 0;
  return (dmg * Math.max(1, h.num('Fire_Pulse_Count', 1))) / avgRecharge(h);
}

// Tonnage: firepower plus a share for the hardpoint's own health, with range as a modest multiplier.
export function componentTonnage(h) {
  const range = h.num('Fire_Range_Distance', 1000);
  const t = componentDps(h) * (0.75 + 0.25 * Math.min(2, range / 1000)) + h.num('Health', 0) / 50;
  return Math.max(1, Math.round(t));
}

// Components with identical behavior (the same gun mounted left and right) collapse into one catalog entry.
export const componentKey = h => signature(h);
export const signature = h =>
  [
    'Type',
    'Fire_Projectile_Type',
    'Fire_Pulse_Count',
    'Fire_Pulse_Delay_Seconds',
    'Fire_Min_Recharge_Seconds',
    'Fire_Max_Recharge_Seconds',
    'Fire_Range_Distance',
    'Health'
  ]
    .map(k => up(h.str(k)))
    .join('|');

// A hero ship: named (Is_Named_Hero) or generic (Is_Generic_Hero, the heroes Awakening of the Rebellion builds from its
// Heroes tab with Is_Named_Hero off). Hero rules (respawn, requirements that name the hero) find them by type name.
export const isHeroType = t => t.bool('Is_Named_Hero') || t.bool('Is_Generic_Hero') || t.bool('Build_Tab_Heroes');
export const isDesignableHull = t =>
  t.num('Build_Cost_Credits', 0) > 0 &&
  t.bool('Build_Tab_Space_Units') &&
  !!t.str('Space_Model_Name') &&
  !t.list('Squadron_Units').length &&
  !isHeroType(t) &&
  // Story, tutorial and cinematic copies (CIN_, Fin_, Intro2_, Tech_Level 9/10/99, locked for good) are not real hulls.
  !t.bool('Cinematic_Object_Only') &&
  t.num('Tech_Level', 0) <= 5 &&
  !(t.bool('Build_Initially_Locked') && !t.bool('Build_Can_Be_Unlocked_By_Slicer')) &&
  !t.str('Ship_Design_Id') &&
  // A hull with a per-player build limit (a faction's flagship, a ship only some worlds may build) can be designed too:
  // the game counts a design as its hull, so the limit, the lifetime cap and the planets that may build it carry over
  // (galacticproduction.js). A limit of 0 means the hull can never be built, so there is nothing to design.
  t.num('Build_Limit_Current_Per_Player', -1) !== 0 &&
  t.num('Build_Limit_Lifetime_Per_Player', -1) !== 0 &&
  t.list('HardPoints').some(n => SWAPPABLE.has(up(db.hardpoint(n)?.str('Type'))));

// Space stations (the galactic starbase levels): designed like ships. A station design is offered in the build bar
// next to the stock station of its level, so a planet upgrades into whichever the player picks.
export const isStation = t => !!t && t.behaviors().has('DUMMY_STAR_BASE') && t.num('Base_Level', 0) > 0;
export const isDesignableStation = t =>
  isStation(t) &&
  t.num('Build_Cost_Credits', 0) > 0 &&
  t.bool('Build_Tab_Space_Station') &&
  !!t.str('Space_Model_Name') &&
  !t.bool('Cinematic_Object_Only') &&
  t.num('Tech_Level', 0) <= 5 &&
  !(t.bool('Build_Initially_Locked') && !t.bool('Build_Can_Be_Unlocked_By_Slicer')) &&
  !t.str('Ship_Design_Id') &&
  t.list('HardPoints').some(n => SWAPPABLE.has(up(db.hardpoint(n)?.str('Type'))));

// Orbital structures (a mod's defense satellites, gun platforms, Golan batteries): the special structures a planet builds
// into its orbit. Designed like stations: the weapons are swappable, the structure never moves. A structure that other
// types name in Required_Special_Structures (the yards and tech facilities their ships need) is left alone: scripts and
// requirement lists find those by name.
// (The game's own production reads the Behavior list for this, as forceKind does in galaxy.js, so this does too.)
export const isOrbitalStructure = t => !!t && t.list('Behavior').some(b => up(b) === 'DUMMY_ORBITAL_STRUCTURE');
let required = null;
const isRequired = t => {
  const stamp = (db.typesVersion || 0) + ':' + db.types.size;
  if (required?.stamp !== stamp) {
    const names = new Set();
    for (const x of db.types.values())
      for (const n of (x.raw('Required_Special_Structures') || []).join(' ').match(/[^\s,|]+/g) || []) names.add(up(n));
    required = { stamp, names };
  }
  return required.names.has(up(t.name));
};
export const isDesignableStructure = t =>
  isOrbitalStructure(t) &&
  !isRequired(t) &&
  t.num('Build_Cost_Credits', 0) > 0 &&
  t.bool('Build_Tab_Special_Structures') &&
  !!t.str('Space_Model_Name') &&
  !t.bool('Cinematic_Object_Only') &&
  !t.bool('Is_Named_Hero') &&
  t.num('Tech_Level', 0) <= 5 &&
  !(t.bool('Build_Initially_Locked') && !t.bool('Build_Can_Be_Unlocked_By_Slicer')) &&
  !t.str('Ship_Design_Id') &&
  t.num('Build_Limit_Current_Per_Player', -1) !== 0 &&
  t.num('Build_Limit_Lifetime_Per_Player', -1) !== 0 &&
  t.list('HardPoints').some(n => SWAPPABLE.has(up(db.hardpoint(n)?.str('Type'))));
// Stations and structures stay where they are: no engines, no added abilities, no hangar of their own to design.
export const isFixed = t => isStation(t) || isOrbitalStructure(t);
export const isDesignable = t => isDesignableHull(t) || isDesignableStation(t) || isDesignableStructure(t);

// A hull's slots, in its HardPoints order. Locked slots keep their stock hardpoint.
export function hullSlots(hull) {
  const size = hullSize(hull);
  return hull
    .list('HardPoints')
    .map(name => db.hardpoint(name))
    .filter(Boolean)
    .map((h, index) => ({
      index,
      stock: h.name,
      type: up(h.str('Type')),
      size,
      locked: !SWAPPABLE.has(up(h.str('Type'))),
      tonnage: SWAPPABLE.has(up(h.str('Type'))) ? componentTonnage(h) : 0
    }));
}

// Weapons a faction can fit: every swappable hardpoint on hulls that faction can build, one entry per behavior.
// Size is that of the hull the weapon comes from; a component fits a slot of its own size or larger.
// With a player, only weapons of hulls that player can build right now: component research follows whatever research
// the game or mod gates its ships with (tech levels, slicers, story unlocks, mod research trees). Designs already
// saved stay valid if that later changes (validation is faction-wide; only the designer's palette narrows).
export function componentCatalog(faction, player = null) {
  const out = new Map();
  const known = player ? new Set(designableHulls(player)) : null;
  for (const t of db.types.values()) {
    if (!isDesignable(t) || !t.list('Affiliation').some(n => up(n) === up(faction))) continue;
    if (known && !known.has(t)) continue;
    const size = hullSize(t);
    for (const name of t.list('HardPoints')) {
      const h = db.hardpoint(name);
      if (!h || !SWAPPABLE.has(up(h.str('Type')))) continue;
      const key = signature(h);
      const have = out.get(key);
      if (!have || SIZE_ORDER.indexOf(size) < SIZE_ORDER.indexOf(have.size))
        out.set(key, {
          id: h.name,
          type: up(h.str('Type')),
          label: componentLabel(h),
          from: db.t(t.str('Text_ID')) || t.name, // the stock ship it comes from, to tell same-named guns apart
          size: have ? SIZE_ORDER[Math.min(SIZE_ORDER.indexOf(size), SIZE_ORDER.indexOf(have.size))] : size,
          tonnage: componentTonnage(h),
          dps: componentDps(h),
          range: h.num('Fire_Range_Distance', 0),
          health: h.num('Health', 0)
        });
    }
  }
  return [...out.values()].sort((a, b) => a.type.localeCompare(b.type) || a.tonnage - b.tonnage);
}

// ---- Player-placed mounts ----
// A mount is a weapon the player put anywhere on the hull: { p: [x, y, z] in model space, yaw, pitch (degrees, the
// direction its fire arc is centered on), arc (degrees, 30–360), component: hardpoint name }.
// It adds nothing to the model: no turret, only where the shots come from. It costs the weapon's tonnage scaled by its arc, plus a fixed overhead
// per mount, so many tiny guns don't beat a few real batteries.
export const MAX_MOUNTS = 12;
export const MIN_ARC = 30;
export const mountOverhead = capacity => Math.max(4, Math.round(capacity * 0.03));
export const arcFactor = arc => 0.75 + 0.5 * (Math.min(360, Math.max(MIN_ARC, arc)) / 360);
export const mountTonnage = (h, arc = 180) => Math.max(1, Math.round(componentTonnage(h) * arcFactor(arc)));

// The size of a component: the smallest designable hull it is mounted on in the stock game.
let sizeBySignature = null;
function catalogEntry(h) {
  if (!sizeBySignature) {
    sizeBySignature = new Map();
    for (const t of db.types.values()) {
      if (!isDesignable(t)) continue;
      const size = hullSize(t);
      for (const name of t.list('HardPoints')) {
        const x = db.hardpoint(name);
        if (!x || !SWAPPABLE.has(up(x.str('Type')))) continue;
        const k = signature(x),
          have = sizeBySignature.get(k);
        if (!have || SIZE_ORDER.indexOf(size) < SIZE_ORDER.indexOf(have)) sizeBySignature.set(k, size);
      }
    }
  }
  return { size: sizeBySignature.get(signature(h)) || 'S' };
}

// ---- Hangar (fighter complement) ----
// A carrier hull lists squadrons in Starting_Spawned_Units_Tech_N (in space at once) and Reserve_Spawned_Units_Tech_N
// (replacements as they die). A design may replace that with `hangar: [{ type, start, reserve }]`. The stock ship
// sets the limits: launch = its total active squadrons, capacity = its total squadrons (active + reserve).
// The price moves by HANGAR_COST_SHARE of each squadron's build cost, relative to the stock complement.
export const HANGAR_COST_SHARE = 0.25;
const SPAWN_TIERS = 6;
// Boarding craft (docs/boarding/DESIGN.md): `boarding: n` wings in a design's hangar. Each takes one berth, never
// launches on its own, and is sent with the Board command. One shuttle type serves every faction for now.
export const BOARDING_WING_COST = 600;
export const BOARDING_CRAFT = 'EAW_BOARDING_CRAFT';
export function ensureBoardingCraft() {
  if (db.type(BOARDING_CRAFT)) return;
  const base = db.type('UM12_Boarding_Shuttle') || db.type('Corellian_Corvette');
  if (!base) return;
  const t = new ObjType(base.tag, BOARDING_CRAFT);
  t.parent = base;
  setProp(t, 'Variant_Of_Existing_Type', base.name);
  const stats = { Tactical_Health: 600, Shield_Points: 0, AI_Combat_Power: 100, Population_Value: 0, Victory_Relevant: 'No' };
  for (const [k, v] of Object.entries(stats)) setProp(t, k, v);
  registerRuntimeTypes({ types: [t], hardpoints: [], text: {} });
}
const spawnPairs = (t, prefix) => {
  for (let n = 0; n < SPAWN_TIERS; n++) {
    const rows = t.tuples(prefix + n);
    if (!rows.length) continue;
    const out = [];
    for (const row of rows) for (let i = 0; i + 1 < row.length; i += 2) out.push([row[i], parseInt(row[i + 1], 10) || 0]);
    return out;
  }
  return [];
};

// The stock complement of a hull (its lowest tech tier that has one), or null if it carries no fighters.
export function hullHangar(hull) {
  const start = spawnPairs(hull, 'Starting_Spawned_Units_Tech_'),
    reserve = spawnPairs(hull, 'Reserve_Spawned_Units_Tech_');
  if (!start.length) return null;
  // a squadron listed twice (Thrawn's Revenge's Foreas carrier) is one entry: the battle gives each row the same reserve
  const rows = new Map();
  for (const [n, s] of start) {
    const t = db.type(n);
    if (!t) continue;
    const e = rows.get(t.name) || { type: t.name, start: 0, reserve: 0 };
    e.start += s;
    e.reserve += reserve.find(r => up(r[0]) === up(n))?.[1] || 0;
    rows.set(t.name, e);
  }
  const all = [...rows.values()];
  // Ships in a garrison (a station's Tartans and Acclamators) are not hangar squadrons: kept as they are, outside the
  // bays and berths.
  const fixed = all.filter(e => !isSquadron(db.type(e.type)));
  const stock = all.filter(e => isSquadron(db.type(e.type)));
  // Stations keep replacing their squadrons forever (reserve -1): their hangar has bays but no berth limit.
  const unlimited = stock.some(e => e.reserve < 0);
  if (!stock.length) return fixed.length ? { stock: [], fixed, launch: 0, capacity: 0, unlimited } : null;
  const launch = stock.reduce((a, e) => a + e.start, 0);
  return {
    stock,
    fixed,
    unlimited,
    launch,
    capacity: unlimited ? launch : stock.reduce((a, e) => a + e.start + e.reserve, 0)
  };
}

// A squadron is a type that flies a list of craft. Its Tech_Level is not part of the test: Thrawn's Revenge sets it to 99
// on nearly every fighter (its carriers decide which fighters a tech level flies, in the spawn tiers), so a tech cap here
// hid them all and made every stock carrier look like it had no hangar. What a player may field is availableSquadrons.
// Nor is its price: a mod's carrier-only fighters (the CIS Vulture, Tri-Fighter and Hyena droids in the Providence's
// hangar) list no Build_Cost_Credits at all, and with a cost test the Providence read as having no hangar.
export const isSquadron = t =>
  !!t && t.list('Squadron_Units').length > 0 && !t.bool('Is_Named_Hero') && !t.bool('Cinematic_Object_Only');

// Squadron sizes. Thrawn's Revenge makes each fighter in three sizes: X_Wing_Squadron_Half (6 craft), X_Wing_Squadron
// (12) and X_Wing_Squadron_Double (24), all listing the same Build_Cost_Credits, and all take one berth. So the price of
// a squadron is its listed cost scaled by its craft against the standard squadron of its family (the name without
// _Half / _Double); a type with no such sibling is the standard one itself.
export const squadronCraft = t => t.list('Squadron_Units').length;
// A squadron that lists no price (carrier-only) is worth the median priced squadron, so adding one to a design is not free.
let medianPrice = null;
const unpricedCost = () => {
  if (medianPrice?.types !== db.types || medianPrice.size !== db.types.size) {
    const prices = [...db.types.values()]
      .filter(t => isSquadron(t) && t.num('Build_Cost_Credits', 0) > 0)
      .map(squadronCost)
      .sort((x, y) => x - y);
    medianPrice = { types: db.types, size: db.types.size, price: prices[prices.length >> 1] || 0 };
  }
  return medianPrice.price;
};
export function squadronCost(t) {
  const cost = t.num('Build_Cost_Credits', 0);
  if (cost <= 0) return unpricedCost();
  const base = db.type(t.name.replace(/_(Half|Double)$/i, ''));
  return base && base !== t && isSquadron(base) && base.num('Build_Cost_Credits', 0) > 0 ? (cost * squadronCraft(t)) / squadronCraft(base) : cost;
}

// The squadrons a faction's stock ships and stations fly at a tech level: each carrier flies the highest spawn tier at or
// below that level that lists any (the same rule the battle uses, spawnList). Several of them (the Empire's TIE Fighter
// and Bomber in Forces of Corruption) can't be built at a shipyard at all, only flown off carriers, so a hangar may
// still hold them (a named hero's own wing is not the faction's); in Thrawn's Revenge this is the only way to tell which of its tech-99 fighters a tier unlocks.
const carriedBy = new Map();
function carriedSquadrons(faction, tech) {
  const tier = Math.max(0, Math.min(SPAWN_TIERS - 1, Math.floor(Number.isFinite(tech) ? tech : SPAWN_TIERS - 1))),
    k = up(faction) + '|' + tier;
  if (!carriedBy.has(k)) {
    const out = new Set();
    for (const t of db.types.values()) {
      if (t.str('Ship_Design_Id') || t.bool('Cinematic_Object_Only') || t.bool('Is_Named_Hero') || !t.list('Affiliation').some(a => up(a) === up(faction))) continue;
      for (const p of ['Starting_Spawned_Units_Tech_', 'Reserve_Spawned_Units_Tech_'])
        for (let n = tier; n >= 0; n--) {
          const rows = t.tuples(p + n);
          if (!rows.length) continue;
          for (const row of rows) for (let i = 0; i < row.length; i += 2) out.add(up(row[i]));
          break;
        }
    }
    carriedBy.set(k, out);
  }
  return carriedBy.get(k);
}

// Squadrons a player can put in a hangar: their faction's that they can either build (at or below their tech level) or
// that their stock carriers fly at it. A squadron above tech level 5 (Thrawn's Revenge's 99) is gated by the carriers alone,
// and so is one with no price (it cannot be built). An unpriced Neutral squadron the faction's own carriers fly counts as
// its own (the CIS Providence flies Neutral droids).
export function availableSquadrons(player) {
  const has = (list, t) => (list || []).some(n => up(n) === up(t.name));
  const carried = carriedSquadrons(player.faction, player.tech);
  return [...db.types.values()]
    .filter(t => {
      if (!isSquadron(t)) return false;
      const flown = carried.has(up(t.name)),
        aff = t.list('Affiliation').map(up);
      if (!aff.includes(up(player.faction)) && !(flown && aff.includes('NEUTRAL') && t.num('Build_Cost_Credits', 0) <= 0)) return false;
      if (has(player.lockedTypes, t) || has(player.disabledTypes, t)) return false; // disabled: not yet researched (mods grey these out)
      if (t.num('Tech_Level', 0) > 5 || t.num('Build_Cost_Credits', 0) <= 0) return flown;
      return t.num('Tech_Level', 0) <= (player.tech ?? 99) && (flown || !(t.bool('Build_Initially_Locked') && !has(player.unlockedTypes, t)));
    })
    .sort((a, b) => squadronCost(a) - squadronCost(b));
}

// Whether a design may carry a squadron: its owner's; one its own hull already flies (the stock loadout must always be
// valid: Dark Times arms many carriers with fighters affiliated to Neutral or to another faction, the CIS Providence's
// Vulture droids among them); or an unpriced Neutral one the owner's carriers fly, which availableSquadrons offers.
function mayCarry(owner, stock, t) {
  const aff = t.list('Affiliation').map(up);
  if (aff.includes(up(owner)) || stock?.stock.some(e => up(e.type) === up(t.name))) return true;
  return aff.includes('NEUTRAL') && t.num('Build_Cost_Credits', 0) <= 0 && carriedSquadrons(owner).has(up(t.name));
}

const hangarValue = list =>
  (list || []).reduce((a, e) => a + (e.start + Math.max(0, e.reserve)) * (db.type(e.type) ? squadronCost(db.type(e.type)) : 0), 0) *
  HANGAR_COST_SHARE;

// Hangar size is part of the design: `hangarSize: { launch, capacity }` — bays (squadrons in space at once) and
// berths (squadrons carried in all). It weighs tonnage, so a carrier can trade its hangar for guns and a gunship can
// give up guns for a hangar. A stock hangar is already in the hull's budget (see designStats).
export const HANGAR_BAY_TONS = 10;
export const HANGAR_BERTH_TONS = 4;
const HANGAR_MAX = { S: [1, 3], M: [2, 8], L: [4, 20], XL: [8, 40] };
export const hangarTons = size => (size ? size.launch * HANGAR_BAY_TONS + size.capacity * HANGAR_BERTH_TONS : 0);

export const isBay = h => up(h?.str('Type')) === 'HARD_POINT_FIGHTER_BAY';
// The largest hangar a hull may get: its size class's, or its stock one if that is bigger.
export function hangarLimits(hull) {
  const stock = hullHangar(hull),
    [l, c] = isOrbitalStructure(hull) ? [0, 0] : HANGAR_MAX[hullSize(hull)]; // a platform has no bays unless it came with them
  return {
    stock,
    launch: Math.max(l, stock?.launch || 0),
    capacity: Math.max(c, stock?.capacity || 0),
    // a stock fighter bay to launch from; hulls without one need a placed "hangar bay" mount
    stockBay: hull.list('HardPoints').some(n => isBay(db.hardpoint(n)))
  };
}

// The fighter-bay hardpoint a placed hangar bay copies: one from the faction's own carriers if it has any.
// Prefers a ship's bay over a station's (station bays are built to take far more punishment): the faction's own
// carriers first, then any faction's carrier, then the faction's stations.
export function bayTemplate(faction) {
  const ranked = [];
  for (const t of db.types.values()) {
    const ship = isDesignableHull(t);
    if (!ship && !hullHangar(t)) continue;
    const mine = !faction || t.list('Affiliation').some(a => up(a) === up(faction));
    const rank = ship && mine ? 0 : ship ? 1 : mine ? 2 : 3;
    for (const n of t.list('HardPoints')) {
      const h = db.hardpoint(n);
      if (isBay(h)) ranked.push([rank, h]);
    }
  }
  ranked.sort((a, b) => a[0] - b[0]);
  return ranked[0]?.[1] || null;
}
// The hangar a hull gets when the player first adds one: the smallest that launches anything.
export const starterHangar = hull => {
  const lim = hangarLimits(hull);
  return { launch: Math.min(1, lim.launch), capacity: Math.min(3, lim.capacity) };
};

// Checks a design's hangar; returns its size, tonnage and the complement it would fly.
export function hangarStats(design, hull) {
  const lim = hangarLimits(hull),
    h = lim.stock;
  const problems = [];
  const stockSize = h ? { launch: h.launch, capacity: h.capacity } : { launch: 0, capacity: 0 };
  const asked = design.hangarSize ?? stockSize;
  // a station hangar has bays only: its squadrons are replaced forever, so berths follow the bays
  const size = h?.unlimited ? { launch: asked.launch, capacity: asked.launch } : asked;
  const wings = design.boarding ?? 0;
  const out = (list, extra = {}) => ({
    list,
    wings,
    launch: list.reduce((a, e) => a + (e.start || 0), 0),
    carried: list.reduce((a, e) => a + (e.start || 0) + Math.max(0, e.reserve || 0), 0) + wings,
    size,
    limits: lim,
    tons: hangarTons(size),
    stockTons: hangarTons(stockSize),
    problems,
    hangar: h,
    ...extra
  });
  if (![size.launch, size.capacity].every(n => Number.isInteger(n) && n >= 0)) {
    problems.push('Hangar: bad size');
    return out([], { value: 0, delta: 0 });
  }
  if (size.launch > lim.launch) problems.push(`Hangar: at most ${lim.launch} bays on this hull`);
  if (size.capacity > lim.capacity) problems.push(`Hangar: at most ${lim.capacity} berths on this hull`);
  if (size.launch > size.capacity) problems.push('Hangar: more bays than berths');
  if (size.capacity > 0 && size.launch === 0) problems.push('Hangar: berths need at least one bay to launch from');
  // a hull that flies fighters as it is needs no bay added, hardpoint or not (some mods' carriers have none)
  const bays = lim.stockBay || !!h?.stock.length || (design.mounts || []).some(m => isBay(db.hardpoint(m.component)));
  if (size.launch > 0 && !bays) problems.push('Hangar: place a hangar bay on the hull for the fighters to launch from');
  if (!Number.isInteger(wings) || wings < 0) problems.push('Hangar: bad boarding craft count');
  else if (wings && (h?.unlimited || !size.launch)) problems.push('Hangar: boarding craft need a ship’s hangar');
  // The complement: the design's own, or the stock one while it still fits.
  const fitsStock = h && h.launch <= size.launch && h.capacity <= size.capacity;
  const list = design.hangar ?? (fitsStock ? h.stock : []);
  list.forEach((e, i) => {
    const t = db.type(e.type);
    const bad = why => problems.push(`Hangar ${i + 1}: ${why}`);
    if (!isSquadron(t)) return bad(`${e.type} is not a squadron`);
    if (design.owner && !mayCarry(design.owner, h, t)) return bad(`${design.owner} does not fly ${t.name}`);
    if (!Number.isInteger(e.start) || !Number.isInteger(e.reserve) || e.start < 0 || (e.reserve < 0 && !(h?.unlimited && e.reserve === -1)))
      return bad('bad count');
    if (e.start < 1) return bad('needs at least one active squadron (reserves only replace active ones)');
  });
  if (new Set(list.map(e => up(e.type))).size !== list.length) problems.push('Hangar: each squadron type once');
  const r = out(list);
  if (r.launch > size.launch) problems.push(`Hangar: ${r.launch} active squadrons, the bays launch ${size.launch}`);
  if (!h?.unlimited && r.carried > size.capacity) problems.push(`Hangar: ${r.carried} squadrons, room for ${size.capacity}`);
  r.value = hangarValue(list);
  r.delta = r.value - hangarValue(h?.stock) + wings * BOARDING_WING_COST;
  return r;
}

// Whether a faction's catalog has a weapon that behaves like this hardpoint. No owner (a test or tool): anything goes.
const factionSignatures = new Map();
function factionHas(owner, h) {
  if (!owner) return true;
  const k = up(owner);
  if (!factionSignatures.has(k)) factionSignatures.set(k, new Set(componentCatalog(owner).map(c => signature(db.hardpoint(c.id)))));
  return factionSignatures.get(k).has(signature(h));
}

export const fits = (component, slot) => !slot.locked && SIZE_ORDER.indexOf(component.size ?? 'S') <= SIZE_ORDER.indexOf(slot.size);

// Price, build time and tonnage of a design. A stock loadout reproduces the stock ship's price and time exactly.
// ---- Ability modules ----
// A ship's activated abilities are Unit_Ability nodes (in Unit_Abilities_Data), some naming a spec node in Abilities
// (GUI_Activated_Ability_Name). A design may set `abilities: [key]` (omitted = the hull's own), each key
// "DONOR_TYPE:KIND" picking one from a ship of the faction. The design's type then carries its own two blocks:
// the hull's passive specs, plus the chosen Unit_Ability nodes and their specs (the parsed XML nodes are shared).
// An ability added beyond the hull's own weighs ABILITY_TON_SHARE of its weapon tonnage; removing one frees as much.
export const ABILITY_TON_SHARE = 0.08;
export const MAX_ABILITIES = 2;
// Abilities that work through a piece of hardware only some hulls have.
const ABILITY_NEEDS = { TRACTOR_BEAM: 'HARD_POINT_TRACTOR_BEAM', INTERDICT: 'HARD_POINT_GRAVITY_WELL' };
const ABILITY_LABELS = {
  TURBO: 'Boost engines',
  DEFEND: 'Boost shields',
  POWER_TO_WEAPONS: 'Power to weapons',
  MISSILE_SHIELD: 'Missile shield',
  LASER_DEFENSE: 'Point defense',
  FULL_SALVO: 'Full salvo',
  CLUSTER_BOMB: 'Cluster bomb',
  LEECH_SHIELDS: 'Leech shields',
  STEALTH: 'Stealth',
  SELF_DESTRUCT: 'Self-destruct',
  TRACTOR_BEAM: 'Tractor beam',
  INTERDICT: 'Gravity well'
};
const unitAbilities = t => t.sub('Unit_Abilities_Data').flatMap(b => b.all('Unit_Ability'));
const specOf = (t, ua) => {
  const n = up(ua.val('GUI_Activated_Ability_Name'));
  return n
    ? t
        .sub('Abilities')
        .flatMap(b => b.children)
        .find(s => up(s.attrs?.Name) === n) || null
    : null;
};
const abilityEntry = (t, ua) => {
  const kind = up(ua.val('Type'));
  return {
    key: `${up(t.name)}:${kind}`,
    kind,
    label: ABILITY_LABELS[kind] || kind.replace(/_/g, ' ').toLowerCase(),
    from: db.t(t.str('Text_ID')) || t.name,
    needs: ABILITY_NEEDS[kind] || null,
    ua,
    spec: specOf(t, ua)
  };
};
// The hull's own activated abilities.
export const hullAbilities = hull => unitAbilities(hull).map(ua => abilityEntry(hull, ua));
// Abilities a faction (or a player: only from hulls researched now) can fit, one per kind and effect.
export function abilityCatalog(faction, player = null) {
  const known = player ? new Set(designableHulls(player)) : null;
  const out = new Map();
  for (const t of db.types.values()) {
    if (!isDesignableHull(t) || !t.list('Affiliation').some(a => up(a) === up(faction))) continue;
    if (known && !known.has(t)) continue;
    for (const ua of unitAbilities(t)) {
      const e = abilityEntry(t, ua);
      const sig =
        e.kind +
        '|' +
        ua
          .all('Mod_Multiplier')
          .map(m => m.text.replace(/\s+/g, ''))
          .join(';');
      if (!out.has(sig)) out.set(sig, e);
    }
  }
  return [...out.values()].sort((a, b) => a.label.localeCompare(b.label));
}
export const abilityByKey = key => {
  const [donor, kind] = String(key).split(':');
  const t = db.type(donor);
  const ua = t && unitAbilities(t).find(u => up(u.val('Type')) === up(kind));
  return ua ? abilityEntry(t, ua) : null;
};
export const hasHardpointType = (hull, type) => hull.list('HardPoints').some(n => up(db.hardpoint(n)?.str('Type')) === type);

// Checks a design's abilities; returns the entries it flies and the tonnage they add (or free).
export function abilityStats(design, hull, perAbility) {
  const stock = hullAbilities(hull),
    problems = [];
  if (design.abilities === undefined) return { list: stock, tons: 0, problems, changed: false };
  const list = [];
  for (const key of design.abilities) {
    const e = abilityByKey(key);
    if (!e) {
      problems.push(`Ability ${key} not found`);
      continue;
    }
    if (list.some(x => x.kind === e.kind)) problems.push(`${e.label}: only once`);
    if (e.needs && !hasHardpointType(hull, e.needs))
      problems.push(
        `${e.label}: this hull has no ${e.needs
          .replace(/^HARD_POINT_/, '')
          .replace(/_/g, ' ')
          .toLowerCase()}`
      );
    const donor = db.type(key.split(':')[0]);
    if (design.owner && donor && !donor.list('Affiliation').some(a => up(a) === up(design.owner)))
      problems.push(`${e.label}: not a ${design.owner} ability`);
    list.push(e);
  }
  const cap = Math.max(MAX_ABILITIES, stock.length);
  if (list.length > cap) problems.push(`At most ${cap} abilities`);
  const isStock = e => stock.some(s => s.kind === e.kind && s.ua === e.ua);
  // stations take no abilities beyond the ones they come with
  if (isFixed(hull) && list.some(e => !isStock(e))) problems.push(isStation(hull) ? 'Stations cannot be given abilities' : 'Structures cannot be given abilities');
  const added = list.filter(e => !isStock(e)).length,
    removed = stock.filter(s => !list.some(e => e.kind === s.kind && e.ua === s.ua)).length;
  return { list, tons: (added - removed) * perAbility, problems, changed: true };
}
export const abilityTons = weaponTons => Math.max(2, Math.round(weaponTons * ABILITY_TON_SHARE));

// ---- Systems: shields, armor, engines ----
// `systems: { shields, armor, engines }`, each a level from SYSTEM_MIN (stripped, frees tonnage) to SYSTEM_MAX.
// A level moves the stats by `step` of their stock value and weighs SYSTEM_TON_SHARE of the hull's stock weapon
// tonnage. Armor also toughens every hardpoint, since a hardpoint-driven hull (the ISD) lives and dies by them.
export const SYSTEMS = {
  shields: { label: 'Shields', props: ['Shield_Points', 'Shield_Refresh_Rate'], step: 0.15, needs: 'Shield_Points' },
  armor: { label: 'Armor', props: ['Tactical_Health'], step: 0.15, hardpoints: true },
  engines: { label: 'Engines', props: ['Max_Speed', 'Max_Rate_Of_Turn', 'Max_Thrust'], step: 0.1, needs: 'Max_Speed' }
};
export const SYSTEM_MIN = -2;
export const SYSTEM_MAX = 3;
export const SYSTEM_TON_SHARE = 0.06;
export const systemTons = weaponTons => Math.max(2, Math.round(weaponTons * SYSTEM_TON_SHARE));
export const systemFactor = (key, level) => 1 + (level || 0) * SYSTEMS[key].step;
// Whether a hull has the stat a system improves (a hull with no shields can't overcharge them).
export const systemApplies = (hull, key) => !SYSTEMS[key].needs || hull.num(SYSTEMS[key].needs, 0) > 0;

// The Health of every hardpoint the design flies (removed slots are inert: they don't count).
function hardpointHealth(design, slots) {
  let sum = 0;
  for (const slot of slots) {
    const pick = slot.locked ? slot.stock : design.slots?.[slot.index] === undefined ? slot.stock : design.slots[slot.index];
    if (pick) sum += db.hardpoint(pick)?.num('Health', 0) || 0;
  }
  for (const m of design.mounts || []) sum += db.hardpoint(m.component)?.num('Health', 0) || 0;
  return sum;
}
// Damage the ship soaks before it dies: hull + hardpoints (with armor) + shields (with shield level).
function effectiveHealth(hull, design, slots) {
  const a = systemFactor('armor', design.systems?.armor),
    sh = systemFactor('shields', design.systems?.shields);
  return (hull.num('Tactical_Health', 0) + hardpointHealth(design, slots)) * a + hull.num('Shield_Points', 0) * sh;
}

export function designStats(design) {
  if (isLand(design)) return landStats(design);
  if (isGround(design)) return { error: 'The ground designer is shelved', problems: ['The ground designer is shelved'], valid: false };
  const hull = db.type(design.hull);
  if (!hull) return { error: 'Unknown hull ' + design.hull };
  const slots = hullSlots(hull);
  const hangar = hangarStats(design, hull);
  // The budget: stock weapons plus headroom, plus the stock hangar (a carrier that drops it frees that tonnage).
  const weaponTons = slots.reduce((s, x) => s + x.tonnage, 0);
  const stockTons = weaponTons + hangar.stockTons || 1;
  const capacity = Math.floor(weaponTons * (1 + HULL_HEADROOM)) + hangar.stockTons;
  let tonnage = hangar.tons,
    weapons = 0,
    dps = 0;
  const problems = [];
  for (const slot of slots) {
    if (slot.locked) continue;
    const pick = design.slots?.[slot.index];
    const id = pick === undefined ? slot.stock : pick;
    if (id === null) continue; // left empty on purpose
    const h = db.hardpoint(id);
    if (!h || !SWAPPABLE.has(up(h.str('Type')))) {
      problems.push(`Slot ${slot.index}: ${id} is not a fittable weapon`);
      continue;
    }
    if (up(id) !== up(slot.stock)) {
      if (!factionHas(design.owner, h)) problems.push(`Slot ${slot.index}: ${design.owner} has no ${h.name}`);
      else if (!fits(catalogEntry(h), slot)) problems.push(`Slot ${slot.index}: ${h.name} is too big for it`);
    }
    tonnage += componentTonnage(h);
    dps += componentDps(h);
    weapons++;
  }
  const size = hullSize(hull),
    overhead = mountOverhead(capacity);
  const mounts = design.mounts || [];
  if (mounts.length > MAX_MOUNTS) problems.push(`At most ${MAX_MOUNTS} placed mounts`);
  mounts.forEach((m, i) => {
    const h = db.hardpoint(m.component);
    const bad = why => problems.push(`Mount ${i + 1}: ${why}`);
    if (!Array.isArray(m.p) || m.p.length !== 3 || !m.p.every(Number.isFinite)) return bad('bad position');
    // A hangar bay: where fighters launch from. Its weight is in the hangar size (bays and berths), not here.
    if (isBay(h)) {
      if (!hangar.size.launch) bad('a hangar bay with no hangar (give the hangar at least one bay)');
      return;
    }
    if (!h || !SWAPPABLE.has(up(h.str('Type')))) return bad(`${m.component} is not a fittable weapon`);
    if (!Number.isFinite(m.yaw ?? 0) || !Number.isFinite(m.pitch ?? 0)) return bad('bad facing');
    const arc = m.arc ?? 180;
    if (!(arc >= MIN_ARC && arc <= 360)) return bad(`arc must be ${MIN_ARC}–360°`);
    if (!factionHas(design.owner, h)) return bad(`${design.owner} has no ${h.name}`);
    const comp = catalogEntry(h);
    if (SIZE_ORDER.indexOf(comp.size) > SIZE_ORDER.indexOf(size)) return bad('too big for this hull');
    tonnage += mountTonnage(h, arc) + overhead;
    dps += componentDps(h);
    weapons++;
  });
  problems.push(...hangar.problems);
  // abilities
  const perAbility = abilityTons(weaponTons);
  const abilities = abilityStats(design, hull, perAbility);
  problems.push(...abilities.problems);
  tonnage += abilities.tons;
  // systems
  const perSystem = systemTons(weaponTons);
  const systems = {};
  for (const key of Object.keys(SYSTEMS)) {
    const level = design.systems?.[key] ?? 0;
    systems[key] = level;
    if (!Number.isInteger(level) || level < SYSTEM_MIN || level > SYSTEM_MAX)
      problems.push(`${SYSTEMS[key].label}: level ${SYSTEM_MIN} to +${SYSTEM_MAX}`);
    else if (level && !systemApplies(hull, key)) problems.push(`${SYSTEMS[key].label}: this hull has none to change`);
    else tonnage += level * perSystem;
  }
  if (!weapons && !hangar.carried) problems.push('A design needs at least one weapon or squadron');
  if (tonnage > capacity) problems.push(`Over capacity: ${tonnage} / ${capacity} t`);
  const stockCost = hull.num('Build_Cost_Credits', 0),
    stockTime = hull.num('Build_Time_Seconds', 0);
  const bare = stockCost * BARE_HULL_SHARE,
    perTon = (stockCost - bare) / stockTons;
  const cost = Math.max(1, Math.round(bare + perTon * tonnage + hangar.delta));
  const time = Math.max(1, Math.round(stockTime * (cost / Math.max(1, stockCost))));
  // How it fights against stock: firepower and staying power, half each. Auto-resolve and the AI read the result
  // through AI_Combat_Power, which a design would otherwise copy from its hull unchanged.
  const stockDps = slots.reduce((a, x) => a + (x.locked ? 0 : componentDps(db.hardpoint(x.stock))), 0);
  const ehp = effectiveHealth(hull, design, slots),
    stockEhp = effectiveHealth(hull, { slots: {}, mounts: [] }, slots);
  const strength = 0.5 * (stockDps > 0 ? dps / stockDps : 1) + 0.5 * (stockEhp > 0 ? ehp / stockEhp : 1);
  return {
    hull,
    slots,
    capacity,
    tonnage,
    weapons,
    dps,
    ehp,
    strength,
    systems,
    perSystem,
    abilities,
    perAbility,
    speed: hull.num('Max_Speed', 0) * systemFactor('engines', systems.engines),
    cost,
    time,
    hangar,
    problems,
    valid: !problems.length
  };
}

export const designTypeName = design => `CUSTOM_${up(design.hull || design.base)}_${up(design.id)}`;
const designTextId = design => `TEXT_${designTypeName(design)}`;
const slotHardpointName = (design, i) => `${designTypeName(design)}_HP${String(i).padStart(2, '0')}`;
const mountHardpointName = (design, i) => `${designTypeName(design)}_MT${String(i).padStart(2, '0')}`;
const mountBoneName = (design, i) => `${designTypeName(design)}_MOUNT${String(i).padStart(2, '0')}`;

// What a removed slot's inert placeholder drops from its stock hardpoint: everything that fires or shows up as a target.
const INERT_CLEARED = [
  'Fire_Projectile_Type',
  'Fire_SFXEvent',
  'Fire_Range_Distance',
  'Fire_Pulse_Count',
  'Tooltip_Text',
  'Death_Explosion_Particles',
  'Death_Explosion_SFXEvent'
];

function setProp(t, k, v) {
  t.props.set(k.toLowerCase(), Array.isArray(v) ? v.map(String) : [String(v)]);
}

// The ObjTypes a design registers. Throws if the design is invalid.
export function buildDesignTypes(design) {
  if (isLand(design)) return buildLandTypes(design);
  if (isGround(design)) throw new Error('The ground designer is shelved: this design stays in the save but is not built');
  const s = designStats(design);
  if (s.error) throw new Error(s.error);
  if (!s.valid) throw new Error(s.problems.join('; '));
  const name = designTypeName(design);
  const hardpoints = [],
    names = [];
  for (const slot of s.slots) {
    const stockHp = db.hardpoint(slot.stock);
    if (slot.locked) {
      names.push(slot.stock);
      continue;
    }
    const pick = design.slots?.[slot.index];
    const id = pick === undefined ? slot.stock : pick;
    if (id === null) {
      // Removed: without its hardpoint the slot's turret model is missing and the bare socket reads as battle damage
      // (that is how the game shows a destroyed hardpoint). Keep the turret as inert art instead: it shows the
      // slot's model, holds no weapon, and can't be targeted or destroyed.
      const h = new ObjType('HardPoint', slotHardpointName(design, slot.index));
      h.parent = stockHp;
      setProp(h, 'Variant_Of_Existing_Type', stockHp.name);
      setProp(h, 'Type', 'HARD_POINT_DUMMY_ART');
      for (const k of INERT_CLEARED) setProp(h, k, '');
      setProp(h, 'Is_Targetable', 'No');
      setProp(h, 'Is_Destroyable', 'No');
      hardpoints.push(h);
      names.push(h.name);
      continue;
    }
    const component = db.hardpoint(id);
    if (up(component.name) === up(slot.stock)) {
      names.push(slot.stock); // unchanged slot: reuse the stock hardpoint as is
      continue;
    }
    const h = new ObjType('HardPoint', slotHardpointName(design, slot.index));
    h.parent = component;
    setProp(h, 'Variant_Of_Existing_Type', component.name);
    for (const k of SLOT_FIELDS) {
      const v = stockHp.raw(k);
      if (v && v.length) setProp(h, k, v);
      else setProp(h, k, ''); // the slot has none: don't inherit the component's (it names bones of another hull)
    }
    hardpoints.push(h);
    names.push(h.name);
  }
  const bones = [];
  (design.mounts || []).forEach((m, i) => {
    const component = db.hardpoint(m.component);
    const bone = mountBoneName(design, i);
    const h = new ObjType('HardPoint', mountHardpointName(design, i));
    h.parent = component;
    setProp(h, 'Variant_Of_Existing_Type', component.name);
    for (const k of SLOT_FIELDS) setProp(h, k, '');
    setProp(h, 'Attachment_Bone', bone);
    setProp(h, 'Fire_Bone_A', bone);
    setProp(h, 'Fire_Bone_B', bone);
    setProp(h, 'Fire_Cone_Width', m.arc ?? 180);
    setProp(h, 'Fire_Cone_Height', m.arcUp ?? 90);
    hardpoints.push(h);
    names.push(h.name);
    bones.push({ name: bone, p: m.p.map(Number), yaw: +m.yaw || 0, pitch: +m.pitch || 0 });
  });
  // Armor toughens every hardpoint: the generated ones directly, the stock ones the design reuses through a variant.
  const armorF = systemFactor('armor', s.systems.armor);
  if (armorF !== 1) {
    const own = new Set(hardpoints.map(h => h.name));
    names.forEach((n, i) => {
      if (own.has(n)) {
        const h = hardpoints.find(x => x.name === n);
        if (up(h.str('Type')) !== 'HARD_POINT_DUMMY_ART') setProp(h, 'Health', h.num('Health', 0) * armorF);
        return;
      }
      const stockHp = db.hardpoint(n),
        h = new ObjType('HardPoint', `${name}_AR${String(i).padStart(2, '0')}`);
      h.parent = stockHp;
      setProp(h, 'Variant_Of_Existing_Type', stockHp.name);
      setProp(h, 'Health', stockHp.num('Health', 0) * armorF);
      hardpoints.push(h);
      names[i] = h.name;
    });
  }
  const t = new ObjType(s.hull.tag, name);
  if (bones.length) setProp(t, 'Ship_Design_Mounts', JSON.stringify(bones));
  t.parent = s.hull;
  setProp(t, 'Variant_Of_Existing_Type', s.hull.name);
  setProp(t, 'HardPoints', names);
  // Systems: scale the stock stats (only those the hull has).
  for (const [key, sys] of Object.entries(SYSTEMS)) {
    const f = systemFactor(key, s.systems[key]);
    if (f === 1) continue;
    for (const p of sys.props) {
      const v = s.hull.num(p, NaN);
      if (Number.isFinite(v)) setProp(t, p, v * f);
    }
  }
  const power = s.hull.num('AI_Combat_Power', 0);
  if (power > 0) setProp(t, 'AI_Combat_Power', Math.max(1, Math.round(power * s.strength)));
  setProp(t, 'Build_Cost_Credits', s.cost);
  setProp(t, 'Build_Time_Seconds', s.time);
  setProp(t, 'Text_ID', designTextId(design));
  setProp(t, 'Ship_Design_Id', design.id);
  const icon = markedIcon(s.hull.str('Icon_Name'), design.id);
  if (icon) setProp(t, 'Icon_Name', icon);
  if (s.hangar.wings > 0) setProp(t, 'Boarding_Craft', s.hangar.wings);
  if (design.hangar !== undefined || design.hangarSize !== undefined) {
    // The design's complement on tier 0, every higher tier blanked so the stock one never comes back with tech.
    // (A hangar removed from a carrier writes empty rows; one added to a gunship writes rows its hull never had.)
    const list = [...s.hangar.list, ...(s.hangar.hangar?.fixed || [])]; // a station's garrison ships stay
    const start = list.map(e => `${e.type}, ${e.start}`),
      // a station replaces its squadrons forever (-1); garrison ships keep their own reserve
      reserveOf = e => (s.hangar.hangar?.unlimited && isSquadron(db.type(e.type)) ? -1 : e.reserve),
      reserve = list.filter(e => reserveOf(e) !== 0).map(e => `${e.type}, ${reserveOf(e)}`);
    for (let n = 0; n < SPAWN_TIERS; n++) {
      setProp(t, 'Starting_Spawned_Units_Tech_' + n, n ? '' : start.length ? start : '');
      setProp(t, 'Reserve_Spawned_Units_Tech_' + n, n ? '' : reserve.length ? reserve : '');
    }
  }
  // A retired design stays registered for the ships already built or queued, but leaves the build list.
  if (design.retired)
    setProp(t, isStation(s.hull) ? 'Build_Tab_Space_Station' : isOrbitalStructure(s.hull) ? 'Build_Tab_Special_Structures' : 'Build_Tab_Space_Units', 'No');
  if (s.abilities.changed) {
    // The design's own ability blocks: the hull's passive specs (upgrades, auras) stay; activated ones are the chosen.
    const hullSpecs = s.hull.sub('Abilities').flatMap(b => b.children);
    const activatedSpecs = new Set(
      hullAbilities(s.hull)
        .map(e => e.spec)
        .filter(Boolean)
    );
    const uad = new XNode('Unit_Abilities_Data', {}),
      abs = new XNode('Abilities', {});
    uad.children = s.abilities.list.map(e => e.ua);
    abs.children = [...hullSpecs.filter(x => !activatedSpecs.has(x)), ...s.abilities.list.map(e => e.spec).filter(Boolean)];
    t.subs.set('unit_abilities_data', [uad]);
    t.subs.set('abilities', [abs]);
  }
  if (design.owner) setProp(t, 'Affiliation', design.owner);
  return { type: t, hardpoints, text: { [designTextId(design)]: design.name || name }, stats: s };
}

// ---- Registry ----
// Designs registered in this game (main thread or battle thread), by type name. Galaxy saves keep each player's list;
// the battle thread gets activeDesigns() with its start message, so its own copy of the data knows them too.
const active = new Map();
export const activeDesigns = () => [...active.values()].map(d => structuredClone(d));

// Register a design so it can be built. Returns its type.
export function registerDesign(design) {
  const built = buildDesignTypes(design);
  unregisterDesign(design);
  registerRuntimeTypes({ types: built.types || [built.type], hardpoints: built.hardpoints || [], text: built.text });
  active.set(designTypeName(design), structuredClone(design));
  if (design.boarding > 0) ensureBoardingCraft();
  return built.type;
}

export function unregisterDesign(design) {
  const name = designTypeName(design);
  if (isLand(design)) {
    unregisterRuntimeTypes({ types: landTypeNames(design), text: [landTextId(design)] });
    return void active.delete(name);
  }
  if (isGround(design)) return void active.delete(name); // shelved kind: never registered
  const hps = [...db.hardpoints.keys()].filter(k => k.startsWith(up(name)) && /^_(HP|MT|AR)\d/.test(k.slice(up(name).length)));
  unregisterRuntimeTypes({ types: [name], hardpoints: hps, text: [designTextId(design)] });
  active.delete(name);
}

// Register a list (a save, a battle start). A design that no longer builds (say a mod changed) is skipped, not fatal.
export function registerDesigns(list) {
  const out = [];
  for (const d of list || []) {
    try {
      out.push(registerDesign(d));
    } catch (e) {
      console.warn('ship design skipped:', d?.name || d?.id, e.message);
    }
  }
  return out;
}

export function clearDesigns() {
  for (const d of [...active.values()]) unregisterDesign(d);
}

// Hulls a player may design on now: designable, of their faction, at or below their tech level, not locked, and
// already researched (mods grey unresearched ships out through disabledTypes; those stay out of the list).
// The campaign's own build rules, set by the designer panel while it is open: a function that says whether the player's
// faction could ever build a hull. Affiliation alone is not enough: a mod (Thrawn's Revenge) lists a hull under several
// factions but ties it to shipyards only some of them can build, so without this the designer offered hulls a faction
// can never build (the Empire of the Hand's Imperial I Star Destroyer). Unset (tests) it checks nothing more.
let hullGate = null;
export const setHullGate = fn => {
  hullGate = typeof fn === 'function' ? fn : null;
};

export function designableHulls(player) {
  const has = (list, t) => (list || []).some(n => up(n) === up(t.name));
  return [...db.types.values()].filter(
    t =>
      isDesignable(t) &&
      t.list('Affiliation').some(a => up(a) === up(player.faction)) &&
      (!hullGate || !isDesignableHull(t) || hullGate(t)) &&
      t.num('Tech_Level', 0) <= (player.tech ?? 99) &&
      !has(player.lockedTypes, t) &&
      !has(player.disabledTypes, t) &&
      !(t.bool('Build_Initially_Locked') && !has(player.unlockedTypes, t))
  );
}

// A fresh design id for a player: short, stable, unique within the galaxy (factions are unique per galaxy).
export function newDesignId(player) {
  player.designSeq = (player.designSeq || 0) + 1;
  const used = new Set((player.designs || []).map(d => up(d.id)));
  let id;
  do
    id =
      up(
        String(player.faction)
          .replace(/[^A-Z0-9]/gi, '')
          .slice(0, 3)
      ) + player.designSeq++;
  while (used.has(id));
  return id;
}

// Whether any ship of this design exists or is queued in the galaxy. Such a design can be retired, not deleted.
export function designInUse(g, design) {
  const name = up(designTypeName(design));
  const is = t => t && up(t.name) === name;
  return (
    (g.fleets || []).some(f => f.units.some(u => is(u.type) || is(u.carries))) ||
    // a station or orbital structure that stands on a planet is as much "built" as a ship
    (g.planets || []).some(p => is(p.station) || (p.orbitalStructures || []).some(u => is(u.type))) ||
    (g.planets || []).some(p => Object.values(p.production || {}).some(q => q.some(job => is(job.type))))
  );
}
