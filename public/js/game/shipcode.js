// Ship builder: design codes. A design as a short line of text that can be posted and pasted into someone else's
// designer. A pasted code is a stranger's input: only known fields are read, every name must look like a game data
// name, and a player can only load what their own designer would let them fit.
import { db } from '../gamedata.js';
import * as sd from './shipdesign.js';
import { researchProblems } from './shipresearch.js';

const PREFIX = 'EAWSHIP1.';
const MAX_CODE = 8000,
  MAX_TEXT = 40000;
const up = s => String(s || '').toUpperCase();
const bad = () => new Error('That is not a complete design code.');

async function pipe(bytes, stream, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      reader.cancel();
      throw bad();
    }
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

export async function encodeDesign(design) {
  const json = JSON.stringify(clean(design));
  const packed = await pipe(new TextEncoder().encode(json), new CompressionStream('deflate-raw'), MAX_TEXT);
  return PREFIX + btoa(String.fromCharCode(...packed)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// The design in a code (no id yet). Throws with a message for the player.
export async function decodeDesign(code) {
  const text = String(code || '').replace(/\s+/g, ''); // posts wrap long lines
  if (!text.startsWith(PREFIX) || text.length > MAX_CODE) throw bad();
  try {
    const raw = atob(text.slice(PREFIX.length).replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = await pipe(
      Uint8Array.from(raw, c => c.charCodeAt(0)),
      new DecompressionStream('deflate-raw'),
      MAX_TEXT
    );
    return clean(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    throw bad();
  }
}

// Only the fields a design has, each of the right kind.
function clean(d) {
  const name = v => {
    if (typeof v !== 'string' || !/^[\w .:+'()-]{1,120}$/.test(v)) throw bad();
    return v;
  };
  const num = v => {
    if (!Number.isFinite(v)) throw bad();
    return v;
  };
  const list = (v, max) => {
    if (!Array.isArray(v) || v.length > max) throw bad();
    return v;
  };
  const out = {
    hull: name(d.hull),
    owner: name(d.owner),
    name: String(d.name ?? '').slice(0, 40),
    slots: {},
    mounts: list(d.mounts ?? [], sd.MAX_MOUNTS).map(m => ({
      p: list(m.p, 3).map(num),
      yaw: num(m.yaw ?? 0),
      pitch: num(m.pitch ?? 0),
      arc: num(m.arc ?? 180),
      ...(m.arcUp === undefined ? {} : { arcUp: num(m.arcUp) }),
      component: name(m.component)
    }))
  };
  for (const [k, v] of Object.entries(d.slots ?? {})) {
    if (!/^\d{1,3}$/.test(k)) throw bad();
    out.slots[k] = v === null ? null : name(v);
  }
  if (d.systems !== undefined) {
    out.systems = {};
    for (const k of Object.keys(sd.SYSTEMS)) if (d.systems[k] !== undefined) out.systems[k] = num(d.systems[k]);
  }
  if (d.abilities !== undefined) out.abilities = list(d.abilities, 12).map(name);
  if (d.hangar !== undefined)
    out.hangar = list(d.hangar, 24).map(e => ({ type: name(e.type), start: num(e.start), reserve: num(e.reserve) }));
  if (d.hangarSize !== undefined) out.hangarSize = { launch: num(d.hangarSize.launch), capacity: num(d.hangarSize.capacity) };
  if (d.boarding !== undefined) out.boarding = num(d.boarding);
  return out;
}

// Why this player cannot use the design, or null.
export function codeBlock(design, player) {
  if (up(design.owner) !== up(player.faction)) return `That is a ${design.owner} design; you are playing ${player.faction}.`;
  const hull = db.type(design.hull);
  if (!hull) return `Your game has no ${design.hull}. The design may be from a mod you are not running.`;
  if (!sd.designableHulls(player).includes(hull)) return `You cannot build or design the ${design.hull} yet.`;
  // weapons: a hull's own are always fine, others must come from ships researched so far
  const slots = sd.hullSlots(hull),
    known = new Set(sd.componentCatalog(player.faction, player).map(c => sd.signature(db.hardpoint(c.id))));
  const fitted = [
    ...Object.entries(design.slots)
      .filter(([i, id]) => id !== null && up(id) !== up(slots[i]?.stock))
      .map(([, id]) => id),
    ...design.mounts.map(m => m.component)
  ];
  for (const id of fitted) {
    const h = db.hardpoint(id);
    if (!h) return `Your game has no weapon called ${id}.`;
    if (!sd.isBay(h) && !known.has(sd.signature(h))) return `You have not researched the weapon ${id} yet.`;
  }
  const squadrons = new Set(
    [...sd.availableSquadrons(player), ...(sd.hullHangar(hull)?.stock || []).map(e => db.type(e.type))].map(t => up(t?.name))
  );
  const missing = design.hangar?.find(e => !squadrons.has(up(e.type)));
  if (missing) return `You cannot field the squadron ${missing.type} yet.`;
  const abilities = [...sd.hullAbilities(hull), ...sd.abilityCatalog(player.faction, player)];
  const stats = sd.designStats(design);
  const extra = design.abilities && stats.abilities.list.find(e => !abilities.some(a => a.kind === e.kind && a.ua === e.ua));
  if (extra) return `You have not researched the ability ${extra.label} yet.`;
  return stats.valid ? researchProblems(design, player)[0] || null : stats.problems[0];
}
