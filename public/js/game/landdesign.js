// Ship builder, land side (phase 1: infantry). A design is a platoon: how many squads it has and which soldier type
// stands in each squad slot. Nothing here is guessed from names: the platoon's roster, its squad size, the soldiers a
// faction can field and every weapon a soldier carries are read from the game data, so a mod's soldiers and weapons
// work the way the base game's do. See docs/shipbuilder/DESIGN.md ("Land designer").
//
// How the data is shaped (the same in the base game and in AotCW):
//  - A platoon (company) lists its soldiers in `Company_Units`. The land battle cuts that list, in order, into squads of
//    `Max_Squad_Size` (land.js, where a company is spawned).
//  - AotCW's platoons list one *spawner* instead. Company_Spawner.lua spawns the type named like the spawner with
//    `_SPAWNER` replaced by `_DUMMY`, and that type holds the real soldier list. rosterOf() follows the same rule.
//  - A soldier carries its weapons as hardpoints (Fire_Projectile_Type, Model_To_Attach on a bone such as B_Gun), or,
//    in the base game, as Projectile_Types on the unit itself. Soldiers that share a model are one infantry family:
//    their types are the loadouts of that family (rifle, carbine, grenadier, rocketeer, officer ...).
//
// Design: { kind: 'land', id, owner, base: platoon type, name, squads: [[{ unit, count }, ...], ...] }
import { db, ObjType } from '../gamedata.js';
import { XNode } from '../xml.js';
import { sequentialSizes } from './landsquads.js';

const up = s =>
  String(s || '')
    .trim()
    .toUpperCase();
const setProp = (t, k, v) => t.props.set(k.toLowerCase(), Array.isArray(v) ? v.map(String) : [String(v)]);

export const isLand = design => design?.kind === 'land';
// A design may have at most this many times the squads of its stock platoon (a stronger platoon costs and counts more
// instead of being free).
export const SQUAD_CAP = 1.5;
export const MAX_NAME = 40;

// ---------- what a platoon is made of ----------
const members = t => t.list('Company_Units').filter(n => !/^\d+$/.test(n) && db.type(n));
const clean = s =>
  String(s || '')
    .replace(/^TEXT_/i, '')
    .replace(/_/g, ' ')
    .trim();

// The platoon's roster: the company whose Company_Units are the soldiers. A spawner platoon is followed to the type its
// script spawns (the name with _SPAWNER swapped for _DUMMY); anything else is its own roster.
export function rosterOf(company) {
  const names = members(company);
  if (names.length === 1 && /_SPAWNER$/i.test(names[0])) {
    const spawner = db.type(names[0]),
      dummy = db.type(spawner.name.replace(/_SPAWNER$/i, '') + '_DUMMY');
    if (dummy && members(dummy).length) return { company, spawner, roster: dummy };
  }
  return { company, spawner: null, roster: company };
}
export const soldiersOf = roster => members(roster).map(n => db.type(n));
export const squadSizeOf = roster => Math.max(1, Math.trunc(roster.num('Max_Squad_Size', 0)) || members(roster).length);

// A soldier is a unit on foot that fights for itself: infantry or a droid soldier by its categories, never a vehicle, an
// aircraft or a hero, and not a spawner or marker (those carry no weapon of their own).
const NOT_SOLDIER = [
  'VEHICLE',
  'SMALLVEHICLE',
  'BIGVEHICLE',
  'WALKERVEHICLE',
  'TRACKEDVEHICLE',
  'HOVERVEHICLE',
  'FLYINGVEHICLE',
  'AIR',
  'HERO',
  'LANDHERO',
  'INFANTRYHERO'
];
export const isSoldier = t => {
  if (!t || t.bool('Is_Named_Hero')) return false;
  const c = t.categories();
  return (c.has('INFANTRY') || c.has('DROID')) && !NOT_SOLDIER.some(k => c.has(k)) && weaponsOf(t).length > 0;
};
const lookOf = t => up(t.str('Land_Model_Name'));

// ---------- weapons ----------
// "HP_E5_Attach_Droid_Aim" -> "E5": the weapon's own name, without the prefix and the attachment words
const prettyHardpoint = n => {
  const parts = n.replace(/^HP_/i, '').split('_'),
    cut = parts.findIndex(p => /^attach$/i.test(p));
  const name = cut > 0 ? parts.slice(0, cut) : parts;
  while (name.length > 1 && /^(rebel|droid|aim|main|back)$/i.test(name.at(-1))) name.pop();
  return clean(name.join('_'));
};
const split = s =>
  String(s || '')
    .split(/[\s,|]+/)
    .filter(Boolean);
// What a weapon does, from the hardpoint and its projectile. `direct` weapons do damage with the shot itself; the
// others (grenades, launchers, missiles) work through the shot's effect, so only range, cooldown and what they cannot
// hit are known from the data.
function weaponFrom({ id, label, model, bone, projectile, range, recharge, pulses, blocked }) {
  const p = db.type(projectile);
  if (!p) return null;
  const damage = p.num('Projectile_Damage', 0);
  const every = Math.max(0.1, recharge || 1);
  return {
    id,
    label,
    model: model || '',
    bone: bone || '',
    projectile: p.name,
    shot: up(p.str('Projectile_Category')) || 'DEFAULT',
    range: Math.round(range || 0),
    recharge: Math.round(every * 10) / 10,
    pulses: Math.max(1, pulses || 1),
    damage,
    direct: damage > 0,
    dps: damage > 0 ? (damage * Math.max(1, pulses || 1)) / every : 0,
    shields: p.bool('Projectile_Does_Shield_Damage', true),
    hull: p.bool('Projectile_Does_Hitpoint_Damage', true),
    blocked: blocked.filter(c => !/^wall$/i.test(c))
  };
}
const weaponCache = new WeakMap();
// Every weapon a soldier fires: its hardpoints' weapons, and (base game) the weapon on the unit itself.
export function weaponsOf(t) {
  let list = weaponCache.get(t);
  if (list && list.v === db.typesVersion) return list.w;
  const w = [];
  for (const name of t.list('HardPoints')) {
    const h = db.hardpoint(name);
    const x =
      h &&
      weaponFrom({
        id: h.name,
        label: prettyHardpoint(h.name),
        model: h.str('Model_To_Attach'),
        bone: h.str('Attachment_Bone'),
        projectile: h.str('Fire_Projectile_Type'),
        range: h.num('Fire_Range_Distance', 0),
        recharge: (h.num('Fire_Min_Recharge_Seconds', 0) + h.num('Fire_Max_Recharge_Seconds', h.num('Fire_Min_Recharge_Seconds', 0))) / 2,
        pulses: h.num('Fire_Pulse_Count', 1),
        blocked: split(h.str('Fire_Category_Restrictions'))
      });
    if (x) w.push(x);
  }
  const own = t.list('Projectile_Types')[0];
  if (own && !w.length) {
    const x = weaponFrom({
      id: t.name,
      label: clean(t.name),
      projectile: own,
      range: t.num('Targeting_Max_Attack_Distance', 0),
      recharge: t.num('Projectile_Fire_Recharge_Seconds', 1),
      pulses: t.num('Projectile_Fire_Pulse_Count', 1),
      blocked: split(t.str('Fire_Category_Restrictions'))
    });
    if (x) w.push(x);
  }
  weaponCache.set(t, { v: db.typesVersion, w });
  return w;
}

// Models a soldier shows besides its body: every hardpoint with a model (weapons and gear alike), for the 3D view.
export function attachmentsOf(t) {
  const out = [];
  for (const name of t.list('HardPoints')) {
    const h = db.hardpoint(name),
      model = h?.str('Model_To_Attach'),
      bone = h?.str('Attachment_Bone');
    if (model && bone) out.push({ hp: h.name, model, bone });
  }
  return out;
}

export const typeLabel = t => {
  const id = t.str('Text_ID').split(/\s+/)[0],
    s = id && db.t(id);
  return s && s !== id ? s : clean(t.name);
};
const abilitiesOf = t =>
  t
    .sub('Unit_Abilities_Data')
    .flatMap(b => b.all('Unit_Ability'))
    .map(u => u.val('Type'))
    .filter(Boolean);
// What a soldier is, as numbers and words for the window.
export function soldierInfo(t) {
  const weapons = weaponsOf(t);
  const main = weapons.find(w => w.direct) || weapons[0] || null,
    extras = weapons.filter(w => w !== main);
  return {
    unit: t.name,
    type: t,
    label: typeLabel(t),
    model: t.str('Land_Model_Name'),
    scale: t.num('Scale_Factor', 1),
    health: t.num('Tactical_Health', 0),
    speed: t.num('Max_Speed', 0),
    power: Math.max(1, t.num('AI_Combat_Power', 1)),
    weapons,
    main,
    extras,
    attachments: attachmentsOf(t),
    armor: t.str('Armor_Type'),
    shields: t.num('Shield_Points', 0),
    abilities: abilitiesOf(t),
    // everything the window can show about a soldier: two with the same signature are the same soldier to a player
    sig: [
      lookOf(t),
      t.num('Tactical_Health', 0),
      t.str('Armor_Type'),
      t.str('Shield_Armor_Type'),
      t.num('Shield_Points', 0),
      t.num('Max_Speed', 0),
      weapons
        .map(w => [w.id, w.projectile, w.range, w.recharge].join('/'))
        .sort()
        .join(','),
      abilitiesOf(t).map(up).sort().join(',')
    ].join('|'),
    // the one line shown beside the name: the weapons it carries
    carries: weapons.map(w => w.label).join(' + ')
  };
}

// ---------- what can be designed ----------
export const isDesignablePlatoon = t => {
  if (!t || !t.has('Company_Units') || t.bool('Is_Named_Hero') || t.bool('Cinematic_Object_Only') || t.str('Ship_Design_Id')) return false;
  if (!t.bool('Build_Tab_Land_Units') || !(t.num('Build_Cost_Credits', 0) > 0) || t.num('Tech_Level', 0) > 5) return false;
  if (t.bool('Build_Initially_Locked') && !t.bool('Build_Can_Be_Unlocked_By_Slicer')) return false;
  if (t.num('Build_Limit_Current_Per_Player', -1) >= 0 || t.num('Build_Limit_Lifetime_Per_Player', -1) >= 0) return false;
  const { roster } = rosterOf(t),
    list = soldiersOf(roster);
  return !!list.length && list.every(isSoldier);
};
const has = (list, t) => (list || []).some(n => up(n) === up(t.name));
const ofFaction = (t, f) => t.list('Affiliation').some(a => up(a) === up(f));

let gate = null;
// The campaign's own build rules, set by the designer window while it is open: whether the player can build a platoon
// now (see buildableNowGate). Unset (tests) it checks nothing more.
export const setPlatoonGate = fn => {
  gate = typeof fn === 'function' ? fn : null;
};
// Platoons a faction can train right now: the ones its planets' ground build menus list, which applies the game's own
// rules (the barracks standing on the planet, tech level, story and research locks). `availableUnits` is the production
// module's, passed in so this file stays free of it. A galaxy with no planet of the faction's yet falls back to
// `fallback` (the static check of whether it could ever build one).
export function buildableNowGate(g, faction, availableUnits, fallback = null) {
  const own = (g?.planets || []).filter(p => up(p.owner) === up(faction));
  if (!own.length) return fallback;
  const can = new Set();
  for (const p of own) for (const t of availableUnits(g, p.index, faction, 'ground')) can.add(t);
  return t => can.has(t);
}

let designable = null;
const designableAll = () => {
  if (!designable || designable.v !== db.typesVersion)
    designable = { v: db.typesVersion, list: [...db.types.values()].filter(isDesignablePlatoon) };
  return designable.list;
};
// Platoons a player can design on now: the same research and lock rules as ship hulls.
export function designablePlatoons(player) {
  return designableAll().filter(
    t =>
      ofFaction(t, player.faction) &&
      (!gate || gate(t)) &&
      t.num('Tech_Level', 0) <= (player.tech ?? 99) &&
      !has(player.lockedTypes, t) &&
      !has(player.disabledTypes, t) &&
      !(t.bool('Build_Initially_Locked') && !has(player.unlockedTypes, t))
  );
}

// The soldier types a platoon's squads may be filled with: those of the platoon itself and those of the faction's other
// platoons that share a model with them (one infantry family: a Clone trooper's rifle, carbine, grenadier, rocketeer
// and officer types).
function soldiersFor(base, platoons) {
  const own = soldiersOf(rosterOf(base).roster),
    looks = new Set(own.map(lookOf)),
    out = new Map(own.map(t => [up(t.name), t]));
  for (const c of platoons)
    for (const s of soldiersOf(rosterOf(c).roster)) if (looks.has(lookOf(s)) && !out.has(up(s.name))) out.set(up(s.name), s);
  return [...out.values()];
}
// What the window offers: the soldiers of the platoons the player can design on now. Soldiers identical in everything the
// data shows (a heavy platoon's copy of the standard rifleman) are one entry: the platoon's own version when it has one,
// otherwise the one the game values highest. `alts` lists every type that entry stands for, `from` the platoons that
// field it.
export function loadoutsFor(base, player) {
  const platoons = designablePlatoons(player),
    own = new Set(soldiersOf(rosterOf(base).roster).map(t => up(t.name)));
  const used = new Map();
  for (const c of [base, ...platoons])
    for (const s of soldiersOf(rosterOf(c).roster)) used.set(up(s.name), [...new Set([...(used.get(up(s.name)) || []), typeLabel(c)])]);
  const groups = new Map();
  for (const t of soldiersFor(base, platoons)) {
    const info = soldierInfo(t);
    if (!groups.has(info.sig)) groups.set(info.sig, []);
    groups.get(info.sig).push(info);
  }
  return [...groups.values()].map(list => {
    const pick = list.find(l => own.has(up(l.unit))) || list.reduce((a, b) => (b.power > a.power ? b : a));
    return { ...pick, alts: list.map(l => l.unit), from: [...new Set(list.flatMap(l => used.get(up(l.unit)) || []))] };
  });
}
// What a design may use, whatever has been researched since: every platoon of its faction.
const allowedFor = (base, owner) =>
  new Set(
    soldiersFor(
      base,
      designableAll().filter(c => ofFaction(c, owner))
    ).map(t => up(t.name))
  );

// ---------- a design's squads ----------
const flat = squads => squads.flatMap(s => s.flatMap(m => Array(Math.max(0, m.count | 0)).fill(m.unit)));
export const memberCount = design => flat(design.squads || []).length;
// A squad as saved is runs of one soldier type ({ unit, count }); the window edits it one slot at a time.
export const expandSquads = design => (design.squads || []).map(s => flat([s]));
export const compressSquad = names => {
  const out = [];
  for (const n of names) {
    const last = out.at(-1);
    if (last && up(last.unit) === up(n)) last.count++;
    else out.push({ unit: n, count: 1 });
  }
  return out;
};
const runs = compressSquad;

// Whether a platoon of this design exists or is queued anywhere in the galaxy: it can then be retired but not deleted.
export function landInUse(g, design) {
  const name = up(landTypeName(design)),
    is = t => t && up(t.name) === name;
  return (
    (g.fleets || []).some(f => f.units.some(u => is(u.type) || is(u.carries))) ||
    (g.planets || []).some(
      p =>
        (p.garrison || []).some(u => is(u.type) || is(u.carries)) ||
        Object.values(p.production || {}).some(q => q.some(job => is(job.type)))
    )
  );
}
// The squads of a platoon's stock soldier list.
export function stockSquads(base) {
  const { roster } = rosterOf(base),
    names = soldiersOf(roster).map(t => t.name),
    size = squadSizeOf(roster),
    out = [];
  for (let i = 0; i < names.length; i += size) out.push(runs(names.slice(i, i + size)));
  return out;
}
export const stockDesign = (base, owner) => ({ kind: 'land', id: '', owner, base: base.name, name: '', squads: stockSquads(base) });

const sum = (names, f) => names.reduce((a, n) => a + (db.type(n) ? f(db.type(n)) : 0), 0);
const powerOf = t => Math.max(1, t.num('AI_Combat_Power', 1));

// ---------- squad abilities ----------
// A squad has an ability when a living soldier of it carries one (the land battle adds a soldier's abilities to its squad as
// it spawns), and most abilities act on the soldiers that carry them. So a design gives a squad an ability by giving every
// soldier of that squad a variant type that carries it too. The ability comes from a soldier of the faction's platoons: its
// `Unit_Ability` and the spec it names, copied as they are (the key is `DONOR_TYPE:KIND`).
export const MAX_SQUAD_ABILITIES = 3;
// Each added ability costs this share of its squad's price (the squad's combat power against the stock platoon's).
export const ABILITY_COST = 0.08;
// Ability kinds the land engine codes itself (landabilities.js). Any other kind the data names is a plain stat buff made of
// Mod_Multiplier lines (AotCW's sprint, rush down, boost engine power): those work on any soldier.
const ENGINE_KINDS = new Set(
  'AREA_EFFECT_CONVERT AREA_EFFECT_HEAL AREA_EFFECT_STUN BERSERKER CABLE_ATTACK CAPTURE_VEHICLE DEPLOY DEPLOY_TROOPERS DETONATE_REMOTE_BOMB DRAIN_LIFE EJECT_VEHICLE_THIEF FLAME_THROWER FORCE_CLOAK FORCE_CONFUSE FORCE_LIGHTNING FORCE_SIGHT FORCE_TELEKINESIS FORCE_WHIRLWIND FOW_REVEAL_PING HUNT INFECTION JET_PACK LASER_DEFENSE MAXIMUM_FIREPOWER MISSILE_SHIELD PLACE_REMOTE_BOMB PROXIMITY_MINES RADIOACTIVE_CONTAMINATE ROCKET_ATTACK SABER_THROW SELF_DESTRUCT SELL SHIELD_FLARE SPREAD_OUT STEALTH STICKY_BOMB STIM_PACK STUN SUMMON SWAP_WEAPONS TACTICAL_BRIBE TARGETED_HACK TARGETED_INVULNERABILITY TARGETED_REPAIR UNTARGETED_STICKY_BOMB'.split(
    ' '
  )
);
// Of those, the ones that need nothing from the soldier that carries them. Left out: Force powers (they need a Force user),
// abilities tied to a model's animations (deploying, jet packs, cables, flame), to a weapon (rocket and weapon swaps),
// to a vehicle (shields, self-destruct) or that come in pairs (remote bombs, vehicle thief).
const PORTABLE_ENGINE = new Set([
  'SPREAD_OUT',
  'HUNT',
  'STEALTH',
  'STIM_PACK',
  'PROXIMITY_MINES',
  'FOW_REVEAL_PING',
  'STICKY_BOMB',
  'UNTARGETED_STICKY_BOMB',
  'AREA_EFFECT_STUN',
  'AREA_EFFECT_HEAL',
  'TARGETED_HACK',
  'TARGETED_REPAIR',
  'TARGETED_INVULNERABILITY'
]);
export const abilityKinds = { engine: ENGINE_KINDS, portable: PORTABLE_ENGINE };
const yes = v => /^(yes|true)$/i.test(String(v || '').trim());
const uaOf = t => t.sub('Unit_Abilities_Data').flatMap(b => b.all('Unit_Ability'));
const specOf = (t, ua) => {
  const n = up(ua.val('GUI_Activated_Ability_Name'));
  return n
    ? t
        .sub('Abilities')
        .flatMap(b => b.children)
        .find(x => up(x.attrs?.Name) === n) || null
    : null;
};
// Whether an ability of a soldier can be given to a soldier of another kind (and is not one that must be bought).
export const portableAbility = (ua, spec = null) => {
  const kind = up(ua.val('Type'));
  if (!kind || yes(ua.val('Must_Be_Bought_On_Black_Market')) || (spec && yes(spec.val('Must_Be_Bought_On_Black_Market')))) return false;
  return PORTABLE_ENGINE.has(kind) || (!ENGINE_KINDS.has(kind) && ua.all('Mod_Multiplier').length > 0);
};
export const soldierKinds = t =>
  new Set(
    uaOf(t)
      .map(u => up(u.val('Type')))
      .filter(Boolean)
  );
// An ability by its key: the donor soldier's own Unit_Ability of that kind and the spec it names.
export function abilityByKey(key) {
  const [donor, kind] = String(key).split(':');
  const t = donor && db.type(donor),
    ua = t && uaOf(t).find(u => up(u.val('Type')) === up(kind));
  return ua ? { key: String(key), kind: up(kind), donor: t, ua, spec: specOf(t, ua) } : null;
}

export function landStats(design) {
  const base = db.type(design.base);
  if (!base || !isDesignablePlatoon(base)) return { problems: ['Unknown platoon ' + design.base], valid: false };
  const { roster, spawner } = rosterOf(base),
    size = squadSizeOf(roster),
    stock = soldiersOf(roster).map(t => t.name);
  const problems = [],
    squads = design.squads || [];
  const stockSquadCount = Math.ceil(stock.length / size),
    maxSquads = Math.max(stockSquadCount, Math.ceil(stockSquadCount * SQUAD_CAP - 1e-9));
  if (!squads.length) problems.push('A platoon needs at least one squad');
  if (squads.length > maxSquads) problems.push(`At most ${maxSquads} squads in this platoon`);
  const allowed = design.owner ? allowedFor(base, design.owner) : null,
    names = [],
    typeNames = [],
    plan = [],
    given = [];
  const keysOf = Array.isArray(design.abilities) ? design.abilities : [];
  if (keysOf.length > squads.length) problems.push('Abilities for a squad that does not exist');
  const typeName = landTypeName(design);
  squads.forEach((s, i) => {
    const list = flat([s]);
    if (!list.length) problems.push(`Squad ${i + 1} is empty`);
    else if (list.length > size) problems.push(`Squad ${i + 1} has ${list.length} soldiers, at most ${size}`);
    for (const m of s) {
      const t = db.type(m.unit);
      if (!t || !isSoldier(t)) problems.push(`${m.unit}: not a soldier`);
      else if (allowed && !allowed.has(up(t.name))) problems.push(`${typeLabel(t)}: not a soldier of this platoon's family`);
      if (!Number.isInteger(m.count) || m.count < 1) problems.push(`${m.unit}: count must be 1 or more`);
    }
    names.push(...list);
    // the abilities this squad is given: each of its soldiers that lacks one gets a variant type that carries it
    const chosen = [];
    const keys = keysOf[i] || [];
    if (keys.length > MAX_SQUAD_ABILITIES) problems.push(`Squad ${i + 1}: at most ${MAX_SQUAD_ABILITIES} abilities`);
    for (const key of keys) {
      const e = abilityByKey(key);
      if (!e) problems.push(`Squad ${i + 1}: ability ${key} not found`);
      else if (!portableAbility(e.ua, e.spec))
        problems.push(`Squad ${i + 1}: ${e.kind.toLowerCase().replace(/_/g, ' ')} cannot be given to other soldiers`);
      else if (chosen.some(c => c.kind === e.kind)) problems.push(`Squad ${i + 1}: ${e.kind.toLowerCase().replace(/_/g, ' ')} only once`);
      else chosen.push(e);
    }
    const forms = new Map();
    let k = 0,
      added = 0;
    for (const u of new Map(list.map(n => [up(n), n])).values()) {
      const t = db.type(u);
      if (!t) continue;
      const have = soldierKinds(t),
        add = chosen.filter(e => !have.has(e.kind));
      if (!add.length) continue;
      const vname = `${typeName}_Q${i}_${k++}`;
      plan.push({ name: vname, base: t.name, extras: add });
      forms.set(up(u), vname);
      added = Math.max(added, add.length);
    }
    if (chosen.length && !forms.size && list.length) problems.push(`Squad ${i + 1}: its soldiers already have that`);
    given.push({ squad: i, added, power: sum(list, powerOf) });
    typeNames.push(...list.map(n => forms.get(up(n)) || n));
  });
  // price, time and population follow the soldiers' combat power against the stock platoon's
  const stockPower = sum(stock, powerOf) || 1,
    power = sum(names, powerOf),
    abilityPower = given.reduce((a, g) => a + g.added * g.power, 0),
    ratio = (power + ABILITY_COST * abilityPower) / stockPower;
  const cost = Math.max(1, Math.round(base.num('Build_Cost_Credits', 0) * ratio)),
    time = Math.max(1, Math.round(base.num('Build_Time_Seconds', 0) * ratio)),
    stockPop = base.num('Population_Value', 1),
    pop = Math.max(stockPop, Math.ceil((stockPop * names.length) / Math.max(1, stock.length) - 1e-6));
  return {
    base,
    roster,
    spawner,
    size,
    squads: squads.length,
    stockSquads: stockSquadCount,
    maxSquads,
    count: names.length,
    stockCount: stock.length,
    names,
    // the type each slot is built with: its soldier, or the variant that carries the squad's added abilities
    typeNames,
    plan,
    // soldiers in each squad, in order
    sizes: squads.map(sq => flat([sq]).length),
    power,
    stockPower,
    ratio,
    cost,
    time,
    pop,
    stockPop,
    problems,
    valid: !problems.length
  };
}

// ---------- types ----------
export const landTypeName = design => `CUSTOM_${up(design.base)}_${up(design.id)}`;
export const landTextId = design => `TEXT_${landTypeName(design)}`;
const variantOf = (parent, name) => {
  const v = new ObjType(parent.tag, name);
  v.parent = parent;
  setProp(v, 'Variant_Of_Existing_Type', parent.name);
  setProp(v, 'Ship_Design_Id', '__DESIGN__');
  return v;
};

// The platoon as game types: the company, and for a spawner platoon its spawner and the type the spawner makes.
export function buildLandTypes(design) {
  const s = landStats(design);
  if (!s.valid) throw new Error(s.problems.join('; '));
  const name = landTypeName(design),
    text = landTextId(design),
    types = [];
  const mark = t => {
    setProp(t, 'Ship_Design_Id', design.id); // counts as its platoon for buffs, locks and ability targets
    types.push(t);
    return t;
  };
  const company = mark(variantOf(s.base, name));
  setProp(company, 'Build_Cost_Credits', s.cost);
  setProp(company, 'Build_Time_Seconds', s.time);
  if (s.pop !== s.stockPop) setProp(company, 'Population_Value', s.pop);
  setProp(company, 'Text_ID', text);
  if (design.owner) setProp(company, 'Affiliation', design.owner);
  if (design.retired) setProp(company, 'Build_Tab_Land_Units', 'No');
  const combined = Math.max(1, Math.round(s.base.num('AI_Combat_Power', 0) * s.ratio));
  if (s.spawner) {
    const spawner = mark(variantOf(s.spawner, name + '_SPAWNER')),
      roster = mark(variantOf(s.roster, name + '_DUMMY'));
    setProp(company, 'Company_Units', [spawner.name]);
    setProp(spawner, 'Text_ID', text);
    if (s.spawner.num('AI_Combat_Power', 0) > 0)
      setProp(spawner, 'AI_Combat_Power', Math.max(1, Math.round(s.spawner.num('AI_Combat_Power', 0) * s.ratio)));
    setProp(roster, 'Company_Units', s.typeNames);
    setProp(roster, 'Max_Squad_Size', s.size);
    sizesOf(roster, s);
    if (design.owner) setProp(spawner, 'Affiliation', design.owner);
  } else {
    setProp(company, 'Company_Units', s.typeNames);
    setProp(company, 'Max_Squad_Size', s.size);
    sizesOf(company, s);
    if (s.base.num('AI_Combat_Power', 0) > 0) setProp(company, 'AI_Combat_Power', combined);
  }
  // the soldiers of squads that were given abilities: their own type plus the abilities (and the specs those name)
  for (const p of s.plan) {
    const stock = db.type(p.base),
      v = mark(variantOf(stock, p.name)),
      uad = new XNode('Unit_Abilities_Data', {}),
      abs = new XNode('Abilities', {});
    const specs = stock.sub('Abilities').flatMap(b => b.children),
      named = new Set(specs.map(x => up(x.attrs?.Name)));
    uad.children = [...uaOf(stock), ...p.extras.map(e => e.ua)];
    abs.children = [...specs, ...p.extras.map(e => e.spec).filter(x => x && !named.has(up(x.attrs?.Name)) && named.add(up(x.attrs?.Name)))];
    v.subs.set('unit_abilities_data', [uad]);
    v.subs.set('abilities', [abs]);
  }
  return { type: company, types, text: { [text]: design.name || name }, stats: s };
}

// A design whose squads are not the battle's default cut (full squads, the last one the rest) lists its squads' sizes; the
// land battle reads them (landsquads.js).
function sizesOf(type, s) {
  if (s.sizes.join() !== sequentialSizes(s.count, s.size).join()) setProp(type, 'Squad_Sizes', s.sizes);
}

// Names a land design registers (for unregistering).
export const landTypeNames = design => {
  const n = landTypeName(design);
  const q = up(n) + '_Q';
  return [n, n + '_SPAWNER', n + '_DUMMY', ...[...db.types.keys()].filter(k => k.startsWith(q) && /^\d+_\d+$/.test(k.slice(q.length)))];
};
