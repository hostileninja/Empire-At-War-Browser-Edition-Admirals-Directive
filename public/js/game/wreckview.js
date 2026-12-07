// Draws the wrecks of a space battle (wreck.js keeps them). A hulk is a death clone that is never taken away: the
// type's death animation plays once and stops before the hull is hidden; a ship that only explodes leaves its own hull, listing.
import * as THREE from '../../vendor/three/build/three.module.js';
import { db } from '../gamedata.js';
import { buildModel, getModelData, preloadModels } from '../model.js';
import { loadALA, animName, AnimState } from '../ala.js';

const gone = new WeakMap();

export async function addWreck(r, hulk, age = 0) {
  if (r.clones.some(c => c.hulk === hulk.id)) return;
  const body = db.type(hulk.body),
    file = body?.str('Space_Model_Name');
  if (!file) return;
  if (!getModelData(file)) await preloadModels([file]).catch(() => null);
  const data = getModelData(file),
    own = hulk.body === hulk.ship,
    anim = own ? null : await loadALA(animName(file, 'DIE'));
  if (!data || gone.get(r)?.has(hulk.id) || r.clones.some(c => c.hulk === hulk.id)) return;
  const inst = buildModel(data, { teamColor: hulk.color === null ? null : new THREE.Color(hulk.color) }),
    holder = new THREE.Group();
  holder.position.set(hulk.x, hulk.y, hulk.z);
  holder.rotation.set(0, 0, hulk.heading + Math.PI / 2);
  // a hull left where the ship blew up lists and noses down a little, so it does not look alive
  if (own) {
    holder.rotation.order = 'ZYX';
    holder.rotation.y = (hulk.id % 2 ? 1 : -1) * 0.28;
    holder.rotation.x = (hulk.id % 3 ? 1 : -1) * 0.12;
  }
  holder.scale.setScalar(hulk.scale);
  holder.add(inst.root);
  for (const [name, mesh] of inst.meshByName) if (/BLAST/.test(name)) mesh.visible = true;
  const state = anim ? held(new AnimState(inst, anim, {}), hulk.sink) : null;
  if (state && age > 0) state.step(age);
  const proxies = own ? [] : inst.proxies.filter(p => !/engine/i.test(p.name)).map(p => ({ name: p.name, bone: p.bone, on: false }));
  r.scene.add(holder);
  r.clones.push({ holder, inst, state, proxies, age, limit: Infinity, path: null, wreck: null, end: '', size: 40, hulk: hulk.id });
}

// The animation, stopped where the wreck comes to rest.
function held(state, until) {
  let left = until;
  return {
    step(dt) {
      const take = Math.min(dt, left);
      if (take <= 0) return;
      left -= take;
      state.step(take);
    }
  };
}

export function removeWreck(r, id) {
  if (!gone.has(r)) gone.set(r, new Set());
  gone.get(r).add(id);
  const i = r.clones.findIndex(c => c.hulk === id);
  if (i < 0) return;
  const [c] = r.clones.splice(i, 1);
  for (const p of c.proxies) if (p.sys) p.sys.release();
  r.scene.remove(c.holder);
}
