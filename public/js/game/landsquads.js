// Ship builder, land side: squads of different sizes. A land battle cuts a company's soldier list into squads of
// `Max_Squad_Size` (land.js, where a company is spawned), so every squad but the last is full. A platoon design may have
// a short squad anywhere, so its roster type also lists `Squad_Sizes`: one number per squad, in order, adding up to the
// soldier list. land.js asks here; a company with no list (every stock one) is cut exactly as before.
// Nothing here imports game modules: the land battle loads it.

// The squad sizes a company lists, or null when it lists none or they do not add up to `count` soldiers.
export function squadSizes(type, count) {
  const sizes = type.list('Squad_Sizes').map(Number);
  if (!sizes.length || !sizes.every(n => Number.isInteger(n) && n > 0) || sizes.reduce((a, b) => a + b, 0) !== count) return null;
  return sizes;
}

// Where soldier number `p` (counting from 0) stands: which squad, which place in it, and how many its squad has.
export function seat(sizes, p) {
  let gi = 0;
  while (gi < sizes.length - 1 && p >= sizes[gi]) p -= sizes[gi++];
  return { gi, i: p, inGroup: sizes[gi] };
}

// The sizes a battle makes without a list: full squads of `size`, the last one the rest.
export function sequentialSizes(count, size) {
  const out = [];
  for (let left = count; left > 0; left -= size) out.push(Math.min(size, left));
  return out;
}
