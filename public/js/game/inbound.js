// Fleet reinforcements in galactic conquest: a fleet already on its way to a planet joins a space battle there, later
// the further out it is. Fleets too far away stay in transit and arrive on the galaxy map as usual. Single player only:
// network games keep the original rule (the first fleet to arrive pulls the others in at once).
//
//   battle start   inboundField   — which travelling fleets can make it, and when (goes into the battle set-up)
//                  placeInbound   — where each will jump in
//   each step      stepInbound    — ships jump in; over the population cap they wait in the reinforcement pool
//   battle end     inboundResult  — which ships showed up
//                  landArrived    — the galaxy puts those fleets in orbit; the rest keep flying
//   auto-resolve   joinNearby     — there is no clock, so only fleets about to arrive take part
import { db } from '../gamedata.js';
import { LOGIC_FPS, baseSpeed, legFactor, blocks, arrivalSlot } from './fleets.js';
import { shipOwner } from './galacticowner.js';
import { carriedCompany, companySpaceForm, spaceBattleType } from './invasion.js';
import { ridesFlagship } from './campaignbattle.js';
import { conditionField, applyCondition } from './shipcondition.js';
import { takeRank } from './shipxp.js';
import { takeUnitName, unitNameField } from './unitnames.js';
import { reinforcePop } from './sim.js';
import { isTacticalSuperweapon } from './tacticalsuperweapon.js';
import { battleGid } from './battleunits.js';

// Fleets this many seconds of galaxy travel away (or closer) can join a battle that is fought out.
export const JOIN_WINDOW = 30;
// Each of those seconds is this many seconds of battle: the last arrive 5 minutes in.
export const BATTLE_PER_SECOND = 10;
// An auto-resolved battle takes only fleets this close.
export const AUTO_WINDOW = 5;
// How far behind its side's own position a late fleet jumps in.
const BEHIND = 900,
  SPACING = 420;

const distance = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

// Seconds of galaxy travel until a fleet reaches planet `p`, or Infinity if it is not going there or will be stopped
// on the way.
export function etaTo(g, f, p) {
  const L = f.leg;
  if (!L || f.dest !== p || !(L.speed > 0)) return Infinity;
  const gone = L.t ?? distance(L.from, f.pos) / L.speed;
  let frames = Math.max(0, Math.max(1, Math.floor(distance(L.from, L.to) / L.speed - 2) + 1) - gone);
  let at = L.b;
  for (const next of (f.path || []).slice(1)) {
    if (blocks(g, at, f.owner, f)) return Infinity;
    const a = g.planets[at],
      b = g.planets[next],
      speed = baseSpeed(f) * legFactor(g, at, next, f.owner);
    if (!(speed > 0)) return Infinity;
    frames += Math.max(0, distance(a.pos, b.pos) - (a.radius || 0) - (b.radius || 0)) / speed;
    at = next;
  }
  return at === p ? frames / LOGIC_FPS : Infinity;
}

// The travelling fleets of either side that reach `p` within `window` seconds, soonest first.
export function inboundFleets(g, p, sides, window) {
  return g.fleets
    .map((f, index) => ({ f, index, eta: sides.includes(f.owner) && f.units.length && f.raid === undefined ? etaTo(g, f, p) : Infinity }))
    .filter(x => x.eta <= window)
    .sort((a, b) => a.eta - b.eta || a.index - b.index);
}

// The battle set-up's `inbound` list: per fleet, its side, when it arrives (battle seconds) and its ships.
export function inboundField(game, b) {
  if (game.net || b.linked || b.mode === 'land') return {};
  const g = game.galaxy,
    out = [];
  for (const { f, index, eta } of inboundFleets(g, b.p, [b.attacker, b.defender], JOIN_WINDOW)) {
    if (f.units.some(u => isTacticalSuperweapon(u.type))) continue; // a superweapon only comes in at the start of a battle
    const units = f.units.flatMap((u, ui) => {
      if (shipOwner(u, f) !== f.owner) return [];
      // the same battle form a fleet that is there from the start takes (galactic.js battleSetup)
      const type = spaceBattleType(u),
        company = carriedCompany(u);
      return {
        gid: index + ':' + ui,
        nid: u.nid, // the result finds the ship by this (battleunits.js)
        type: type.name,
        ...(type === u.type ? conditionField(u) : {}),
        ...unitNameField(u),
        ...(company && (companySpaceForm(company) === type || ridesFlagship(company)) ? { company: company.name } : {}),
        pathfinder: false
      };
    });
    if (units.length) out.push({ side: f.owner === b.attacker ? 'attacker' : 'defender', at: Math.max(1, Math.round(eta * BATTLE_PER_SECOND)), units });
  }
  return out.length ? { inbound: out } : {};
}

// Where each late fleet jumps in: behind where its side started, side by side. Saved with the battle set-up.
export function placeInbound(w, cb, anchors) {
  const count = {};
  for (const wave of cb.inbound || []) {
    const s = cb[wave.side],
      a = anchors[s.team],
      facing = Math.atan2(a.toward.y - a.y, a.toward.x - a.x),
      n = (count[wave.side] = (count[wave.side] || 0) + 1) - 1,
      across = (n % 2 ? 1 : -1) * Math.ceil(n / 2) * SPACING * 3;
    wave.entry = {
      x: a.x - Math.cos(facing) * BEHIND - Math.sin(facing) * across,
      y: a.y - Math.sin(facing) * BEHIND + Math.cos(facing) * across,
      facing
    };
  }
}

const within = (v, lo, hi) => (Number.isFinite(lo) && Number.isFinite(hi) ? Math.max(lo, Math.min(hi, v)) : v);

function jumpIn(game, wave) {
  const w = game.world,
    book = game.campaignBook,
    s = game.setup.campaign[wave.side],
    team = w.teams[s.team],
    p = team.players.find(x => x.human) || team.players[0],
    { x, y, facing } = wave.entry;
  let placed = 0,
    spawned = 0;
  for (const record of wave.units) {
    const type = db.type(record.type),
      company = record.company && db.type(record.company);
    book.arrived.push(record.gid);
    if (!type) {
      book.absent.push(record.gid);
      continue;
    }
    const u = { ...record, type, ...(company ? { companyType: company } : {}) };
    s.units.push(u);
    if (w.popRoom(p) < reinforcePop(type)) {
      // no room under the population cap: it waits to be called in, like the rest of the reserve
      p.reinforcements.push(type);
      if (company) w.carryOnArrival?.(p, type, company);
      if (!p.human) (p.aiPool ||= []).push({ type, owner: null });
      book.waiting.push({ ...u, team: s.team });
      continue;
    }
    const row = Math.floor(placed / 4),
      across = ((placed % 4) - 1.5) * SPACING,
      px = within(x - Math.cos(facing) * row * SPACING - Math.sin(facing) * across, w.min?.x, w.max?.x),
      py = within(y - Math.sin(facing) * row * SPACING + Math.cos(facing) * across, w.min?.y, w.max?.y),
      e = w.spawn(type, p, px, py, facing, { hyperspace: true });
    placed++;
    if (!e) {
      book.absent.push(record.gid);
      continue;
    }
    spawned++;
    book.entity.set(record.gid, e);
    applyCondition(w, e, u.cond);
    takeUnitName(e, u.unitName);
    takeRank(e, u);
    if (company) w.carryBonuses?.(company, p, e);
    w.recountPop();
  }
  const sound = p.faction?.str('Reinforcements_Enroute_SFXEvent');
  if (spawned && sound) w.audio?.playFor?.(p, sound);
}

// One battle step: whatever is due jumps in. Nothing arrives once the battle is being decided.
export function stepInbound(game) {
  const cb = game.setup.campaign,
    book = game.campaignBook;
  if (!cb?.inbound || !book || game.over || game.tacticalVictory?.winner) return;
  const arrived = (book.arrived ||= []);
  for (const wave of cb.inbound) if (game.world.time >= wave.at && !arrived.includes(wave.units[0].gid)) jumpIn(game, wave);
}

export const inboundResult = book => (book.arrived?.length ? { arrived: book.arrived.slice() } : {});

function intoOrbit(g, f, p) {
  f.slot = f.destinationSlot ?? arrivalSlot(g, f, p);
  delete f.destinationSlot;
  f.leg = null;
  f.path = [];
  f.planet = p;
}

// The galaxy takes the battle result: the fleets that showed up are now in orbit. Run before the result's losses are
// applied. `gids` (battleunits.js) finds the ships by unit id; without it, ids are places ("fleet:unit").
// Returns the fleets moved.
export function landArrived(game, r, gids = null) {
  const g = game.galaxy,
    moved = [];
  if (r?.mode === 'land' || !g.planets[r?.planet]) return moved;
  const arrived = new Set(r.arrived || []);
  g.fleets.forEach((f, fi) => {
    if (!f.leg || f.dest !== r.planet || !f.units.some((u, ui) => arrived.has(battleGid(gids, u, fi + ':' + ui)))) return;
    intoOrbit(g, f, r.planet);
    moved.push(f);
    game.story?.fleetEntered?.(f, g.planets[r.planet]);
  });
  return moved;
}

// Before an auto-resolved space battle: fleets about to arrive take part from the start.
export function joinNearby(game, p, sides) {
  const g = game.galaxy,
    moved = [];
  if (game.net) return moved;
  for (const { f } of inboundFleets(g, p, sides, AUTO_WINDOW)) {
    intoOrbit(g, f, p);
    moved.push(f);
    game.story?.fleetEntered?.(f, g.planets[p]);
  }
  return moved;
}
