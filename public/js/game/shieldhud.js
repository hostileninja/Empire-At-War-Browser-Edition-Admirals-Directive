// Directional shields on screen: a small ring of four segments — fore, aft, port, starboard — beside the health and
// shield bars of the selected ship and the ship under the cursor (the only units that show bars, as in the original
// game, so it adds nothing to the screen otherwise). The ring turns with the ship as seen by the camera, with a
// marker at the bow, so each segment sits on the side of the ship it guards. A segment shrinks toward its middle as
// its arc drains and turns yellow, then red; a downed shield shows empty segments.
import { syncArcs, FORE } from './shieldarcs.js';
import { getModelData, buildModel } from '../model.js';

const TAU = Math.PI * 2;
const p0 = {},
  pf = {},
  pl = {};
const color = f => (f > 0.5 ? '#4fb3ff' : f > 0.25 ? '#f2c744' : '#ff5a4d');

// The screen angle of the ship's bow, and whether port is clockwise or counterclockwise from it on screen (the
// camera can look from any side). null when the ship is behind the camera.
export function screenFrame(ui, s) {
  const h = s.heading || 0,
    L = Math.max(10, s.visualRadius || 50),
    z = s.z || 0;
  ui.r.project(s.x, s.y, z, p0);
  if (p0.behind) return null;
  ui.r.project(s.x + Math.cos(h) * L, s.y + Math.sin(h) * L, z, pf);
  ui.r.project(s.x - Math.sin(h) * L, s.y + Math.cos(h) * L, z, pl); // the port side (unit-local +y)
  const fore = Math.atan2(pf.y - p0.y, pf.x - p0.x),
    port = Math.atan2(pl.y - p0.y, pl.x - p0.x);
  let d = (((port - fore) % TAU) + TAU) % TAU;
  if (d > Math.PI) d -= TAU;
  return { fore, side: d >= 0 ? 1 : -1 };
}

// Segment centers on screen in arc order: fore, aft, port, starboard.
export const arcAngles = f => [f.fore, f.fore + Math.PI, f.fore + (f.side * Math.PI) / 2, f.fore - (f.side * Math.PI) / 2];

// ---- the ship's own silhouette ----
// Each ship type's model, seen from above, flattened once into a small mask image (cached per model). The shield
// is drawn as a glowing outline around it, split into the four arcs. Any ship of the game or a mod gets its own
// shape with no data; a model that can't be read falls back to the ring.
const MASK = 96; // mask image size in pixels (drawn smaller on screen)
const HIDE = /SHIELD|BLAST|DECAL|COLL|GIRDER|ENGINE|_ALT|LOD|SHADOW|PROXY/i; // meshes the game shows only at times

// The model's visible triangles flattened onto the plane: pairs of (forward, left) per vertex, three per triangle.
// Model space has the bow at -Y and port at +X (as fire bones and hardpoints use it). `hide` names the meshes to skip
// (the shield display's own list by default; the deployment plan retries without LOD for models that have only one).
export function silhouetteTriangles(data, hide = HIDE) {
  const inst = buildModel(data, { headless: true });
  inst.root.updateMatrixWorld(true);
  const out = [];
  inst.root.traverseVisible(o => {
    if (!o.isMesh) return;
    for (let p = o; p && p !== inst.root; p = p.parent) if (hide.test(p.name || '')) return;
    const pos = o.geometry?.attributes?.position,
      idx = o.geometry?.index;
    if (!pos) return;
    const e = o.matrixWorld.elements,
      v = i => {
        const x = pos.getX(i),
          y = pos.getY(i),
          z = pos.getZ(i);
        const mx = e[0] * x + e[4] * y + e[8] * z + e[12],
          my = e[1] * x + e[5] * y + e[9] * z + e[13];
        return [-my, mx]; // forward, left
      };
    const n = idx ? idx.count : pos.count;
    for (let k = 0; k + 2 < n; k += 3) {
      const a = v(idx ? idx.getX(k) : k),
        b = v(idx ? idx.getX(k + 1) : k + 1),
        c = v(idx ? idx.getX(k + 2) : k + 2);
      out.push(a[0], a[1], b[0], b[1], c[0], c[1]);
    }
  });
  return out;
}

const masks = new Map();
function maskFor(s) {
  const name = s.type.str('Space_Model_Name');
  if (!name || typeof document === 'undefined') return null;
  const key = name.toUpperCase();
  if (masks.has(key)) return masks.get(key);
  const data = getModelData(name);
  if (!data) return null; // not loaded yet: try again next frame
  let mask = null;
  try {
    const t = silhouetteTriangles(data);
    if (t.length >= 6) {
      let f0 = Infinity,
        f1 = -Infinity,
        l0 = Infinity,
        l1 = -Infinity;
      for (let i = 0; i < t.length; i += 2) {
        f0 = Math.min(f0, t[i]);
        f1 = Math.max(f1, t[i]);
        l0 = Math.min(l0, t[i + 1]);
        l1 = Math.max(l1, t[i + 1]);
      }
      const k = (MASK - 8) / Math.max(f1 - f0, l1 - l0, 1e-6),
        cf = (f0 + f1) / 2,
        cl = (l0 + l1) / 2;
      const c = document.createElement('canvas');
      c.width = c.height = MASK;
      const x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.beginPath();
      // image: bow toward +x, port toward -y (up); every triangle wound the same way so overlaps never cancel
      const P = i => [MASK / 2 + (t[i] - cf) * k, MASK / 2 - (t[i + 1] - cl) * k];
      for (let i = 0; i < t.length; i += 6) {
        let [ax, ay] = P(i),
          [bx, by] = P(i + 2),
          [qx, qy] = P(i + 4);
        if ((bx - ax) * (qy - ay) - (by - ay) * (qx - ax) < 0) [bx, by, qx, qy] = [qx, qy, bx, by];
        x.moveTo(ax, ay);
        x.lineTo(bx, by);
        x.lineTo(qx, qy);
        x.closePath();
      }
      x.fill();
      mask = { canvas: c, tints: new Map() };
    }
  } catch (err) {
    console.warn('shield silhouette:', name, err);
  }
  masks.set(key, mask);
  return mask;
}
function tinted(mask, color) {
  let t = mask.tints.get(color);
  if (!t) {
    t = document.createElement('canvas');
    t.width = t.height = MASK;
    const x = t.getContext('2d');
    x.drawImage(mask.canvas, 0, 0);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color;
    x.fillRect(0, 0, MASK, MASK);
    mask.tints.set(color, t);
  }
  return t;
}
// Arc wedges in the mask image: fore toward +x, aft -x, port up (-y), starboard down (+y).
const IMAGE_ANGLE = [0, Math.PI, -Math.PI / 2, Math.PI / 2];
const OUTLINE = [
  [2, 0],
  [-2, 0],
  [0, 2],
  [0, -2],
  [1.5, 1.5],
  [-1.5, 1.5],
  [1.5, -1.5],
  [-1.5, -1.5]
];

function drawShieldShape(ui, g, s, x, y, frame) {
  const mask = maskFor(s);
  if (!mask) return false;
  const unit = Math.min(ui.r.height / 768, ui.r.width / 1024) || 1;
  const D = Math.max(24, Math.round(30 * unit)),
    cx = Math.round(x - D / 2 - 8),
    cy = Math.round(y - 2);
  const down = !!s.shieldBarDown;
  g.save();
  g.translate(cx, cy);
  g.rotate(frame.fore);
  if (frame.side > 0) g.scale(1, -1); // image port is up (-y); on screen port lies at fore + side·90°
  // backdrop
  g.globalAlpha = 0.55;
  g.drawImage(tinted(mask, '#000'), -D / 2 - 3, -D / 2 - 3, D + 6, D + 6);
  for (let i = 0; i < 4; i++) {
    const max = s.arcs.max[i],
      f = max > 0 ? Math.max(0, Math.min(1, s.arcs.cur[i] / max)) : 0;
    const a = IMAGE_ANGLE[i];
    g.save();
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, D, a - Math.PI / 4, a + Math.PI / 4);
    g.closePath();
    g.clip();
    const live = !down && f > 0;
    g.globalAlpha = live ? 0.4 + 0.6 * f : 0.35;
    const t = tinted(mask, live ? color(f) : '#5a6b7c');
    for (const [dx, dy] of OUTLINE) g.drawImage(t, -D / 2 + dx, -D / 2 + dy, D, D);
    g.restore();
  }
  g.globalAlpha = 1;
  g.drawImage(tinted(mask, '#16212c'), -D / 2, -D / 2, D, D);
  // the bow, for ships that look alike end to end
  g.fillStyle = '#e8f1fb';
  g.beginPath();
  g.moveTo(D / 2 + 6, 0);
  g.lineTo(D / 2 + 2, -2.5);
  g.lineTo(D / 2 + 2, 2.5);
  g.closePath();
  g.fill();
  g.restore();
  return true;
}

// Draw beside the bars that start at (x, y) (the shield bar is at y - 5, the health bar at y): the ship's
// silhouette, or a ring when its model can't be read.
export function drawShieldArcs(ui, g, s, x, y) {
  if (!s.arcs) return;
  syncArcs(s); // where the page gets only the shield total, the arcs follow it
  const frame = screenFrame(ui, s);
  if (!frame) return;
  if (drawShieldShape(ui, g, s, x, y, frame)) return;
  const unit = Math.min(ui.r.height / 768, ui.r.width / 1024) || 1;
  const R = Math.max(7, Math.round(9 * unit)),
    cx = Math.round(x - R - 8),
    cy = Math.round(y - 2);
  const down = !!s.shieldBarDown,
    angles = arcAngles(frame),
    half = Math.PI / 4 - 0.14; // a quarter, less a gap between segments
  g.save();
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.beginPath();
  g.arc(cx, cy, R + 3, 0, TAU);
  g.fill();
  g.lineCap = 'butt';
  for (let i = 0; i < 4; i++) {
    const c = angles[i],
      max = s.arcs.max[i],
      f = max > 0 ? Math.max(0, Math.min(1, s.arcs.cur[i] / max)) : 0;
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(120,150,180,0.35)';
    g.beginPath();
    g.arc(cx, cy, R, c - half, c + half);
    g.stroke();
    if (!down && f > 0) {
      g.strokeStyle = color(f);
      g.beginPath();
      g.arc(cx, cy, R, c - half * f, c + half * f);
      g.stroke();
    }
  }
  // the bow: a small tick just outside the fore segment
  const b = angles[FORE];
  g.fillStyle = '#e8f1fb';
  g.beginPath();
  g.moveTo(cx + Math.cos(b) * (R + 5), cy + Math.sin(b) * (R + 5));
  g.lineTo(cx + Math.cos(b + 0.32) * (R + 1.5), cy + Math.sin(b + 0.32) * (R + 1.5));
  g.lineTo(cx + Math.cos(b - 0.32) * (R + 1.5), cy + Math.sin(b - 0.32) * (R + 1.5));
  g.closePath();
  g.fill();
  g.restore();
}
