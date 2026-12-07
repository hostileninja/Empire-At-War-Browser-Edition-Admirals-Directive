// Ship builder: a space ship's or station's description is its numbers, in place of the game's text: hull, shield,
// weapons with their counts, and fighters as "launched at once / held in reserve". Fighter squadrons and ground units
// keep their own descriptions (null here).
import { db, spawnList } from '../gamedata.js';
import { spaceHullHealth, companySpaceUnits } from './sim.js';
import { componentLabel } from './shipdesign.js';

const SHIP_CATEGORIES = ['CORVETTE', 'FRIGATE', 'CAPITAL', 'SUPER'];
const isSpaceShip = t => {
  if (!t || t.has('Squadron_Units') || t.has('Company_Units')) return false;
  if (t.tag.toLowerCase() === 'starbase') return true;
  const categories = t.categories();
  return t.has('Space_Model_Name') && SHIP_CATEGORIES.some(c => categories.has(c));
};

// The ship a type stands for: itself, or the flagship of a hero's team.
export function statsShip(type) {
  if (isSpaceShip(type)) return type;
  if (!type?.has('Company_Units')) return null;
  const ships = companySpaceUnits(type).filter(isSpaceShip);
  return ships.length === 1 && !type.list('Company_Transport_Unit').length ? ships[0] : null;
}

const nameOf = t => {
  const craft = db.type(t.list('Squadron_Units')[0]) || t;
  return db.t(craft.str('Text_ID')) || craft.name.replace(/_/g, ' ');
};
const counted = names => {
  const out = new Map();
  for (const n of names) out.set(n, (out.get(n) || 0) + 1);
  return [...out].map(([name, n]) => `• ${name} x${n}`);
};

function weapons(ship) {
  const names = ship
    .list('HardPoints')
    .map(n => db.hardpoint(n))
    .filter(h => h && (db.type(h.str('Fire_Projectile_Type')) || /TRACTOR|GRAVITY/i.test(h.str('Type'))))
    .map(componentLabel);
  if (names.length) return counted(names);
  // a ship whose guns are on the hull itself, with no hardpoints to count
  const own = [...new Set(ship.list('Projectile_Types').map(n => db.type(n)).filter(Boolean))];
  return own.map(p => `• ${/ION/i.test(p.name) ? 'Ion cannons' : /MISSILE|ROCKET/i.test(p.name) ? 'Missiles' : /TORPEDO/i.test(p.name) ? 'Torpedoes' : 'Laser cannons'}`);
}

// One line per fighter type: launched at once / in reserve behind them.
function fighters(ship, tech) {
  const byName = new Map();
  for (const e of spawnList(ship, tech)) {
    const name = nameOf(e.type),
      row = byName.get(name) || { start: 0, reserve: 0 };
    row.start += e.start;
    row.reserve = e.remaining < 0 || row.reserve < 0 ? -1 : row.reserve + e.remaining - e.start;
    byName.set(name, row);
  }
  return [...byName].map(([name, r]) => `• ${name} ${r.start}/${r.reserve < 0 ? 'unlimited' : r.reserve}`);
}

export function shipStats(type, tech = 1) {
  const ship = statsShip(type);
  if (!ship) return null;
  const level = Number.isFinite(+tech) ? Math.max(0, Math.min(5, Math.floor(+tech))) : 1;
  const lines = [`Hull: ${Math.round(spaceHullHealth(ship, 0))}`, `Shield: ${Math.round(ship.num('Shield_Points', 0))}`];
  const guns = weapons(ship),
    wing = fighters(ship, level);
  lines.push(...(guns.length ? ['Weapons:', ...guns] : ['Weapons: none']));
  if (wing.length) lines.push('Fighters (launched/reserve):', ...wing);
  return lines;
}
