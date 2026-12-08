// Ship builder: the deployment screen. When the human defends a planet in a single-player campaign space battle, the
// galaxy pauses just before the battle starts and this screen lets them place the fleet: a top-down plan with the
// enemy arriving from the top, formation presets, and drag-to-place. It only fills in `defender.deploy` in the battle
// setup (see shipdeploy.js); the battle itself reads that. Skipping it, or any failure, starts the battle as always.
// See docs/shipbuilder/DESIGN.md ("Deployment").
import { db } from '../gamedata.js';
import { loadMap } from '../ted.js';
import { pauseGalactic } from './galacticpause.js';
import { markers, spacePop } from './campaignbattle.js';
import { PRESETS, cleanDeploy, layoutFor, separate, zoneLimit } from './shipdeploy.js';
import { deployItems, fleetChoice, standardSpots, startingFleet } from './shipdeployunits.js';
import { drawSprite, spriteFor } from './shipdeploysilhouette.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const D = Math.PI / 180;
const wrap = h => ((((h + 180) % 360) + 360) % 360) - 180;
const CLASS_COLOR = ['#ff9e6b', '#ff9e6b', '#b9a3ff', '#ffd76a', '#6bd3b0', '#7fb6ff', '#ff6b9d'];
const CLASS_NAME = ['Fighters', 'Bombers', 'Transport', 'Corvette', 'Frigate', 'Capital ship', 'Super capital'];
const TURN = 15,
  NUDGE = 25,
  LOAD_SECONDS = 20;

let styled = false;
function addStyles() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
.sd-blocker{position:fixed;inset:0;z-index:60;background:rgba(2,6,10,.94)}
.sd-panel{position:fixed;z-index:61;inset:3vh 3vw;display:flex;flex-direction:column;background:#0a1219;border:1px solid var(--line,#2b4a66);color:var(--ink,#d7e6f5);
  font:13px 'Eurostile','Bank Gothic','Segoe UI',Arial,sans-serif;box-shadow:0 0 40px #000}
.sd-head{display:flex;align-items:baseline;gap:14px;padding:8px 14px;border-bottom:1px solid var(--line,#2b4a66)}
.sd-head h2{margin:0;font-size:16px;letter-spacing:.1em;text-transform:uppercase;font-weight:600}
.sd-head span{color:#8fa8bd}
.sd-body{flex:1;display:flex;min-height:0}
.sd-left,.sd-right{width:240px;padding:10px 12px;overflow:auto;flex:none}
.sd-left{border-right:1px solid var(--line,#2b4a66)}.sd-right{border-left:1px solid var(--line,#2b4a66);width:260px}
.sd-panel h3{margin:10px 0 6px;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#8fa8bd;font-weight:600}
.sd-panel h3:first-child{margin-top:0}
.sd-panel button{font:inherit;color:inherit;background:#0f1d29;border:1px solid var(--line,#2b4a66);padding:5px 9px;cursor:pointer}
.sd-panel button:hover:not(:disabled){border-color:var(--accent,#4fb3ff)}
.sd-panel button:disabled{opacity:.45;cursor:default}
.sd-panel button.sel{border-color:var(--gold,#ffd76a);background:#1c2a1a}
.sd-panel button.go{border-color:var(--good,#6be675);background:#0e2a1c;font-weight:600;padding:6px 16px}
.sd-presets{display:flex;flex-direction:column;gap:4px}
.sd-presets button{text-align:left}
.sd-hint{color:#8fa8bd;margin:6px 0 0;min-height:3.2em;line-height:1.35}
.sd-row{display:flex;flex-wrap:wrap;gap:4px}
.sd-main{flex:1;position:relative;min-width:0}
.sd-main canvas{position:absolute;inset:0;width:100%;height:100%;outline:none;cursor:default;touch-action:none}
.sd-help{position:absolute;left:10px;bottom:8px;right:10px;color:#6f879b;font-size:11.5px;pointer-events:none}
.sd-loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#8fa8bd}
.sd-list{list-style:none;margin:0;padding:0}
.sd-list li{display:flex;align-items:center;gap:7px;padding:3px 6px;cursor:pointer;border:1px solid transparent;white-space:nowrap;overflow:hidden}
.sd-list li:hover{border-color:var(--line,#2b4a66)}.sd-list li.on{border-color:var(--gold,#ffd76a);background:#1a2418}
.sd-list i{flex:none;width:9px;height:9px;border-radius:2px}
.sd-list b{font-weight:400;overflow:hidden;text-overflow:ellipsis}.sd-list small{color:#6f879b;margin-left:auto;padding-left:6px}
.sd-list h4{margin:10px 0 4px;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#6f879b;font-weight:600}
.sd-list li.off{opacity:.55}.sd-list li.off b{font-style:italic}
.sd-pm{flex:none;width:22px;height:22px;padding:0!important;line-height:1;text-align:center;font-size:15px}
.sd-pm.plus{border-color:#3d6a45!important;color:#8fe39b}.sd-pm.minus{border-color:#7a4a45!important;color:#ff9b91}
.sd-pm:disabled{opacity:.3!important}
.sd-meter{margin:2px 0 6px}.sd-meter .bar{height:6px;background:#13202c;border:1px solid var(--line,#2b4a66);margin-top:4px}
.sd-meter .bar i{display:block;height:100%;background:#4fb3ff}.sd-meter.full .bar i{background:#ffd76a}
.sd-meter .row{display:flex;align-items:center;justify-content:space-between;gap:6px}
.sd-list small.hurt{color:#ff9b91}
.sd-foot{display:flex;align-items:center;gap:8px;padding:8px 14px;border-top:1px solid var(--line,#2b4a66)}
.sd-foot .sd-msg{flex:1;color:#8fa8bd}
`;
  document.head.appendChild(s);
}

// The caller's hook (galactic.js advanceBattle). Returns true when this screen has taken the battle over; it calls
// `go(setup)` itself once the player has chosen (or skipped). False means start the battle at once, as before.
export function offerDeployment(game, battle, setup, go) {
  const cb = setup?.campaign;
  if (!cb || game.net || game.mpBattles || battle.linked || battle.mode !== 'space' || battle.defender !== game.me) return false;
  if ((cb.defender?.units || []).length < 2 || new URLSearchParams(location.search).has('nodeploy')) return false;
  new DeployScreen(game, battle, setup, go).start();
  return true;
}

export class DeployScreen {
  constructor(game, battle, setup, go) {
    this.game = game;
    this.battle = battle;
    this.setup = setup;
    this.go = go;
    this.sel = new Set();
    this.zoom = 1;
    this.preset = 'default';
    this.dirty = false; // the layout was changed
    this.done = false;
    this.items = []; // the ships that start in the fight, drawn on the plan
    this.fight = new Set(); // the ships chosen to start in the fight (those that cost population)
    this.autoFight = new Set(); // what the battle would do on its own
  }

  async start() {
    try {
      addStyles();
      this.build();
      pauseGalactic(this.game, true);
      // never hold the battle back for long: a stalled load starts it the usual way
      await Promise.race([this.load(), new Promise((_, no) => setTimeout(() => no(new Error('loading took too long')), LOAD_SECONDS * 1000))]);
      if (this.done) return;
      if (this.items.length < 2) return this.finish(null);
      this.ready();
    } catch (error) {
      console.warn('deployment screen skipped:', error);
      this.finish(null);
    }
  }

  // ---------- data ----------
  async load() {
    const cb = this.setup.campaign;
    this.choice = fleetChoice(cb.defender.units, this.battle.defender);
    // ships carried aboard the flagship are not part of the choice; every other ship is listed, fighting or not
    const listed = this.choice.roster.filter(u => !this.choice.rider(u));
    // the ships' models give their size; without them a ship is sized by class
    try {
      const [{ preloadModels }, S] = await Promise.all([import('../model.js'), import('./sim.js')]),
        names = new Set(),
        seen = new Set();
      for (const u of this.choice.roster) S.modelsForType(u.type, null, names, seen);
      await preloadModels([...names].filter(Boolean));
    } catch (error) {
      console.warn('deployment: ship models not loaded, sizes are approximate', error);
    }
    this.all = deployItems(listed);
    this.byGid = new Map(this.all.map(i => [i.gid, i]));
    this.locked = this.choice.pathfinder; // a set pathfinder starts alone, by the game's own rule: nothing to choose
    this.autoFight = new Set(
      startingFleet(this.choice)
        .placed.filter(u => spacePop(u.type) >= 1)
        .map(u => u.gid)
    );
    this.fight = new Set(this.autoFight);
    this.refit();
    let away = NaN;
    try {
      const map = await loadMap(String(this.setup.mapFile).trim());
      const at = markers(map, 'Defending Forces Position')[0],
        entries = markers(map, 'Attacker Entry Position');
      if (at && entries.length) away = Math.min(...entries.map(e => Math.hypot(e.x - at.x, e.y - at.y)));
    } catch (error) {
      console.warn('deployment: the map is not available, using a typical zone', error);
    }
    this.away = away;
    this.zone = zoneLimit(away, Math.max(0, ...Object.values(this.standard).map(s => Math.hypot(s.f, s.l))));
  }

  // ---------- who fights ----------
  cost(it) {
    return spacePop(it.type);
  }
  // Population in use by the fleet that starts (ships carried aboard the flagship count, as in the battle).
  population() {
    const { reserve } = startingFleet(this.choice, this.fight),
      out = new Set(reserve);
    return { used: this.choice.roster.reduce((n, u) => n + (out.has(u) || spacePop(u.type) < 1 ? 0 : spacePop(u.type)), 0), cap: this.choice.cap };
  }
  fightChanged() {
    return this.fight.size !== this.autoFight.size || [...this.fight].some(g => !this.autoFight.has(g));
  }
  // The ships on the plan follow the choice: recompute them, the standard arrangement, and the places. A named formation
  // is laid out again for the ships now in the fight; a hand-made layout keeps its ships where they stand and puts a
  // ship that joined at its standard place, pushing the others aside.
  refit() {
    const fielded = new Set(startingFleet(this.choice, this.fight).placed.map(u => u.gid));
    this.items = this.all.filter(i => fielded.has(i.gid));
    this.standard = standardSpots(this.items);
    this.sprites = new Map(this.items.map(i => [i.gid, spriteFor(i.type)]));
    this.sel = new Set([...this.sel].filter(g => fielded.has(g)));
    if (this.preset === 'default' || !this.spots) this.spots = structuredClone(this.standard);
    else if (this.preset !== 'custom') this.spots = layoutFor(this.preset, this.items, this.zone) || structuredClone(this.standard);
    else {
      const kept = {},
        fresh = new Set();
      for (const i of this.items) {
        if (this.spots[i.gid]) kept[i.gid] = this.spots[i.gid];
        else (kept[i.gid] = { ...this.standard[i.gid] }), fresh.add(i.gid);
      }
      this.spots = fresh.size ? separate(kept, this.items, fresh, this.zone) : kept;
    }
  }
  toggle(gid) {
    const it = this.byGid.get(gid);
    if (!it || this.locked || this.cost(it) < 1) return;
    if (this.fight.has(gid)) {
      if (this.fight.size <= 1) return this.say('At least one ship has to fight.');
      this.fight.delete(gid);
    } else {
      const { used, cap } = this.population();
      if (cap > 0 && used + this.cost(it) > cap) return this.say(`No room: ${used} of ${cap} population is in use and this ship needs ${this.cost(it)}. Hold another back first.`);
      this.fight.add(gid);
    }
    this.refit();
    this.sync();
  }
  say(text) {
    this.message = text;
    clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => {
      this.message = '';
      if (!this.done) this.refreshButtons();
    }, 4500);
    this.refreshButtons();
  }

  // ---------- layout ----------
  build() {
    this.blocker = document.createElement('div');
    this.blocker.className = 'sd-blocker';
    this.root = document.createElement('div');
    this.root.className = 'sd-panel';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Deploy the fleet');
    const textId = this.game.galaxy?.planets?.[this.battle.p]?.type?.str('Text_ID'),
      planet = (textId && db.t(textId)) || '';
    this.root.innerHTML = `
      <div class="sd-head"><h2>Deploy the fleet</h2><span>${esc(planet)}${planet ? ' · ' : ''}the enemy arrives from the top of the plan</span></div>
      <div class="sd-body">
        <aside class="sd-left">
          <h3>Formation</h3><div class="sd-presets" data-presets></div><p class="sd-hint" data-hint></p>
          <h3>Selected ships</h3>
          <div class="sd-row"><button data-act="turn-l" title="Turn to port (Q)">⟲ ${TURN}°</button><button data-act="turn-r" title="Turn to starboard (E)">⟳ ${TURN}°</button></div>
          <div class="sd-row" style="margin-top:4px"><button data-act="face-in">Face the enemy</button><button data-act="face-out">Face outward</button></div>
          <div class="sd-row" style="margin-top:4px"><button data-act="all">Select all</button><button data-act="none">Clear</button></div>
        </aside>
        <main class="sd-main"><canvas tabindex="0" aria-label="Fleet plan: drag ships to place them"></canvas>
          <div class="sd-loading" data-loading>Preparing the fleet…</div>
          <div class="sd-help">Drag a ship to move it, drag empty space to select several, shift-click to add · Q and E turn · arrow keys nudge · wheel zooms</div></main>
        <aside class="sd-right"><h3>Fleet</h3><div class="sd-meter" data-meter></div><ul class="sd-list" data-list></ul></aside>
      </div>
      <div class="sd-foot"><button data-act="reset">Reset</button><span class="sd-msg" data-msg></span>
        <button data-act="skip" title="Start the battle with the usual arrangement">Skip</button><button class="go" data-act="go" disabled>Deploy and fight</button></div>`;
    document.body.append(this.blocker, this.root);
    this.canvas = this.root.querySelector('canvas');
    this.$ = sel => this.root.querySelector(sel);
    this.onKey = e => this.key(e);
    addEventListener('keydown', this.onKey, true);
    this.root.addEventListener('click', e => {
      const b = e.target.closest('button[data-act]');
      if (b && !b.disabled) this.act(b.dataset.act, b);
    });
  }

  ready() {
    this.$('[data-loading]').remove();
    this.$('[data-act="go"]').disabled = false;
    const box = this.$('[data-presets]');
    for (const p of PRESETS) {
      const b = document.createElement('button');
      b.dataset.act = 'preset';
      b.dataset.id = p.id;
      b.textContent = p.label;
      b.title = p.hint;
      b.addEventListener('mouseenter', () => (this.$('[data-hint]').textContent = p.hint));
      b.addEventListener('mouseleave', () => this.refreshHint());
      box.appendChild(b);
    }
    this.canvas.addEventListener('pointerdown', e => this.down(e));
    this.canvas.addEventListener('pointermove', e => this.move(e));
    this.canvas.addEventListener('pointerup', e => this.up(e));
    this.canvas.addEventListener('pointercancel', e => this.up(e));
    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      this.zoom = Math.max(0.6, Math.min(3, this.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
      this.draw();
    });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.canvas);
    this.renderList();
    this.refreshButtons();
    this.draw();
    this.canvas.focus();
  }

  refreshHint() {
    this.$('[data-hint]').textContent = PRESETS.find(p => p.id === this.preset)?.hint || 'Your own layout.';
  }
  refreshButtons() {
    for (const b of this.root.querySelectorAll('[data-act="preset"]')) b.classList.toggle('sel', b.dataset.id === this.preset);
    for (const a of ['turn-l', 'turn-r', 'face-in', 'face-out']) this.$(`[data-act="${a}"]`).disabled = !this.sel.size;
    this.$('[data-act="none"]').disabled = !this.sel.size;
    this.refreshHint();
    const n = this.items.length,
      held = this.all.length - n,
      { used, cap } = this.population();
    this.$('[data-msg]').textContent =
      this.message ||
      `${n} ship${n === 1 ? '' : 's'} in the fight` +
        (held ? ` · ${held} in reserve` : '') +
        (this.dirty ? ' · layout changed' : this.fightChanged() ? ' · fleet changed' : ' · standard arrangement');
    const meter = this.$('[data-meter]');
    meter.className = 'sd-meter' + (cap > 0 && used >= cap ? ' full' : '');
    meter.innerHTML =
      `<div class="row"><span>Population <b>${used}${cap > 0 ? ' / ' + cap : ''}</b></span><button data-act="auto" ${this.locked || !this.fightChanged() ? 'disabled' : ''} title="Back to who the battle would send on its own">Auto</button></div>` +
      (cap > 0 ? `<div class="bar"><i style="width:${Math.min(100, (used / cap) * 100)}%"></i></div>` : '') +
      (this.locked ? '<p class="sd-hint">A pathfinder is set, so only that ship starts the fight.</p>' : '');
  }
  renderList() {
    const ul = this.$('[data-list]');
    ul.innerHTML = '';
    const fielded = new Set(this.items.map(i => i.gid)),
      { used, cap } = this.population();
    const section = (title, rows, fighting) => {
      if (!rows.length) return;
      const head = document.createElement('h4');
      head.textContent = `${title} (${rows.length})`;
      ul.appendChild(head);
      for (const it of rows) ul.appendChild(this.row(it, fighting, used, cap));
    };
    section('In the fight', this.all.filter(i => fielded.has(i.gid)), true);
    section('In reserve', this.all.filter(i => !fielded.has(i.gid)), false);
  }
  row(it, fighting, used, cap) {
    const li = document.createElement('li'),
      cost = this.cost(it),
      hull = it.unit.cond?.hull,
      name = it.name || it.label;
    li.dataset.gid = it.gid;
    li.className = (this.sel.has(it.gid) && fighting ? 'on ' : '') + (fighting ? '' : 'off');
    let button;
    if (cost < 1) button = '<button class="sd-pm" disabled title="Costs no population: always in the fight">·</button>';
    else if (fighting)
      button = `<button class="sd-pm minus" data-act="toggle" data-gid="${esc(it.gid)}" title="Hold back in reserve" ${this.locked || this.fight.size <= 1 ? 'disabled' : ''}>−</button>`;
    else {
      const room = !(cap > 0 && used + cost > cap);
      button = `<button class="sd-pm plus" data-act="toggle" data-gid="${esc(it.gid)}" title="${room ? 'Send into the fight' : 'No room under the population cap'}" ${this.locked || !room ? 'disabled' : ''}>+</button>`;
    }
    const hurt = Number.isFinite(hull) && hull < 0.999;
    li.innerHTML =
      button +
      `<i style="background:${CLASS_COLOR[it.cls] || '#ccc'}"></i><b title="${esc(name)}">${esc(name)}</b>` +
      `<small${hurt && hull < 0.75 ? ' class="hurt"' : ''}>${cost >= 1 ? 'pop ' + cost : ''}${hurt ? (cost >= 1 ? ' · ' : '') + Math.round(hull * 100) + '%' : ''}</small>`;
    li.addEventListener('click', e => {
      if (!e.target.closest('button') && fighting) this.pick(it.gid, e.shiftKey || e.ctrlKey || e.metaKey);
    });
    return li;
  }

  // ---------- actions ----------
  act(name, button) {
    if (name === 'preset') return this.preset_(button.dataset.id);
    if (name === 'reset') return this.reset();
    if (name === 'toggle') return this.toggle(button.dataset.gid);
    if (name === 'auto') {
      this.fight = new Set(this.autoFight);
      this.refit();
      return this.sync();
    }
    if (name === 'skip') return this.finish(null);
    if (name === 'go') return this.finish(this.result());
    if (name === 'turn-l') return this.turn(TURN);
    if (name === 'turn-r') return this.turn(-TURN);
    if (name === 'face-in') return this.facing(() => 0);
    if (name === 'face-out')
      return this.facing(s => {
        const a = Math.atan2(s.l, s.f) / D; // the bearing from the middle of the formation
        return Math.hypot(s.f, s.l) < 1 ? 0 : a;
      });
    if (name === 'all') this.sel = new Set(this.items.map(i => i.gid));
    if (name === 'none') this.sel.clear();
    this.sync();
  }
  preset_(id) {
    if (id === 'default') {
      this.spots = structuredClone(this.standard);
      this.dirty = false;
    } else {
      const spots = layoutFor(id, this.items, this.zone);
      if (!spots) return;
      this.spots = spots;
      this.dirty = true;
    }
    this.preset = id;
    this.sel.clear();
    this.sync();
  }
  // Everything back to what the battle does on its own: its own fleet and its own arrangement.
  reset() {
    this.fight = new Set(this.autoFight);
    this.preset = 'default';
    this.dirty = false;
    this.sel.clear();
    this.refit();
    this.sync();
  }
  turn(by) {
    for (const g of this.sel) this.spots[g].h = wrap(this.spots[g].h + by);
    this.drop(); // a turned ship may swing into its neighbours
  }
  facing(fn) {
    for (const g of this.sel) this.spots[g].h = Math.round(wrap(fn(this.spots[g])));
    this.drop();
  }
  changed() {
    this.preset = 'custom';
    this.dirty = true;
    this.sync();
  }
  sync() {
    this.renderList();
    this.refreshButtons();
    this.draw();
  }
  pick(gid, add) {
    if (add) this.sel.has(gid) ? this.sel.delete(gid) : this.sel.add(gid);
    else this.sel = new Set([gid]);
    this.sync();
  }
  result() {
    const chose = this.fightChanged();
    if (!this.dirty && !chose) return null;
    return cleanDeploy(
      { preset: this.preset, spots: this.dirty ? this.spots : {}, ...(chose ? { fight: [...this.fight] } : {}) },
      new Set(this.all.map(i => i.gid)),
      this.zone
    );
  }
  finish(deploy) {
    if (this.done) return;
    this.done = true;
    if (this.onKey) removeEventListener('keydown', this.onKey, true);
    this.ro?.disconnect();
    this.blocker?.remove();
    this.root?.remove();
    if (deploy) this.setup.campaign.defender.deploy = deploy;
    // The galaxy stays paused: the page is about to leave for the battle.
    Promise.resolve()
      .then(() => this.go(this.setup))
      .catch(error => {
        console.error(error);
        pauseGalactic(this.game, false);
      });
  }

  // ---------- keys ----------
  key(e) {
    if (this.done) return;
    const k = e.key;
    let used = true;
    if (k === 'Escape') this.finish(null);
    else if (!this.items) used = false;
    else if (k === 'q' || k === 'Q') this.turn(TURN);
    else if (k === 'e' || k === 'E') this.turn(-TURN);
    else if ((e.ctrlKey || e.metaKey) && (k === 'a' || k === 'A')) this.act('all');
    else if (k.startsWith('Arrow') && this.sel.size) {
      const step = e.shiftKey ? NUDGE * 4 : NUDGE,
        df = k === 'ArrowUp' ? step : k === 'ArrowDown' ? -step : 0,
        dl = k === 'ArrowLeft' ? step : k === 'ArrowRight' ? -step : 0;
      this.shift(df, dl, this.snapshot());
      this.drop();
    } else used = false;
    if (used) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  // ---------- the plan ----------
  metrics() {
    const w = this.canvas.clientWidth,
      h = this.canvas.clientHeight,
      k = (Math.min(w, h) / (2 * this.zone * 1.18)) * this.zoom;
    return { w, h, k, cx: w / 2, cy: h / 2 };
  }
  at(ev) {
    const r = this.canvas.getBoundingClientRect(),
      m = this.metrics(),
      x = ev.clientX - r.left,
      y = ev.clientY - r.top;
    return { x, y, f: (m.cy - y) / m.k, l: (m.cx - x) / m.k };
  }
  snapshot() {
    return Object.fromEntries([...this.sel].map(g => [g, { ...this.spots[g] }]));
  }
  shift(df, dl, from) {
    for (const [g, s] of Object.entries(from)) {
      let f = s.f + df,
        l = s.l + dl;
      const r = Math.hypot(f, l);
      if (r > this.zone) (f *= this.zone / r), (l *= this.zone / r);
      Object.assign(this.spots[g], { f: Math.round(f), l: Math.round(l) });
    }
  }
  drop() {
    this.spots = separate(this.spots, this.items, new Set(this.sel), this.zone);
    this.changed();
  }
  hit(p, m) {
    for (const it of [...this.items].reverse()) {
      const s = this.spots[it.gid],
        dx = p.x - (m.cx - s.l * m.k),
        dy = p.y - (m.cy - s.f * m.k),
        phi = -s.h * D,
        lx = dx * Math.cos(phi) + dy * Math.sin(phi),
        ly = -dx * Math.sin(phi) + dy * Math.cos(phi);
      if (Math.abs(lx) <= Math.max(5, (it.beam * m.k) / 2) && Math.abs(ly) <= Math.max(7, (it.length * m.k) / 2)) return it.gid;
    }
    return null;
  }
  down(e) {
    if (e.button !== 0) return;
    this.canvas.focus();
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.at(e),
      gid = this.hit(p, this.metrics()),
      add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (gid) {
      if (add) this.sel.has(gid) ? this.sel.delete(gid) : this.sel.add(gid);
      else if (!this.sel.has(gid)) this.sel = new Set([gid]);
      this.drag = { from: p, start: this.snapshot(), moved: false };
    } else {
      if (!add) this.sel.clear();
      this.drag = { from: p, box: true, base: new Set(this.sel) };
    }
    this.sync();
  }
  move(e) {
    if (!this.drag) return;
    const p = this.at(e),
      d = this.drag,
      m = this.metrics();
    if (d.box) {
      d.to = p;
      const x0 = Math.min(d.from.x, p.x),
        x1 = Math.max(d.from.x, p.x),
        y0 = Math.min(d.from.y, p.y),
        y1 = Math.max(d.from.y, p.y);
      this.sel = new Set(d.base);
      for (const it of this.items) {
        const s = this.spots[it.gid],
          sx = m.cx - s.l * m.k,
          sy = m.cy - s.f * m.k;
        if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) this.sel.add(it.gid);
      }
    } else {
      if (!d.moved && Math.hypot(p.x - d.from.x, p.y - d.from.y) < 3) return;
      d.moved = true;
      this.shift((d.from.y - p.y) / m.k, (d.from.x - p.x) / m.k, d.start);
    }
    this.draw();
  }
  up(e) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.box) return this.sync();
    if (d.moved) this.drop();
    else this.sync();
  }

  draw() {
    const c = this.canvas;
    if (!c || !this.items || this.done) return;
    const dpr = Math.min(2, devicePixelRatio || 1),
      m = this.metrics();
    if (c.width !== Math.round(m.w * dpr) || c.height !== Math.round(m.h * dpr)) {
      c.width = Math.round(m.w * dpr);
      c.height = Math.round(m.h * dpr);
    }
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, m.w, m.h);
    const { k, cx, cy } = m;
    // rings every 500 units, the zone, and the line to the enemy
    g.lineWidth = 1;
    g.strokeStyle = '#13202c';
    for (let r = 500; r < this.zone * 1.4; r += 500) (g.beginPath(), g.arc(cx, cy, r * k, 0, 7), g.stroke());
    g.strokeStyle = '#1b2f40';
    g.beginPath();
    g.moveTo(cx, 0);
    g.lineTo(cx, m.h);
    g.moveTo(0, cy);
    g.lineTo(m.w, cy);
    g.stroke();
    g.setLineDash([8, 6]);
    g.strokeStyle = '#3f7fb0';
    g.beginPath();
    g.arc(cx, cy, this.zone * k, 0, 7);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = '#8fa8bd';
    g.font = '12px sans-serif';
    g.textAlign = 'center';
    g.fillText('▲ the enemy arrives from this side' + (Number.isFinite(this.away) ? ` · ${Math.round(this.away)} away` : ''), cx, 16);
    g.fillText('▼ your rear', cx, m.h - 30);
    g.textAlign = 'left';
    g.fillStyle = '#4f6a80';
    g.fillText('0', cx + 4, cy - 4);
    // ships
    for (const it of this.items) {
      const s = this.spots[it.gid],
        on = this.sel.has(it.gid),
        w = Math.max(5, it.beam * k),
        h = Math.max(7, it.length * k);
      g.save();
      g.translate(cx - s.l * k, cy - s.f * k);
      g.rotate(-s.h * D);
      const sprite = this.sprites?.get(it.gid),
        color = CLASS_COLOR[it.cls] || '#ccc';
      if (sprite && it.length * k >= 6) {
        // the ship's own silhouette, outlined (gold when selected), with a mark just ahead of the bow
        drawSprite(g, sprite, k, color, on ? '#ffd76a' : '#0a1219', on ? 2 : 1.2, 11);
        g.fillStyle = on ? '#ffd76a' : '#e8f1fb';
        g.beginPath();
        g.moveTo(0, -h / 2 - 7);
        g.lineTo(-3.5, -h / 2 - 1);
        g.lineTo(3.5, -h / 2 - 1);
        g.closePath();
        g.fill();
      } else {
        g.fillStyle = color;
        g.globalAlpha = 0.82;
        g.fillRect(-w / 2, -h / 2, w, h);
        g.globalAlpha = 1;
        g.fillStyle = '#0a1219'; // the bow
        g.beginPath();
        g.moveTo(0, -h / 2 - 1);
        g.lineTo(-w * 0.28, -h / 2 + Math.min(h * 0.28, 12));
        g.lineTo(w * 0.28, -h / 2 + Math.min(h * 0.28, 12));
        g.closePath();
        g.fill();
        g.lineWidth = on ? 2 : 1;
        g.strokeStyle = on ? '#ffd76a' : '#0a1219';
        g.strokeRect(-w / 2, -h / 2, w, h);
      }
      g.restore();
      if (on) {
        g.fillStyle = '#ffd76a';
        g.textAlign = 'center';
        g.fillText(it.name || it.label, cx - s.l * k, cy - s.f * k + h / 2 + 14);
        g.textAlign = 'left';
      }
    }
    if (this.drag?.box && this.drag.to) {
      const a = this.drag.from,
        b = this.drag.to;
      g.strokeStyle = '#ffd76a';
      g.fillStyle = 'rgba(255,215,106,.08)';
      g.setLineDash([4, 3]);
      g.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      g.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      g.setLineDash([]);
    }
  }
}
