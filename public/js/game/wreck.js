// Wrecks in space battles: a destroyed frigate or larger ship leaves its hulk on the field. Ships steer around it and
// shots stop on it. The hulk follows the ship's death animation: one that sinks out of the fighting (as many mods'
// do) stops blocking once it has dropped clear. At most MAX_WRECKS stay; the oldest goes first.
//
//   leaveWreck   from World.kill: records the hulk (battle state, the same on every machine)
//   stepWrecks   keeps the route planner's list of circles up to date as hulks sink
//   wreckStrike  where a shot's step runs into a hulk
//   wreckSave / wreckRestore   mid-battle saves
//
// The page draws them (wreckview.js) through the battle's effects: fx.addWreck / fx.removeWreck.
import * as THREE from '../../vendor/three/build/three.module.js';
import { db } from '../gamedata.js';
import { getModelData } from '../model.js';
import { getALA, animName } from '../ala.js';
import { sizeClass } from './sim.js';
import { isTacticalSuperweapon } from './tacticalsuperweapon.js';
import { sweepBox } from './projflight.js';

export const MAX_WRECKS = 20;
const SLICES = 6;
const LARGE = /^(FRIGATE|CAPITAL|SUPER)$/;

export function leavesWreck(u) {
  return (
    !!u && !u.isSquad && !u.squad && !u.isFighter && !!u.isMobile && !u.isStation && !u.boardingCraft && !u.hyper &&
    !!u.model && !isTacticalSuperweapon(u.type) && LARGE.test(sizeClass(u.type))
  );
}

// The hull cut into slices from bow to stern, each as wide and tall as the hull is there: [forward, left, up,
// half length, half width, half height] in world units from the ship's origin. The model's bow is -Y, its port +X.
export function hullSlices(u) {
  const s = u.scale || 1,
    tri = u.coll?.T;
  const points = [];
  if (tri) for (let i = 0; i < tri.length; i += 9) points.push(tri.subarray(i, i + 9));
  else {
    const b = u.model.box;
    points.push([b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, b.max.x, b.min.y, b.min.z]);
  }
  const range = (t, axis) => [Math.min(t[axis], t[axis + 3], t[axis + 6]), Math.max(t[axis], t[axis + 3], t[axis + 6])];
  let y0 = Infinity,
    y1 = -Infinity;
  for (const t of points) {
    const [a, b] = range(t, 1);
    y0 = Math.min(y0, a);
    y1 = Math.max(y1, b);
  }
  if (!(y1 > y0)) return [];
  const step = (y1 - y0) / SLICES,
    boxes = Array.from({ length: SLICES }, () => [Infinity, -Infinity, Infinity, -Infinity]);
  for (const t of points) {
    const [ya, yb] = range(t, 1),
      [xa, xb] = range(t, 0),
      [za, zb] = range(t, 2);
    const from = Math.max(0, Math.min(SLICES - 1, Math.floor((ya - y0) / step + 1e-6))),
      to = Math.max(from, Math.min(SLICES - 1, Math.ceil((yb - y0) / step - 1e-6) - 1));
    for (let i = from; i <= to; i++) {
      const box = boxes[i];
      box[0] = Math.min(box[0], xa);
      box[1] = Math.max(box[1], xb);
      box[2] = Math.min(box[2], za);
      box[3] = Math.max(box[3], zb);
    }
  }
  const round = v => Math.round(v * 10) / 10;
  return boxes.flatMap(([xa, xb, za, zb], i) =>
    xb >= xa
      ? [[-(y0 + step * (i + 0.5)) * s, ((xa + xb) / 2) * s, ((za + zb) / 2) * s, (step / 2) * s, ((xb - xa) / 2) * s, ((zb - za) / 2) * s].map(round)]
      : []
  );
}

// Where the wreck comes to rest in a death animation. Many animations end by hiding the hull, so the wreck holds the
// last moment at which at least half of it is still there. hold: that moment in seconds. drop: how far below (negative)
// or above where the ship died the hull is then, weighted by vertices so scattered debris does not decide it.
const poses = new WeakMap();
export function deathPose(data, anim) {
  if (!data?.bones || !anim) return { drop: 0, hold: 0 };
  let pose = poses.get(anim);
  if (pose) return pose;
  const tracks = new Map(anim.tracks.map(t => [t.index, t]));
  const parts = [];
  for (const mesh of data.meshes) {
    const name = mesh.name || '';
    // not mesh.collision: in many models the drawn hull is also the one shots collide with
    if (/shadow|shield|^collision/i.test(name) || (mesh.hidden && !/BLAST/i.test(name))) continue;
    const weight = (mesh.subs || []).reduce((n, sub) => n + (sub.geometry?.nVerts || 0), 0);
    if (!weight) continue;
    const chain = [];
    for (let b = mesh.bone, n = 0; b >= 0 && n < 64; n++) {
      if (tracks.has(b)) chain.push(tracks.get(b));
      const up = data.bones[b]?.parent;
      if (up === undefined || up === b) break;
      b = up;
    }
    parts.push({ weight, chain });
  }
  const shown = (part, f) => part.chain.every(t => !t.vis || ((t.vis[f >> 3] >> (f & 7)) & 1) === 1),
    share = f => parts.reduce((n, p) => n + (shown(p, f) ? p.weight : 0), 0);
  const need = share(0) / 2;
  let frame = anim.frames - 1;
  while (frame > 0 && share(frame) < need) frame--;
  const moved = parts
    .filter(p => shown(p, frame))
    .map(p => [
      p.chain.reduce((z, t) => (t.trans ? z + (t.trans[frame * t.transStride + t.transAt + 2] - t.trans[t.transAt + 2]) * t.scale[2] : z), 0),
      p.weight
    ])
    .sort((x, y) => x[0] - y[0]);
  const total = moved.reduce((n, m) => n + m[1], 0);
  let seen = 0,
    drop = 0;
  for (const [z, weight] of moved)
    if ((seen += weight) * 2 >= total) {
      drop = z;
      break;
    }
  pose = { drop, hold: frame >= anim.frames - 1 ? anim.duration : frame / anim.fps };
  poses.set(anim, pose);
  return pose;
}

// What is drawn: the type's death clone if it has a body, else the ship's own hull (many ships only explode).
function bodyOf(ship, clone) {
  const file = clone?.str('Space_Model_Name');
  if (clone && clone !== ship && file && (getALA(animName(file, 'DIE')) || !clone.bool('Remove_Upon_Death'))) return clone;
  return ship;
}

export function leaveWreck(w, u, clone) {
  if (!leavesWreck(u)) return null;
  const slices = hullSlices(u);
  if (!slices.length) return null;
  const body = bodyOf(u.type, clone),
    file = body === u.type ? '' : body.str('Space_Model_Name'),
    anim = file ? getALA(animName(file, 'DIE')) : null,
    scale = body === u.type ? u.scale : body.num('Scale_Factor', u.scale),
    r1 = v => Math.round(v * 10) / 10,
    pose = deathPose(anim && getModelData(file), anim);
  const hulk = {
    id: (w.wreckSeq = (w.wreckSeq || 0) + 1),
    ship: u.type.name,
    body: body.name,
    x: r1(u.x),
    y: r1(u.y),
    z: r1(u.z),
    heading: u.heading,
    scale,
    color: u.player && u.player.id >= 0 ? (u.player.color?.getHex() ?? null) : null,
    born: w.time,
    drop: r1(pose.drop * scale),
    sink: pose.hold, // the animation plays this long, then holds
    slices
  };
  (w.wrecks ||= []).push(hulk);
  while (w.wrecks.length > MAX_WRECKS) w.fx.removeWreck?.(w.wrecks.shift().id);
  w.fx.addWreck?.(hulk, 0);
  refresh(w);
  return hulk;
}

// How far it has sunk by now.
export const wreckOffset = (hulk, time) => (hulk.sink > 0 ? hulk.drop * Math.min(1, Math.max(0, (time - hulk.born) / hulk.sink)) : 0);

// A hulk blocks routes until it has moved its own height out of where the ship was.
export function blocksRoutes(hulk, time) {
  const height = Math.max(...hulk.slices.map(s => s[2] + s[5])) - Math.min(...hulk.slices.map(s => s[2] - s[5]));
  return Math.abs(wreckOffset(hulk, time)) <= height;
}

// The route planner's list: one circle per slice of every hulk still in the way. Told only when it changes.
function refresh(w) {
  const circles = [];
  let key = '';
  for (const h of w.wrecks || []) {
    if (!blocksRoutes(h, w.time)) continue;
    key += h.id + ',';
    const c = Math.cos(h.heading),
      s = Math.sin(h.heading);
    for (const [f, l, , a, b] of h.slices) circles.push({ x: h.x + f * c - l * s, y: h.y + f * s + l * c, r: Math.max(a, b) });
  }
  if (key === w.wreckKey) return;
  w.wreckKey = key;
  w.wreckCircles = circles;
  if (w.paths) w.paths.version++;
}

export function stepWrecks(w) {
  refresh(w);
}

// How far along a shot's step (0 to 1) it runs into a hulk, or -1. A shot already inside a box passes, so a ship
// caught within one can still fire.
export function wreckStrike(w, x0, y0, z0, x1, y1, z1) {
  let best = -1;
  for (const h of w.wrecks) {
    const reach = (h.reach ??= Math.max(...h.slices.map(([f, l, , a, b]) => Math.hypot(Math.abs(f) + a, Math.abs(l) + b)))),
      step = Math.abs(x1 - x0) + Math.abs(y1 - y0);
    if (Math.abs(h.x - x1) > reach + step || Math.abs(h.y - y1) > reach + step) continue;
    const c = Math.cos(h.heading),
      s = Math.sin(h.heading),
      z = h.z + wreckOffset(h, w.time);
    for (const [f, l, up, a, b, hh] of h.slices) {
      const t = sweepBox(x0, y0, z0, x1, y1, z1, h.x + f * c - l * s, h.y + f * s + l * c, z + up, h.heading, a, b, hh);
      if (t > 0 && (best < 0 || t < best)) best = t;
    }
  }
  return best;
}

// Whether a hulk stands between a gun and its target.
export function wreckBlocks(w, hp, t) {
  hp.worldPos(_from);
  return wreckStrike(w, _from.x, _from.y, _from.z, t.x, t.y, t.z + (t.hitZ || 0)) >= 0;
}
const _from = new THREE.Vector3();

// A shot stopped by a hulk: a hit flash where it landed, no damage to anyone.
export function wreckHit(w, p, x0, y0, z0, t) {
  const x = x0 + (p.x - x0) * t,
    y = y0 + (p.y - y0) * t,
    z = z0 + (p.z - z0) * t;
  if (!p.hidden && !w.viewFogged?.(x, y)) w.fx.hit(x, y, z, 8, p.fx?.hit || p.end);
  p.hitDone = true;
}

export const wreckSave = w => (w.wrecks?.length ? { seq: w.wreckSeq, list: w.wrecks.map(({ reach, ...h }) => ({ ...h, slices: h.slices.map(s => s.slice()) })) } : undefined);

export function wreckRestore(w, saved) {
  if (!saved?.list) return;
  w.wrecks = saved.list.filter(h => db.type(h.body)).map(h => ({ ...h }));
  w.wreckSeq = saved.seq || w.wrecks.length;
  for (const h of w.wrecks) w.fx.addWreck?.(h, Math.max(0, w.time - h.born));
  refresh(w);
}
