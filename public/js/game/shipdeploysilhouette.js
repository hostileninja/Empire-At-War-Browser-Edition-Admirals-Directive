// Ship builder: a ship's own top-down silhouette for the deployment plan, the same flattening of the model that the
// shield display uses (`silhouetteTriangles`), drawn here at the ship's true size and around the model's real pivot,
// which is the point the battle places the ship by. A squadron shows its fighters where the squadron's offsets put them.
// Page only (it draws on canvases). A model that cannot be read gives null and the plan draws a box instead.
import { db } from '../gamedata.js';
import { getModelData } from '../model.js';
import { silhouetteTriangles } from './shieldhud.js';

// The shield display skips every mesh under a group named LOD (a ship's detail levels would draw on top of each other).
// A model whose only mesh is in such a group (the TIE Fighter's TieFighter_LOD1) would be left with nothing, so then
// the levels are let in: they all show the same ship, so their union is its shape.
const WITH_LODS = /SHIELD|BLAST|DECAL|COLL|GIRDER|ENGINE|_ALT|SHADOW|PROXY/i;

const TARGET = 256, // pixels along the longest side of a mask
  MAX_RES = 3, // pixels per world unit, so a tiny ship does not get a huge image
  PAD = 2;

// One mask per model and scale: white where the ship is, in the plan's frame (bow up, port to the left), with the
// pixel of the model's origin recorded so it can be put exactly on the ship's spot.
const masks = new Map();
function maskOf(modelName, scale) {
  const key = modelName.toUpperCase() + '@' + scale;
  if (masks.has(key)) return masks.get(key);
  let mask = null;
  const data = typeof document !== 'undefined' && getModelData(modelName);
  if (data) {
    try {
      let t = silhouetteTriangles(data);
      if (t.length < 6) t = silhouetteTriangles(data, WITH_LODS);
      if (t.length >= 6) {
        let f0 = Infinity,
          f1 = -Infinity,
          l0 = Infinity,
          l1 = -Infinity;
        for (let i = 0; i < t.length; i += 2) {
          t[i] *= scale; // forward
          t[i + 1] *= scale; // left
          f0 = Math.min(f0, t[i]);
          f1 = Math.max(f1, t[i]);
          l0 = Math.min(l0, t[i + 1]);
          l1 = Math.max(l1, t[i + 1]);
        }
        const res = Math.min(MAX_RES, TARGET / Math.max(f1 - f0, l1 - l0, 1e-6)),
          w = Math.ceil((l1 - l0) * res) + 2 * PAD,
          h = Math.ceil((f1 - f0) * res) + 2 * PAD;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const g = canvas.getContext('2d');
        g.fillStyle = '#fff';
        g.beginPath();
        // plan frame: x = (l1 - l), y = (f1 - f); every triangle wound the same way so overlaps never cancel
        const P = i => [PAD + (l1 - t[i + 1]) * res, PAD + (f1 - t[i]) * res];
        for (let i = 0; i < t.length; i += 6) {
          const [ax, ay] = P(i);
          let [bx, by] = P(i + 2),
            [cx, cy] = P(i + 4);
          if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) < 0) [bx, by, cx, cy] = [cx, cy, bx, by];
          g.moveTo(ax, ay);
          g.lineTo(bx, by);
          g.lineTo(cx, cy);
          g.closePath();
        }
        g.fill();
        mask = { canvas, w, h, res, ox: PAD + l1 * res, oy: PAD + f1 * res, tints: new Map() };
      }
    } catch (error) {
      console.warn('deployment silhouette:', modelName, error);
    }
  }
  if (data) masks.set(key, mask); // a model that is not loaded yet is tried again next time; one that failed is not
  return mask;
}

function tinted(mask, color) {
  let c = mask.tints.get(color);
  if (!c) {
    c = document.createElement('canvas');
    c.width = mask.w;
    c.height = mask.h;
    const g = c.getContext('2d');
    g.drawImage(mask.canvas, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, mask.w, mask.h);
    mask.tints.set(color, c);
  }
  return c;
}

// The pieces to draw for a unit type: one for a ship, one per fighter for a squadron. null when none can be drawn.
const sprites = new Map();
export function spriteFor(type) {
  if (sprites.has(type)) return sprites.get(type);
  const parts = [],
    add = (t, f, l) => {
      const name = t.str('Space_Model_Name'),
        mask = name && maskOf(name, t.num('Scale_Factor', 1));
      if (mask) parts.push({ mask, f, l });
    };
  if (type.has('Space_Model_Name')) add(type, 0, 0);
  else {
    const offsets = type.tuples('Squadron_Offsets').map(o => o.map(parseFloat));
    type.list('Squadron_Units').forEach((n, i) => {
      const t = db.type(n),
        o = offsets[i] || [0, 0];
      if (t) add(t, o[0] || 0, o[1] || 0);
    });
  }
  const sprite = parts.length ? { parts } : null;
  if (sprite) sprites.set(type, sprite);
  return sprite;
}

// Draws a sprite with the canvas already moved to the ship's spot and turned to its heading (bow up). `k` is screen
// pixels per world unit. The outline is the same shape in `edge`, drawn a little way out in every direction first.
// A part shorter than `minPx` on screen (a fighter in a squadron, a long way out) is drawn that big, about its own
// pivot, so a flight still reads as a flight; where it stands is unchanged.
export function drawSprite(g, sprite, k, fill, edge, width = 1.4, minPx = 0) {
  for (const { mask, f, l } of sprite.parts) {
    const worldLength = mask.h / mask.res,
      boost = minPx > 0 ? Math.max(1, minPx / Math.max(worldLength * k, 1e-6)) : 1,
      s = (k / mask.res) * boost,
      x = -l * k - mask.ox * s,
      y = -f * k - mask.oy * s;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]])
      g.drawImage(tinted(mask, edge), x + dx * width, y + dy * width, mask.w * s, mask.h * s);
    g.drawImage(tinted(mask, fill), x, y, mask.w * s, mask.h * s);
  }
}
