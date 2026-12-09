// Land designer: the 3D view of a platoon's soldiers. Each soldier is its own model with its hardpoint models (rifle,
// armor plates, backpack ...) on their bones, posed in the idle animation, standing in the squad formation a land
// battle makes (land.js, where a company is spawned): columns of three, a row back for each three soldiers, squads side
// by side. It owns its renderer, camera and orbit control; the window owns what is shown.
import * as THREE from '../../vendor/three/build/three.module.js';
import { loadModel } from '../model.js';
import { loadALA, animName, AnimState } from '../ala.js';
import { attachmentsOf } from './landdesign.js';

const GAP = 14, // distance between soldiers in a squad, as in a land battle
  COLS = 3,
  APART = GAP * 4.5; // between squads
const animOverride = t => {
  const v = t.raw('Land_Model_Anim_Override_Name');
  if (v) for (let i = v.length - 1; i >= 0; i--) if (v[i]) return v[i];
  return '';
};
// The idle clip of a soldier's model, found the way a land battle looks for it.
async function idleClip(t) {
  const file = t.str('Land_Model_Name'),
    base = file.replace(/\.alo$/i, '');
  for (const name of [animOverride(t), file, 'MOV_' + base, 'MOV_E' + base.slice(1)]) {
    if (!name) continue;
    const a = await Promise.resolve(loadALA(animName(name, 'IDLE'))).catch(() => null);
    if (a) return a;
  }
  return null;
}

export class LandView {
  constructor(canvas, { teamColor = [0.3, 0.6, 1], onPick = () => {} } = {}) {
    this.canvas = canvas;
    this.teamColor = new THREE.Color(...teamColor);
    this.onPick = onPick;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 1, 100000);
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x2a303a, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.7);
    sun.position.set(-60, -90, 140);
    this.scene.add(sun);
    // a floor the soldiers stand on: a disc and a few rings, so the formation reads as ground and scale
    const floor = new THREE.Group();
    floor.add(
      new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshBasicMaterial({ color: 0x0c1824, transparent: true, opacity: 0.85 }))
    );
    this.floor = floor;
    this.scene.add(floor);
    this.soldiers = new THREE.Group();
    this.marks = new THREE.Group();
    this.scene.add(this.soldiers, this.marks);
    this.items = [];
    this.anims = [];
    this.token = 0;
    this.orbit = { theta: -1.2, phi: 1.1, dist: 160, target: new THREE.Vector3(0, 0, 10), min: 30, max: 2000 };
    this.clock = performance.now();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    this.resize();
    this.listen();
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      this.frame();
    };
    loop();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.renderer.setSize(r.width, r.height, false);
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
  }

  listen() {
    const c = this.canvas;
    let drag = null;
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('pointerdown', e => {
      drag = { x: e.clientX, y: e.clientY, button: e.button, moved: false };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!drag.moved) return;
      const o = this.orbit;
      if (drag.button === 2 || e.shiftKey) {
        const s = o.dist * 0.0015,
          right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0),
          up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
        o.target.addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
      } else {
        o.theta -= dx * 0.008;
        o.phi = Math.max(0.08, Math.min(Math.PI / 2 - 0.02, o.phi - dy * 0.008));
      }
    });
    c.addEventListener('pointerup', e => {
      const d = drag;
      drag = null;
      if (!d || d.moved) return;
      this.onPick(d.button === 2 ? null : this.pick(e.clientX, e.clientY), d.button === 2, e);
    });
    c.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        const o = this.orbit;
        o.dist = Math.max(o.min, Math.min(o.max, o.dist * Math.exp(e.deltaY * 0.001)));
      },
      { passive: false }
    );
  }

  frame() {
    const now = performance.now(),
      dt = Math.min(0.1, (now - this.clock) / 1000);
    this.clock = now;
    for (const a of this.anims) a.step(dt);
    const o = this.orbit;
    this.camera.position.set(
      o.target.x + o.dist * Math.sin(o.phi) * Math.cos(o.theta),
      o.target.y + o.dist * Math.sin(o.phi) * Math.sin(o.theta),
      o.target.z + o.dist * Math.cos(o.phi)
    );
    this.camera.lookAt(o.target);
    this.renderer.render(this.scene, this.camera);
  }

  clear() {
    this.token++;
    for (const m of [this.soldiers, this.marks]) while (m.children.length) m.remove(m.children[0]);
    this.items = [];
    this.anims = [];
  }

  // Stand the soldiers in formation. `squads` is a list of squads, each a list of soldier types (null leaves a gap).
  // Resolves when every model is in (a model that fails to load leaves a marker so the slot can still be picked).
  async show(squads, { cols = COLS, reframe = true } = {}) {
    this.clear();
    const token = this.token;
    const jobs = [];
    const width = (squads.length - 1) * APART;
    let reach = 40;
    squads.forEach((squad, si) => {
      const inGroup = squad.length;
      squad.forEach((type, i) => {
        const x = -Math.floor(i / cols) * GAP,
          y = ((i % cols) - (Math.min(cols, inGroup) - 1) / 2) * GAP + (si - (squads.length - 1) / 2) * APART;
        reach = Math.max(reach, Math.abs(x) * 1.2 + 20, Math.abs(y) + 20);
        const holder = new THREE.Group();
        holder.position.set(x - 10, y, 0);
        holder.userData = { key: `${si}:${i}`, squad: si, index: i };
        this.soldiers.add(holder);
        const item = { holder, squad: si, index: i, type, key: holder.userData.key };
        this.items.push(item);
        if (type) jobs.push(this.build(item, token));
      });
    });
    const radius = Math.max(50, reach + 20, width / 2 + 45);
    this.floor.scale.set(radius, radius, 1);
    this.floor.position.set(-10, 0, -0.5);
    if (reframe) this.frameAll(width, reach); // swapping a soldier leaves the camera where the player put it
    await Promise.all(jobs);
    return token === this.token;
  }

  frameAll(width, reach) {
    const o = this.orbit,
      span = Math.max(width / 2 + 40, reach);
    o.target.set(-10, 0, 9);
    o.theta = width > 0 ? -0.2 : -0.55; // a line of squads is seen from the side, one squad from a corner
    o.phi = 1.28;
    o.dist = Math.max(55, span * 1.55);
    o.min = 25;
    o.max = o.dist * 4;
  }

  async build(item, token) {
    const t = item.type;
    try {
      const file = t.str('Land_Model_Name'),
        inst = file ? await loadModel(file, { teamColor: this.teamColor }).catch(() => null) : null;
      if (token !== this.token) return;
      if (!inst) return void this.missing(item);
      const scale = t.num('Scale_Factor', 1);
      inst.root.scale.setScalar(scale);
      // the model faces +X (the way a land battle's heading 0 points); turn it to face the camera's side
      item.holder.add(inst.root);
      item.inst = inst;
      // its weapon, armor and gear go on their bones
      await Promise.all(
        attachmentsOf(t).map(async a => {
          const bone = inst.bone ? inst.bone(a.bone) : null,
            part = bone ? await loadModel(a.model, { teamColor: this.teamColor }).catch(() => null) : null;
          if (part?.root && bone && token === this.token) bone.add(part.root);
        })
      );
      if (token !== this.token) return;
      const clip = await idleClip(t);
      if (token !== this.token) return;
      if (clip) {
        const a = new AnimState(inst, clip, {
          loop: true,
          time: ((item.index * 0.37 + item.squad * 0.11) % 1) * clip.duration,
          speed: t.num('Idle_Anim_00_Rate_Mod', 1)
        });
        a.pose();
        this.anims.push(a);
      }
      inst.syncFromBones?.();
    } catch (e) {
      console.warn('land view', t?.name, e.message);
      if (token === this.token) this.missing(item);
    }
  }

  missing(item) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 14, 12), new THREE.MeshBasicMaterial({ color: 0x55687a }));
    m.rotation.x = Math.PI / 2;
    m.position.z = 7;
    item.holder.add(m);
  }

  // Rings under soldiers: the selected one in gold, its squad's others faint.
  mark({ selected = null, squad = null } = {}) {
    while (this.marks.children.length) this.marks.remove(this.marks.children[0]);
    for (const it of this.items) {
      const on = it.key === selected,
        mate = squad !== null && it.squad === squad;
      if (!on && !mate) continue;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(on ? 6.5 : 6, on ? 8.2 : 6.6, 32),
        new THREE.MeshBasicMaterial({ color: on ? 0xffd76a : 0x4fb3ff, transparent: true, opacity: on ? 0.95 : 0.35, depthTest: false })
      );
      ring.position.set(it.holder.position.x, it.holder.position.y, 0.4);
      ring.renderOrder = 5;
      this.marks.add(ring);
    }
  }

  // The soldier under a screen point: the nearest one whose body (a vertical line above its feet) is close to it.
  pick(x, y) {
    const r = this.canvas.getBoundingClientRect(),
      v = new THREE.Vector3();
    let best = null,
      bestD = Infinity;
    for (const it of this.items) {
      for (const h of [2, 9, 16]) {
        v.set(it.holder.position.x, it.holder.position.y, h).project(this.camera);
        const px = r.left + ((v.x + 1) / 2) * r.width,
          py = r.top + ((1 - v.y) / 2) * r.height,
          d = Math.hypot(px - x, py - y);
        if (d < bestD) {
          bestD = d;
          best = it;
        }
      }
    }
    // how far a soldier reaches on screen: about its height at this distance
    const reach = (r.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360) * this.orbit.dist)) * 14;
    return best && bestD <= Math.max(14, reach) ? best.key : null;
  }

  // lose = true also ends the canvas's GL context (the window closing); leaving a tab keeps it, since the canvas is reused
  dispose(lose = false) {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.clear();
    this.renderer.dispose();
    if (lose) this.renderer.forceContextLoss?.();
  }
}
