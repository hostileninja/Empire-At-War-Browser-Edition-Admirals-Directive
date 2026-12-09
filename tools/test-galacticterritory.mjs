// Faction territory borders (proof of concept): which cells belong to whom, where the lines fall, and how a capture moves them.
import assert from 'node:assert/strict';
import { GLOW, computeTerritory, drawBorders, ownerContours, ownerMargin, smoothLoop } from '../public/js/game/galacticterritory.js';

const frame = { x0: -300, x1: 2400, y0: -300, y1: 300 },
  CELL = 10;
const at = (t, x, y) => {
  const i = Math.floor((x - frame.x0) / CELL),
    j = Math.floor((y - frame.y0) / CELL),
    o = t.who[j * t.gw + i];
  return o < 0 ? null : t.owners[o];
};
const P = (x, owner, weight = 1) => ({ x, y: 0, owner, weight });
const base = [P(0, 'A'), P(100, 'A'), P(300, 'B'), P(400, 'B'), P(2000, 'C'), P(2100, 'C')];

let t = computeTerritory(base, frame, CELL);
assert.deepEqual([...t.owners].sort(), ['A', 'B', 'C'], 'one entry per faction that has a planet');
assert.equal(at(t, 0, 0), 'A', 'a planet’s own ground is its owner’s');
assert.equal(at(t, 400, 0), 'B');
assert.equal(at(t, 2050, 0), 'C');
assert.equal(at(t, 1000, 0), null, 'far from every planet is nobody’s');
assert.equal(at(t, 0, 250), null, 'and so is ground too far from any planet to the side');
assert.equal(at(t, 130, 0), 'A', 'between two factions, each holds the half nearer its own planets');
assert.equal(at(t, 270, 0), 'B');

// outlines: closed loops whose every point is where the faction's margin crosses zero: on the line between a held cell
// centre and a neighbour that is not, placed by interpolation (cell i spans i to i + 1, so its centre is at i + 0.5)
const onEdge = (tt, o, [x, y]) => {
  const m = ownerMargin(tt, o),
    val = (i, j) => (i >= 0 && j >= 0 && i < tt.gw && j < tt.gh ? m[j * tt.gw + i] : -Math.abs(m[Math.min(tt.gh - 1, Math.max(0, j)) * tt.gw + Math.min(tt.gw - 1, Math.max(0, i))]) - 1e-6);
  const fx = x - 0.5,
    fy = y - 0.5,
    onX = Math.abs(fy - Math.round(fy)) < 1e-6, // runs along x: y is a centre line
    onY = Math.abs(fx - Math.round(fx)) < 1e-6;
  if (!onX && !onY) return false;
  if (onX && onY) {
    // exactly on a cell centre: that cell's margin is zero and it borders a held cell
    const ci = Math.round(fx),
      cj = Math.round(fy);
    return Math.abs(val(ci, cj)) < 1e-6 && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dj]) => val(ci + di, cj + dj) > 0);
  }
  const [i, j, di, dj, k] = onX ? [Math.floor(fx), Math.round(fy), 1, 0, fx - Math.floor(fx)] : [Math.round(fx), Math.floor(fy), 0, 1, fy - Math.floor(fy)];
  const p = val(i, j),
    q = val(i + di, j + dj);
  return p > 0 !== q > 0 && Math.abs(p + (q - p) * k) < 1e-4;
};
for (const [n, owner] of t.owners.entries()) {
  const loops = ownerContours(t, n);
  assert.equal(loops.length, 1, `${owner}: one outline for one stretch of ground`);
  assert.ok(loops[0].length >= 8 && loops[0].every(p => onEdge(t, n, p)), `${owner}: every point of the outline lies where its margin crosses zero`);
}
{
  // two separate bubbles of one faction: two outlines
  const apart = computeTerritory([P(0, 'A'), P(900, 'A')], frame, CELL, 150);
  assert.equal(ownerContours(apart, 0).length, 2, 'two islands are two outlines');
  // a faction around another's ground: an outer outline and an inner one (a hole)
  const ring = [0, 1, 2, 3, 4, 5].map(k => ({ x: 250 * Math.cos((k * Math.PI) / 3), y: 250 * Math.sin((k * Math.PI) / 3), owner: 'A', weight: 1 }));
  const holed = computeTerritory([...ring, { x: 0, y: 0, owner: 'B', weight: 1 }], frame, CELL, 220);
  const a = holed.owners.indexOf('A'),
    loops = ownerContours(holed, a);
  assert.equal(loops.length, 2, 'ground around another faction has an outer outline and a hole');
  assert.ok(loops.every(l => l.every(p => onEdge(holed, a, p))), 'and both lie on the edge');
  assert.equal(ownerContours(holed, holed.owners.indexOf('B')).length, 1, 'the faction inside has one outline');
  // an empty galaxy has no outlines
  const none = computeTerritory([P(0, 'A'), P(100, 'A')], frame, CELL);
  assert.deepEqual(ownerContours(none, 5), [], 'a faction with no ground has none');
}
{
  // a border that runs at an angle is a straight line, not a staircase: A at the origin, B up and to the right, equal strength,
  // so the border is exactly the line x + y = 300 where they meet
  const d = computeTerritory([P(0, 'A'), { x: 300, y: 300, owner: 'B', weight: 1 }], { x0: -300, x1: 700, y0: -300, y1: 700 }, CELL, 400),
    A = d.owners.indexOf('A'),
    world = ([x, y]) => [-300 + x * CELL, -300 + y * CELL],
    near = ownerContours(d, A)
      .flat()
      .map(world)
      .filter(([x, y]) => Math.hypot(x, y) < 250 && Math.hypot(x - 300, y - 300) < 250); // the stretch where the two meet
  assert.ok(near.length >= 20, 'the shared border has plenty of points (' + near.length + ')');
  const off = Math.max(...near.map(([x, y]) => Math.abs(x + y - 300) / Math.SQRT2));
  assert.ok(off < 0.05 * CELL, 'the shared border lies on the line where the influences are equal, to within a twentieth of a cell (off by ' + (off / CELL).toFixed(3) + ' cells)');
  // and both factions trace that same line
  const B = d.owners.indexOf('B'),
    sharedB = ownerContours(d, B).flat().map(world).filter(([x, y]) => Math.hypot(x, y) < 250 && Math.hypot(x - 300, y - 300) < 250);
  assert.ok(sharedB.every(([x, y]) => Math.abs(x + y - 300) / Math.SQRT2 < 0.05 * CELL), 'the other faction traces the same line');
}
{
  // smoothing rounds the corners and keeps inside the original outline's box
  const loop = ownerContours(t, 0)[0],
    soft = smoothLoop(loop, 2);
  assert.equal(soft.length, loop.length * 4, 'two rounds quadruple the points');
  const box = pts => [Math.min(...pts.map(p => p[0])), Math.max(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[1]))],
    [x0, x1, y0, y1] = box(loop);
  assert.ok(soft.every(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1), 'a smoothed outline stays within the box of the raw one');
  const turn = pts => pts.reduce((n, p, i) => { const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length]; return n + Math.abs(Math.atan2((p[1] - a[1]) * (b[0] - p[0]) - (p[0] - a[0]) * (b[1] - p[1]), (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1]))); }, 0) / pts.length;
  assert.ok(turn(soft) < turn(loop) / 2, 'the turns at each point are far gentler after smoothing');
}

// a capture moves the border: B's first planet (x=300) goes to A
const before = (() => {
  let edge = -1;
  for (let x = 100; x < 300; x += CELL) if (at(t, x, 0) === 'A') edge = x;
  return edge;
})();
t = computeTerritory([P(0, 'A'), P(100, 'A'), P(300, 'A'), P(400, 'B'), P(2000, 'C'), P(2100, 'C')], frame, CELL);
const after = (() => {
  let edge = -1;
  for (let x = 100; x < 400; x += CELL) if (at(t, x, 0) === 'A') edge = x;
  return edge;
})();
assert.ok(after > before + 60, `A’s border moves out when it takes a planet (${before} -> ${after})`);
assert.equal(at(t, 300, 0), 'A', 'the captured planet is A’s ground now');

// a bigger station reaches farther: a heavy planet claims more of the contested ground
const even = computeTerritory([P(0, 'A'), P(100, 'A'), P(300, 'B'), P(400, 'B')], frame, CELL),
  heavy = computeTerritory([P(0, 'A'), P(100, 'A', 2.5), P(300, 'B'), P(400, 'B')], frame, CELL);
const reach = r => {
  let edge = -1;
  for (let x = 100; x < 300; x += CELL) if (at(r, x, 0) === 'A') edge = x;
  return edge;
};
assert.ok(reach(heavy) > reach(even), `a level-5 station pushes the border toward its rival (${reach(even)} -> ${reach(heavy)})`);

// drawing: each faction's outline in its own colour, clipped to its own ground, in layers from the soft glow to the sharp line
{
  const t2 = computeTerritory([P(0, 'A'), P(100, 'A'), P(300, 'B'), P(400, 'B')], frame, CELL),
    log = [],
    ctx = {
      set strokeStyle(v) { log.push(['strokeStyle', v]); },
      set lineWidth(v) { log.push(['lineWidth', v]); },
      set lineJoin(v) { log.push(['lineJoin', v]); },
      set lineCap(v) { log.push(['lineCap', v]); },
      save: () => log.push(['save']),
      restore: () => log.push(['restore']),
      beginPath: () => log.push(['beginPath']),
      moveTo: (x, y) => log.push(['moveTo', x, y]),
      lineTo: (x, y) => log.push(['lineTo', x, y]),
      closePath: () => log.push(['closePath']),
      clip: rule => log.push(['clip', rule]),
      stroke: () => log.push(['stroke'])
    },
    colors = t2.owners.map(o => (o === 'A' ? [1, 2, 3] : [4, 5, 6])),
    style = { core: 3, glow: 20, glowAlpha: 1 };
  drawBorders(ctx, t2, colors, 5, true, style);
  const kinds = log.map(e => e[0]);
  assert.equal(kinds.filter(k => k === 'save').length, 2, 'one pass per faction');
  assert.equal(kinds.filter(k => k === 'clip').length, 2, 'each clipped to its own ground');
  assert.ok(log.filter(e => e[0] === 'clip').every(e => e[1] === 'evenodd'), 'with the even-odd rule, so a hole stays a hole');
  assert.equal(kinds.filter(k => k === 'stroke').length, 2 * (GLOW.length + 1), 'the glow layers and the sharp line, for each faction');
  const colorsUsed = log.filter(e => e[0] === 'strokeStyle').map(e => e[1]);
  assert.ok(colorsUsed.some(c => c.startsWith('rgba(1,2,3,')) && colorsUsed.some(c => c.startsWith('rgba(4,5,6,')), 'each faction in its own colour');
  assert.ok(colorsUsed.every(c => /^rgba\(\d+,\d+,\d+,[0-9.]+\)$/.test(c)), 'every stroke has a valid colour');
  // the order inside one faction: clip first, then the strokes, the glow widest and faintest first, the sharp line last
  const first = log.slice(0, log.findIndex((e, i) => e[0] === 'restore') + 1),
    widths = first.filter(e => e[0] === 'lineWidth').map(e => e[1]),
    alphas = first.filter(e => e[0] === 'strokeStyle').map(e => +/,([0-9.]+)\)$/.exec(e[1])[1]);
  assert.ok(first.findIndex(e => e[0] === 'clip') < first.findIndex(e => e[0] === 'stroke'), 'clipped before anything is stroked');
  assert.equal(widths.length, GLOW.length + 1, 'a width for every layer and the line');
  assert.deepEqual(widths, [...widths].sort((a, b) => b - a), 'widest first, narrowest last');
  assert.deepEqual(alphas.slice(0, -2), [...alphas.slice(0, -2)].sort((a, b) => a - b), 'each glow layer a little stronger than the one before: a smooth fade, no steps');
  assert.ok(GLOW.every(([share, alpha]) => share > 0 && share <= 1 && alpha > 0 && alpha < 0.3), 'every glow layer is thin and faint');
  assert.equal(widths.at(-1), 2 * style.core, 'the last stroke is the sharp line (both sides drawn, one side shown)');
  assert.ok(alphas.at(-1) > alphas[0] * 4, 'the sharp line is far stronger than the faintest glow');
  // orientation: the frame's y axis points up. Ground low in the frame must be low on the canvas when flipped, and high when not
  // (a territory that is the same top to bottom could not tell the two apart, so this one sits near the bottom)
  const low = computeTerritory([{ x: 0, y: -200, owner: 'A', weight: 1 }, { x: 100, y: -200, owner: 'A', weight: 1 }], frame, CELL, 150),
    heightOf = fl => {
      const out = [];
      drawBorders({ ...ctx, moveTo: (x, y) => out.push(y), lineTo: (x, y) => out.push(y) }, low, [[9, 9, 9]], 5, fl, style);
      return out.reduce((m, y) => m + y, 0) / out.length;
    };
  const canvasHeight = low.gh * 5;
  assert.ok(heightOf(true) > canvasHeight * 0.6, 'flipped: ground at the bottom of the frame is drawn in the bottom of the canvas');
  assert.ok(heightOf(false) < canvasHeight * 0.4, 'not flipped: the same ground is drawn in the top of the canvas (row j is canvas row j)');
  const raw = ownerContours(low, 0).flat().map(p => p[1]);
  assert.ok(Math.abs(heightOf(false) / 5 - raw.reduce((m, y) => m + y, 0) / raw.length) < 0.6, 'and the smoothed curve stays on its outline');
}

// small and odd cases
assert.equal(computeTerritory([], frame, CELL).who.every(o => o === -1), true, 'no planets: nobody owns anything');
const one = computeTerritory([P(0, 'A')], frame, CELL, 200);
assert.equal(at(one, 0, 0), 'A', 'one planet holds its own ground (with an explicit reach)');
const lone = computeTerritory([P(0, 'A'), P(5000, 'A')], { x0: -300, x1: 5300, y0: -300, y1: 300 }, 50);
assert.ok(lone.owners.length === 1, 'two far-apart planets of one faction are still one faction');
console.log('galaxy territory ok: owners, open space, borders, captures move them, stations reach farther');
