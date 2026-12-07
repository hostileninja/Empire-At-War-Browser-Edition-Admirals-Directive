// Ship builder: a variant's icon is its hull's icon with a colored diamond in the top left corner, so it never looks like
// the stock ship. The marked copies are added to the game's icon atlas under their own names, which every screen that
// draws a unit then uses by way of the variant's Icon_Name.
import { editAtlas, iconAtlas, iconCanvasRect } from '../icons.js';

// designs take these in turn, so two variants of one hull can be told apart
export const MARK_COLORS = [
  [255, 205, 60],
  [70, 220, 255],
  [255, 100, 220],
  [120, 255, 110],
  [255, 140, 50],
  [255, 255, 255]
];
export const markColor = id => (Number(String(id).replace(/\D/g, '')) || 0) % MARK_COLORS.length;

// the names one icon goes by: itself, its large form, and either with a faction's prefix
const HEAD = /^(?:[A-Z0-9]{1,4}_)?(?:BIG_)?$/;

// Draws the diamond into straight RGBA pixels, with a dark rim so it reads on any art.
export function paintMark(data, width, w, h, color) {
  const size = Math.max(4, Math.round(Math.min(w, h) * 0.17)),
    cx = size + 1,
    cy = size + 1;
  for (let y = 0; y < Math.min(h, cy + size + 1); y++)
    for (let x = 0; x < Math.min(w, cx + size + 1); x++) {
      const d = Math.abs(x - cx) + Math.abs(y - cy);
      if (d <= size) data.set(d >= size - 1 ? [0, 0, 0, 255] : [...color, 255], (y * width + x) * 4);
    }
}

let shelf = null; // the free space added below the game's own icons

// Copies rectangles of the atlas to the added space and marks them; entries are [new name, source rect].
function addIcons(entries, color) {
  editAtlas((rects, canvas, pixels) => {
    const { width } = pixels;
    let data = pixels.data,
      height = pixels.height;
    shelf ||= { x: 0, y: height, row: 0 };
    const placed = entries.map(([name, from]) => {
      if (shelf.x + from.w > width) shelf = { x: 0, y: shelf.y + shelf.row + 2, row: 0 };
      const at = { x: shelf.x, y: shelf.y, w: from.w, h: from.h };
      shelf.x += from.w + 2;
      shelf.row = Math.max(shelf.row, from.h);
      return [name, from, at];
    });
    const needed = shelf.y + shelf.row;
    if (needed > height) {
      height = needed + 256;
      const grown = new Uint8ClampedArray(width * height * 4);
      grown.set(data);
      data = grown;
    }
    for (const [name, from, at] of placed) {
      for (let y = 0; y < from.h; y++) {
        const start = ((from.y + y) * width + from.x) * 4;
        data.copyWithin(((at.y + y) * width + at.x) * 4, start, start + from.w * 4);
      }
      paintMark(data.subarray((at.y * width + at.x) * 4), width, at.w, at.h, color);
      rects.set(name, at);
    }
    // the same canvas, so whoever already holds the atlas sees the new icons
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
    return [canvas, { data, width, height }];
  });
}

const allNames = [];
// The marked icon for a design of a hull with this icon, or null when there is no icon art loaded (tests, workers).
export function markedIcon(icon, designId) {
  const base = String(icon || '')
    .trim()
    .toUpperCase();
  if (!base || typeof document === 'undefined' || !iconAtlas()) return null;
  const n = markColor(designId),
    marked = `SBV${n}_${base}`;
  if (iconCanvasRect(marked)) return marked;
  if (!allNames.length) editAtlas((rects, canvas, pixels) => (allNames.push(...rects.keys()), [canvas, pixels]));
  const entries = allNames
    .filter(key => key.endsWith(base) && HEAD.test(key.slice(0, -base.length)))
    .map(key => [key.slice(0, -base.length) + marked, iconCanvasRect(key)]);
  if (!entries.length) return null;
  addIcons(entries, MARK_COLORS[n]);
  return iconCanvasRect(marked) ? marked : null;
}
