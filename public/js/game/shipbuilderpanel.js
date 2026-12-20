// Ship builder: the galactic conquest designer window.
// Pick a hull you can build, drag weapons from the palette onto its stock slots or anywhere on the hull (a placed
// mount), set each mount's facing and fire arc, name it and save. A saved design becomes a ship type the construction
// tab offers wherever its hull can be built (see shipdesign.js, docs/shipbuilder/DESIGN.md).
import * as THREE from '../../vendor/three/build/three.module.js';
import { db } from '../gamedata.js';
import { preloadModels, getModelData, buildModel } from '../model.js';
import { pauseGalactic } from './galacticpause.js';
import * as sd from './shipdesign.js';
import * as sr from './shipresearch.js';
import { encodeDesign, decodeDesign, codeBlock } from './shipcode.js';
import { refitCandidates, queueRefit, REFIT_LABOR_SHARE } from './shiprefit.js';
import { payAsYouGo, yardGate } from './galacticproduction.js';
import { fleetRoster } from './shiproster.js';
import { numberShips, renameShip, isShip, MAX_NAME } from './shipnames.js';
import { rankName, stars, progress, earnsXp, RANK_BONUS, SURVIVE_XP } from './shipxp.js';
import { conditionColor } from './shipcondition.js';
import { LandDesignPanel } from './landdesignpanel.js';

const up = s => String(s || '').toUpperCase();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const label = t => db.t(t.str('Text_ID')) || t.name;
const D = Math.PI / 180;
const GROUPS = [
  ['HARD_POINT_WEAPON_LASER', 'Lasers & turbolasers'],
  ['HARD_POINT_WEAPON_ION_CANNON', 'Ion cannons'],
  ['HARD_POINT_WEAPON_MASS_DRIVER', 'Mass drivers'],
  ['HARD_POINT_WEAPON_MISSILE', 'Missiles'],
  ['HARD_POINT_WEAPON_TORPEDO', 'Torpedoes']
];
const KIND = Object.fromEntries([
  ...GROUPS,
  ['HARD_POINT_ENGINE', 'Engines'],
  ['HARD_POINT_SHIELD_GENERATOR', 'Shield generator'],
  ['HARD_POINT_TRACTOR_BEAM', 'Tractor beam'],
  ['HARD_POINT_FIGHTER_BAY', 'Fighter bay'],
  ['HARD_POINT_GRAVITY_WELL', 'Gravity well'],
  ['HARD_POINT_WEAPON_SPECIAL', 'Special weapon']
]);
const kindName = k =>
  KIND[k] ||
  k
    .replace(/^HARD_POINT_(WEAPON_)?/, '')
    .replace(/_/g, ' ')
    .toLowerCase();

// Hull models: the bow is -Y, port is +X, up is +Z. A mount's yaw turns its fire axis from +X toward +Y.
// The window shows a bearing instead: 0° bow, 90° starboard, 180° stern, 270° port.
const yawFromBearing = b => Math.atan2(-Math.cos(b * D), -Math.sin(b * D)) / D;
const bearingFromYaw = y => (((Math.atan2(-Math.cos(y * D), -Math.sin(y * D)) / D) % 360) + 360) % 360;

const COLORS = {
  stock: 0xd7e6f5,
  swapped: 0xffd76a,
  empty: 0xff6b5e,
  locked: 0x55687a,
  mount: 0x4fb3ff,
  bay: 0xb46cff,
  selected: 0x6be675
};

let styled = false;
function addStyles() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
.sb-blocker{position:fixed;inset:0;z-index:20;background:rgba(0,0,0,.55)}
.sb-panel{position:fixed;inset:3vh 3vw;z-index:21;display:flex;flex-direction:column;background:var(--glass,rgba(6,14,24,.92));
  border:1px solid var(--line,#2b4a66);color:var(--ink,#d7e6f5);font:13px 'Eurostile','Bank Gothic','Segoe UI',Arial,sans-serif;
  box-shadow:0 0 0 1px rgba(79,179,255,.15),0 12px 48px rgba(0,0,0,.6)}
.sb-panel h2{margin:0;font-size:16px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent,#4fb3ff)}
.sb-panel h3{margin:12px 0 6px;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--dim,#7f95ab)}
.sb-tabs{display:flex;gap:4px}.sb-tabs button{min-width:90px}
.sb-refit{flex:1;overflow:auto;padding:12px 16px}.sb-refit table{width:100%;border-collapse:collapse}.sb-refit td,.sb-refit th{padding:5px 8px;border-bottom:1px solid var(--line,#2b4a66);text-align:left}.sb-refit th{color:var(--dim,#7f95ab);font-weight:normal}
.sb-head{display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid var(--line,#2b4a66)}
.sb-body{flex:1;display:grid;grid-template-columns:220px 1fr 330px;min-height:0}
.sb-left,.sb-right{overflow-y:auto;overflow-x:hidden;padding:4px 12px 12px}
.sb-left{border-right:1px solid var(--line,#2b4a66)}.sb-right{border-left:1px solid var(--line,#2b4a66)}
.sb-view{position:relative;min-width:0;min-height:0}
.sb-view canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}
.sb-view canvas.drop{outline:2px dashed var(--accent,#4fb3ff);outline-offset:-6px}
.sb-hint{position:absolute;left:10px;right:10px;bottom:8px;color:var(--dim,#7f95ab);font-size:11px;pointer-events:none;text-shadow:0 1px 2px #000}
.sb-legend{position:absolute;left:10px;top:8px;font-size:11px;pointer-events:none;text-shadow:0 1px 2px #000}
.sb-legend i{display:inline-block;width:9px;height:9px;border-radius:50%;margin:0 4px 0 10px;vertical-align:-1px}
.sb-legend i:first-child{margin-left:0}
.sb-loading{position:absolute;inset:0;display:grid;place-items:center;color:var(--dim,#7f95ab);pointer-events:none}
.sb-panel [hidden]{display:none!important}
.sb-list{list-style:none;margin:0;padding:0}
.sb-list li{margin:2px 0}
.sb-list button{width:100%;text-align:left}
.sb-panel button{font:inherit;color:inherit;background:rgba(79,179,255,.08);border:1px solid var(--line,#2b4a66);padding:5px 8px;cursor:pointer}
.sb-panel button:hover:not(:disabled){border-color:var(--accent,#4fb3ff);background:rgba(79,179,255,.18)}
.sb-panel button:disabled{opacity:.45;cursor:default}
.sb-panel button.sel{border-color:var(--gold,#ffd76a);color:var(--gold,#ffd76a)}
.sb-panel button.sb-primary{border-color:var(--accent,#4fb3ff);color:#fff;background:rgba(79,179,255,.3)}
.sb-panel input[type=text],.sb-panel select{font:inherit;color:inherit;background:rgba(0,0,0,.35);border:1px solid var(--line,#2b4a66);padding:5px 6px;width:100%}
.sb-panel input[type=range]{width:100%}
.sb-design{display:flex;gap:4px;align-items:stretch}.sb-design>button:first-child{flex:1;min-width:0}.sb-list .sb-design>button:not(:first-child){width:34px;flex:0 0 34px;text-align:center}
.sb-design small{display:block;color:var(--dim,#7f95ab)}
.sb-bar{height:10px;background:rgba(255,255,255,.06);border:1px solid var(--line,#2b4a66);margin:4px 0}
.sb-bar>div{height:100%;background:var(--accent,#4fb3ff)}.sb-bar.over>div{background:var(--bad,#ff6b5e)}
.sb-stats{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:6px 0}.sb-stats dt{color:var(--dim,#7f95ab)}.sb-stats dd{margin:0;text-align:right}
.sb-problems{color:var(--bad,#ff6b5e);margin:6px 0;padding-left:16px}.sb-ok{color:var(--good,#6be675);margin:6px 0}
.sb-pal{display:grid;gap:3px}
.sb-item{border:1px solid var(--line,#2b4a66);padding:4px 6px;cursor:grab;background:rgba(255,255,255,.03)}
.sb-item:hover{border-color:var(--accent,#4fb3ff)}.sb-item.armed{border-color:var(--gold,#ffd76a)}
.sb-item b{font-weight:normal}.sb-item small{display:block;color:var(--dim,#7f95ab)}
.sb-insp{border:1px solid var(--line,#2b4a66);padding:8px;margin-top:8px;background:rgba(0,0,0,.25)}
.sb-insp label{display:block;margin:6px 0 2px;color:var(--dim,#7f95ab)}
.sb-row{display:flex;gap:6px;margin-top:8px;align-items:stretch}.sb-row>*{flex:1;min-height:32px}
.sb-slots{display:grid;gap:3px}.sb-slots label{display:grid;grid-template-columns:28px 1fr;align-items:center;gap:4px}
.sb-research{flex:1;overflow:auto;padding:12px 16px}
.sb-rhead{display:flex;gap:24px;align-items:center;flex-wrap:wrap;color:var(--dim,#7f95ab)}.sb-rhead b{color:var(--ink,#d7e6f5);font-weight:normal}
.sb-rhead label{display:flex;gap:6px;align-items:center;margin-left:auto;cursor:pointer}
.sb-tree{position:relative;margin:8px 0}.sb-tree.off{filter:grayscale(1);opacity:.5}.sb-panel .sb-tree.off .sb-node{cursor:default;opacity:1}.sb-tree svg{position:absolute;inset:0;pointer-events:none}
.sb-tree path{fill:none;stroke:var(--line,#2b4a66);stroke-width:2}.sb-tree path.on{stroke:var(--good,#6be675)}
.sb-panel .sb-node{position:absolute;width:190px;height:66px;padding:5px 8px;text-align:left;overflow:hidden;line-height:1.25;background:#08131f}
.sb-node small{display:block;color:var(--dim,#7f95ab);font-size:11px}
.sb-panel .sb-node.ready{border-color:var(--accent,#4fb3ff)}
.sb-panel .sb-node.done{border-color:var(--good,#6be675);background:#0c2016}
.sb-panel .sb-node.active{border-color:var(--gold,#ffd76a)}
.sb-panel .sb-node.locked{opacity:.5;cursor:default}
.sb-node i{position:absolute;left:0;bottom:0;height:3px;background:var(--gold,#ffd76a)}
.sb-panel .sb-node.root{cursor:default;text-align:center}.sb-panel .sb-node.bureau{width:130px}
.sb-msg{min-height:1.4em;color:var(--gold,#ffd76a);margin:6px 0}
.sb-open-btn{position:absolute;z-index:2;white-space:nowrap;font:12px 'Eurostile','Bank Gothic','Segoe UI',Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;
  color:var(--ink,#d7e6f5);background:rgba(6,14,24,.85);border:1px solid var(--line,#2b4a66);padding:3px 8px;cursor:pointer;pointer-events:auto}
.sb-open-btn:hover{border-color:var(--accent,#4fb3ff)}
`;
  document.head.appendChild(s);
}

export class ShipBuilderPanel {
  constructor(game) {
    this.game = game;
    this.open = false;
  }

  get galaxy() {
    return this.game.galaxy;
  }
  get player() {
    return this.galaxy?.players.find(p => p.faction === this.game.me) || null;
  }

  show() {
    if (this.open || !this.player) return;
    if (this.game.net) return; // designs are not sent to the other players yet (lockstep command still to do)
    addStyles();
    this.open = true;
    pauseGalactic(this.game, true);
    this.build();
    const mine = [...db.types.values()].filter(t => sd.isDesignableHull(t) && t.list('Affiliation').some(f => up(f) === up(this.player.faction)));
    sd.setHullGate(yardGate(this.player.faction, mine)); // no hull the faction's shipyards can never build
    const hulls = sd.designableHulls(this.player);
    this.hulls = hulls;
    this.renderLeft();
    if (hulls.length) this.startDesign(hulls[0]);
    else this.say('Nothing you can build yet can be designed.');
  }

  close() {
    if (!this.open) return;
    this.open = false;
    sd.setHullGate(null);
    cancelAnimationFrame(this.raf);
    this.land?.dispose();
    this.ro?.disconnect();
    removeEventListener('keydown', this.onKey, true);
    this.renderer?.dispose();
    this.renderer?.forceContextLoss?.();
    this.renderer = null;
    this.blocker.remove();
    this.root.remove();
    pauseGalactic(this.game, false);
    this.game.ui?.refresh?.();
  }

  // ---------- layout ----------
  build() {
    this.blocker = document.createElement('div');
    this.blocker.className = 'sb-blocker';
    this.root = document.createElement('div');
    this.root.className = 'sb-panel';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Starship designer');
    this.root.innerHTML = `
      <div class="sb-head"><h2>Starship Design Bureau</h2><div class="sb-tabs" role="tablist"><button data-act="tab-design" class="sel" role="tab">Design</button><button data-act="tab-research" role="tab">Research</button><button data-act="tab-land" role="tab">Ground units</button><button data-act="tab-refit" role="tab">Refits</button><button data-act="tab-roster" role="tab">Fleet rosters</button></div><button data-act="close" aria-label="Close">✕</button></div>
      <div class="sb-land" data-land hidden></div>
      <div class="sb-refit" data-refit hidden></div>
      <div class="sb-research" data-research hidden></div>
      <div class="sb-refit" data-roster hidden></div>
      <div class="sb-body">
        <aside class="sb-left"><h3>Hulls</h3><ul class="sb-list" data-hulls></ul><h3>Your designs</h3><ul class="sb-list" data-designs></ul></aside>
        <main class="sb-view">
          <canvas tabindex="0" aria-label="Hull view: drop weapons on slots or on the hull"></canvas>
          <div class="sb-legend"><i style="background:#d7e6f5"></i>stock<i style="background:#ffd76a"></i>changed<i style="background:#ff6b5e"></i>removed<i style="background:#55687a"></i>fixed system<i style="background:#4fb3ff"></i>placed mount<i style="background:#b46cff"></i>hangar bay</div>
          <div class="sb-loading" data-loading>Loading hull…</div>
          <div class="sb-hint">Drag a weapon onto a slot to swap it, or onto the hull to place a new mount · click a marker to select · right-click to clear · drag to orbit, right-drag to pan, wheel to zoom</div>
        </main>
        <aside class="sb-right">
          <h3>Design</h3>
          <input type="text" data-name maxlength="40" aria-label="Design name">
          <div class="sb-bar" data-bar><div></div></div>
          <dl class="sb-stats" data-stats></dl>
          <div data-problems></div>
          <div class="sb-row"><button class="sb-primary" data-act="save">Save design</button><button data-act="reset">Reset to stock</button></div>
          <input type="text" data-code aria-label="Design code" placeholder="Paste a design code here" spellcheck="false" autocomplete="off">
          <div class="sb-row"><button data-act="copy-code">Copy this design’s code</button><button data-act="load-code">Load pasted code</button></div>
          <div class="sb-msg" data-msg role="status"></div>
          <div class="sb-insp" data-insp hidden></div>
          <h3>Abilities</h3><div data-abilities></div>
          <h3>Systems</h3><div data-systems></div>
          <div data-hangar-box hidden><h3>Hangar</h3><div data-hangar></div></div>
          <h3>Slots</h3><div class="sb-slots" data-slots></div>
          <h3>Weapons</h3><div data-palette></div>
        </aside>
      </div>`;
    document.body.append(this.blocker, this.root);
    const $ = s => this.root.querySelector(s);
    this.el = {
      hulls: $('[data-hulls]'),
      designs: $('[data-designs]'),
      canvas: $('canvas'),
      loading: $('[data-loading]'),
      name: $('[data-name]'),
      bar: $('[data-bar]'),
      stats: $('[data-stats]'),
      problems: $('[data-problems]'),
      msg: $('[data-msg]'),
      code: $('[data-code]'),
      insp: $('[data-insp]'),
      slots: $('[data-slots]'),
      systems: $('[data-systems]'),
      abilities: $('[data-abilities]'),
      hangarBox: $('[data-hangar-box]'),
      hangar: $('[data-hangar]'),
      palette: $('[data-palette]')
    };
    this.root.addEventListener('click', e => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'close') this.close();
      else if (act === 'save') this.save();
      else if (act === 'reset') this.resetStock();
      else if (act === 'copy-code') this.copyCode();
      else if (act === 'load-code') this.loadCode();
      else if (act === 'tab-design') this.showTab('design');
      else if (act === 'tab-refit') this.showTab('refit');
      else if (act === 'tab-land') this.showTab('land');
      else if (act === 'tab-research') this.showTab('research');
      else if (act === 'tab-roster') this.showTab('roster');
    });
    this.el.name.addEventListener('input', () => (this.design.name = this.el.name.value));
    this.onKey = e => {
      if (!this.open) return;
      // The galaxy's hotkeys must not fire while the designer is open (typing a name, for one). Default actions such
      // as typing into the name field still happen.
      e.stopPropagation();
      const box = e.target.dataset?.shipName !== undefined ? e.target : null;
      if (box && (e.key === 'Enter' || e.key === 'Escape')) {
        e.preventDefault();
        if (e.key === 'Escape') box.value = box.defaultValue;
        box.blur(); // keeps the name
        return;
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (this.armed) this.arm(null);
        else this.close();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected?.mount != null && e.target.tagName !== 'INPUT') {
        e.stopPropagation();
        this.removeMount(this.selected.mount);
      }
    };
    addEventListener('keydown', this.onKey, true);
    this.blocker.addEventListener('click', () => this.close());
    this.setupView();
  }

  say(text) {
    this.el.msg.textContent = text || '';
  }

  // ---------- refits ----------
  showTab(tab) {
    const q = s => this.root.querySelector(s);
    q('.sb-body').hidden = tab !== 'design';
    q('[data-refit]').hidden = tab !== 'refit';
    q('[data-land]').hidden = tab !== 'land';
    if (tab !== 'land') this.land?.hide();
    q('[data-research]').hidden = tab !== 'research';
    q('[data-roster]').hidden = tab !== 'roster';
    for (const t of ['design', 'land', 'refit', 'research', 'roster']) q(`[data-act=tab-${t}]`).classList.toggle('sel', t === tab);
    if (tab === 'land') {
      this.land ||= new LandDesignPanel(this);
      if (!this.landMounted) this.land.mount(q('[data-land]')), (this.landMounted = true);
      this.land.show();
    } else if (tab === 'refit') this.renderRefits();
    else if (tab === 'research') this.renderResearch();
    else if (tab === 'roster') this.renderRoster();
    else this.refresh();
  }

  // The designer's own upgrades as a tree: one row a branch, each node needing the one to its left.
  renderResearch(note = '') {
    const box = this.root.querySelector('[data-research]');
    const player = this.player,
      active = player.research?.active || [],
      on = sr.researchRequired(player),
      nodes = sr.nodesFor(player);
    const W = 190,
      H = 66,
      ROOT = 130,
      STEP = 215,
      ROW = 80;
    const x = col => ROOT + 50 + col * STEP,
      y = row => row * ROW,
      // the bureau sits beside the upgrade rows, above the weapon lists
      mid = (Math.max(...nodes.filter(n => n.branch).map(n => n.row)) * ROW) / 2;
    const width = x(Math.max(...nodes.map(n => n.col))) + W,
      height = y(Math.max(...nodes.map(n => n.row))) + H;
    const lines = nodes.map(n => {
      const to = y(n.row) + H / 2,
        lit = player.research?.done.includes(n.id) ? ' class="on"' : '';
      const d = n.from
        ? `M ${x(0) + W} ${y(n.from.row) + H / 2} H ${x(0) + W + 12} V ${y(n.row) - (ROW - H) / 2} H ${x(n.col) + W / 2} V ${y(n.row)}`
        : n.col
          ? `M ${x(n.col - 1) + W} ${to} H ${x(n.col)}`
          : `M ${ROOT} ${mid + H / 2} H ${ROOT + 25} V ${to} H ${x(0)}`;
      return `<path${lit} d="${d}"/>`;
    });
    box.innerHTML = `
      <div class="sb-rhead">
        <span>Credits <b>${Math.trunc(player.credits || 0)}</b></span>
        <span>Projects under way <b>${active.length} of ${sr.SLOTS}</b></span>
        <label><input type="checkbox" data-required ${on ? 'checked' : ''}> Enable research requirements for ship design</label>
      </div>
      <p style="color:var(--dim)">${
        on
          ? 'Click a blue project to pay for it; click one under way to cancel it. Work advances one day each income cycle while the galaxy runs. Hulls and weapons still come from the game’s own research.'
          : 'Research is switched off: every designer upgrade is available.'
      }</p>
      <div class="sb-msg" role="status">${esc(note)}</div>
      <div class="sb-tree${on ? '' : ' off'}" style="width:${width}px;height:${height}px"><svg width="${width}" height="${height}">${lines.join('')}</svg></div>`;
    const tree = box.querySelector('.sb-tree');
    const place = (cls, left, top, html) => {
      const b = document.createElement('button');
      b.className = 'sb-node ' + cls;
      b.style.left = left + 'px';
      b.style.top = top + 'px';
      b.innerHTML = html;
      tree.append(b);
      return b;
    };
    place('done root bureau', 0, mid, 'Design bureau<small>Where every branch starts</small>');
    for (const n of nodes) {
      if (n.heading) {
        place('root', x(n.col), y(n.row), `${esc(n.name)}<small>Each launcher or cannon is its own project</small>`).disabled = !on;
        continue;
      }
      const status = sr.nodeStatus(player, n),
        job = active.find(a => a.id === n.id);
      const line =
        status === 'done'
          ? 'Researched'
          : job
            ? `${job.left} ${job.left === 1 ? 'day' : 'days'} left · click to cancel`
            : n.weapon && !n.available
              ? 'Build its ship first'
              : `${n.cost} cr · ${n.days} days`;
      const b = place(
        status,
        x(n.col),
        y(n.row),
        `${esc(n.name)}<small>${esc(n.weapon ? `Size ${n.size}` : n.text)}</small><small>${line}</small>${job ? `<i style="width:${100 * (1 - job.left / n.days)}%"></i>` : ''}`
      );
      b.disabled = !on;
      b.title = `${n.name}: ${n.text}.${status === 'locked' && n.needs ? ` Needs ${sr.nodeById(n.needs).name}.` : ''}`;
      b.onclick = () => {
        if (status === 'done') return;
        if (job) sr.cancelResearch(this.galaxy, player, n.id);
        const why = job ? null : sr.startResearch(this.galaxy, player, n.id);
        this.game.ui?.refresh?.();
        this.renderResearch(why || (job ? `${n.name} cancelled.` : `Researching ${n.name}.`));
      };
    }
    box.querySelector('[data-required]').onchange = e => {
      sr.setResearchRequired(player, e.target.checked);
      this.renderResearch();
    };
  }

  // Everything the player has in space.
  renderRoster() {
    numberShips(this.galaxy, this.player.faction);
    const rows = fleetRoster(this.galaxy, this.player.faction);
    const renamable = r => isShip(r.record) && (this.galaxy.fleets || []).some(f => f.units.includes(r.record));
    const condition = r => {
      const color = conditionColor(r.hull) || (r.lost ? '#f2c744' : null);
      const lost = r.lost ? `, ${r.lost} hardpoint${r.lost > 1 ? 's' : ''} destroyed` : '';
      return color ? `<span style="color:${color}">Hull ${Math.round(r.hull * 100)}%${lost}</span>` : 'Full strength';
    };
    const rank = r =>
      renamable(r) && earnsXp(r.record)
        ? `<span style="color:${r.xp ? '#ffd738' : 'inherit'}">${stars(r.xp)} ${rankName(r.xp)}</span> <small style="color:var(--dim)">${progress(r.xp)}</small>`
        : '—';
    this.root.querySelector('[data-roster]').innerHTML = rows.length
      ? `<p style="color:var(--dim);margin-top:0">${rows.length} ${rows.length === 1 ? 'unit' : 'units'} in space: ships, squadrons, stations and orbital structures. Ships earn ${SURVIVE_XP} XP for surviving a battle and more for destroying enemy ships; each rank gives ${100 * RANK_BONUS}% faster fire and shield recharge.</p>
        <table><thead><tr><th>Ship</th><th>Name</th><th>Design</th><th>Location</th><th>Condition</th><th>Rank</th></tr></thead><tbody>${rows
          .map(r => `<tr><td>${esc(r.ship)}</td><td>${esc(r.name || '—')}${renamable(r) ? ` <button data-rename="${rows.indexOf(r)}" aria-label="Rename ${esc(r.name || r.ship)}" title="Rename">✎</button>` : ''}</td><td>${esc(r.design || 'Stock')}</td><td>${esc(r.location)}</td><td>${condition(r)}</td><td>${rank(r)}</td></tr>`)
          .join('')}</tbody></table>`
      : '<p>You have no units in space.</p>';
    for (const b of this.root.querySelectorAll('[data-rename]')) b.onclick = () => this.renameRow(rows[+b.dataset.rename], b.parentElement);
  }

  renameRow(row, cell) {
    const input = Object.assign(document.createElement('input'), { defaultValue: row.name, maxLength: MAX_NAME });
    input.setAttribute('aria-label', 'Ship name');
    input.dataset.shipName = '';
    input.onblur = () => {
      if (input.value !== row.name) renameShip(this.player, row.record, input.value);
      this.renderRoster();
    };
    cell.replaceChildren(input);
    input.focus();
    input.select();
  }

  // Ships in orbit of your shipyards that can become another variant of their hull: the stock ship or a design.
  renderRefits(note = '') {
    const box = this.root.querySelector('[data-refit]');
    const g = this.galaxy,
      me = this.player.faction;
    const name = t => esc(db.t(t.str('Text_ID')) || t.name);
    const rows = [];
    for (const p of g.planets || []) {
      if (p.owner !== me) continue;
      for (const c of refitCandidates(g, p.index, me)) rows.push({ p, ...c });
    }
    const credits = Math.trunc(this.player.credits || 0);
    box.innerHTML = `
      <p style="color:var(--dim);margin-top:0">Refit ships you already own into another variant of the same hull — the stock ship or one of your designs — at a shipyard that could build that variant. It costs the price difference plus ${Math.round(
        100 * REFIT_LABOR_SHARE
      )}% labor and takes half the build time. The ship has to stay in orbit until it is done (if it leaves, the refit is refunded).</p>
      <div class="sb-msg" role="status">${esc(note)}</div>
      ${
        rows.length
          ? `<table><thead><tr><th>Planet</th><th>Ship</th><th>Refit into</th><th>Cost</th><th>Time</th><th></th></tr></thead><tbody></tbody></table>`
          : '<p>No ships in orbit of a shipyard can be refitted right now. Ships need to be at a planet that can build the variant you want (for designs: wherever their hull can be built).</p>'
      }`;
    const body = box.querySelector('tbody');
    for (const r of rows) {
      const tr = document.createElement('tr');
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', `Refit ${db.t(r.record.type.str('Text_ID')) || r.record.type.name}`);
      sel.innerHTML = r.options.map((o, i) => `<option value="${i}">${name(o.type)}</option>`).join('');
      const cost = document.createElement('td'),
        time = document.createElement('td');
      const go = document.createElement('button');
      go.textContent = 'Refit';
      const show = () => {
        const o = r.options[+sel.value];
        cost.textContent = `${o.cost} cr`;
        time.textContent = `${o.time} s`;
        go.disabled = o.cost > credits && !payAsYouGo(g, me);
      };
      sel.onchange = show;
      go.onclick = () => {
        const o = r.options[+sel.value];
        const why = queueRefit(g, r.p.index, me, r.record, o.type);
        this.game.ui?.refresh?.();
        this.renderRefits(
          why
            ? db.t(why) || why
            : `Refitting ${db.t(r.record.type.str('Text_ID')) || r.record.type.name} into ${db.t(o.type.str('Text_ID')) || o.type.name} at ${db.t(r.p.type.str('Text_ID')) || r.p.name}.`
        );
      };
      const cell = html => Object.assign(document.createElement('td'), { innerHTML: html });
      const pick = document.createElement('td');
      pick.append(sel);
      const act = document.createElement('td');
      act.append(go);
      tr.append(cell(esc(db.t(r.p.type.str('Text_ID')) || r.p.name)), cell(name(r.record.type)), pick, cost, time, act);
      body.append(tr);
      show();
    }
  }

  // ---------- left column: hulls and saved designs ----------
  renderLeft() {
    const { hulls, designs } = this.el;
    hulls.innerHTML = '';
    const ships = this.hulls.filter(t => !sd.isStation(t) && !sd.isOrbitalStructure(t)),
      stations = this.hulls.filter(t => sd.isStation(t)).sort((a, b) => a.num('Base_Level') - b.num('Base_Level')),
      structures = this.hulls.filter(t => sd.isOrbitalStructure(t)).sort((a, b) => label(a).localeCompare(label(b)));
    for (const [title, list] of [
      ['', ships],
      ['Stations', stations],
      ['Orbital structures', structures]
    ]) {
      if (!list.length) continue;
      if (title) {
        const h = document.createElement('li');
        h.innerHTML = `<h3 style="margin:10px 0 4px">${title}</h3>`;
        hulls.append(h);
      }
      for (const t of list) {
        const li = document.createElement('li'),
          b = document.createElement('button');
        b.textContent = label(t) + (sd.isStation(t) && !/level/i.test(label(t)) ? ` (level ${t.num('Base_Level')})` : '');
        const cap = t.num('Build_Limit_Current_Per_Player', -1),
          life = t.num('Build_Limit_Lifetime_Per_Player', -1),
          where = t.num('Build_Max_Instances_Per_Planet', -1);
        // a limited hull keeps its limit for every design on it
        const limits = [
          cap > 0 ? `at most ${cap} at a time` : '',
          life > 0 ? `${life} in all` : '',
          where > 0 && sd.isOrbitalStructure(t) ? `${where} per planet` : ''
        ].filter(Boolean);
        b.title = `${label(t)} — ${t.num('Build_Cost_Credits')} credits` + (limits.length ? ` — limited: ${limits.join(', ')}, counting its designs too` : '');
        if (limits.length) b.insertAdjacentHTML('beforeend', ' <small title="Build-limited: its designs share the limit">⚑</small>');
        b.classList.toggle('sel', this.design?.hull === t.name);
        b.onclick = () => this.startDesign(t);
        li.append(b);
        hulls.append(li);
      }
    }
    designs.innerHTML = '';
    const mine = (this.player.designs || []).filter(d => !sd.isGround(d) && d.kind !== 'land'); // shelved ground designs stay in the save, unlisted; platoons have their own tab
    if (!mine.length) designs.innerHTML = '<li style="color:var(--dim)">None yet</li>';
    for (const d of mine) {
      const li = document.createElement('li');
      li.className = 'sb-design';
      const hull = db.type(d.hull || d.base);
      const stats = sd.designStats(d);
      const open = document.createElement('button');
      open.innerHTML = `${esc(d.name)}${d.retired ? ' (retired)' : ''}<small>${esc(hull ? label(hull) : d.hull || d.base)} · ${stats.cost ?? '?'} cr</small>`;
      open.title = 'Open a copy in the editor';
      open.onclick = () => this.startDesign(hull, d);
      const del = document.createElement('button');
      const used = sd.designInUse(this.galaxy, d);
      del.textContent = used ? (d.retired ? '↺' : '⏏') : '✕';
      del.title = used
        ? d.retired
          ? 'Return to the construction tab'
          : 'Retire: ships already built or queued keep it, it leaves the construction tab'
        : 'Delete';
      del.setAttribute('aria-label', del.title);
      del.onclick = () => this.retireOrDelete(d, used);
      const share = document.createElement('button');
      share.textContent = '⧉';
      share.title = 'Copy this design’s code';
      share.setAttribute('aria-label', share.title);
      share.onclick = () => this.shareCode(d);
      li.append(open, share, del);
      designs.append(li);
    }
  }

  retireOrDelete(d, used) {
    const list = this.player.designs;
    if (used) {
      d.retired = !d.retired;
      sd.registerDesign(d);
      this.say(d.retired ? `${d.name} retired.` : `${d.name} is back in the construction tab.`);
    } else {
      sd.unregisterDesign(d);
      list.splice(list.indexOf(d), 1);
      this.say(`${d.name} deleted.`);
    }
    this.renderLeft();
  }

  // ---------- editing ----------
  startDesign(hull, from = null) {
    if (!hull) return this.say('That design’s hull is no longer available.');
    this.design = from
      ? { ...structuredClone(from), id: null, retired: false, name: from.name + ' Mk II' }
      : { id: null, owner: this.player.faction, hull: hull.name, name: `${label(hull)} Variant`, slots: {}, mounts: [] };
    this.design.owner = this.player.faction;
    this.design.mounts ||= [];
    this.design.slots ||= {};
    this.hull = hull;
    this.slots = sd.hullSlots(hull);
    this.catalog = sd.componentCatalog(this.player.faction, this.player); // only weapons from hulls researched so far
    // what the player can field, and always what the hull itself flies, so a removed stock squadron can be put back
    const own = (sd.hullHangar(hull)?.stock || []).map(e => db.type(e.type));
    this.squadrons = [...new Set([...sd.availableSquadrons(this.player), ...own])];
    this.stockStats = sd.designStats({ id: 'stock', hull: hull.name, slots: {} });
    this.selected = null;
    this.armed = null;
    this.el.name.value = this.design.name;
    this.say(from ? 'Editing a copy. Saved designs never change, so ships already built stay as they are.' : '');
    this.renderLeft();
    this.renderPalette();
    this.loadHull();
    this.refresh();
  }

  pickOf(slot) {
    const v = this.design.slots[slot.index];
    return v === undefined ? slot.stock : v;
  }

  setSlot(slot, id) {
    if (slot.locked) return this.say(`${kindName(slot.type)} slots are fixed.`);
    if (id !== null) {
      const c = this.catalog.find(x => up(x.id) === up(id));
      if (c && !sd.fits(c, slot)) return this.say(`${c.label} (${c.size}) is too big for this ${slot.size} slot.`);
    }
    if (id !== null && up(id) === up(slot.stock)) delete this.design.slots[slot.index];
    else this.design.slots[slot.index] = id;
    this.select({ slot: slot.index });
    this.refresh();
  }

  addMount(p, component) {
    const c = this.catalog.find(x => up(x.id) === up(component));
    if (c && sd.SIZE_ORDER.indexOf(c.size) > sd.SIZE_ORDER.indexOf(sd.hullSize(this.hull)))
      return this.say(`${c.label} is too big for this hull.`);
    if (this.design.mounts.length >= sd.MAX_MOUNTS) return this.say(`At most ${sd.MAX_MOUNTS} placed mounts.`);
    // Face outward from the hull's centerline by default.
    const cx = (this.box.min.x + this.box.max.x) / 2,
      cy = (this.box.min.y + this.box.max.y) / 2;
    const dx = p[0] - cx,
      dy = p[1] - cy;
    const yaw = Math.hypot(dx, dy) > 1e-3 ? Math.atan2(dy, dx) / D : yawFromBearing(0);
    this.design.mounts.push({ p, yaw: Math.round(yaw), pitch: 0, arc: 180, component });
    this.select({ mount: this.design.mounts.length - 1 });
    this.refresh();
  }

  removeMount(i) {
    this.design.mounts.splice(i, 1);
    this.select(null);
    this.refresh();
  }

  resetStock() {
    this.design.slots = {};
    this.design.mounts = [];
    delete this.design.hangar;
    delete this.design.hangarSize;
    delete this.design.boarding;
    delete this.design.systems;
    delete this.design.abilities;
    this.select(null);
    this.refresh();
  }

  save() {
    const d = this.design;
    d.name = (this.el.name.value || '').trim() || `${label(this.hull)} Variant`;
    const s = sd.designStats(d);
    if (!s.valid || sr.researchProblems(d, this.player).length) return this.say('Fix the problems listed above first.');
    const list = (this.player.designs ||= []);
    if (list.some(x => x.name.toLowerCase() === d.name.toLowerCase())) return this.say('You already have a design with that name.');
    const saved = structuredClone(d);
    saved.id = sd.newDesignId(this.player);
    try {
      sd.registerDesign(saved);
    } catch (e) {
      return this.say(e.message);
    }
    list.push(saved);
    this.say(
      sd.isStation(this.hull)
        ? `${saved.name} saved — it is offered as the level-${this.hull.num('Base_Level')} station upgrade, beside the stock one; existing stations of that level can be refitted.`
        : sd.isOrbitalStructure(this.hull)
          ? `${saved.name} saved — it is in the special structures tab at every planet that can build the ${label(this.hull)}, and counts against the same limit.`
          : `${saved.name} saved — it is in the construction tab at every planet that can build the ${label(this.hull)}.`
    );
    this.renderLeft();
    this.game.ui?.refresh?.();
  }

  // ---------- design codes ----------
  async copyCode() {
    const d = this.design;
    if (!d) return;
    d.name = (this.el.name.value || '').trim() || `${label(this.hull)} Variant`;
    if (!sd.designStats(d).valid) return this.say('Fix the problems listed above first.');
    await this.shareCode(d);
  }

  async shareCode(d) {
    const box = this.el.code;
    box.value = await encodeDesign(d);
    box.select();
    try {
      await navigator.clipboard.writeText(box.value);
      this.say('Code copied.');
    } catch {
      this.say('Copy the code from the box above (Ctrl+C).');
    }
  }

  // Opens a pasted code in the editor; saving it is up to the player.
  async loadCode() {
    let design;
    try {
      design = await decodeDesign(this.el.code.value);
    } catch (e) {
      return this.say(e.message);
    }
    const why = codeBlock(design, this.player);
    if (why) return this.say(why);
    this.startDesign(db.type(design.hull), design);
    this.design.name = this.el.name.value = design.name || this.design.name;
    this.el.code.value = '';
    this.say(`Loaded ${this.design.name}. Press Save design to keep it.`);
  }

  // ---------- right column ----------
  refresh() {
    if (!this.design) return;
    const s = sd.designStats(this.design);
    const pct = Math.min(100, (s.tonnage / Math.max(1, s.capacity)) * 100);
    this.el.bar.classList.toggle('over', s.tonnage > s.capacity);
    this.el.bar.firstElementChild.style.width = pct + '%';
    const stock = this.stockStats;
    const delta = (a, b, unit = '') => {
      const d = Math.round(a - b);
      return d ? ` <span style="color:var(${d > 0 ? '--gold' : '--dim'})">(${d > 0 ? '+' : ''}${d}${unit})</span>` : '';
    };
    this.el.stats.innerHTML = `
      <dt>Tonnage</dt><dd>${s.tonnage} / ${s.capacity} t</dd>
      <dt>Cost</dt><dd>${s.cost} cr${delta(s.cost, stock.cost)}</dd>
      <dt>Build time</dt><dd>${s.time} s${delta(s.time, stock.time)}</dd>
      <dt>Firepower</dt><dd>${Math.round(s.dps)} dps${delta(s.dps, stock.dps)}</dd>
      <dt>Durability</dt><dd>${Math.round(s.ehp)}${delta(s.ehp, stock.ehp)}</dd>
      ${this.hull.num('Max_Speed', 0) > 0 ? `<dt>Speed</dt><dd>${Math.round((s.speed / this.hull.num('Max_Speed', 0)) * 100)}%</dd>` : ''}
      <dt>Combat rating</dt><dd>${Math.round(s.strength * 100)}%${delta(s.strength * 100, 100, '%')}</dd>
      <dt>Weapons</dt><dd>${s.weapons} (${this.design.mounts.length} placed)</dd>
      ${s.hangar.size.launch || s.hangar.hangar ? `<dt>Squadrons</dt><dd>${s.hangar.launch} active · ${s.hangar.carried} carried${delta(s.hangar.delta, 0, ' cr')}</dd>` : ''}`;
    const problems = [...(s.problems || []), ...sr.researchProblems(this.design, this.player)];
    this.el.problems.innerHTML = problems.length
      ? `<ul class="sb-problems">${problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`
      : '<div class="sb-ok">Ready to save.</div>';
    this.renderAbilities(s);
    this.renderSystems(s);
    this.renderHangar(s);
    this.renderSlots();
    this.renderInspector();
    this.updateMarkers();
  }

  // Activated abilities: keep, drop or swap the hull's own, or add ones borrowed from the faction's other ships.
  renderAbilities(s) {
    const box = this.el.abilities;
    box.innerHTML = '';
    const ab = s.abilities;
    const keys = ab.list.map(e => e.key);
    const set = next => {
      this.design.abilities = next;
      this.refresh();
    };
    const stock = sd.hullAbilities(this.hull);
    const isStock = e => stock.some(x => x.key === e.key);
    for (const e of ab.list) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;align-items:center;margin:2px 0';
      const name = document.createElement('span');
      name.style.flex = '1';
      name.innerHTML = `${esc(e.label)} <small style="color:var(--dim)">· ${isStock(e) ? 'stock' : esc(e.from) + ` · +${s.perAbility} t`}</small>`;
      const del = document.createElement('button');
      del.textContent = '✕';
      del.title = isStock(e) ? `Remove (frees ${s.perAbility} t)` : 'Remove';
      del.setAttribute('aria-label', `Remove ${e.label}`);
      del.onclick = () => set(keys.filter(k => k !== e.key));
      row.append(name, del);
      box.append(row);
    }
    if (!ab.list.length) box.innerHTML = '<div style="color:var(--dim)">None</div>';
    const cap = Math.max(sd.MAX_ABILITIES, stock.length);
    // stations take no added abilities: only their own (if any) can be put back
    const station = sd.isFixed(this.hull);
    box.hidden = box.previousElementSibling.hidden = station && !stock.length;
    const options = (station ? [] : sd.abilityCatalog(this.player.faction, this.player))
      .concat(stock.filter(x => !keys.includes(x.key)))
      .filter((e, i, all) => all.findIndex(x => x.key === e.key) === i)
      .filter(e => !ab.list.some(x => x.kind === e.kind) && (!e.needs || sd.hasHardpointType(this.hull, e.needs)));
    const row = document.createElement('div');
    row.className = 'sb-row';
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', 'Add an ability');
    sel.style.minWidth = '0';
    sel.innerHTML =
      `<option value="">+ Add ability${ab.list.length >= cap ? ` (max ${cap})` : ''}…</option>` +
      options.map(e => `<option value="${esc(e.key)}">${esc(e.label)} · ${esc(e.from)}</option>`).join('');
    sel.disabled = ab.list.length >= cap || !options.length;
    sel.onchange = () => sel.value && set([...keys, sel.value]);
    row.append(sel);
    box.append(row);
  }

  // Shields, armor and engines: a level each, from stripped (frees tonnage) to overcharged (costs it).
  renderSystems(s) {
    const box = this.el.systems;
    box.innerHTML = '';
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:70px 28px 34px 28px 1fr;gap:3px;align-items:center';
    for (const [key, sys] of Object.entries(sd.SYSTEMS)) {
      const level = s.systems[key] || 0,
        applies = sd.systemApplies(this.hull, key);
      const set = v => {
        const next = { ...(this.design.systems || {}), [key]: v };
        if (!v) delete next[key];
        this.design.systems = next;
        this.refresh();
      };
      const name = document.createElement('span');
      name.textContent = sys.label;
      const minus = document.createElement('button'),
        plus = document.createElement('button');
      minus.textContent = '−';
      plus.textContent = '+';
      minus.setAttribute('aria-label', `Less ${sys.label.toLowerCase()}`);
      plus.setAttribute('aria-label', `More ${sys.label.toLowerCase()}`);
      minus.disabled = !applies || level <= sd.SYSTEM_MIN;
      plus.disabled = !applies || level >= sd.SYSTEM_MAX;
      minus.onclick = () => set(level - 1);
      plus.onclick = () => set(level + 1);
      const lv = document.createElement('b');
      lv.style.textAlign = 'center';
      lv.style.color = level > 0 ? 'var(--gold)' : level < 0 ? 'var(--bad)' : 'var(--ink)';
      lv.textContent = level > 0 ? '+' + level : String(level);
      const fx = document.createElement('small');
      fx.style.cssText = 'color:var(--dim);text-align:right';
      const pct = Math.round((sd.systemFactor(key, level) - 1) * 100);
      fx.textContent = !applies
        ? 'none on this hull'
        : level
          ? `${pct > 0 ? '+' : ''}${pct}% ${key === 'engines' ? 'speed & turn' : key === 'armor' ? 'hull & hardpoints' : 'strength & recharge'} · ${level > 0 ? '+' : ''}${level * s.perSystem} t`
          : `stock · ${s.perSystem} t per level`;
      grid.append(name, minus, lv, plus, fx);
    }
    box.append(grid);
  }

  // The fighter complement: which squadrons the ship carries, how many fly at once and how many wait in reserve.
  // Hangar size (bays launch, berths carry) trades with weapon tonnage: drop a carrier's hangar for guns, or give a
  // gunship one (it then needs a hangar bay placed on the hull to launch from).
  renderHangar(s) {
    const box = this.el.hangar,
      hs = s.hangar,
      lim = hs.limits,
      H = lim.stock;
    this.el.hangarBox.hidden = sd.isOrbitalStructure(this.hull) && !H; // a platform with no hangar of its own gets none
    if (this.el.hangarBox.hidden) return void (this.el.hangar.innerHTML = '');
    const size = hs.size;
    const list = this.design.hangar ?? hs.list.map(e => ({ ...e }));
    const name = t => (db.type(t) ? label(db.type(t)) : t);
    const cost = t => (db.type(t) ? Math.round(sd.squadronCost(db.type(t))) : 0);
    const craft = t => (db.type(t) ? sd.squadronCraft(db.type(t)) : 0);
    const commit = next => {
      this.design.hangar = next;
      this.refresh();
    };
    const setSize = next => {
      this.design.hangarSize = next;
      if (!next.launch) {
        this.design.hangar = [];
        delete this.design.boarding;
      }
      this.refresh();
    };
    const input = 'width:100%;font:inherit;color:inherit;background:rgba(0,0,0,.35);border:1px solid var(--line,#2b4a66);padding:4px';
    box.innerHTML = '';
    // size: bays and berths, with what they weigh
    const sizeRow = document.createElement('div');
    sizeRow.style.cssText = 'display:grid;grid-template-columns:auto 52px auto 52px 1fr;gap:4px;align-items:center;margin-bottom:6px';
    const sizeInput = (k, max, aria) => {
      const n = document.createElement('input');
      n.type = 'number';
      n.min = 0;
      n.max = max;
      n.step = 1;
      n.value = size[k];
      n.style.cssText = input;
      n.setAttribute('aria-label', aria);
      n.onchange = () => setSize({ ...size, [k]: Math.max(0, Math.min(max, Math.trunc(+n.value || 0))) });
      return n;
    };
    const tl = (text, title) => Object.assign(document.createElement('span'), { textContent: text, title });
    const tons = document.createElement('small');
    tons.style.cssText = 'color:var(--dim);text-align:right';
    tons.textContent = `${hs.tons} t`;
    tons.title = `${sd.HANGAR_BAY_TONS} t per bay, ${sd.HANGAR_BERTH_TONS} t per berth`;
    sizeRow.append(
      tl('Bays', 'Squadrons in space at once'),
      sizeInput('launch', lim.launch, 'Hangar bays'),
      ...(H?.unlimited
        ? [
            tl('Berths', 'A station replaces its squadrons without end'),
            Object.assign(document.createElement('span'), { textContent: '∞' })
          ]
        : [tl('Berths', 'Squadrons carried in all (active + reserve)'), sizeInput('capacity', lim.capacity, 'Hangar berths')]),
      tons
    );
    box.append(sizeRow);
    const presets = document.createElement('div');
    presets.className = 'sb-row';
    presets.style.marginTop = '0';
    const btn = (text, title, fn, disabled = false) => {
      const b = document.createElement('button');
      b.textContent = text;
      b.title = title;
      b.disabled = disabled;
      b.onclick = fn;
      return b;
    };
    presets.append(
      btn(
        'No hangar',
        'Remove the hangar and use its tonnage for weapons',
        () => setSize({ launch: 0, capacity: 0 }),
        !size.launch && !size.capacity
      ),
      H
        ? btn('Stock hangar', 'The hull’s own hangar and fighters', () => {
            delete this.design.hangarSize;
            delete this.design.hangar;
            delete this.design.boarding;
            this.refresh();
          })
        : btn(
            'Add hangar',
            'Give this hull a small hangar (needs a hangar bay placed on the hull)',
            () => setSize(sd.starterHangar(this.hull)),
            !!size.launch
          )
    );
    box.append(presets);
    if (!size.launch) return;
    const hasBay = lim.stockBay || !!H?.stock.length || this.design.mounts.some(m => sd.isBay(db.hardpoint(m.component)));
    const status = document.createElement('div');
    status.style.cssText = 'color:var(--dim);margin:6px 0 4px';
    status.innerHTML =
      `Active <b style="color:var(--ink)">${hs.launch} / ${size.launch}</b> · carried <b style="color:var(--ink)">${hs.carried} / ${size.capacity}</b>` +
      (hasBay
        ? ''
        : '<br><span style="color:var(--gold)">Drag a Hangar bay from the palette onto the hull — fighters launch from it.</span>');
    box.append(status);
    if (!H?.unlimited) {
      const row = document.createElement('label');
      row.style.cssText = 'display:grid;grid-template-columns:minmax(0,1fr) 52px;gap:4px;align-items:center;margin-bottom:6px';
      row.title = 'Each wing takes one berth and is sent with the Board button in battle, once per battle';
      const n = document.createElement('input');
      n.type = 'number';
      n.min = 0;
      n.max = size.capacity;
      n.step = 1;
      n.value = hs.wings;
      n.style.cssText = input;
      n.onchange = () => {
        const v = Math.max(0, Math.min(size.capacity, Math.trunc(+n.value || 0)));
        if (v) this.design.boarding = v;
        else delete this.design.boarding;
        this.refresh();
      };
      row.append(tl(`Boarding craft wings (${sd.BOARDING_WING_COST} cr each)`, row.title), n);
      box.append(row);
    }
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:minmax(0,1fr) 46px 46px 28px;gap:3px;align-items:center';
    grid.innerHTML =
      '<small style="color:var(--dim)">Squadron</small><small style="color:var(--dim)" title="In space at once">Active</small><small style="color:var(--dim)" title="Replacements launched as squadrons are lost">Reserve</small><span></span>';
    list.forEach((e, i) => {
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', `Hangar squadron ${i + 1}`);
      sel.style.minWidth = '0';
      const opts = this.squadrons.filter(t => t.name === e.type || !list.some(x => up(x.type) === up(t.name)));
      if (!opts.some(t => up(t.name) === up(e.type))) opts.unshift(db.type(e.type) || { name: e.type, num: () => 0 });
      // several unit types can share a display name (variants): name the type when it does
      const dup = n => this.squadrons.filter(t => name(t.name) === name(n)).length > 1;
      sel.innerHTML = opts
        .map(
          t => `<option value="${esc(t.name)}">${esc(name(t.name))}${dup(t.name) ? ` (${esc(t.name)})` : ''} · ${craft(t.name)} craft · ${cost(t.name)} cr</option>`
        )
        .join('');
      sel.value = opts.find(t => up(t.name) === up(e.type))?.name || e.type;
      sel.onchange = () => commit(list.map((x, j) => (j === i ? { ...x, type: sel.value } : x)));
      const num = (k, min, label) => {
        const n = document.createElement('input');
        n.type = 'number';
        n.min = min;
        n.step = 1;
        n.value = e[k];
        n.setAttribute('aria-label', `${label} ${name(e.type)}`);
        n.style.cssText =
          'width:100%;font:inherit;color:inherit;background:rgba(0,0,0,.35);border:1px solid var(--line,#2b4a66);padding:4px';
        n.onchange = () => commit(list.map((x, j) => (j === i ? { ...x, [k]: Math.max(min, Math.trunc(+n.value || 0)) } : x)));
        return n;
      };
      const del = document.createElement('button');
      del.textContent = '✕';
      del.title = 'Remove this squadron type';
      del.setAttribute('aria-label', `Remove ${name(e.type)}`);
      del.onclick = () => commit(list.filter((x, j) => j !== i));
      const inf = Object.assign(document.createElement('span'), { textContent: '∞', title: 'Replaced without end' });
      grid.append(sel, num('start', 1, 'Active'), H?.unlimited ? inf : num('reserve', 0, 'Reserve'), del);
    });
    box.append(grid);
    if (H?.fixed?.length) {
      const fx = document.createElement('div');
      fx.style.cssText = 'color:var(--dim);margin-top:6px';
      fx.textContent = 'Garrison ships (kept as stock): ' + H.fixed.map(e => `${name(e.type)} ×${e.start}`).join(', ');
      box.append(fx);
    }
    const row = document.createElement('div');
    row.className = 'sb-row';
    const add = document.createElement('button');
    add.textContent = '+ Add squadron';
    const free = this.squadrons.filter(t => !list.some(x => up(x.type) === up(t.name)));
    add.disabled = !free.length || hs.launch >= size.launch;
    add.title = add.disabled ? 'All bays are in use, or no other squadron type is available' : '';
    add.onclick = () => commit([...list, { type: free[0].name, start: 1, reserve: H?.unlimited ? -1 : 0 }]);
    row.append(add);
    box.append(row);
  }

  renderPalette() {
    const pal = this.el.palette;
    pal.innerHTML = '';
    for (const [type, title] of GROUPS) {
      const items = this.catalog.filter(c => c.type === type);
      if (!items.length) continue;
      const h = document.createElement('h3');
      h.textContent = title;
      const box = document.createElement('div');
      box.className = 'sb-pal';
      for (const c of items) {
        const it = document.createElement('div');
        it.className = 'sb-item';
        it.draggable = true;
        it.tabIndex = 0;
        it.dataset.id = c.id;
        it.innerHTML = `<b>${esc(c.label)}</b> <span style="color:var(--dim)">· ${esc(c.from)}</span><small>${c.size} · ${c.tonnage} t · ${Math.round(c.dps)} dps · range ${c.range}</small>`;
        it.title = 'Drag onto a slot or the hull — or click, then click the hull';
        it.addEventListener('dragstart', e => {
          e.dataTransfer.setData('text/x-hardpoint', c.id);
          e.dataTransfer.effectAllowed = 'copy';
        });
        // Click-to-arm, then click in the view: the same result as dragging, for trackpads and keyboards.
        it.addEventListener('click', () => this.arm(this.armed === c.id ? null : c.id));
        it.addEventListener('keydown', e => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            this.arm(this.armed === c.id ? null : c.id);
          }
        });
        box.append(it);
      }
      pal.append(h, box);
    }
    // A hangar bay to place: where a hangar's fighters launch from (needed by hulls that have no bay of their own).
    const bay = sd.bayTemplate(this.player.faction);
    if (bay && !sd.hangarLimits(this.hull).stockBay) {
      const h = document.createElement('h3');
      h.textContent = 'Hangar';
      const it = document.createElement('div');
      it.className = 'sb-item';
      it.draggable = true;
      it.tabIndex = 0;
      it.dataset.id = bay.name;
      it.innerHTML = `<b>Hangar bay</b><small>Fighters launch from it · set its bays and berths under Hangar</small>`;
      it.title = 'Drag onto the hull — or click, then click the hull';
      it.addEventListener('dragstart', e => {
        e.dataTransfer.setData('text/x-hardpoint', bay.name);
        e.dataTransfer.effectAllowed = 'copy';
      });
      it.addEventListener('click', () => this.arm(this.armed === bay.name ? null : bay.name));
      it.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.arm(this.armed === bay.name ? null : bay.name);
        }
      });
      const box = document.createElement('div');
      box.className = 'sb-pal';
      box.append(it);
      pal.append(h, box);
    }
  }

  arm(id) {
    this.armed = id;
    for (const it of this.el.palette.querySelectorAll('.sb-item')) it.classList.toggle('armed', it.dataset.id === id);
    if (id) {
      const c = this.catalog.find(x => x.id === id);
      this.say(
        c
          ? `${c.label}: click a slot to fit it there, or click the hull to place a new mount. Esc to cancel.`
          : 'Hangar bay: click the hull where fighters should launch from. Esc to cancel.'
      );
    } else this.say('');
  }

  renderSlots() {
    const box = this.el.slots;
    box.innerHTML = '';
    for (const slot of this.slots) {
      const l = document.createElement('label');
      const n = document.createElement('span');
      n.textContent = '#' + (slot.index + 1);
      if (slot.locked) {
        const v = document.createElement('span');
        v.style.color = 'var(--dim)';
        v.textContent = kindName(slot.type) + ' (fixed)';
        l.append(n, v);
      } else {
        const sel = document.createElement('select');
        sel.setAttribute('aria-label', `Slot ${slot.index + 1}`);
        const stock = db.hardpoint(slot.stock);
        const opts = [[slot.stock, `Stock: ${sd.componentLabel(stock)}`]];
        for (const c of this.catalog)
          if (sd.fits(c, slot) && up(c.id) !== up(slot.stock)) opts.push([c.id, `${c.label} · ${c.from} (${c.tonnage} t)`]);
        opts.push(['', '— removed (turret stays, unarmed) —']);
        sel.innerHTML = opts.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('');
        const pick = this.pickOf(slot);
        sel.value = pick === null ? '' : pick;
        sel.onchange = () => this.setSlot(slot, sel.value === '' ? null : sel.value);
        sel.onfocus = () => this.select({ slot: slot.index }, false);
        l.append(n, sel);
      }
      box.append(l);
    }
  }

  select(sel, focus = true) {
    this.selected = sel;
    this.renderInspector();
    this.updateMarkers();
  }

  renderInspector() {
    const box = this.el.insp,
      sel = this.selected;
    if (!sel || !this.design) return void (box.hidden = true);
    box.hidden = false;
    if (sel.slot != null) {
      const slot = this.slots[sel.slot],
        pick = this.pickOf(slot);
      const h = pick && db.hardpoint(pick);
      box.innerHTML = `<b>Slot #${slot.index + 1}</b> · ${slot.size}${slot.locked ? ' · fixed' : ''}<br>
        ${pick === null ? '<span style="color:var(--bad)">Removed</span> <span style="color:var(--dim)">— the turret stays as unarmed plating</span>' : esc(sd.componentLabel(h))}
        ${pick && up(pick) !== up(slot.stock) ? ' <span style="color:var(--gold)">(changed)</span>' : ''}
        ${slot.locked ? '' : `<div class="sb-row"><button data-i="stock">Restore stock</button><button data-i="clear">Remove</button></div>`}`;
      box.querySelector('[data-i=stock]')?.addEventListener('click', () => this.setSlot(slot, slot.stock));
      box.querySelector('[data-i=clear]')?.addEventListener('click', () => this.setSlot(slot, null));
    } else {
      const i = sel.mount,
        m = this.design.mounts[i];
      if (!m) return void (box.hidden = true);
      if (sd.isBay(db.hardpoint(m.component))) {
        box.innerHTML = `<b>Hangar bay</b><br><span style="color:var(--dim)">Fighters launch from here. Its weight is in the hangar's bays and berths. If it is destroyed in battle, no more fighters launch.</span>
          <div class="sb-row"><button data-i="del">Remove bay</button></div>`;
        box.querySelector('[data-i=del]').addEventListener('click', () => this.removeMount(i));
        return;
      }
      const c = this.catalog.find(x => up(x.id) === up(m.component));
      const t = sd.mountTonnage(db.hardpoint(m.component), m.arc) + sd.mountOverhead(this.stockStats.capacity);
      box.innerHTML = `<b>Placed mount ${i + 1}</b> · ${t} t<br>${esc(c ? `${c.label} · ${c.from}` : m.component)}
        <label>Facing: <span data-v="b"></span></label><input type="range" min="0" max="359" step="1" data-k="b" aria-label="Facing bearing">
        <label>Fire arc: <span data-v="a"></span></label><input type="range" min="${sd.MIN_ARC}" max="360" step="10" data-k="a" aria-label="Fire arc">
        <div class="sb-row"><button data-i="del">Remove mount</button></div>`;
      const b = box.querySelector('[data-k=b]'),
        a = box.querySelector('[data-k=a]');
      const show = () => {
        box.querySelector('[data-v=b]').textContent = `${Math.round(bearingFromYaw(m.yaw))}° ${compass(bearingFromYaw(m.yaw))}`;
        box.querySelector('[data-v=a]').textContent = `${m.arc}°${m.arc >= 360 ? ' (all round)' : ''}`;
      };
      b.value = Math.round(bearingFromYaw(m.yaw));
      a.value = m.arc;
      show();
      b.oninput = () => {
        m.yaw = Math.round(yawFromBearing(+b.value));
        show();
        this.updateMarkers();
      };
      a.oninput = () => {
        m.arc = +a.value;
        show();
        this.updateMarkers();
      };
      a.onchange = () => this.refresh();
      box.querySelector('[data-i=del]').addEventListener('click', () => this.removeMount(i));
    }
  }

  // ---------- 3D view ----------
  setupView() {
    const canvas = this.el.canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 1, 100000);
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x1a2430, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-1, -1.5, 2);
    this.scene.add(sun);
    this.hullGroup = new THREE.Group();
    this.markerGroup = new THREE.Group();
    this.scene.add(this.hullGroup, this.markerGroup);
    this.orbit = { theta: -2.2, phi: 0.95, dist: 1000, target: new THREE.Vector3() };
    this.ray = new THREE.Raycaster();
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      this.renderer.setSize(r.width, r.height, false);
      this.camera.aspect = r.width / r.height;
      this.camera.updateProjectionMatrix();
    };
    this.ro = new ResizeObserver(resize);
    this.ro.observe(canvas);
    resize();

    let drag = null;
    canvas.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerdown', e => {
      drag = { x: e.clientX, y: e.clientY, button: e.button, moved: false };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!drag.moved) return;
      const o = this.orbit;
      if (drag.button === 2 || e.shiftKey) {
        // pan in the view plane
        const s = o.dist * 0.0015;
        const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0),
          upv = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
        o.target.addScaledVector(right, -dx * s).addScaledVector(upv, dy * s);
      } else {
        o.theta -= dx * 0.008;
        o.phi = Math.max(0.08, Math.min(Math.PI - 0.08, o.phi - dy * 0.008));
      }
    });
    canvas.addEventListener('pointerup', e => {
      const d = drag;
      drag = null;
      if (!d || d.moved) return;
      const hit = this.pick(e.clientX, e.clientY);
      if (d.button === 2) {
        if (hit?.slot != null) this.setSlot(this.slots[hit.slot], null);
        else if (hit?.mount != null) this.removeMount(hit.mount);
        return;
      }
      if (this.armed) {
        this.dropAt(hit, this.armed);
        if (!e.shiftKey) this.arm(null); // shift-click keeps placing the same weapon
        return;
      }
      this.select(hit && (hit.slot != null || hit.mount != null) ? hit : null);
    });
    canvas.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        this.orbit.dist = Math.max(this.radius * 0.6, Math.min(this.radius * 8, this.orbit.dist * Math.exp(e.deltaY * 0.001)));
      },
      { passive: false }
    );
    canvas.addEventListener('dragover', e => {
      if (![...e.dataTransfer.types].includes('text/x-hardpoint')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      canvas.classList.add('drop');
    });
    canvas.addEventListener('dragleave', () => canvas.classList.remove('drop'));
    canvas.addEventListener('drop', e => {
      canvas.classList.remove('drop');
      const id = e.dataTransfer.getData('text/x-hardpoint');
      if (!id) return;
      e.preventDefault();
      this.dropAt(this.pick(e.clientX, e.clientY), id);
    });

    const loop = () => {
      if (!this.open) return;
      this.raf = requestAnimationFrame(loop);
      const o = this.orbit;
      this.camera.position.set(
        o.target.x + o.dist * Math.sin(o.phi) * Math.cos(o.theta),
        o.target.y + o.dist * Math.sin(o.phi) * Math.sin(o.theta),
        o.target.z + o.dist * Math.cos(o.phi)
      );
      this.camera.lookAt(o.target);
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  dropAt(hit, id) {
    if (!hit) return this.say('Drop it on a slot marker or on the hull itself.');
    if (sd.isBay(db.hardpoint(id))) {
      // a hangar bay goes on the hull, never into a gun slot or onto another mount
      if (!hit.point) return this.say('Place the hangar bay on the hull itself.');
      if (!this.design.hangarSize?.launch && !sd.hangarStats(this.design, this.hull).size.launch) {
        this.design.hangarSize = sd.starterHangar(this.hull);
      }
      return this.addMount(hit.point, id);
    }
    if (hit.slot != null) this.setSlot(this.slots[hit.slot], id);
    else if (hit.mount != null) {
      this.design.mounts[hit.mount].component = id;
      this.select({ mount: hit.mount });
      this.refresh();
    } else if (hit.point) this.addMount(hit.point, id);
  }

  // What is under the pointer: a slot marker, a mount marker, or a point on the hull (model space).
  pick(x, y) {
    if (!this.hullMeshes) return null;
    const r = this.el.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), this.camera);
    const marks = this.ray.intersectObjects(
      this.markerGroup.children.filter(m => m.userData.pick),
      false
    );
    if (marks.length) return { ...marks[0].object.userData.pick };
    const hits = this.ray.intersectObjects(this.hullMeshes, false);
    if (!hits.length) return null;
    const p = hits[0].point;
    return { point: [p.x, p.y, p.z].map(v => Math.round(v * 10) / 10) };
  }

  async loadHull() {
    const hull = this.hull,
      token = (this.loadToken = {});
    this.el.loading.hidden = false;
    this.hullGroup.clear();
    this.markerGroup.clear();
    this.hullMeshes = null;
    const name = hull.str('Space_Model_Name');
    const parts = this.slots.map(s => db.hardpoint(s.stock)?.str('Model_To_Attach')).filter(Boolean);
    try {
      await preloadModels([name, ...parts]);
    } catch (e) {
      console.warn('ship builder: model load', e);
    }
    if (token !== this.loadToken || !this.open) return;
    const data = getModelData(name);
    if (!data) {
      this.el.loading.textContent = 'This hull has no model to show. You can still use the slot list.';
      return;
    }
    const mat = (this.hullMat ||= new THREE.MeshStandardMaterial({ color: 0x9fb2c6, metalness: 0.35, roughness: 0.55, flatShading: true }));
    const inst = buildModel(data, { headless: true });
    inst.root.updateMatrixWorld(true);
    const meshes = [];
    const skin = root =>
      root.traverse(o => {
        if (o.isMesh) {
          o.material = mat;
          meshes.push(o);
        }
      });
    skin(inst.root);
    this.hullGroup.add(inst.root);
    // Stock hardpoint models (turret batteries) at their attachment bones, so the hull looks whole.
    for (const slot of this.slots) {
      const h = db.hardpoint(slot.stock),
        part = getModelData(h?.str('Model_To_Attach'));
      const bone = part && inst.bone(h.str('Attachment_Bone'));
      if (!bone) continue;
      const p = buildModel(part, { headless: true });
      p.root.matrixAutoUpdate = false;
      p.root.matrix.copy(bone.matrixWorld);
      skin(p.root);
      this.hullGroup.add(p.root);
    }
    this.hullGroup.updateMatrixWorld(true);
    this.hullMeshes = [];
    this.hullGroup.traverseVisible(o => o.isMesh && this.hullMeshes.push(o));
    this.inst = inst;
    this.box = new THREE.Box3().setFromObject(this.hullGroup);
    if (this.box.isEmpty()) this.box.copy(inst.box);
    this.radius = Math.max(10, this.box.getSize(new THREE.Vector3()).length() / 2);
    this.box.getCenter(this.orbit.target);
    this.orbit.dist = this.radius * 2.6;
    this.markerSize = this.radius * 0.03;
    this.el.loading.hidden = true;
    this.updateMarkers();
  }

  slotPosition(slot) {
    const h = db.hardpoint(slot.stock),
      inst = this.inst;
    const bone =
      inst.bone(h?.str('Attachment_Bone')) ||
      inst.bone(h?.str('Fire_Bone_A')) ||
      inst.bone(h?.str('Collision_Mesh')) ||
      inst.bone(h?.str('Engine_Particles'));
    return bone ? new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld) : null;
  }

  updateMarkers() {
    if (!this.inst || !this.design) return;
    const g = this.markerGroup;
    for (const m of g.children) m.geometry?.dispose();
    g.clear();
    const r = this.markerSize;
    const ball = new THREE.SphereGeometry(r, 16, 12);
    const sel = this.selected;
    for (const slot of this.slots) {
      const at = this.slotPosition(slot);
      if (!at) continue;
      const pick = this.pickOf(slot);
      const state = slot.locked ? 'locked' : pick === null ? 'empty' : up(pick) !== up(slot.stock) ? 'swapped' : 'stock';
      const isSel = sel?.slot === slot.index;
      const m = new THREE.Mesh(
        ball,
        new THREE.MeshBasicMaterial({ color: isSel ? COLORS.selected : COLORS[state], depthTest: false, transparent: true, opacity: 0.9 })
      );
      m.renderOrder = 10;
      m.position.copy(at);
      m.scale.setScalar(isSel ? 1.5 : slot.locked ? 0.7 : 1);
      m.userData.pick = { slot: slot.index };
      g.add(m);
    }
    this.design.mounts.forEach((mt, i) => {
      const isSel = sel?.mount === i,
        bay = sd.isBay(db.hardpoint(mt.component));
      const color = isSel ? COLORS.selected : bay ? COLORS.bay : COLORS.mount;
      const at = new THREE.Vector3(...mt.p);
      const m = new THREE.Mesh(ball, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
      m.renderOrder = 11;
      m.position.copy(at);
      m.scale.setScalar(isSel ? 1.6 : bay ? 1.3 : 1.1);
      m.userData.pick = { mount: i };
      g.add(m);
      if (bay) return; // a hangar bay has no facing or fire arc
      // fire arc: a flat wedge around the facing, in the hull's horizontal plane
      const arc = Math.min(360, mt.arc) * D,
        yaw = mt.yaw * D;
      const wedge = new THREE.Mesh(
        new THREE.CircleGeometry(r * (isSel ? 9 : 6), 40, yaw - arc / 2, arc),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: isSel ? 0.28 : 0.14, side: THREE.DoubleSide, depthWrite: false })
      );
      wedge.position.copy(at);
      wedge.renderOrder = 9;
      g.add(wedge);
      // facing line
      const dir = new THREE.Vector3(Math.cos(yaw), Math.sin(yaw), 0);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([at, at.clone().addScaledVector(dir, r * (isSel ? 10 : 7))]),
        new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true })
      );
      line.renderOrder = 12;
      g.add(line);
    });
    // bow arrow, so "facing" reads against the ship
    if (this.box) {
      const c = this.box.getCenter(new THREE.Vector3());
      const bow = new THREE.ArrowHelper(
        new THREE.Vector3(0, -1, 0),
        new THREE.Vector3(c.x, this.box.min.y - r * 2, this.box.max.z),
        r * 8,
        0x4fb3ff,
        r * 3,
        r * 2
      );
      g.add(bow);
    }
  }
}

const compass = b =>
  ['bow', 'bow-starboard', 'starboard', 'stern-starboard', 'stern', 'stern-port', 'port', 'bow-port'][Math.round(b / 45) % 8];

// The "Admiral Directives" button, top centre of the galactic screen. It opens the starship designer.
export function attachShipBuilder(game, bar) {
  addStyles();
  const panel = new ShipBuilderPanel(game);
  const b = document.createElement('button');
  b.className = 'sb-open-btn';
  b.textContent = 'Admiral Directives';
  b.title = 'Admiral Directives: design your own variants of the hulls you can produce';
  b.style.left = '50%';
  b.style.top = '8px';
  b.style.transform = 'translateX(-50%)';
  // a child of #hud, so it hides with the rest of the HUD (cinematics, hide-HUD); #hud's rule makes it fixed to the screen
  const hud = document.getElementById('hud');
  if (!hud) b.style.position = 'fixed';
  (hud || document.body).appendChild(b);
  b.addEventListener('click', e => {
    e.stopPropagation();
    if (game.net) {
      b.title = 'The ship designer is not available in multiplayer yet';
      b.animate?.([{ borderColor: '#ff6b5e' }, { borderColor: '' }], 600);
      return;
    }
    panel.show();
  });
  return panel;
}
