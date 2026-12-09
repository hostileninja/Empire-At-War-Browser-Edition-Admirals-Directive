// Ship builder: faction territory borders on the galaxy map and the radar (proof of concept).
// Every planet whose owner the player knows projects influence that fades with distance (a planet with a bigger station
// reaches a little farther); each map cell belongs to whichever faction has the most influence there, and a cell that is
// too far from every planet belongs to nobody. Only the lines where one territory meets another or open space are drawn,
// each faction in its own colour. It follows the galaxy map's own knowledge: undiscovered planets add nothing, and a
// planet whose owner is not currently known shows the owner remembered (`connectionOwner`, as the lanes do).
// `?noterritory` in the page address turns it off.
import * as THREE from 'three';
import { db } from '../gamedata.js';
import { connectionOwner, intelligence } from './galacticfog.js';

const REACH = 2.1; // how far a planet's territory reaches, in typical gaps between neighbouring planets
const FLOOR = 0.07; // the least influence that still holds a cell

// ---------- the calculation: pure, in any 2D frame ----------
// `points`: [{ x, y, owner, weight }], `frame`: { x0, x1, y0, y1 }, `cell`: the size of a cell in the same units.
// Returns { gw, gh, who, owners } where who[j * gw + i] is an index into owners, or -1 for open space (j counts up the y axis).
export function computeTerritory(points, frame, cell, reach = null) {
  const gw = Math.max(1, Math.ceil((frame.x1 - frame.x0) / cell)),
    gh = Math.max(1, Math.ceil((frame.y1 - frame.y0) / cell)),
    who = new Int16Array(gw * gh).fill(-1),
    best = new Float32Array(gw * gh),
    owners = [...new Set(points.map(p => p.owner))];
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
        if (s > best[j * gw + i]) {
          best[j * gw + i] = s;
          who[j * gw + i] = owner;
        }
      }
  }
  for (let n = 0; n < who.length; n++) if (best[n] < FLOOR) who[n] = -1;
  return { gw, gh, who, owners };
}

// Whether a cell lies on a border: a neighbour across a side belongs to someone else, or to nobody.
export function onBorder(t, i, j) {
  const o = t.who[j * t.gw + i];
  if (o < 0) return false;
  return (
    i === 0 ||
    j === 0 ||
    i === t.gw - 1 ||
    j === t.gh - 1 ||
    t.who[j * t.gw + i - 1] !== o ||
    t.who[j * t.gw + i + 1] !== o ||
    t.who[(j - 1) * t.gw + i] !== o ||
    t.who[(j + 1) * t.gw + i] !== o
  );
}

// Draws the border cells, `px` canvas pixels to a cell, each in its faction's colour: `colors[n]` is the CSS colour of
// `t.owners[n]`, the n-th faction in the territory (the same index `t.who` holds).
// `flipY`: the y axis of the frame points up (the galaxy), so the first canvas row is the top of the frame.
export function drawBorders(ctx, t, colors, px, flipY) {
  for (let j = 0; j < t.gh; j++)
    for (let i = 0; i < t.gw; i++) {
      if (!onBorder(t, i, j)) continue;
      ctx.fillStyle = colors[t.who[j * t.gw + i]];
      ctx.fillRect(i * px, (flipY ? t.gh - 1 - j : j) * px, px, px);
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
const css = c => `rgb(${c.map(v => Math.round(Math.min(1, v) * 255)).join(',')})`;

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
      PX = 2,
      t = computeTerritory(points, frame, (side / SIZE) * PX);
    drawBorders(ctx, t, Object.fromEntries(t.owners.map((o, n) => [n, css(game.factionColor(o))])), PX, true);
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
  // the radar's y axis points down the screen, and its cells are device pixels
  const t = computeTerritory(points, { x0: 0, x1: r.w, y0: 0, y1: r.h }, 1 / dpr);
  ctx.globalAlpha = 0.9;
  drawBorders(ctx, t, Object.fromEntries(t.owners.map((o, n) => [n, css(radar.game.factionColor(o))])), 1, false);
}
