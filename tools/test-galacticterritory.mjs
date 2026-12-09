// Faction territory borders (proof of concept): which cells belong to whom, where the lines fall, and how a capture moves them.
import assert from 'node:assert/strict';
import { computeTerritory, drawBorders, onBorder } from '../public/js/game/galacticterritory.js';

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

// borders: lines only where territories meet each other or open space
let cells = 0,
  between = 0;
for (let j = 0; j < t.gh; j++)
  for (let i = 0; i < t.gw; i++)
    if (onBorder(t, i, j)) {
      cells++;
      const o = t.who[j * t.gw + i],
        right = i + 1 < t.gw ? t.who[j * t.gw + i + 1] : -1;
      if (right >= 0 && right !== o) between++;
    }
assert.ok(cells > 0 && between > 0, `there are border cells (${cells}), including where A meets B (${between})`);
const inside = (() => {
  const i = Math.floor((50 - frame.x0) / CELL),
    j = Math.floor((0 - frame.y0) / CELL);
  return onBorder(t, i, j);
})();
assert.equal(inside, false, 'the middle of a territory is not a border');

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

// drawing: every border cell is painted in its own faction's colour (never the canvas default), on the right row
{
  const t2 = computeTerritory([P(0, 'A'), P(100, 'A'), P(300, 'B'), P(400, 'B')], frame, CELL),
    ctx = { fillStyle: '#000000', rects: [], fillRect(x, y, w, h) { this.rects.push({ color: this.fillStyle, x, y, w, h }); } },
    colors = Object.fromEntries(t2.owners.map((o, n) => [n, o === 'A' ? 'rgb(1,2,3)' : 'rgb(4,5,6)']));
  drawBorders(ctx, t2, colors, 2, true);
  assert.ok(ctx.rects.length > 0, 'borders are drawn');
  assert.deepEqual([...new Set(ctx.rects.map(r => r.color))].sort(), ['rgb(1,2,3)', 'rgb(4,5,6)'], 'each faction’s lines in its own colour, nothing left at the default');
  assert.ok(ctx.rects.every(r => r.w === 2 && r.h === 2), 'a cell is px canvas pixels square');
  // the frame's y axis points up. Find the lowest and highest rows that hold a border, then check where they land
  let jmin = Infinity,
    jmax = -Infinity;
  for (let j = 0; j < t2.gh; j++) for (let i = 0; i < t2.gw; i++) if (onBorder(t2, i, j)) (jmin = Math.min(jmin, j)), (jmax = Math.max(jmax, j));
  const ys = ctx.rects.map(r => r.y);
  assert.equal(Math.max(...ys), (t2.gh - 1 - jmin) * 2, 'flipped: the lowest border row (smallest y) is drawn lowest on the canvas');
  assert.equal(Math.min(...ys), (t2.gh - 1 - jmax) * 2, 'flipped: the highest border row is drawn nearest the top');
  const plain = { fillStyle: '', rects: [], fillRect(x, y) { this.rects.push({ y }); } };
  drawBorders(plain, t2, colors, 1, false);
  assert.deepEqual([Math.min(...plain.rects.map(r => r.y)), Math.max(...plain.rects.map(r => r.y))], [jmin, jmax], 'not flipped: row j is canvas row j');
}

// small and odd cases
assert.equal(computeTerritory([], frame, CELL).who.every(o => o === -1), true, 'no planets: nobody owns anything');
const one = computeTerritory([P(0, 'A')], frame, CELL, 200);
assert.equal(at(one, 0, 0), 'A', 'one planet holds its own ground (with an explicit reach)');
const lone = computeTerritory([P(0, 'A'), P(5000, 'A')], { x0: -300, x1: 5300, y0: -300, y1: 300 }, 50);
assert.ok(lone.owners.length === 1, 'two far-apart planets of one faction are still one faction');
console.log('galaxy territory ok: owners, open space, borders, captures move them, stations reach farther');
