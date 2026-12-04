// Ship builder: the small helpers upstream game files call. They live here, not in those files, so an update from
// upstream merges without touching them (docs/shipbuilder/UPSTREAM.md). Nothing here imports game modules, so any
// module (including the battle thread's) can import it.
import * as THREE from '../../vendor/three/build/three.module.js';

// Rules that name unit types (discounts, locks, buffs, ability targets) treat a ship builder design as its hull.
export const designHull = t => (t && t.parent && t.str('Ship_Design_Id') ? t.parent : t);

// Whether a per-player type list (locked, unlocked, disabled — what story scripts and mod research systems change)
// names this type or, for a design, its hull. A design is researched, locked and greyed out with its hull.
export const typeListed = (list, type) => {
  if (!list?.length || !type) return false;
  const a = String(type.name).toUpperCase(),
    b = String(designHull(type).name).toUpperCase();
  return list.some(n => {
    const k = String(n).trim().toUpperCase();
    return k === a || k === b;
  });
};

// Placed mounts: extra named nodes on one model instance, placed in model space. A hardpoint finds them by name like
// any bone. They are not added to the shared model data, so rest poses and prebuilt instances stay untouched.
// Each mount: { name, p: [x, y, z], yaw, pitch (degrees), s? (scale) }; the node's X axis points along yaw/pitch, as
// fire bones do.
export function addMountBones(inst, mounts) {
  const D = Math.PI / 180;
  for (const m of mounts || []) {
    const o = new THREE.Object3D();
    o.name = m.name;
    o.position.set(+m.p[0] || 0, +m.p[1] || 0, +m.p[2] || 0);
    o.quaternion.setFromEuler(new THREE.Euler(0, -(+m.pitch || 0) * D, (+m.yaw || 0) * D, 'ZYX'));
    // a mount's battery model was built for another ship's scale: the bone carries the correction
    if (m.s > 0) o.scale.setScalar(+m.s);
    inst.root.add(o);
    inst.boneByName.set(String(m.name).toUpperCase(), o);
  }
  inst.root.updateMatrixWorld(true);
}
