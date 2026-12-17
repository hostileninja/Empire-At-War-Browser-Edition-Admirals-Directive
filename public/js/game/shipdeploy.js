// Ship builder: where the defending fleet starts a campaign space battle. See docs/shipbuilder/DESIGN.md ("Deployment").
//
// A layout is plain data in the fleet's own frame, so it does not depend on the map: `f` is how far ahead of the
// defending marker (toward where the enemy arrives), `l` how far to its left, `h` the ship's heading in degrees away
// from facing the enemy (counter-clockwise, so + turns it to port).
//   { v: 1, preset: 'wedge', spots: { [gid]: { f, l, h } }, fight?: [gid, …] }
// `fight`, when present, is the ships the player chose to start the battle with; the rest wait as reinforcements.
// It rides in the battle setup as `defender.deploy`, which is what makes it safe to send to another player later:
// `cleanDeploy` drops anything that is not a known unit with a finite place, and keeps every ship in the zone, and
// `chosenField` never lets the choice go over the population cap.
// Nothing here touches the game or the page, so the battle thread can load it.

export const DEPLOY_VERSION = 1;

export const PRESETS = [
  { id: 'default', label: 'Standard', hint: 'The usual arrangement: heavy ships in the middle, lighter ones screening ahead.' },
  { id: 'line', label: 'Battle line', hint: 'Ships abreast across the enemy’s approach, the heaviest in the middle.' },
  { id: 'wedge', label: 'Wedge', hint: 'The heaviest ship leads and the rest trail behind it in widening rows.' },
  { id: 'screen', label: 'Forward screen', hint: 'Light ships spread in an arc ahead of the heavy ships, transports behind.' },
  { id: 'ring', label: 'All-round', hint: 'Ringed around the middle, every ship facing outward.' },
  { id: 'hold', label: 'Hold back', hint: 'A line well behind the marker, so the enemy has to come to you.' }
];

// How big a unit of each class is when its model is not at hand: [length, beam]. The classes are shipClass()'s.
const NOMINAL = [
  [190, 190], // fighter squadron
  [190, 190], // bomber squadron
  [320, 160], // transport
  [90, 40], // corvette
  [260, 170], // frigate
  [450, 300], // capital
  [900, 600] // super
];
export const nominalSize = cls => NOMINAL[Math.max(0, Math.min(6, cls | 0))];

const GAP = 36;
const round = n => Math.round(n);
const heavier = (a, b) => b.cls - a.cls || b.length * b.beam - a.length * a.beam || (a.gid < b.gid ? -1 : a.gid > b.gid ? 1 : 0);

// How far from the marker a ship may stand: 42% of the distance to where the enemy arrives, or more if the standard
// arrangement of this very fleet needs it, but never past 60% of that distance, so the zone cannot reach the attacker.
export function zoneLimit(distance, defaultRadius = 0) {
  const room = Number.isFinite(distance) && distance > 0 ? distance : 3000;
  return round(Math.min(0.6 * room, Math.max(0.42 * room, 1.15 * (Number.isFinite(defaultRadius) ? defaultRadius : 0), 500)));
}

// ---------- presets ----------
// Rows of ships side by side (by beam), rows stacked front to back (by length), the whole block centred on `centerF`.
// Ships at heading 0 never overlap: they are a beam apart in a row and a length apart between rows.
function pack(rows, centerF = 0) {
  const out = {},
    depth = rows.map(r => Math.max(...r.map(i => i.length)));
  let f = centerF + (depth.reduce((a, d) => a + d, 0) + GAP * (rows.length - 1)) / 2;
  rows.forEach((row, k) => {
    const width = row.reduce((a, i) => a + i.beam, 0) + GAP * (row.length - 1);
    let l = width / 2;
    for (const it of row) {
      out[it.gid] = { f: round(f - depth[k] / 2), l: round(l - it.beam / 2), h: 0 };
      l -= it.beam + GAP;
    }
    f -= depth[k] + GAP;
  });
  return out;
}
// The heaviest in the middle of a row, the rest alternating outward.
const centerOut = list => list.reduce((row, it, i) => (i % 2 ? (row.push(it), row) : [it, ...row]), []);
function rowsByWidth(order, maxWidth) {
  const rows = [];
  let row = [],
    width = 0;
  for (const it of order) {
    const need = it.beam + (row.length ? GAP : 0);
    if (row.length && width + need > maxWidth) {
      rows.push(row);
      row = [];
      width = 0;
    }
    width += it.beam + (row.length ? GAP : 0);
    row.push(it);
  }
  if (row.length) rows.push(row);
  return rows.map(centerOut);
}

// Biggest ship in the middle, the rest on rings round it, each ring sized by its own ships (largest first), every ship
// facing outward. Neighbours on a ring are a ship's size apart along the arc (and a little more, for the chord).
function ringSpots(order) {
  const out = {},
    dim = i => Math.max(i.length, i.beam);
  let k = 0,
    outer = dim(order[0]) / 2;
  out[order[k].gid] = { f: 0, l: 0, h: 0 };
  k++;
  while (k < order.length) {
    const radius = outer + GAP + dim(order[k]) / 2;
    let n = 0,
      used = 0;
    while (k + n < order.length && (used + dim(order[k + n]) + GAP) * 1.12 <= 2 * Math.PI * radius) used += dim(order[k + n++]) + GAP;
    n = Math.max(1, n);
    outer = radius + dim(order[k]) / 2;
    // each ship takes a share of the circle in proportion to its size, so big neighbours get room
    const weight = i => dim(order[k + i]) + GAP,
      total = Array.from({ length: n }, (_, i) => weight(i)).reduce((a, b) => a + b, 0);
    let before = 0;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * (before + weight(i) / 2)) / total + 0.4, // turned a little, so none is dead ahead of the middle ship
        deg = (a * 180) / Math.PI; // a ship on the ring faces outward: its bearing from the middle is its heading
      before += weight(i);
      out[order[k + i].gid] = { f: round(radius * Math.cos(a)), l: round(radius * Math.sin(a)), h: round((((deg + 180) % 360) + 360) % 360) - 180 };
    }
    k += n;
  }
  return out;
}

function screenSpots(order, zone) {
  const heavy = order.filter(i => i.cls >= 4),
    transports = order.filter(i => i.cls === 2),
    light = order.filter(i => i.cls < 4 && i.cls !== 2);
  const out = {},
    by = new Map(order.map(i => [i.gid, i]));
  const block = heavy.length ? heavy : transports.length && !light.length ? transports : [];
  const rows = block.length ? rowsByWidth(block, zone * 1.1) : [];
  let back = 0,
    radius = 0;
  if (rows.length) {
    const placed = pack(rows, -0.2 * zone);
    Object.assign(out, placed);
    for (const [gid, s] of Object.entries(placed)) {
      const it = by.get(gid);
      radius = Math.max(radius, Math.hypot(s.f, s.l) + 0.5 * Math.max(it.length, it.beam)); // out to the ship's far edge
      back = Math.min(back, s.f - it.length / 2); // the rear edge of the block
    }
  }
  const behind = heavy.length ? transports : [];
  if (behind.length) {
    const tail = rowsByWidth(behind, zone * 1.1),
      depth = tail.reduce((a, r) => a + Math.max(...r.map(i => i.length)), 0) + GAP * (tail.length - 1);
    Object.assign(out, pack(tail, back - GAP - depth / 2));
  }
  // the screen: arcs ahead of the block, 70° each side of the line to the enemy
  const D = light.length ? Math.max(...light.map(i => Math.max(i.length, i.beam))) + GAP : 0;
  let left = light.slice(),
    r = Math.max(radius + D, 0.45 * zone);
  while (left.length) {
    const arc = (140 * Math.PI) / 180,
      n = Math.min(left.length, Math.max(1, Math.floor((arc * r) / D) + 1));
    left.splice(0, n).forEach((it, i) => {
      const a = n === 1 ? 0 : -arc / 2 + (arc * i) / (n - 1);
      out[it.gid] = { f: round(r * Math.cos(a)), l: round(r * Math.sin(a)), h: 0 };
    });
    r += D;
  }
  return out;
}

// Spots for a preset, or null for the standard arrangement (which the caller reads from arrange()).
// `items`: [{ gid, length, beam, cls }]. `zone`: the radius a ship may stand within.
export function layoutFor(id, items, zone) {
  if (!items.length || !PRESETS.some(p => p.id === id) || id === 'default') return null;
  const order = [...items].sort(heavier);
  if (id === 'line' || id === 'hold') return pack(rowsByWidth(order, zone * 1.96), id === 'hold' ? -0.5 * zone : 0.15 * zone);
  if (id === 'wedge') {
    const rows = [];
    for (let i = 0, n = 1; i < order.length; i += n, n++) rows.push(centerOut(order.slice(i, i + n)));
    return pack(rows, 0);
  }
  if (id === 'screen') return screenSpots(order, zone);
  return ringSpots(order);
}

// ---------- checking and applying ----------
// What a layout may say, once checked: known units only, finite places, inside the zone, headings in -180..180, and
// `fight` (the ships chosen to start in the battle) a list of known units.
export function cleanDeploy(deploy, gids, zone) {
  if (!deploy || typeof deploy !== 'object') return null;
  const known = gids instanceof Set ? gids : new Set(gids),
    spots = {},
    fight = Array.isArray(deploy.fight) ? [...new Set(deploy.fight.filter(g => typeof g === 'string' && known.has(g)))] : null;
  for (const [gid, s] of Object.entries(deploy.spots && typeof deploy.spots === 'object' ? deploy.spots : {})) {
    if (!known.has(gid) || !s || typeof s !== 'object') continue;
    let f = Number(s.f),
      l = Number(s.l);
    if (!Number.isFinite(f) || !Number.isFinite(l)) continue;
    const r = Math.hypot(f, l);
    if (r > zone) {
      f *= zone / r;
      l *= zone / r;
    }
    const h = Number.isFinite(Number(s.h)) ? Number(s.h) : 0;
    spots[gid] = { f: round(f), l: round(l), h: round((((h + 180) % 360) + 360) % 360) - 180 };
  }
  return Object.keys(spots).length || fight?.length
    ? { v: DEPLOY_VERSION, preset: typeof deploy.preset === 'string' ? deploy.preset.slice(0, 16) : 'custom', spots, ...(fight ? { fight } : {}) }
    : null;
}

// placeCampaignBattle's other hook: which ships start in the fight. `auto` is what the battle would do on its own
// ({ field, waiting } from splitForCap). With `deploy.fight` (the ships the player chose to start), the field is those,
// as many as the population cap `cap` holds, in the battle's own order; the rest wait as reinforcements. A ship that
// costs no population, and a company carried aboard the flagship (`fixed(u)`), stay where the battle put them: they are
// not part of the choice. `pop(type)` is a unit type's population. `admit(type)` is a further limit (the fighter limit
// of a Battlefront conquest): a ship it refuses waits. Nothing is changed (auto comes back as it is) when there is no
// choice, when a pathfinder is set (the game's own rule: it starts alone), or when the choice leaves no ship.
export function chosenField(auto, cap, deploy, pop, fixed = () => false, admit = null) {
  if (!deploy || !Array.isArray(deploy.fight)) return auto;
  const all = [...auto.field, ...auto.waiting];
  if (all.some(u => u.pathfinder)) return auto;
  const want = new Set(deploy.fight.filter(g => typeof g === 'string')),
    onField = new Set(auto.field),
    limit = cap > 0 ? cap : Infinity,
    keep = new Set();
  let used = 0,
    picked = 0;
  for (const u of all)
    if (onField.has(u) && (pop(u.type) < 1 || fixed(u))) {
      keep.add(u);
      admit?.(u.type); // already in: it counts against the limit
      if (pop(u.type) >= 1) used += pop(u.type);
    }
  for (const u of all) {
    if (keep.has(u) || pop(u.type) < 1 || fixed(u) || !want.has(u.gid) || used + pop(u.type) > limit) continue;
    if (admit && !admit(u.type)) continue;
    keep.add(u);
    used += pop(u.type);
    picked++;
  }
  if (!picked) return auto;
  return { field: all.filter(u => keep.has(u)), waiting: all.filter(u => !keep.has(u)) };
}

// placeCampaignBattle's hook. `list` is what arrange() returned ([{ u, x, y }] in the world); a ship with a place in
// the layout goes there, facing as chosen, and every other ship keeps its standard place. `other` is where the enemy
// arrives, which sets how far from the marker a ship may stand.
export function deployed(list, deploy, at, facing, other = null) {
  if (!deploy?.spots) return list;
  const gids = new Set(list.map(o => o.u?.gid).filter(g => g !== undefined));
  const away = other ? Math.hypot(other.x - at.x, other.y - at.y) : NaN,
    base = list.reduce((m, o) => Math.max(m, Math.hypot(o.x - at.x, o.y - at.y)), 0);
  const clean = cleanDeploy(deploy, gids, zoneLimit(away, base));
  if (!clean) return list;
  const fx = Math.cos(facing),
    fy = Math.sin(facing);
  return list.map(o => {
    const s = clean.spots[o.u?.gid];
    return s ? { ...o, x: at.x + fx * s.f - fy * s.l, y: at.y + fy * s.f + fx * s.l, heading: facing + (s.h * Math.PI) / 180 } : o;
  });
}

// Two ships' boxes, each centred on its spot with the bow along (cos h, sin h) in (f, l) terms: half a length along
// the bow, half a beam across. Returns null when they are clear of each other by `margin`, otherwise the shortest push
// that would clear them, as { x, y, overlap } (the second ship moves along (x, y), the first the other way).
function clearance(a, ia, b, ib, margin) {
  const frame = s => {
    const h = (s.h * Math.PI) / 180;
    return { bow: [Math.cos(h), Math.sin(h)], side: [-Math.sin(h), Math.cos(h)] };
  };
  const fa = frame(a),
    fb = frame(b),
    d = [b.f - a.f, b.l - a.l];
  let best = null;
  for (const axis of [fa.bow, fa.side, fb.bow, fb.side]) {
    const half = (fr, it) =>
      (it.length / 2) * Math.abs(fr.bow[0] * axis[0] + fr.bow[1] * axis[1]) + (it.beam / 2) * Math.abs(fr.side[0] * axis[0] + fr.side[1] * axis[1]);
    const along = d[0] * axis[0] + d[1] * axis[1],
      overlap = half(fa, ia) + half(fb, ib) + margin - Math.abs(along);
    if (overlap <= 0) return null;
    if (!best || overlap < best.overlap) {
      const sign = along < 0 ? -1 : 1;
      best = { x: axis[0] * sign, y: axis[1] * sign, overlap };
    }
  }
  return best;
}
export const boxesOverlap = (a, ia, b, ib, margin = 0) => !!clearance(a, ia, b, ib, margin);

// Pushes ships apart after one was dropped on another or turned into it. `moved` stay where they are and the others
// give way (two moved ships share the push), then all stay in the zone. Ships are their real boxes, headings included,
// with a little room between them. Returns new spots.
export function separate(spots, items, moved, zone, rounds = 80) {
  const by = new Map(items.map(i => [i.gid, i])),
    out = Object.fromEntries(Object.entries(spots).map(([g, s]) => [g, { ...s }])),
    ids = Object.keys(out).filter(g => by.has(g));
  for (let n = 0; n < rounds; n++) {
    let touched = false;
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const a = out[ids[i]],
          b = out[ids[j]],
          m = clearance(a, by.get(ids[i]), b, by.get(ids[j]), GAP / 2);
        if (!m) continue;
        touched = true;
        const pinA = moved.has(ids[i]) && !moved.has(ids[j]),
          pinB = moved.has(ids[j]) && !moved.has(ids[i]),
          wa = pinA ? 0 : pinB ? 1 : 0.5,
          wb = pinB ? 0 : pinA ? 1 : 0.5;
        a.f -= m.x * m.overlap * wa;
        a.l -= m.y * m.overlap * wa;
        b.f += m.x * m.overlap * wb;
        b.l += m.y * m.overlap * wb;
      }
    for (const g of ids) {
      const s = out[g],
        r = Math.hypot(s.f, s.l);
      if (r > zone) (s.f *= zone / r), (s.l *= zone / r);
    }
    if (!touched) break;
  }
  for (const s of Object.values(out)) (s.f = round(s.f)), (s.l = round(s.l));
  return out;
}
