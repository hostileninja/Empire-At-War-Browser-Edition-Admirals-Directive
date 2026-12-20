// Ship builder refits: turn ships you already own into another variant of the same hull (the stock ship or any of
// your designs on it) at a shipyard that could build that variant. A refit is a production job at the planet; when
// it completes, the ship (found by its galactic id) takes the new type. If it has left orbit or died by then, the
// job is refunded (galacticproduction.js stepProduction).
import { db } from '../gamedata.js';
import { designHull } from './shiphooks.js';
import { availableUnits, productionBlock, productionContext, productionCost, productionTime, payAsYouGo } from './galacticproduction.js';
import { adjustCredits } from './galacticeconomy.js';

// A refit costs the price difference (never negative) plus labor, and part of the new variant's build time.
export const REFIT_LABOR_SHARE = 0.1;
export const REFIT_TIME_SHARE = 0.5;

const up = s => String(s || '').toUpperCase();
const playerOf = (g, owner) => g.players.find(p => p.faction === owner);

// The owner's ships in orbit of a planet (not moving, not transports carrying troops).
export function shipsInOrbit(g, planet, owner) {
  return g.fleets
    .filter(f => f.planet === planet && !f.leg && f.owner === owner)
    .flatMap(f => f.units.filter(u => !u.dead && !u.carries && u.type && db.type(u.type.name)))
    .filter(u => !!u.type.str('Space_Model_Name'));
}

const refitting = (p, nid) => (p.production?.space || []).some(q => q.refit?.nid === nid);

// What a ship can be refitted into at this planet: variants of its hull the planet can build now.
export function refitOptions(g, planet, owner, record) {
  const hull = designHull(record.type);
  const buildable = availableUnits(g, planet, owner, 'space', undefined, true); // a limited hull can still change variant at its limit
  return buildable.filter(t => t !== record.type && designHull(t) === hull && !t.bool('Cinematic_Object_Only'));
}

export function refitQuote(g, planet, owner, record, to) {
  const p = g.planets[planet],
    context = productionContext(g, p, owner);
  const newCost = productionCost(g, p, owner, to, context),
    oldCost = productionCost(g, p, owner, record.type, context);
  const cost = Math.max(0, newCost - oldCost) + Math.round(newCost * REFIT_LABOR_SHARE);
  const time = Math.max(1, Math.round(productionTime(g, p, owner, to, context) * REFIT_TIME_SHARE));
  return { cost, time, newCost, oldCost };
}

// A planet's own station can be refitted too: into a station design of the same level, or back to stock.
const stationOwned = (p, owner) => !!p?.station && (p.stationOwner || p.owner) === owner;
const stationRefitting = p => (p.production?.space || []).some(q => q.refit?.station);
export function stationRefitOptions(g, planet, owner) {
  const p = g.planets[planet];
  if (!stationOwned(p, owner)) return [];
  const hull = designHull(p.station);
  return [...db.types.values()].filter(
    t =>
      t !== p.station &&
      designHull(t) === hull &&
      (t === hull || (t.str('Ship_Design_Id') && t.bool('Build_Tab_Space_Station') && t.list('Affiliation').some(a => up(a) === up(owner))))
  );
}

// Every refit the owner could start at a planet: [{ record, options: [{ type, cost, time }] }].
export function refitCandidates(g, planet, owner) {
  const p = g.planets[planet];
  if (!p || p.owner !== owner) return [];
  const out = shipsInOrbit(g, planet, owner)
    .filter(r => !refitting(p, r.nid))
    .map(record => ({
      record,
      options: refitOptions(g, planet, owner, record).map(type => ({ type, ...refitQuote(g, planet, owner, record, type) }))
    }));
  if (stationOwned(p, owner) && !stationRefitting(p)) {
    const record = { type: p.station, station: true };
    out.push({
      record,
      options: stationRefitOptions(g, planet, owner).map(type => ({ type, ...refitQuote(g, planet, owner, record, type) }))
    });
  }
  return out.filter(c => c.options.length);
}

// Queue a refit. Returns null on success or the reason it can't.
export function queueRefit(g, planet, owner, record, to) {
  const p = g.planets[planet];
  if (!p || p.owner !== owner) return 'Requires an owned production planet';
  if (record.station) {
    if (!stationOwned(p, owner) || p.station !== record.type) return 'That is not this planet’s station';
    if (stationRefitting(p)) return 'Already being refitted';
    if (!stationRefitOptions(g, planet, owner).includes(to)) return 'Not a variant of this station';
    const { cost, time } = refitQuote(g, planet, owner, record, to);
    const payg = payAsYouGo(g, owner);
    if (!payg) {
      if (Math.trunc(playerOf(g, owner).credits) < cost) return 'TEXT_PRODUCTION_INSUFFICIENT_FUNDS';
      adjustCredits(g, owner, -cost);
    }
    p.production.space.push({
      type: to,
      owner,
      cost,
      total: time,
      left: time,
      refit: { station: true, from: record.type.name },
      ...(payg ? { payg: true, paid: 0 } : {})
    });
    return null;
  }
  if (!shipsInOrbit(g, planet, owner).includes(record)) return 'The ship must be in orbit here';
  if (refitting(p, record.nid)) return 'Already being refitted';
  if (designHull(to) !== designHull(record.type)) return 'A refit keeps the hull';
  if (!refitOptions(g, planet, owner, record).includes(to)) return 'This shipyard cannot build that variant';
  const why = productionBlock(g, planet, owner, to, productionContext(g, p, owner));
  // the ship already exists: population and the variant's own build limits don't apply to a refit
  if (why && why !== 'TEXT_PRODUCTION_POP_CAP_REACHED') return why;
  const { cost, time } = refitQuote(g, planet, owner, record, to);
  const payg = payAsYouGo(g, owner);
  if (!payg) {
    if (Math.trunc(playerOf(g, owner).credits) < cost) return 'TEXT_PRODUCTION_INSUFFICIENT_FUNDS';
    adjustCredits(g, owner, -cost);
  }
  p.production.space.push({
    type: to,
    owner,
    cost,
    total: time,
    left: time,
    refit: { nid: record.nid, from: record.type.name },
    ...(payg ? { payg: true, paid: 0 } : {})
  });
  return null;
}

export const refitLabel = q => `Refit → ${db.t(q.type.str('Text_ID')) || q.type.name}`;
export const isRefit = q => !!q?.refit;
