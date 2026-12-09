// Ship builder: faction territory borders on the galaxy map and the radar (proof of concept).
// Every planet whose owner the player knows projects influence that fades with distance (a planet with a bigger station
// reaches a little farther); each map cell belongs to whichever faction has the most influence there, and a cell that is
// too far from every planet belongs to nobody. Each faction's outline is traced as smooth closed curves and drawn as a
// thin line on the inside edge of its own ground with a soft glow fading inward, each faction in its own colour, so along
// a shared border each side keeps its own line. It follows the galaxy map's own knowledge: undiscovered planets add nothing, and a
// planet whose owner is not currently known shows the owner remembered (`connectionOwner`, as the lanes do).
// `?noterritory` in the page address turns it off.
import * as THREE from 'three';
import { db } from '../gamedata.js';
import { connectionOwner, intelligence } from './galacticfog.js';

const REACH = 2.1; // how far a planet's territory reaches, in typical gaps between neighbouring planets
const FLOOR = 0.07; // the least influence that still holds a cell
const CELLS_ACROSS = 420; // the territory grid on the map: the outlines are placed between its cells, so it need not be fine
const RADAR_CELLS = 130; // and on the radar

// ---------- the calculation: pure, in any 2D frame ----------
// `points`: [{ x, y, owner, weight }], `frame`: { x0, x1, y0, y1 }, `cell`: the size of a cell in the same units.
// Returns { gw, gh, who, owners } where who[j * gw + i] is an index into owners, or -1 for open space (j counts up the y axis).
export function computeTerritory(points, frame, cell, reach = null) {
  const gw = Math.max(1, Math.ceil((frame.x1 - frame.x0) / cell)),
    gh = Math.max(1, Math.ceil((frame.y1 - frame.y0) / cell)),
    who = new Int16Array(gw * gh).fill(-1),
    owners = [...new Set(points.map(p => p.owner))],
    field = owners.map(() => new Float32Array(gw * gh)); // each faction's own influence in every cell
  if (reach == null) {
    const gaps = points
      .map(a => Math.min(...points.filter(b => b !== a).map(b => Math.hypot(a.x - b.x, a.y - b.y))))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    reach = (gaps[Math.floor(gaps.length / 2)] || 1) * REACH;
  }
  for (const p of points) {
    const w = p.weight || 1,
      r = reach * (0.9 + 0.15 * Math.min(1, (w - 1) / 1.5)), // a planet with a big station reaches a little farther
      owner = owners.indexOf(p.owner),
      gx = (p.x - frame.x0) / cell,
      gy = (p.y - frame.y0) / cell,
      rc = Math.ceil(r / cell);
    for (let j = Math.max(0, Math.floor(gy - rc)); j <= Math.min(gh - 1, Math.ceil(gy + rc)); j++)
      for (let i = Math.max(0, Math.floor(gx - rc)); i <= Math.min(gw - 1, Math.ceil(gx + rc)); i++) {
        const d = Math.hypot((i + 0.5) * cell - (p.x - frame.x0), (j + 0.5) * cell - (p.y - frame.y0)) / r;
        if (d >= 1) continue;
        const s = w * (1 - d) * (1 - d);
        if (s > field[owner][j * gw + i]) field[owner][j * gw + i] = s;
      }
  }
  // per cell: the strongest faction (`lead`), its strength (`top`) and the strongest of the others (`second`)
  const lead = new Int16Array(gw * gh).fill(-1),
    top = new Float32Array(gw * gh),
    second = new Float32Array(gw * gh);
  for (let n = 0; n < gw * gh; n++) {
    let a = 0,
      b = 0,
      who1 = -1;
    for (let o = 0; o < owners.length; o++) {
      const v = field[o][n];
      if (v > a) (b = a), (a = v), (who1 = o);
      else if (v > b) b = v;
    }
    lead[n] = who1;
    top[n] = a;
    second[n] = b;
    if (a >= FLOOR) who[n] = who1;
  }
  return { gw, gh, who, owners, field, lead, top, second };
}

// ---------- the outlines: smooth curves ----------
// A faction's margin in every cell: positive where it holds the ground, negative where it does not, and zero exactly on
// its border: its own influence minus whatever the strongest rival (or the open-space floor) has there. Where two factions
// meet, one's margin is the other's with the sign flipped, so both trace the very same line.
export function ownerMargin(t, o) {
  const m = new Float32Array(t.gw * t.gh),
    mine = t.field[o];
  for (let n = 0; n < m.length; n++) m[n] = mine[n] - Math.max(FLOOR, t.lead[n] === o ? t.second[n] : t.top[n]);
  return m;
}

// The outline of one faction's ground (`o`, an index into t.owners) as closed loops of [x, y] in cell units (cell i spans
// i to i + 1): marching squares over the margin, with each point placed by interpolation where the margin crosses zero, so
// a border can fall anywhere between two cell centres instead of stepping from cell to cell. Loops are closed outside the frame.
export function ownerContours(t, o) {
  if (!t.field[o]) return [];
  const { gw, gh } = t,
    m = ownerMargin(t, o),
    at = (i, j) => {
      const ci = Math.min(gw - 1, Math.max(0, i)),
        cj = Math.min(gh - 1, Math.max(0, j)),
        v = m[cj * gw + ci];
      return ci === i && cj === j ? v : -Math.abs(v) - 1e-6; // outside the frame counts as not held, so every loop closes
    },
    adj = new Map(),
    where = new Map();
  const W = gw + 4;
  // a crossing sits on the edge between two neighbouring cell centres: 'h' runs along x from (i, j) to (i + 1, j), 'v' along y
  const vertex = (kind, i, j) => {
    const key = ((j + 1) * W + (i + 1)) * 2 + (kind === 'h' ? 0 : 1);
    if (!where.has(key)) {
      const a = at(i, j),
        b = kind === 'h' ? at(i + 1, j) : at(i, j + 1),
        k = a / (a - b); // where along the edge the margin is zero
      where.set(key, kind === 'h' ? [i + 0.5 + k, j + 0.5] : [i + 0.5, j + 0.5 + k]);
    }
    return key;
  };
  const link = (p, q) => {
    (adj.get(p) || adj.set(p, []).get(p)).push(q);
    (adj.get(q) || adj.set(q, []).get(q)).push(p);
  };
  for (let j = -1; j < gh; j++)
    for (let i = -1; i < gw; i++) {
      // the square between four cell centres: a (top left), b, c, d (bottom left)
      const va = at(i, j),
        vb = at(i + 1, j),
        vc = at(i + 1, j + 1),
        vd = at(i, j + 1),
        c = (va > 0 ? 1 : 0) | (vb > 0 ? 2 : 0) | (vc > 0 ? 4 : 0) | (vd > 0 ? 8 : 0);
      if (c === 0 || c === 15) continue;
      const T = () => vertex('h', i, j),
        B = () => vertex('h', i, j + 1),
        L = () => vertex('v', i, j),
        R = () => vertex('v', i + 1, j);
      const seg = (p, q) => link(p(), q());
      switch (c) {
        case 1: case 14: seg(L, T); break;
        case 2: case 13: seg(T, R); break;
        case 3: case 12: seg(L, R); break;
        case 4: case 11: seg(R, B); break;
        case 6: case 9: seg(T, B); break;
        case 7: case 8: seg(L, B); break;
        case 5: // a and c held: joined through the middle if the middle is held too
          if (va + vb + vc + vd > 0) seg(T, R), seg(B, L);
          else seg(L, T), seg(R, B);
          break;
        default: // 10: b and d held
          if (va + vb + vc + vd > 0) seg(L, T), seg(R, B);
          else seg(T, R), seg(B, L);
      }
    }
  const loops = [],
    seen = new Set();
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop = [];
    for (let cur = start; cur !== undefined; cur = adj.get(cur).find(n => !seen.has(n))) {
      seen.add(cur);
      loop.push(where.get(cur));
    }
    loops.push(loop);
  }
  return loops;
}

// Rounds the corners of a closed loop (Chaikin): each round replaces every corner by two points a quarter of the way
// along its two sides. The curve stays inside the loop's own outline.
export function smoothLoop(loop, rounds = 3) {
  let pts = loop;
  for (let r = 0; r < rounds; r++) {
    const out = [];
    for (let n = 0; n < pts.length; n++) {
      const p = pts[n],
        q = pts[(n + 1) % pts.length];
      out.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
    }
    pts = out;
  }
  return pts;
}

// How the lines look, in canvas pixels: `core` is the width of the sharp line, `glow` how far the soft light reaches in
// from it, `glowAlpha` scales the light's strength.
export const MAP_STYLE = { core: 2.2, glow: 18, glowAlpha: 0.85 };
export const RADAR_STYLE = { core: 1, glow: 3.5, glowAlpha: 1.4 };
// The glow is many thin layers, widest and faintest first, so it fades smoothly instead of showing steps: each layer's
// share of the glow's depth, and its strength.
export const GLOW = Array.from({ length: 9 }, (_, k) => [1 - k * 0.105, 0.04 + k * 0.012]);

// Draws every faction's outline in its colour: `colors[n]` is [r, g, b] (0-255) for `t.owners[n]`. `px` is canvas pixels to
// a cell. `flipY`: the y axis of the frame points up (the galaxy), so the first canvas row is the top of the frame.
// Each outline is stroked on both sides but clipped to the faction's own ground, so only the inside half shows: a thin
// sharp line with a soft glow fading into the territory, and on a shared border each faction keeps its own side.
export function drawBorders(ctx, t, colors, px, flipY, style = MAP_STYLE) {
  for (let o = 0; o < t.owners.length; o++) {
    const loops = ownerContours(t, o).map(l => smoothLoop(l, 2)); // the outline is already fine, two rounds only round off what is left
    if (!loops.length) continue;
    const [r, g, b] = colors[o];
    ctx.save();
    ctx.beginPath();
    for (const loop of loops) {
      loop.forEach(([x, y], n) => {
        const X = x * px,
          Y = (flipY ? t.gh - y : y) * px;
        if (n) ctx.lineTo(X, Y);
        else ctx.moveTo(X, Y);
      });
      ctx.closePath();
    }
    ctx.clip('evenodd');
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const [share, alpha] of GLOW) {
      ctx.lineWidth = 2 * style.glow * share;
      ctx.strokeStyle = `rgba(${r},${g},${b},${Math.min(1, alpha * style.glowAlpha)})`;
      ctx.stroke();
    }
    ctx.lineWidth = 2 * style.core;
    ctx.strokeStyle = `rgba(${r},${g},${b},0.95)`;
    ctx.stroke();
    ctx.restore();
  }
}

// ---------- what the player knows ----------
const knownOwner = (g, p) => {
  if (!intelligence(g, p)?.discovered) return null;
  const owner = connectionOwner(g, p),
    f = owner && db.faction(owner);
  return f && !f.bool('Is_Neutral') ? owner : null;
};
const weightOf = (p, owner) => 1 + 0.3 * Math.min(5, p.station && String(p.stationOwner || p.owner) === String(owner) ? p.spaceLevel || 0 : 0);
const rgbOf = c => c.map(v => Math.round(Math.min(1, v) * 255)); // the game gives colours as 0-1

// ---------- the galaxy map ----------
export function attachTerritory(game) {
  try {
    return attach(game);
  } catch (error) {
    console.warn('territory borders off:', error); // never let them stop the galaxy from starting
    return null;
  }
}
function attach(game) {
  if (typeof location === 'undefined' || new URLSearchParams(location.search).has('noterritory')) return null;
  const SIZE = 2048,
    canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = game.renderer?.capabilities?.getMaxAnisotropy?.() || 4;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false })
  );
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  game.scene.add(mesh);
  let key = '',
    wait = 0,
    broken = false;
  const update = real => {
    if (broken || (wait -= real) > 0) return;
    try {
      refresh();
    } catch (error) {
      broken = true; // one failure switches the borders off, the map carries on
      mesh.visible = false;
      console.warn('territory borders off:', error);
    }
  };
  const refresh = () => {
    wait = 0.25;
    const g = game.galaxy,
      planets = g.planets.filter(p => !p.background),
      points = [];
    for (const p of planets) {
      const owner = knownOwner(g, p);
      if (owner) points.push({ x: p.pos[0], y: p.pos[1], owner, weight: weightOf(p, owner) });
    }
    const next = points.map(p => `${p.x},${p.y},${p.owner},${p.weight}`).join('|');
    if (next === key) return;
    key = next;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, SIZE, SIZE);
    mesh.visible = points.length > 1;
    if (!mesh.visible) return;
    // a square frame around the map, so the texture keeps its shape
    const b = game.planetBounds(),
      side = Math.max(b.x1 - b.x0, b.y1 - b.y0),
      cx = (b.x0 + b.x1) / 2,
      cy = (b.y0 + b.y1) / 2,
      frame = { x0: cx - side / 2, x1: cx + side / 2, y0: cy - side / 2, y1: cy + side / 2 },
      cell = side / CELLS_ACROSS,
      t = computeTerritory(points, frame, cell);
    drawBorders(ctx, t, t.owners.map(o => rgbOf(game.factionColor(o))), SIZE / CELLS_ACROSS, true, MAP_STYLE);
    mesh.scale.set(side, side, 1);
    mesh.position.set(cx, cy, Math.min(...planets.map(p => p.pos[2] || 0)) - 3);
    texture.needsUpdate = true;
  };
  return { mesh, update };
}

// ---------- the radar ----------
// Called every frame by the radar. Borders are drawn on a canvas under the planet blips, in the radar's own pixels.
export function drawRadarTerritory(radar) {
  try {
    paintRadar(radar);
  } catch (error) {
    radar.territoryOff = true; // one failure switches them off, the radar carries on
    radar.territoryCanvas?.remove();
    console.warn('radar territory borders off:', error);
  }
}
function paintRadar(radar) {
  if (typeof location === 'undefined' || !radar.host || !radar.mesh || radar.territoryOff) return;
  const now = performance.now();
  if (now < (radar.territoryAt || 0)) return;
  radar.territoryAt = now + 250;
  if (radar.territoryOff === undefined) radar.territoryOff = new URLSearchParams(location.search).has('noterritory');
  if (radar.territoryOff) return;
  const g = radar.game.galaxy,
    r = radar.mesh.rect,
    points = [];
  for (const row of radar.blips) {
    if (row.x === undefined) continue;
    const owner = knownOwner(g, row.p);
    if (owner) points.push({ x: row.x, y: row.y, owner, weight: weightOf(row.p, owner) });
  }
  const dpr = Math.max(1, Math.min(2, devicePixelRatio || 1)),
    next = `${r.w}x${r.h}|${dpr}|` + points.map(p => `${Math.round(p.x)},${Math.round(p.y)},${p.owner},${p.weight}`).join('|');
  if (next === radar.territoryKey) return;
  radar.territoryKey = next;
  let canvas = radar.territoryCanvas;
  if (!canvas) {
    canvas = radar.territoryCanvas = document.createElement('canvas');
    canvas.className = 'galactic-radar-territory';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none';
    radar.root.insertBefore(canvas, radar.blips[0]?.el || null); // under the blips
  }
  canvas.width = Math.ceil(r.w * dpr);
  canvas.height = Math.ceil(r.h * dpr);
  canvas.style.width = r.w + 'px';
  canvas.style.height = r.h + 'px';
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (points.length < 2) return;
  // the radar's y axis points down the screen; the style is in device pixels
  const cell = r.w / RADAR_CELLS,
    t = computeTerritory(points, { x0: 0, x1: r.w, y0: 0, y1: r.h }, cell);
  drawBorders(
    ctx,
    t,
    t.owners.map(o => rgbOf(radar.game.factionColor(o))),
    cell * dpr,
    false,
    { core: RADAR_STYLE.core * dpr, glow: RADAR_STYLE.glow * dpr, glowAlpha: RADAR_STYLE.glowAlpha }
  );
}
