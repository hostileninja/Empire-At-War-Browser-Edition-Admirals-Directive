// Directional shields on screen: a small ring of four segments — fore, aft, port, starboard — beside the health and
// shield bars of the selected ship and the ship under the cursor (the only units that show bars, as in the original
// game, so it adds nothing to the screen otherwise). The ring turns with the ship as seen by the camera, with a
// marker at the bow, so each segment sits on the side of the ship it guards. A segment shrinks toward its middle as
// its arc drains and turns yellow, then red; a downed shield shows empty segments.
import { syncArcs, FORE } from './shieldarcs.js';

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

// Draw beside the bars that start at (x, y) (the shield bar is at y - 5, the health bar at y).
export function drawShieldArcs(ui, g, s, x, y) {
  if (!s.arcs) return;
  syncArcs(s); // where the page gets only the shield total, the arcs follow it
  const frame = screenFrame(ui, s);
  if (!frame) return;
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
