// Ship builder, phase 1 data spike: for every buildable space hull, list its stock hardpoints (with the bones they
// use) and the bones in its model that look like weapon or system mounts but that no stock hardpoint uses.
// Usage: node tools/shipbuilder-slots.mjs [--json out.json] [--mod <path>] [--hull <name-filter>]
// The game folder is taken from SWR_GAME, or ../Star Wars Empire at War next to the repo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openGame } from './megfs.mjs';

const arg = k => {
  const i = process.argv.indexOf(k);
  return i < 0 ? null : process.argv[i + 1];
};
const gameDir = process.env.SWR_GAME || fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url));
const archive = openGame(gameDir, arg('--mod') ? [arg('--mod')] : []);
globalThis.fetch = async input => {
  const p = String(input);
  if (p.startsWith('api/find?q=')) {
    const re = new RegExp(decodeURIComponent(p.slice(11)), 'i');
    return new Response(JSON.stringify([...archive.index.keys()].filter(n => re.test(n))));
  }
  const key = archive.resolve(decodeURIComponent(p.replace(/^asset\//, '').split('?')[0])),
    data = key && archive.read(key);
  return new Response(data ? new Uint8Array(data) : null, { status: data ? 200 : 404 });
};
const { db, loadGameData } = await import('../public/js/gamedata.js');
const { parseALO } = await import('../public/js/alo.js');
await loadGameData();

const up = s =>
  String(s || '')
    .trim()
    .toUpperCase();
const hullFilter = arg('--hull');
// Bones that look like mounts. Collision meshes, lights, engine glows and so on are left out.
// Damage-effect bones (_Blast, _EmitDamage), engine glows and missile-target markers are not mounts.
const MOUNT = /^(HP|FP|FB|FIRE|MUZZLE|TURRET|BARREL|WEAPON|GUN|LAUNCH|TORP|ION|LASER|TRACTOR|HANGAR|SPAWN)/i;
const SKIP = /(_COLL|COLLISION|_DUMMY$|ROOT|LIGHT|_LOD|BLAST|EMITDAMAGE|MAINENGINES|ENGINES|MISSILE_TARGET|^HP00_)/i;

const spaceBuildable = t =>
  t.num('Build_Cost_Credits', 0) > 0 &&
  t.bool('Build_Tab_Space_Units') &&
  t.str('Space_Model_Name') &&
  !t.list('Squadron_Units').length &&
  t.list('HardPoints').length > 0;

const models = new Map();
async function model(name) {
  if (!models.has(name)) {
    const r = await fetch('asset/Data/Art/Models/' + name);
    models.set(name, r.ok ? parseALO(await r.arrayBuffer()) : null);
  }
  return models.get(name);
}

const out = [];
for (const t of db.types.values()) {
  if (!spaceBuildable(t)) continue;
  if (hullFilter && !t.name.toLowerCase().includes(hullFilter.toLowerCase())) continue;
  const m = await model(t.str('Space_Model_Name'));
  if (!m) {
    out.push({ hull: t.name, model: t.str('Space_Model_Name'), missingModel: true });
    continue;
  }
  const boneNames = new Set(m.bones.map(b => up(b.name)));
  const used = new Set();
  const stock = [];
  for (const name of t.list('HardPoints')) {
    const h = db.hardpoint(name);
    if (!h) {
      stock.push({ name, missing: true });
      continue;
    }
    const bones = ['Attachment_Bone', 'Fire_Bone_A', 'Fire_Bone_B', 'Collision_Mesh'].map(k => up(h.str(k))).filter(Boolean);
    bones.forEach(b => used.add(b));
    stock.push({
      name: h.name,
      type: h.str('Type'),
      projectile: h.str('Fire_Projectile_Type'),
      health: h.num('Health', 0),
      attach: h.str('Attachment_Bone'),
      fire: [h.str('Fire_Bone_A'), h.str('Fire_Bone_B')].filter(Boolean),
      model: h.str('Model_To_Attach') || null,
      bonesMissing: bones.filter(b => !boneNames.has(b))
    });
  }
  const unused = m.bones.map(b => b.name).filter(n => MOUNT.test(n) && !SKIP.test(n) && !used.has(up(n)));
  out.push({
    hull: t.name,
    affiliation: t.list('Affiliation'),
    cost: t.num('Build_Cost_Credits', 0),
    model: t.str('Space_Model_Name'),
    totalBones: m.bones.length,
    stock,
    unusedMountBones: unused
  });
}

out.sort((a, b) => (b.cost || 0) - (a.cost || 0));
const json = arg('--json');
if (json) fs.writeFileSync(path.resolve(json), JSON.stringify(out, null, 2));
for (const h of out) {
  if (h.missingModel) {
    console.log(`${h.hull}: model ${h.model} not found`);
    continue;
  }
  const types = {};
  for (const s of h.stock) types[s.type || '?'] = (types[s.type || '?'] || 0) + 1;
  console.log(
    `${h.hull.padEnd(34)} ${String(h.cost).padStart(6)}cr  stock ${String(h.stock.length).padStart(2)}  extra ${String(h.unusedMountBones.length).padStart(2)}  ` +
      Object.entries(types)
        .map(([k, n]) => `${k.replace(/^HARD_POINT_/, '')}x${n}`)
        .join(' ')
  );
}
