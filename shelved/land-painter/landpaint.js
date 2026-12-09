// Land designer, PROOF OF CONCEPT: recolour one piece of a soldier model in a single flat colour.
// A "piece" is a part of the model (Armor, Helmet, Suit ...) cut further by the bone each triangle is skinned to, so a
// shoulder plate and a chest plate of the same Armor mesh are two pieces. Every hardpoint model on the soldier (rifle,
// plates, backpack) is a piece of its own. Painting a piece gives it its own copy of the material with a flat-colour
// texture in place of the model's, so lighting and the normal map still shape it. Nothing in the engine changes: the new
// meshes join the instance's own skin list, so they animate with the soldier.
import * as THREE from '../../vendor/three/build/three.module.js';
import { PartMesh } from '../model.js';

const flat = new Map();
function flatTexture(hex) {
  if (!flat.has(hex)) {
    const c = new THREE.Color(hex);
    const t = new THREE.DataTexture(new Uint8Array([Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255), 0]), 1, 1);
    t.needsUpdate = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    flat.set(hex, t);
  }
  return flat.get(hex);
}
const pretty = s =>
  String(s)
    .replace(/_LOD\d$/i, '')
    .replace(/^B_/, '')
    .replace(/_/g, ' ')
    .trim();
const SKIP = /^(col_|shadow)/i;

// One more mesh on the same parent for each bone a skinned mesh is cut into; the original is hidden.
function cutByBone(inst, group, mesh, out) {
  const skin = inst.skins.find(s => s.mesh === mesh);
  const geo = mesh.geometry,
    index = geo.index,
    si = geo.attributes.skinIndex;
  if (!skin || !index || !si) return void out.push({ key: group.name, label: pretty(group.name), meshes: [mesh] });
  const byBone = new Map();
  for (let t = 0; t < index.count; t += 3) {
    const bone = inst.bones[skin.boneMap[si.getX(index.getX(t))]]?.name || 'Root';
    if (!byBone.has(bone)) byBone.set(bone, []);
    byBone.get(bone).push(index.getX(t), index.getX(t + 1), index.getX(t + 2));
  }
  if (byBone.size < 2) {
    const bone = [...byBone.keys()][0] || 'Root';
    return void out.push({
      key: `${pretty(group.name)}|${bone}`,
      label: `${pretty(group.name)} · ${pretty(bone)}`,
      meshes: [mesh],
      tris: index.count / 3
    });
  }
  const parts = [];
  for (const [bone, tris] of byBone) {
    const g = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(geo.attributes)) g.setAttribute(name, attr);
    g.setIndex(new THREE.BufferAttribute(index.count > 65535 ? new Uint32Array(tris) : new Uint16Array(tris), 1));
    g.boundingBox = geo.boundingBox;
    g.boundingSphere = geo.boundingSphere;
    const m = new PartMesh(g, mesh.material.clone());
    m.renderOrder = mesh.renderOrder;
    const entry = { mesh: m, boneMap: skin.boneMap, mats: null };
    inst.skins.push(entry);
    m.onBeforeRender = () => {
      m.material.uniforms.boneMatrices.value = entry.mats || skin.mats;
      m.material.uniformsNeedUpdate = true;
    };
    mesh.parent.add(m);
    parts.push({
      key: `${pretty(group.name)}|${bone}`,
      label: `${pretty(group.name)} · ${pretty(bone)}`,
      meshes: [m],
      tris: tris.length / 3
    });
  }
  mesh.visible = false;
  out.push(...parts);
}

// The pieces of a soldier instance, cut once. `attachments` is [{ hp, label, root }] for its hardpoint models.
export function piecesOf(inst, attachments = []) {
  if (inst.paintPieces) return inst.paintPieces;
  const out = [];
  const seen = new Set();
  for (const [name, group] of [...inst.meshByName]) {
    if (seen.has(group) || SKIP.test(name) || group.visible === false) continue;
    seen.add(group);
    for (const mesh of [...group.children]) if (mesh.isMesh && mesh.material?.uniforms?.map) cutByBone(inst, group, mesh, out);
  }
  // meshes of one part and bone that came from several sub-meshes are one piece
  const merged = new Map();
  for (const p of out) {
    const hit = merged.get(p.key);
    if (hit) {
      hit.meshes.push(...p.meshes);
      hit.tris = (hit.tris || 0) + (p.tris || 0);
    } else merged.set(p.key, { ...p, meshes: [...p.meshes] });
  }
  for (const a of attachments) {
    const meshes = [];
    a.root.traverse(o => o.isMesh && o.material?.uniforms?.map && !SKIP.test(o.parent?.name || '') && meshes.push(o));
    if (meshes.length) merged.set('hp:' + a.hp, { key: 'hp:' + a.hp, label: a.label, meshes, tris: 1e9 });
  }
  inst.paintPieces = [...merged.values()].sort((a, b) => (b.tris || 0) - (a.tris || 0));
  for (const p of inst.paintPieces) for (const m of p.meshes) m.userData.stockMap ??= m.material.uniforms.map.value;
  return inst.paintPieces;
}

// Paint a piece one flat colour (hex string), or put it back (null).
export function paintPiece(piece, hex) {
  for (const m of piece.meshes) {
    if (!m.userData.ownMaterial) {
      m.material = m.material.clone();
      m.userData.ownMaterial = true;
    }
    m.material.uniforms.map.value = hex ? flatTexture(hex) : m.userData.stockMap;
    m.material.uniformsNeedUpdate = true;
  }
}
