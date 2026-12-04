// Ship builder, ground side: a company design. A company is a list of member units (Company_Units, repeats = count),
// infantry grouped into squads of Max_Squad_Size. A ground design picks the members and counts, the squad size, and
// per member type a weapon (from another unit of the faction), armor/speed/shield levels and abilities. Members that
// change become variants of their unit; the company becomes a variant of the company it was built from.
// See docs/shipbuilder/DESIGN.md ("Ground designer").
//
// Design: { kind: 'ground', id, owner, base: company type, name,
//           members: [{ unit, count, weapon?: donor unit, systems?: { armor, engines, shields }, abilities?: [key] }],
//           squadSize? }
import { db, ObjType } from '../gamedata.js';
import { XNode } from '../xml.js';

const up = s =>
  String(s || '')
    .trim()
    .toUpperCase();
const setProp = (t, k, v) => t.props.set(k.toLowerCase(), Array.isArray(v) ? v.map(String) : [String(v)]);
const label = t => db.t(t?.str('Text_ID')) || t?.name || '';

// How many more units than its stock company a design may have.
// (no value cap: a stronger company costs more and takes more population instead)
export const COMPANY_COUNT_CAP = 1.5;
export const MAX_SQUAD = 12;
export const MAX_MEMBER_TYPES = 3;
export const GROUND_SYSTEMS = {
  armor: { label: 'Armor', props: ['Tactical_Health'], step: 0.15 },
  engines: { label: 'Speed', props: ['Max_Speed'], step: 0.1 },
  shields: { label: 'Shields', props: ['Shield_Points', 'Shield_Refresh_Rate'], step: 0.15, needs: 'Shield_Points' }
};
export const GROUND_SYSTEM_MIN = -2;
export const GROUND_SYSTEM_MAX = 3;
const SYSTEM_VALUE = 0.12; // a level adds or takes this share of a member's value
const ABILITY_VALUE = 0.15;
export const MAX_GROUND_ABILITIES = 2;
// The weapon a ground unit fires lives on the unit itself.
const WEAPON_FIELDS = [
  'Projectile_Types',
  'Projectile_Fire_Pulse_Count',
  'Projectile_Fire_Pulse_Delay_Seconds',
  'Projectile_Fire_Recharge_Seconds',
  'Targeting_Max_Attack_Distance',
  'Targeting_Min_Attack_Distance'
];
// Abilities that work on any unit of the class (no special model, animation or part). Others (an AT-AT deploying
// troops, a Snowspeeder's tow cable, jet packs, hero powers) stay with the units built for them.
const SAFE_ABILITIES = {
  infantry: new Set([
    'SPREAD_OUT',
    'STICKY_BOMB',
    'UNTARGETED_STICKY_BOMB',
    'STIM_PACK',
    'SPRINT',
    'PROXIMITY_MINES',
    'STEALTH',
    'FOW_REVEAL_PING'
  ]),
  vehicle: new Set([
    'HUNT',
    'POWER_TO_WEAPONS',
    'MISSILE_SHIELD',
    'LASER_DEFENSE',
    'BARRAGE',
    'SELF_DESTRUCT',
    'FOW_REVEAL_PING',
    'STEALTH'
  ]),
  air: new Set(['HUNT', 'FOW_REVEAL_PING'])
};
const ABILITY_LABELS = {
  SPREAD_OUT: 'Spread out',
  STICKY_BOMB: 'Thermal detonator',
  UNTARGETED_STICKY_BOMB: 'Thermal detonator',
  STIM_PACK: 'Stim pack',
  SPRINT: 'Sprint',
  PROXIMITY_MINES: 'Proximity mines',
  STEALTH: 'Stealth',
  FOW_REVEAL_PING: 'Sensor ping',
  HUNT: 'Hunt',
  POWER_TO_WEAPONS: 'Power to weapons',
  MISSILE_SHIELD: 'Missile shield',
  LASER_DEFENSE: 'Point defense',
  BARRAGE: 'Barrage',
  SELF_DESTRUCT: 'Self-destruct'
};

// ---- what can be designed ----
const members = t => t.list('Company_Units').filter(n => !/^\d+$/.test(n) && db.type(n));
export const unitClass = t => {
  const c = t.categories();
  if (c.has('INFANTRY')) return 'infantry';
  if (c.has('AIR')) return 'air';
  return 'vehicle';
};
export function companyClass(t) {
  const cls = [...new Set(members(t).map(n => unitClass(db.type(n))))];
  return cls.length === 1 ? cls[0] : null;
}
export const isDesignableCompany = t =>
  !!t &&
  t.has('Company_Units') &&
  t.bool('Build_Tab_Land_Units') &&
  t.num('Build_Cost_Credits', 0) > 0 &&
  !t.bool('Is_Named_Hero') &&
  !t.bool('Cinematic_Object_Only') &&
  t.num('Tech_Level', 0) <= 5 &&
  !(t.bool('Build_Initially_Locked') && !t.bool('Build_Can_Be_Unlocked_By_Slicer')) &&
  !t.str('Ship_Design_Id') &&
  t.num('Build_Limit_Current_Per_Player', -1) < 0 &&
  t.num('Build_Limit_Lifetime_Per_Player', -1) < 0 &&
  members(t).length > 0 &&
  !!companyClass(t) &&
  members(t).every(n => !db.type(n).bool('Is_Named_Hero'));

const has = (list, t) => (list || []).some(n => up(n) === up(t.name));
const ofFaction = (t, f) => t.list('Affiliation').some(a => up(a) === up(f));
// Companies a player can design on now (same research rules as ship hulls: the mod's own gating decides).
export function designableCompanies(player) {
  return [...db.types.values()].filter(
    t =>
      isDesignableCompany(t) &&
      ofFaction(t, player.faction) &&
      t.num('Tech_Level', 0) <= (player.tech ?? 99) &&
      !has(player.lockedTypes, t) &&
      !has(player.disabledTypes, t) &&
      !(t.bool('Build_Initially_Locked') && !has(player.unlockedTypes, t))
  );
}

// A unit's value: what one of it costs inside the company it comes from (company price ÷ member count).
const unitValues = new Map();
function companiesOf(faction) {
  return [...db.types.values()].filter(t => isDesignableCompany(t) && (!faction || ofFaction(t, faction)));
}
// Its population share comes from the same company (company population ÷ member count).
function unitShare(unit) {
  const k = up(unit.name);
  if (!unitValues.has(k)) {
    let best = null;
    for (const c of companiesOf(null)) {
      const m = members(c);
      if (m.some(n => up(n) === k)) {
        const v = c.num('Build_Cost_Credits', 0) / m.length;
        if (!best || v < best.value) best = { value: v, pop: c.num('Population_Value', 1) / m.length };
      }
    }
    unitValues.set(k, best || { value: 10, pop: 0.1 });
  }
  return unitValues.get(k);
}
export const unitValue = unit => unitShare(unit).value;
export const unitPop = unit => unitShare(unit).pop;

// Units a player can put in companies: members of the companies they can design on, by class.
export function memberCatalog(faction, player = null) {
  const src = player ? designableCompanies(player) : companiesOf(faction);
  const out = new Map();
  for (const c of src)
    for (const n of members(c)) {
      const t = db.type(n);
      if (!out.has(up(t.name)))
        out.set(up(t.name), { unit: t.name, label: label(t), cls: unitClass(t), value: unitValue(t), from: label(c) });
    }
  return [...out.values()].sort((a, b) => a.cls.localeCompare(b.cls) || a.value - b.value);
}

const unitDps = t => {
  const proj = db.type(t.list('Projectile_Types')[0]);
  if (!proj) return 0;
  return (
    (proj.num('Projectile_Damage', 0) * Math.max(1, t.num('Projectile_Fire_Pulse_Count', 1))) /
    Math.max(0.1, t.num('Projectile_Fire_Recharge_Seconds', 1))
  );
};
// Weapons a member can take: the weapons of other units of its class the player can field.
export function weaponCatalog(faction, player = null) {
  return memberCatalog(faction, player)
    .map(m => db.type(m.unit))
    .filter(t => t.list('Projectile_Types').length)
    .map(t => ({
      donor: t.name,
      // projectiles rarely have a display name: name the weapon after the unit that carries it
      label: (n => (n && !/^none$/i.test(n) ? n : `${label(t)} weapon`))(label(db.type(t.list('Projectile_Types')[0]))),
      from: label(t),
      cls: unitClass(t),
      dps: unitDps(t),
      range: t.num('Targeting_Max_Attack_Distance', 0)
    }));
}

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
    from: label(t),
    cls: unitClass(t),
    ua,
    spec: specOf(t, ua)
  };
};
export const memberAbilities = unit => unitAbilities(unit).map(ua => abilityEntry(unit, ua));
// Abilities a member of a class can take, from the faction's units of that class (safe kinds only).
export function groundAbilityCatalog(faction, player = null) {
  const out = new Map();
  for (const m of memberCatalog(faction, player)) {
    const t = db.type(m.unit);
    for (const ua of unitAbilities(t)) {
      const e = abilityEntry(t, ua);
      if (!SAFE_ABILITIES[e.cls]?.has(e.kind)) continue;
      const k = e.cls + '|' + e.kind;
      if (!out.has(k)) out.set(k, e);
    }
  }
  return [...out.values()];
}
const groundAbilityByKey = key => {
  const [donor, kind] = String(key).split(':');
  const t = db.type(donor);
  const ua = t && unitAbilities(t).find(u => up(u.val('Type')) === up(kind));
  return ua ? abilityEntry(t, ua) : null;
};

// ---- a design's members ----
// The stock composition of a company: [{ unit, count }] in first-seen order.
export function stockMembers(company) {
  const out = [];
  for (const n of members(company)) {
    const name = db.type(n).name,
      e = out.find(x => x.unit === name);
    if (e) e.count++;
    else out.push({ unit: name, count: 1 });
  }
  return out;
}
export const designMembers = design => design.members ?? stockMembers(db.type(design.base));
const changed = m => !!(m.weapon || (m.systems && Object.values(m.systems).some(Boolean)) || m.abilities);

// A member's value with its changes, and the problems with them.
function memberStats(m, cls, owner, problems, i) {
  const unit = db.type(m.unit);
  const bad = why => problems.push(`${label(unit) || m.unit}: ${why}`);
  if (!unit) {
    problems.push(`Unit ${m.unit} not found`);
    return { value: 0 };
  }
  if (unitClass(unit) !== cls) bad(`not a ${cls} unit`);
  if (owner && !ofFaction(unit, owner)) bad(`not a ${owner} unit`);
  if (!Number.isInteger(m.count) || m.count < 1) bad('count must be 1 or more');
  let f = 1;
  if (m.weapon) {
    const d = db.type(m.weapon);
    if (!d || !d.list('Projectile_Types').length) bad(`no weapon on ${m.weapon}`);
    else if (unitClass(d) !== cls) bad(`a ${unitClass(d)} weapon does not fit a ${cls} unit`);
    else if (owner && !ofFaction(d, owner)) bad(`not a ${owner} weapon`);
    else {
      const own = unitDps(unit);
      f *= own > 0 ? Math.max(0.25, Math.min(4, unitDps(d) / own)) : 1;
    }
  }
  for (const [k, sys] of Object.entries(GROUND_SYSTEMS)) {
    const lv = m.systems?.[k] ?? 0;
    if (!Number.isInteger(lv) || lv < GROUND_SYSTEM_MIN || lv > GROUND_SYSTEM_MAX)
      bad(`${sys.label} level ${GROUND_SYSTEM_MIN} to +${GROUND_SYSTEM_MAX}`);
    else if (lv && sys.needs && !(unit.num(sys.needs, 0) > 0)) bad(`has no ${sys.label.toLowerCase()} to change`);
    else f *= 1 + lv * SYSTEM_VALUE;
  }
  let abilities = null;
  if (m.abilities) {
    const stock = memberAbilities(unit);
    abilities = [];
    for (const key of m.abilities) {
      const e = groundAbilityByKey(key);
      if (!e) {
        bad(`ability ${key} not found`);
        continue;
      }
      const isStock = stock.some(s => s.ua === e.ua);
      if (!isStock && !SAFE_ABILITIES[cls]?.has(e.kind)) bad(`${e.label} only works on its own units`);
      if (!isStock && e.cls !== cls) bad(`${e.label} is a ${e.cls} ability`);
      if (abilities.some(x => x.kind === e.kind)) bad(`${e.label} only once`);
      abilities.push(e);
    }
    const cap = Math.max(MAX_GROUND_ABILITIES, stock.length);
    if (abilities.length > cap) bad(`at most ${cap} abilities`);
    const added = abilities.filter(e => !stock.some(s => s.ua === e.ua)).length,
      removed = stock.filter(s => !abilities.some(e => e.ua === s.ua)).length;
    f *= Math.max(0.5, 1 + (added - removed) * ABILITY_VALUE);
  }
  return { value: unitValue(unit) * f, factor: f, abilities, unit };
}

export function groundStats(design) {
  const base = db.type(design.base);
  if (!base || !isDesignableCompany(base)) return { error: 'Unknown company ' + design.base, problems: ['Unknown company'], valid: false };
  const cls = companyClass(base);
  const problems = [];
  const list = designMembers(design);
  if (!list.length) problems.push('A company needs at least one unit');
  if (list.length > MAX_MEMBER_TYPES) problems.push(`At most ${MAX_MEMBER_TYPES} kinds of unit`);
  if (new Set(list.map(m => up(m.unit))).size !== list.length) problems.push('Each unit type once (set its count instead)');
  const stock = stockMembers(base);
  const stockCount = stock.reduce((a, m) => a + m.count, 0),
    stockValue = stock.reduce((a, m) => a + m.count * unitValue(db.type(m.unit)), 0);
  const ms = list.map((m, i) => memberStats(m, cls, design.owner, problems, i));
  const count = list.reduce((a, m) => a + (m.count || 0), 0),
    value = list.reduce((a, m, i) => a + (m.count || 0) * ms[i].value, 0);
  const maxCount = Math.ceil(stockCount * COMPANY_COUNT_CAP);
  if (count > maxCount) problems.push(`At most ${maxCount} units in this company`);
  const squad = design.squadSize ?? base.num('Max_Squad_Size', 0);
  if (design.squadSize !== undefined) {
    if (cls !== 'infantry') problems.push('Only infantry companies set a squad size');
    else if (!Number.isInteger(squad) || squad < 1 || squad > MAX_SQUAD) problems.push(`Squad size 1 to ${MAX_SQUAD}`);
  }
  const stockCost = base.num('Build_Cost_Credits', 0),
    stockTime = base.num('Build_Time_Seconds', 0);
  const ratio = stockValue > 0 ? value / stockValue : 1;
  const cost = Math.max(1, Math.round(stockCost * ratio)),
    time = Math.max(1, Math.round(stockTime * ratio));
  // Population: each unit brings its share of its home company's (18 stormtroopers of a 1-pop company = 1; one dark
  // trooper of a 3-man 1-pop company = 1/3), rounded up, never below the stock company's.
  const stockPop = base.num('Population_Value', 1),
    pop = Math.max(
      stockPop,
      Math.ceil(list.reduce((a, m) => a + (m.count || 0) * (db.type(m.unit) ? unitPop(db.type(m.unit)) : 0), 0) - 1e-6)
    );
  return {
    base,
    cls,
    list,
    members: ms,
    count,
    value,
    stockValue,
    stockCount,
    maxCount,
    squad,
    cost,
    time,
    pop,
    stockPop,
    problems,
    valid: !problems.length
  };
}

// ---- types ----
export const groundTypeName = design => `CUSTOM_${up(design.base)}_${up(design.id)}`;
const textId = design => `TEXT_${groundTypeName(design)}`;

export function buildGroundTypes(design) {
  const s = groundStats(design);
  if (!s.valid) throw new Error(s.problems.join('; '));
  const name = groundTypeName(design);
  const types = [],
    listNames = [];
  s.list.forEach((m, i) => {
    let unitName = db.type(m.unit).name;
    if (changed(m)) {
      const unit = db.type(m.unit);
      const v = new ObjType(unit.tag, `${name}_M${i}`);
      v.parent = unit;
      setProp(v, 'Variant_Of_Existing_Type', unit.name);
      setProp(v, 'Ship_Design_Id', design.id); // counts as its unit for buffs, locks and ability targets
      if (m.weapon) {
        const d = db.type(m.weapon);
        for (const k of WEAPON_FIELDS) {
          const raw = d.raw(k);
          if (raw?.length) setProp(v, k, raw);
          else if (k !== 'Projectile_Types') setProp(v, k, '');
        }
      }
      for (const [k, sys] of Object.entries(GROUND_SYSTEMS)) {
        const lv = m.systems?.[k] || 0;
        if (!lv) continue;
        for (const p of sys.props) {
          const val = unit.num(p, NaN);
          if (Number.isFinite(val)) setProp(v, p, val * (1 + lv * sys.step));
        }
      }
      if (s.members[i].abilities) {
        const passive = unit.sub('Abilities').flatMap(b => b.children);
        const activated = new Set(
          memberAbilities(unit)
            .map(e => e.spec)
            .filter(Boolean)
        );
        const uad = new XNode('Unit_Abilities_Data', {}),
          abs = new XNode('Abilities', {});
        uad.children = s.members[i].abilities.map(e => e.ua);
        abs.children = [...passive.filter(x => !activated.has(x)), ...s.members[i].abilities.map(e => e.spec).filter(Boolean)];
        v.subs.set('unit_abilities_data', [uad]);
        v.subs.set('abilities', [abs]);
      }
      const power = unit.num('AI_Combat_Power', 0);
      if (power > 0) setProp(v, 'AI_Combat_Power', Math.max(1, Math.round(power * s.members[i].factor)));
      types.push(v);
      unitName = v.name;
    }
    for (let k = 0; k < m.count; k++) listNames.push(unitName);
  });
  const c = new ObjType(s.base.tag, name);
  c.parent = s.base;
  setProp(c, 'Variant_Of_Existing_Type', s.base.name);
  setProp(c, 'Company_Units', listNames);
  if (s.cls === 'infantry' && design.squadSize !== undefined) setProp(c, 'Max_Squad_Size', design.squadSize);
  setProp(c, 'Build_Cost_Credits', s.cost);
  setProp(c, 'Build_Time_Seconds', s.time);
  if (s.pop !== s.stockPop) setProp(c, 'Population_Value', s.pop);
  setProp(c, 'Text_ID', textId(design));
  setProp(c, 'Ship_Design_Id', design.id);
  if (design.owner) setProp(c, 'Affiliation', design.owner);
  if (design.retired) setProp(c, 'Build_Tab_Land_Units', 'No');
  return { type: c, types: [c, ...types], text: { [textId(design)]: design.name || name }, stats: s };
}

// Names a ground design registers (for unregistering).
export const groundTypeNames = design => {
  const name = groundTypeName(design);
  return [name, ...[...db.types.keys()].filter(k => k.startsWith(up(name) + '_M') && /^_M\d+$/.test(k.slice(up(name).length)))];
};
export const groundTextId = textId;
