// Boarding actions, phase 1: see docs/boarding/DESIGN.md. The interior fight is abstract (head counts and rooms).
// Everything here runs where the battle is simulated and draws only on simRandom. A ship builder design carries
// boarding craft in its hangar (type property Boarding_Craft = number of wings); the Board command sends one wing.
import { db } from '../gamedata.js';
import { simRandom } from './simrandom.js';
import { arcAt, ARCS } from './shieldarcs.js';
import { applyCondition, readCondition } from './shipcondition.js';
import { BOARDING_CRAFT } from './shipdesign.js';

export const BOARDING = {
  boardableClasses: ['CAPITAL', 'SUPER'],
  launchRange: 2500, // world units between the carrier and the target
  launchCooldown: 10, // s between wings from one carrier
  craftPerLaunch: 2,
  troopsPerCraft: 10,
  craftSpeed: 220, // world units per second
  shieldGate: 0.1, // to cut a first breach the facing shield arc must be at or below this share
  breachTime: 6, // s from docking to troops inside
  crewPerHealth: 1 / 300, // defenders per point of maximum hull
  crewMin: 10,
  crewMax: 60,
  casualtyRate: 0.04, // losses per second per opposing soldier
  defenderEdge: 1.1,
  roomTime: 4, // s to take a room unopposed
  captureCrewShare: 0.1,
  engineRestartTime: 15,
  bridgeFireFactor: 0.5
};

const TICK = 0.5;
const state = w => (w.boarding ||= { list: [], carriers: [], captured: [] });
const isHero = type => type.bool('Is_Named_Hero');
const bayAlive = u => u.hardpoints.some(h => h.kind === 'HARD_POINT_FIGHTER_BAY' && h.alive);
export const wingsLeft = u => u.boardingLeft ?? u.type?.num('Boarding_Craft', 0) ?? 0;
const gone = u => !u || u.dead || u.retreated || !!u.retreatFlight;

// The target's shield on the side facing (x, y), as a share of full.
export function facingShield(target, x, y) {
  if (!(target.maxShield > 0)) return 0;
  if (!target.arcs) return target.shield / target.maxShield;
  const i = arcAt(target, x, y);
  return target.arcs.max[i] > 0 ? target.arcs.cur[i] / target.arcs.max[i] : 0;
}

const breached = (w, target, team) => !!w.boarding?.list.some(b => b.target === target && b.player.team === team && b.lock);

// Why this ship cannot board that one, or null.
export function boardBlock(w, launcher, target) {
  if (!launcher || launcher.dead || launcher.isSquad || !(wingsLeft(launcher) > 0)) return 'No boarding craft left';
  if (!bayAlive(launcher)) return 'Hangar bay destroyed';
  if ((launcher.boardingReady || 0) > w.time) return `Readying craft: ${Math.ceil(launcher.boardingReady - w.time)} s`;
  if (!target || target.dead || target.isSquad || target.player.id < 0 || target.player.team === launcher.player.team)
    return 'Choose an enemy ship';
  if (target.isStation || !BOARDING.boardableClasses.includes(target.sizeClass)) return 'Only capital ships can be boarded';
  if (target.hyper || target.cannotDie || gone(target)) return 'That ship cannot be boarded now';
  if (Math.hypot(target.x - launcher.x, target.y - launcher.y) > BOARDING.launchRange) return 'Too far away';
  // once a craft has cut in, more can follow through the breach whatever the shields do
  if (!breached(w, target, launcher.player.team) && facingShield(target, launcher.x, launcher.y) > BOARDING.shieldGate)
    return 'Shields are up on that side';
  return null;
}

// Rooms in the order boarders take them, from the side they came in. The bridge is last.
function roomsOf(u, side) {
  const guns = ARCS.map(() => []);
  const p = {};
  u.hardpoints.forEach((h, i) => {
    if (!h.isWeapon) return;
    h.worldPos(p);
    guns[arcAt(u, p.x, p.y)].push(i);
  });
  const rooms = [];
  for (let k = 0; k < 4; k++) {
    const a = (side + k) % 4;
    if (guns[a].length) rooms.push({ role: 'weapons', guns: guns[a] });
  }
  const has = kind => u.hardpoints.some(h => h.kind === kind);
  if (has('HARD_POINT_SHIELD_GENERATOR')) rooms.push({ role: 'shields' });
  if (has('HARD_POINT_FIGHTER_BAY')) rooms.push({ role: 'hangar' });
  rooms.push({ role: 'engines' }, { role: 'bridge' });
  return rooms;
}

export const crewOf = u => {
  const full = Math.max(BOARDING.crewMin, Math.min(BOARDING.crewMax, Math.round(u.maxHealth * BOARDING.crewPerHealth)));
  // a battered ship has lost some of its crew
  return Math.max(1, Math.round(full * (0.4 + (0.6 * Math.max(0, u.health)) / u.maxHealth)));
};

// The Board command: one wing from the first selected ship that can send it.
export function boardCommand(w, player, mine, target) {
  let why = 'No boarding craft selected';
  for (const launcher of mine) {
    if (!(wingsLeft(launcher) > 0)) continue;
    why = boardBlock(w, launcher, target);
    if (!why) return launch(w, player, launcher, target);
  }
  return { why };
}

function launch(w, player, launcher, target) {
  const type = db.type(BOARDING_CRAFT);
  if (!type) return { why: 'No boarding craft in this game data' };
  const s = state(w);
  let b = s.list.find(x => x.target === target && x.player.team === player.team);
  if (!b) {
    const side = arcAt(target, launcher.x, launcher.y),
      crew = crewOf(target);
    b = {
      target,
      player,
      craft: [],
      boarders: 0,
      crew,
      crew0: crew,
      rooms: roomsOf(target, side),
      taken: 0,
      progress: 0,
      tick: 0,
      lock: null,
      restart: 0
    };
    s.list.push(b);
  }
  for (let i = 0; i < BOARDING.craftPerLaunch; i++) {
    const off = (i - (BOARDING.craftPerLaunch - 1) / 2) * 60;
    const unit = w.spawn(type, player, launcher.x + off, launcher.y + off, launcher.heading);
    unit.z = launcher.z;
    b.craft.push({ unit, docked: 0, in: false, dx: 0, dy: 0 });
  }
  if (!s.carriers.includes(launcher)) s.carriers.push(launcher);
  launcher.boardingLeft = wingsLeft(launcher) - 1;
  launcher.boardingReady = w.time + BOARDING.launchCooldown;
  return {};
}

export function stepBoarding(w, dt) {
  const s = w.boarding;
  for (let i = 0; i < s.list.length; i++) {
    const b = s.list[i];
    if (stepOne(w, b, dt)) continue;
    end(w, b);
    i--;
  }
}

function end(w, b) {
  b.target.boardingLock = false;
  for (const c of b.craft) if (!c.unit.dead) w.removeUnit(c.unit);
  const list = w.boarding.list;
  list.splice(list.indexOf(b), 1);
}

// A boarded ship cannot jump away: it drops out of its fleet's retreat.
function pin(w, t) {
  t.boardingLock = true;
  if (!w.retreatState?.list.delete(t)) return;
  t.holdFire = undefined;
  t.targetableUnit = t.retreatTarget ?? t.targetableUnit;
  t.retreatTarget = undefined;
}

// The rest of its fleet has jumped: the fight inside is decided now. True: the boarders took the ship (or blew it).
// False: they lost, and it gets away after its fleet.
export function settleRetreat(w, ship) {
  let taken = false;
  for (const b of (w.boarding?.list || []).filter(x => x.target === ship)) {
    for (const c of b.craft)
      if (c.docked > 0 && !c.in && !c.unit.dead) {
        c.in = true;
        b.boarders += BOARDING.troopsPerCraft;
      }
    for (let i = 0; i < 4000 && !taken && b.boarders > 0; i++) {
      fight(w, b, TICK);
      taken = ship.dead;
    }
    end(w, b);
    if (taken) break;
  }
  return taken;
}

// One boarding's step. False when it is over.
function stepOne(w, b, dt) {
  const t = b.target;
  if (gone(t)) return false; // destroyed (everyone inside with it) or already leaving
  const lock = b.lock;
  for (const c of b.craft) {
    const u = c.unit;
    if (u.dead) continue;
    if (c.docked > 0) {
      u.x = t.x + c.dx;
      u.y = t.y + c.dy;
      if (!c.in && (c.docked += dt) >= BOARDING.breachTime) {
        c.in = true;
        b.boarders += BOARDING.troopsPerCraft;
      }
    } else {
      const dx = t.x - u.x,
        dy = t.y - u.y,
        d = Math.hypot(dx, dy),
        reach = Math.max(40, (t.hitRadius || t.radius || 100) * 0.6),
        move = BOARDING.craftSpeed * dt;
      u.heading = Math.atan2(dy, dx);
      if (d > reach + move) {
        u.x += (dx / d) * move;
        u.y += (dy / d) * move;
        u.z += (t.z - u.z) * Math.min(1, dt);
      } else if (b.lock || facingShield(t, u.x, u.y) <= BOARDING.shieldGate) {
        c.docked = dt;
        c.dx = u.x - t.x;
        c.dy = u.y - t.y;
        b.restart = 0;
        b.lock ||= { x: t.x, y: t.y, z: t.z, heading: t.heading };
        pin(w, t);
      } // else it waits off the hull for the shield to drop
    }
    u.syncObj();
  }
  const coming = b.craft.some(c => !c.in && !c.unit.dead);
  if (!(b.boarders > 0)) {
    // pushed back, or nobody got in
    if (!coming) {
      if (!lock || !(b.restart > 0)) return false;
      b.restart -= dt;
      hold(t, lock);
      return b.restart > 0;
    }
    if (lock) hold(t, lock);
    return true;
  }
  pin(w, t);
  hold(t, b.lock);
  effects(w, b, dt);
  b.tick += dt;
  while (b.tick >= TICK) {
    b.tick -= TICK;
    if (!fight(w, b, TICK)) return false;
  }
  return true;
}

// The boarded ship cannot move or turn.
function hold(t, lock) {
  t.x = lock.x;
  t.y = lock.y;
  t.z = lock.z;
  t.heading = lock.heading;
  t.syncObj();
}

// What the rooms the boarders hold do to the ship.
function effects(w, b, dt) {
  const t = b.target;
  const held = b.rooms.slice(0, b.taken);
  const bridge = held.some(r => r.role === 'bridge');
  for (const r of held) {
    if (r.role === 'weapons') for (const i of r.guns) t.hardpoints[i].cooldown = Math.max(t.hardpoints[i].cooldown, 1);
    else if (r.role === 'shields') t.shieldTick = 0;
    else if (r.role === 'hangar') t.spawnTimer = Math.max(t.spawnTimer || 0, t.spawnDelay || 5);
  }
  if (!bridge) return;
  for (const h of t.hardpoints) if (h.isWeapon && h.cooldown > 0) h.cooldown += dt * (1 - BOARDING.bridgeFireFactor);
  for (const a of t.abilities) if (a.active) w.useAbility(t, a.def.kind, false);
}

// Half a second of fighting inside. False when the boarding is decided.
function fight(w, b, dt) {
  const A = b.boarders,
    D = b.crew,
    roll = () => 0.5 + simRandom();
  const hitA = Math.min(D, A * 2 + 2) * BOARDING.casualtyRate * BOARDING.defenderEdge * roll() * dt,
    hitD = Math.min(A, D * 2 + 2) * BOARDING.casualtyRate * roll() * dt;
  b.boarders = Math.max(0, A - hitA);
  b.crew = Math.max(0, D - hitD);
  if (b.boarders < 0.5) {
    b.boarders = 0;
    // the engines take a while to come back if the boarders had them
    b.restart = b.rooms.slice(0, b.taken).some(r => r.role === 'engines') ? BOARDING.engineRestartTime : 0;
    b.taken = 0;
    b.progress = 0;
    return b.restart > 0 || b.craft.some(c => !c.in && !c.unit.dead);
  }
  if (b.crew < 0.5) b.crew = 0;
  const share = b.boarders / (b.boarders + b.crew);
  b.progress += ((share - 0.4) * 2 * dt) / BOARDING.roomTime;
  if (b.progress >= 1 && b.taken < b.rooms.length) {
    b.taken++;
    b.progress = 0;
  } else if (b.progress <= -1) {
    b.taken = Math.max(0, b.taken - 1);
    b.progress = 0;
  }
  if (b.taken === b.rooms.length) b.progress = Math.min(0, b.progress);
  const crewBroken = b.crew <= b.crew0 * BOARDING.captureCrewShare;
  if (b.crew === 0 || (b.taken === b.rooms.length && crewBroken)) {
    if (isHero(b.target.type)) w.kill(b.target, b.player); // a hero ship is never taken: the boarders blow it
    else capture(w, b);
    return false;
  }
  return true;
}

// The ship changes sides: a new unit of the same type for the boarders, with the same damage.
function capture(w, b) {
  const old = b.target,
    cond = readCondition(old),
    shield = old.shield,
    arcs = old.arcs ? old.arcs.cur.slice() : null;
  w.removeUnit(old);
  const e = w.spawn(old.type, b.player, old.x, old.y, old.heading);
  e.z = old.z;
  e.noGarrison = true; // its fighters stayed with the old crew
  e.startingPlaced = true;
  e.boardingLeft = 0;
  applyCondition(w, e, cond);
  e.shield = Math.min(e.maxShield, shield);
  if (arcs && e.arcs) e.arcs.cur.splice(0, 4, ...arcs);
  e.syncObj();
  state(w).captured.push(e);
  w.recountPop();
  w.onEvent('died', { entity: old });
}

// For the battle result: the ships taken in this battle that are still with their captors.
export const capturedShips = w =>
  (w.boarding?.captured || [])
    .filter(e => !e.dead || e.retreated)
    .map(e => ({ type: e.type.name, owner: e.player.factionName, cond: readCondition(e) }));

// ---- the page ----
export function boardingRows(w) {
  const s = w.boarding;
  if (!s) return undefined;
  return {
    carriers: s.carriers.filter(u => !u.dead).map(u => [u.id, wingsLeft(u), Math.max(0, u.boardingReady - w.time || 0)]),
    ships: s.list
      .filter(b => !b.target.dead)
      .map(b => [b.target.id, Math.ceil(b.boarders), Math.ceil(b.crew), b.taken, b.rooms.length, b.lock ? 1 : 0])
  };
}

const shown = new WeakMap();
export function applyBoardingRows(byId, rows) {
  if (!rows) return;
  for (const [id, left, wait] of rows.carriers) {
    const e = byId.get(id);
    if (e) {
      e.boardingLeft = left;
      e.boardingWait = wait;
    }
  }
  const now = new Set();
  for (const [id, boarders, crew, taken, rooms, locked] of rows.ships) {
    const e = byId.get(id);
    if (!e) continue;
    e.boardingInfo = { boarders, crew, taken, rooms, locked: !!locked };
    now.add(e);
  }
  for (const e of shown.get(byId) || []) if (!now.has(e)) e.boardingInfo = null;
  shown.set(byId, now);
}

// ---- saves ----
export function boardingSave(w, ref) {
  const s = w.boarding;
  if (!s) return undefined;
  return {
    carriers: s.carriers.filter(u => !u.dead).map(u => [ref(u), wingsLeft(u), u.boardingReady || 0]),
    captured: s.captured.filter(u => !u.dead).map(ref),
    list: s.list
      .filter(b => !b.target.dead)
      .map(({ target, player, craft, ...rest }) => ({
        ...structuredClone(rest),
        target: ref(target),
        player: player.id,
        craft: craft.filter(c => !c.unit.dead).map(c => ({ ...c, unit: ref(c.unit) }))
      }))
  };
}

export function boardingRestore(w, saved, get) {
  if (!saved) return;
  const s = state(w);
  for (const [r, left, ready] of saved.carriers) {
    const u = get(r);
    if (!u) continue;
    u.boardingLeft = left;
    u.boardingReady = ready;
    s.carriers.push(u);
  }
  s.captured = saved.captured.map(get).filter(Boolean);
  for (const o of saved.list) {
    const target = get(o.target),
      player = w.players[o.player];
    if (!target || !player) continue;
    s.list.push({ ...o, target, player, craft: o.craft.map(c => ({ ...c, unit: get(c.unit) })).filter(c => c.unit) });
  }
}
