// Land designer window (the "Ground units" tab of the Design Bureau): pick an infantry platoon, choose how many squads it
// has and which soldier (weapon loadout) fills each slot of each squad, and watch the soldiers in 3D as you edit.
// Everything it offers comes from the game data (landdesign.js); the 3D view is landview.js.
import { db } from '../gamedata.js';
import * as sd from './shipdesign.js';
import * as ld from './landdesign.js';
import { buildableByFaction, availableUnits } from './galacticproduction.js';
import { LandView } from './landview.js';
import { abilityPool, carriedBy, timing } from './landsquadabilities.js';

const up = s => String(s || '').toUpperCase();
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const label = t => db.t(t.str('Text_ID')) || t.name;
const num = (n, d = 1) => (Math.round(n * 10 ** d) / 10 ** d).toString();

let styled = false;
function addStyles() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
.sb-land{flex:1;display:grid;grid-template-columns:240px 1fr 380px;min-height:0}
.sb-land[hidden]{display:none!important}
.ld-main{display:flex;flex-direction:column;min-width:0;min-height:0}
.ld-view{position:relative;flex:1;min-width:0;min-height:180px}
.ld-strip{max-height:44%;overflow:auto;border-top:1px solid var(--line,#2b4a66);padding:6px 10px 8px}
.ld-strip .sb-row{margin-top:4px}
.ld-view canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}
.ld-bar{position:absolute;left:10px;top:8px;display:flex;gap:4px;z-index:1}
.ld-bar button{padding:3px 9px}
.ld-squads{display:grid;gap:4px}
.ld-squad{display:flex;flex-wrap:wrap;align-items:stretch;gap:6px;border:1px solid var(--line,#2b4a66);padding:3px 5px;background:rgba(255,255,255,.025)}
.ld-squad.sel{border-color:var(--accent,#4fb3ff)}
.ld-squad header{display:flex;flex-direction:column;justify-content:center;gap:3px;width:118px;flex:0 0 118px}.ld-squad header b{font-weight:normal}
.ld-squad header div{display:flex;gap:3px}.ld-squad header button{padding:0 6px;flex:1}
.ld-count{align-items:center}.ld-count span{flex:1;text-align:center;font-size:13px}
.ld-squad .ld-count button{flex:0 0 26px;height:24px;padding:0;font-size:17px;font-weight:bold;line-height:1;border-color:var(--accent,#4fb3ff)}
.ld-slot.add{border:1px dashed var(--accent,#4fb3ff)!important;color:var(--accent,#4fb3ff);font-size:16px;opacity:.8}
.ld-slot.drop{outline:2px dashed var(--gold,#ffd76a)}
.ld-abil{flex:1 0 100%;display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-size:11px;padding-top:2px;border-top:1px dashed var(--line,#2b4a66)}
.ld-abil b{font-weight:normal;color:var(--dim,#7f95ab)}
.ld-chip{border:1px solid var(--line,#2b4a66);padding:0 6px;color:var(--dim,#7f95ab);display:inline-flex;gap:4px;align-items:center}
.ld-chip.added{color:var(--accent,#4fb3ff);border-color:var(--accent,#4fb3ff)}.ld-chip button{padding:0 3px!important;border:none!important;background:none!important;color:inherit;cursor:pointer}
.ld-abil select{width:auto!important;max-width:210px;padding:1px 4px!important;font-size:11px}
.ld-note{font-size:11px;color:var(--dim,#7f95ab);margin-bottom:5px}
.ld-slots{flex:1;display:grid;grid-template-columns:repeat(var(--n,10),minmax(0,1fr));gap:3px}
.ld-slot{padding:2px 1px!important;font-size:10px;line-height:1.1;min-height:32px;overflow:hidden;text-align:center;border-left:4px solid var(--c,#4fb3ff)!important}
.ld-card{border-left:4px solid var(--c,#4fb3ff)!important}
.ld-slot.on{border-color:var(--gold,#ffd76a)!important;color:var(--gold,#ffd76a)}
.ld-slot.empty{opacity:.5}
.ld-card{border:1px solid var(--line,#2b4a66);padding:5px 7px;margin:3px 0;cursor:pointer;background:rgba(255,255,255,.03)}
.ld-card:hover{border-color:var(--accent,#4fb3ff)}.ld-card.cur{border-color:var(--gold,#ffd76a)}
.ld-card b{font-weight:normal}.ld-card small{display:block;color:var(--dim,#7f95ab)}
.ld-tags{display:flex;flex-wrap:wrap;gap:3px;margin-top:3px}.ld-tags i{font-style:normal;font-size:10px;padding:0 5px;border:1px solid var(--line,#2b4a66);color:var(--dim,#7f95ab)}
.ld-tags i.hot{color:var(--accent,#4fb3ff);border-color:var(--accent,#4fb3ff)}
.ld-fill{display:flex;gap:4px;margin:4px 0}.ld-fill button{flex:1;padding:3px 4px;font-size:11px}
.ld-sum{display:grid;grid-template-columns:auto 1fr;gap:1px 8px;font-size:11px;margin:4px 0}.ld-sum span:nth-child(odd){color:var(--dim,#7f95ab)}
`;
  document.head.appendChild(s);
}

export class LandDesignPanel {
  constructor(host) {
    this.host = host; // the Design Bureau window: game, player, say
    this.view = null;
  }
  get game() {
    return this.host.game;
  }
  get player() {
    return this.host.player;
  }
  say(t) {
    this.host.say?.(t);
  }

  mount(el) {
    addStyles();
    this.root = el;
    el.innerHTML = `
      <aside class="sb-left"><h3 title="The platoons your planets can train right now">Platoons you can train</h3><ul class="sb-list" data-ld-platoons></ul><h3>Your platoon designs</h3><ul class="sb-list" data-ld-designs></ul></aside>
      <main class="ld-main">
        <div class="ld-view">
          <canvas tabindex="0" aria-label="Soldiers: click one to choose what it carries"></canvas>
          <div class="ld-bar"><button data-ld="scope-squad" class="sel">This squad</button><button data-ld="scope-platoon">Whole platoon</button></div>
          <div class="sb-loading" data-ld-loading>Loading soldiers…</div>
          <div class="sb-hint">Click a soldier (or a slot) to choose what it carries · drag to orbit, right-drag to pan, wheel to zoom</div>
        </div>
        <div class="ld-strip"><div class="ld-note">− and + change how many soldiers a squad has · click a slot, then pick a soldier on the right · drag one slot onto another to swap them</div><div class="ld-squads" data-ld-squads></div><div class="sb-row"><button data-ld="add-squad">Add a squad</button></div></div>
      </main>
      <aside class="sb-right">
        <h3>Platoon</h3>
        <input type="text" data-ld-name maxlength="${ld.MAX_NAME}" aria-label="Platoon design name">
        <dl class="sb-stats" data-ld-stats></dl>
        <div data-ld-problems></div>
        <div class="sb-row"><button class="sb-primary" data-ld="save">Save design</button><button data-ld="reset">Reset to stock</button></div>
        <h3>Soldiers</h3>
        <div data-ld-picked></div>
        <div data-ld-loadouts></div>
      </aside>`;
    const $ = s => el.querySelector(s);
    this.el = {
      platoons: $('[data-ld-platoons]'),
      designs: $('[data-ld-designs]'),
      canvas: $('canvas'),
      loading: $('[data-ld-loading]'),
      name: $('[data-ld-name]'),
      stats: $('[data-ld-stats]'),
      problems: $('[data-ld-problems]'),
      squads: $('[data-ld-squads]'),
      picked: $('[data-ld-picked]'),
      loadouts: $('[data-ld-loadouts]')
    };
    el.addEventListener('click', e => {
      const act = e.target.closest('[data-ld]')?.dataset.ld;
      if (act === 'save') this.save();
      else if (act === 'reset') this.reset();
      else if (act === 'add-squad') this.addSquad();
      else if (act === 'scope-squad' || act === 'scope-platoon') this.setScope(act === 'scope-platoon' ? 'platoon' : 'squad');
    });
    this.el.name.addEventListener('input', () => this.design && (this.design.name = this.el.name.value));
  }

  // ---------- opening and closing ----------
  show() {
    const player = this.player;
    // only what the player's planets can train now: the barracks standing there, tech level, story and research locks
    ld.setPlatoonGate(ld.buildableNowGate(this.host.galaxy, player.faction, availableUnits, t => buildableByFaction(t, player.faction)));
    this.platoons = ld.designablePlatoons(player);
    this.ensureView();
    this.renderLeft();
    if (!this.design) {
      if (this.platoons.length) this.startDesign(this.platoons[0]);
      else this.say('None of your planets can train a platoon yet. Build the barracks, or finish the research, that unlocks one.');
    } else this.refresh();
  }
  hide(lose = false) {
    ld.setPlatoonGate(null);
    this.view?.dispose(lose);
    this.view = null;
    this.paintKey = null;
  }
  dispose() {
    this.hide(true);
  }
  ensureView() {
    if (this.view) return;
    const col = this.game.factionColor?.(this.player.faction);
    this.view = new LandView(this.el.canvas, {
      teamColor: Array.isArray(col) && col.length >= 3 ? col : [0.3, 0.6, 1],
      onPick: (key, right) => this.onPick(key, right)
    });
    this.scope ||= 'squad';
  }

  // ---------- state ----------
  get size() {
    return this.stats?.size || 1;
  }
  toDesign() {
    this.design.squads = this.squads.map(s => ld.compressSquad(s.filter(Boolean)));
    this.abilities = this.squads.map((_, i) => (this.abilities?.[i] || []).slice());
    if (this.abilities.some(a => a.length)) this.design.abilities = this.abilities.map(a => a.slice());
    else delete this.design.abilities;
    return this.design;
  }
  startDesign(base, from = null) {
    this.base = base;
    this.design = from
      ? { ...structuredClone(from), id: null, retired: false, name: from.name + ' Mk II' }
      : { ...ld.stockDesign(base, this.player.faction), name: `${label(base)} Variant` };
    this.design.owner = this.player.faction;
    this.squads = ld.expandSquads(this.design);
    this.abilities = this.squads.map((_, i) => (this.design.abilities?.[i] || []).slice());
    this.abilityPool = abilityPool(base, this.player);
    const list = ld.loadoutsFor(base, this.player);
    this.pool = new Map(list.map(l => [up(l.unit), l]));
    // any type a slot may hold (the stock platoon's own copy of an identical soldier too) finds its entry
    this.rep = new Map(list.flatMap(l => l.alts.map(a => [up(a), l])));
    this.extra = new Map();
    this.stockStats = ld.landStats(ld.stockDesign(base, this.player.faction));
    this.selected = { squad: 0, index: 0 };
    this.reframe = true;
    this.el.name.value = this.design.name;
    this.say(from ? 'Editing a copy. Saved designs never change, so platoons already built stay as they are.' : '');
    this.renderLeft();
    this.refresh();
  }
  info(unit) {
    const hit = this.rep.get(up(unit));
    if (hit) return hit;
    if (!this.extra.has(up(unit))) {
      const t = db.type(unit);
      this.extra.set(up(unit), t ? { ...ld.soldierInfo(t), alts: [t.name], from: [] } : null);
    }
    return this.extra.get(up(unit));
  }
  // each soldier type gets its own colour stripe, in the order the platoon offers them
  colour(unit) {
    const i = [...this.pool.keys()].indexOf(up(this.info(unit)?.unit || unit));
    return `hsl(${((i < 0 ? 0 : i) * 47 + 200) % 360} 65% 58%)`;
  }

  // ---------- left: platoons and designs ----------
  renderLeft() {
    const { platoons, designs } = this.el;
    platoons.innerHTML = '';
    for (const t of this.platoons || []) {
      const li = document.createElement('li'),
        b = document.createElement('button');
      b.textContent = label(t);
      b.title = `${label(t)} — ${t.num('Build_Cost_Credits')} credits`;
      b.classList.toggle('sel', this.base === t);
      b.onclick = () => this.startDesign(t);
      li.append(b);
      platoons.append(li);
    }
    designs.innerHTML = '';
    const mine = (this.player.designs || []).filter(ld.isLand);
    if (!mine.length) designs.innerHTML = '<li style="color:var(--dim)">None yet</li>';
    for (const d of mine) {
      const li = document.createElement('li');
      li.className = 'sb-design';
      const base = db.type(d.base),
        stats = ld.landStats(d);
      const open = document.createElement('button');
      open.innerHTML = `${esc(d.name)}${d.retired ? ' (retired)' : ''}<small>${esc(base ? label(base) : d.base)} · ${stats.cost ?? '?'} cr</small>`;
      open.title = 'Open a copy in the editor';
      open.onclick = () => (base ? this.startDesign(base, d) : this.say('That platoon is no longer available.'));
      const used = ld.landInUse(this.host.galaxy, d),
        del = document.createElement('button');
      del.textContent = used ? (d.retired ? '↺' : '⏏') : '✕';
      del.title = used
        ? d.retired
          ? 'Return to the construction tab'
          : 'Retire: platoons already built or queued keep it, it leaves the construction tab'
        : 'Delete';
      del.setAttribute('aria-label', del.title);
      del.onclick = () => this.retireOrDelete(d, used);
      li.append(open, del);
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
    this.game.ui?.refresh?.();
  }

  // ---------- editing ----------
  setSlot(si, i, unit) {
    const squad = this.squads[si];
    if (!squad) return;
    if (unit === null) {
      if (squad.length <= 1) return this.say('A squad needs at least one soldier; remove the squad instead.');
      squad.splice(i, 1);
      this.selected = { squad: si, index: Math.min(i, squad.length - 1) };
    } else {
      squad[i] = unit;
      this.selected = { squad: si, index: i };
    }
    this.refresh();
  }
  fillSquad(si, unit) {
    const squad = this.squads[si];
    if (squad) this.squads[si] = squad.map(() => unit);
    this.refresh();
  }
  fillAll(unit) {
    this.squads = this.squads.map(s => s.map(() => unit));
    this.refresh();
  }
  // A soldier more or less in one squad. A new soldier starts as a copy of the selected one (or the squad's last); pick what
  // it carries from the list, or drag it to another slot.
  addMember(si) {
    const squad = this.squads[si];
    if (!squad) return;
    if (squad.length >= this.size) return this.say(`Squad ${si + 1} is full: ${this.size} is the most a squad of this platoon has.`);
    squad.push(this.selected.squad === si ? squad[this.selected.index] : squad.at(-1));
    this.selected = { squad: si, index: squad.length - 1 };
    this.say(`Added a soldier to squad ${si + 1}. Pick what it carries from the list on the right, or drag it onto another slot to swap.`);
    this.refresh();
  }
  removeMember(si) {
    const squad = this.squads[si];
    if (!squad) return;
    if (squad.length <= 1) return this.say('A squad needs at least one soldier; remove the squad instead.');
    const at = this.selected.squad === si ? this.selected.index : squad.length - 1;
    squad.splice(at, 1);
    this.selected = { squad: si, index: Math.min(at, squad.length - 1) };
    this.refresh();
  }
  // Two slots trade soldiers, in the same squad or across squads.
  swapSlots(a, b) {
    if (a.squad === b.squad && a.index === b.index) return;
    const x = this.squads[a.squad][a.index];
    this.squads[a.squad][a.index] = this.squads[b.squad][b.index];
    this.squads[b.squad][b.index] = x;
    this.selected = { squad: b.squad, index: b.index };
    this.refresh();
  }
  // Give a squad an ability from the pool; every soldier of the squad then carries it (landdesign.js builds the variants).
  addAbility(si, key) {
    const list = (this.abilities[si] ||= []),
      entry = this.abilityPool.find(a => a.key === key);
    if (!entry || list.includes(key)) return;
    if (list.length >= ld.MAX_SQUAD_ABILITIES) return this.say(`A squad can be given at most ${ld.MAX_SQUAD_ABILITIES} abilities.`);
    list.push(key);
    this.say(`Squad ${si + 1} can now use ${entry.label}.`);
    this.refresh();
  }
  removeAbility(si, key) {
    this.abilities[si] = (this.abilities[si] || []).filter(k => k !== key);
    this.refresh();
  }
  addSquad() {
    if (this.squads.length >= (this.stats?.maxSquads || 1)) return this.say(`At most ${this.stats.maxSquads} squads in this platoon.`);
    this.squads.push(this.squads.at(-1).slice());
    this.abilities.push((this.abilities.at(-1) || []).slice());
    this.selected = { squad: this.squads.length - 1, index: 0 };
    this.reframe = this.scope === 'platoon';
    this.refresh();
  }
  removeSquad(si) {
    if (this.squads.length <= 1) return;
    this.squads.splice(si, 1);
    this.abilities.splice(si, 1);
    this.selected = { squad: Math.min(si, this.squads.length - 1), index: 0 };
    this.reframe = this.scope === 'platoon';
    this.refresh();
  }
  duplicateSquad(si) {
    if (this.squads.length >= (this.stats?.maxSquads || 1)) return this.say(`At most ${this.stats.maxSquads} squads in this platoon.`);
    this.squads.splice(si + 1, 0, this.squads[si].slice());
    this.abilities.splice(si + 1, 0, (this.abilities[si] || []).slice());
    this.selected = { squad: si + 1, index: 0 };
    this.reframe = this.scope === 'platoon';
    this.refresh();
  }
  reset() {
    if (!this.base) return;
    this.design.squads = ld.stockSquads(this.base);
    this.squads = ld.expandSquads(this.design);
    this.abilities = this.squads.map(() => []);
    this.selected = { squad: 0, index: 0 };
    this.reframe = true;
    this.refresh();
  }
  setScope(scope) {
    this.scope = scope;
    this.reframe = true;
    this.root.querySelector('[data-ld=scope-squad]').classList.toggle('sel', scope === 'squad');
    this.root.querySelector('[data-ld=scope-platoon]').classList.toggle('sel', scope === 'platoon');
    this.paint();
  }
  onPick(key, right) {
    if (key) {
      const [si, i] = key.split(':').map(Number);
      // in the whole-platoon view the squad is the one the soldier stands in; in the squad view it is the shown one
      const squad = this.scope === 'platoon' ? si : this.selected.squad;
      if (right) return this.setSlot(squad, i, null);
      this.selected = { squad, index: i };
      this.renderRight();
      this.mark();
    }
  }

  save() {
    const d = this.toDesign();
    d.name = (this.el.name.value || '').trim() || `${label(this.base)} Variant`;
    const s = ld.landStats(d);
    if (!s.valid) return this.say('Fix the problems listed above first.');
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
    this.say(`${saved.name} saved — it is in the ground construction tab wherever the ${label(this.base)} can be built.`);
    this.renderLeft();
    this.game.ui?.refresh?.();
  }

  // ---------- drawing ----------
  refresh() {
    if (!this.design) return;
    this.toDesign();
    this.stats = ld.landStats(this.design);
    this.renderStats();
    this.renderRight();
    this.paint();
  }
  renderStats() {
    const s = this.stats,
      stock = this.stockStats;
    const delta = (a, b) => {
      const d = Math.round(a - b);
      return d ? ` <span style="color:var(${d > 0 ? '--gold' : '--dim'})">(${d > 0 ? '+' : ''}${d})</span>` : '';
    };
    this.el.stats.innerHTML = s.base
      ? `
      <dt>Squads</dt><dd>${s.squads} of ${s.maxSquads}${delta(s.squads, stock.squads)}</dd>
      <dt>Added abilities</dt><dd>${this.abilities.reduce((n, a) => n + a.length, 0)}</dd>
      <dt>Soldiers</dt><dd>${s.count} (up to ${s.size} a squad)${delta(s.count, stock.count)}</dd>
      <dt>Price</dt><dd>${s.cost} credits${delta(s.cost, stock.cost)}</dd>
      <dt>Build time</dt><dd>${s.time} s${delta(s.time, stock.time)}</dd>
      <dt>Population</dt><dd>${s.pop}${delta(s.pop, stock.pop)}</dd>`
      : '';
    this.el.problems.innerHTML = s.problems.length
      ? `<ul class="sb-problems">${s.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`
      : '<div class="sb-ok">Ready to save.</div>';
  }
  slotText(unit) {
    const l = this.info(unit);
    return l ? l.carries || l.label : unit;
  }
  renderRight() {
    // squads
    const sq = this.el.squads;
    sq.innerHTML = '';
    this.squads.forEach((squad, si) => {
      const box = document.createElement('div');
      box.className = 'ld-squad' + (si === this.selected.squad ? ' sel' : '');
      box.innerHTML = `<header><b>Squad ${si + 1}</b>
        <div class="ld-count"><button data-a="less" title="Remove a soldier from this squad" aria-label="Remove a soldier from squad ${si + 1}" ${squad.length <= 1 ? 'disabled' : ''}>−</button><span title="soldiers in this squad, of the most a squad has">${squad.length}/${this.size}</span><button data-a="more" title="Add a soldier to this squad" aria-label="Add a soldier to squad ${si + 1}" ${squad.length >= this.size ? 'disabled' : ''}>+</button></div>
        <div><button data-a="dup" title="Duplicate this squad">⧉</button><button data-a="del" title="Remove this squad" ${this.squads.length <= 1 ? 'disabled' : ''}>✕</button></div></header>
        <div class="ld-slots"></div>`;
      const grid = box.querySelector('.ld-slots');
      grid.style.setProperty('--n', Math.min(this.size, 12));
      grid.style.gridTemplateColumns = `repeat(${Math.min(this.size, 12)},minmax(0,1fr))`;
      squad.forEach((unit, i) => {
        const b = document.createElement('button');
        b.className = 'ld-slot' + (si === this.selected.squad && i === this.selected.index ? ' on' : '');
        const li = this.info(unit);
        b.textContent = li ? (li.main?.label || li.label) + (li.extras.length ? ' +' + li.extras[0].label.split(' ')[0] : '') : unit;
        b.style.setProperty('--c', this.colour(unit));
        b.title = (this.info(unit)?.label || unit) + ' (drag onto another slot to swap · right-click to remove)';
        b.draggable = true;
        b.ondragstart = e => {
          e.dataTransfer.setData('text/x-ld-slot', JSON.stringify({ squad: si, index: i }));
          e.dataTransfer.effectAllowed = 'move';
        };
        b.ondragover = e => {
          if (!e.dataTransfer.types.includes('text/x-ld-slot')) return;
          e.preventDefault();
          b.classList.add('drop');
        };
        b.ondragleave = () => b.classList.remove('drop');
        b.ondrop = e => {
          b.classList.remove('drop');
          const from = e.dataTransfer.getData('text/x-ld-slot');
          if (!from) return;
          e.preventDefault();
          this.swapSlots(JSON.parse(from), { squad: si, index: i });
        };
        b.onclick = () => {
          this.selected = { squad: si, index: i };
          this.renderRight();
          this.paint();
        };
        b.oncontextmenu = e => {
          e.preventDefault();
          this.setSlot(si, i, null);
        };
        grid.append(b);
      });
      // the room a short squad has left, as slots that add a soldier
      for (let k = squad.length; k < this.size; k++) {
        const add = document.createElement('button');
        add.className = 'ld-slot add';
        add.textContent = '+';
        add.title = 'Add a soldier to this squad';
        add.onclick = () => this.addMember(si);
        grid.append(add);
      }
      box.querySelector('[data-a=less]').onclick = () => this.removeMember(si);
      box.querySelector('[data-a=more]').onclick = () => this.addMember(si);
      box.querySelector('[data-a=dup]').onclick = () => this.duplicateSquad(si);
      box.querySelector('[data-a=del]').onclick = () => this.removeSquad(si);
      box.querySelector('header').onclick = e => {
        if (e.target.closest('button')) return;
        this.selected = { squad: si, index: Math.min(this.selected.index, squad.length - 1) };
        this.renderRight();
        this.paint();
      };
      box.append(this.abilityRow(si, squad));
      sq.append(box);
    });
    // what the selected slot is, and the soldiers it can become
    const cur = this.squads[this.selected.squad]?.[this.selected.index],
      curInfo = cur && this.info(cur);
    this.el.picked.innerHTML = curInfo
      ? `<div class="ld-sum"><span>Squad ${this.selected.squad + 1}, slot ${this.selected.index + 1}</span><span><b>${esc(curInfo.label)}</b></span></div>
         <div class="ld-fill"><button data-f="squad">Fill this squad with it</button><button data-f="all">Fill every squad</button></div>`
      : '';
    this.el.picked.querySelector('[data-f=squad]')?.addEventListener('click', () => this.fillSquad(this.selected.squad, cur));
    this.el.picked.querySelector('[data-f=all]')?.addEventListener('click', () => this.fillAll(cur));
    const box = this.el.loadouts;
    box.innerHTML = '';
    const counts = new Map();
    for (const u of this.squads.flat()) {
      const k = up(this.info(u)?.unit || u);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    for (const l of this.pool.values()) {
      const card = document.createElement('div');
      card.className = 'ld-card' + (curInfo && curInfo.unit === l.unit ? ' cur' : '');
      card.style.setProperty('--c', this.colour(l.unit));
      const n = counts.get(up(l.unit)) || 0;
      card.innerHTML = `<b>${esc(l.label)}</b>${n ? ` <small style="display:inline">· ${n} in the platoon</small>` : ''}
        <small>${esc(l.carries)}</small>
        <small>Health ${num(l.health, 0)}${l.shields ? ` + ${num(l.shields, 0)} shield` : ''} · speed ${num(l.speed, 2)} · power ${num(l.power, 0)}${l.armor ? ` · ${esc(l.armor.replace(/^armor_/i, '').replace(/_/g, ' '))}` : ''}</small>
        ${l.abilities.length ? `<small>Abilities: ${esc(l.abilities.map(a => a.replace(/_/g, ' ').toLowerCase()).join(', '))}</small>` : ''}
        <div class="ld-tags">${l.weapons.map(w => this.weaponTag(w)).join('')}</div>
        ${l.from.length ? `<small>In: ${esc(l.from.slice(0, 2).join(', '))}${l.from.length > 2 ? ` +${l.from.length - 2}` : ''}</small>` : ''}`;
      card.onclick = () => this.setSlot(this.selected.squad, this.selected.index, l.unit);
      box.append(card);
    }
  }
  // A squad's abilities: what its soldiers carry, what the design added (with a remove button), and a list to add from.
  abilityRow(si, squad) {
    const row = document.createElement('div');
    row.className = 'ld-abil';
    row.innerHTML = '<b>Abilities</b>';
    const chip = (a, added, key) => {
      const c = document.createElement('span');
      c.className = 'ld-chip' + (added ? ' added' : '');
      c.title = [a.description, timing(a), added ? 'Given by this design' : 'Carried by its soldiers'].filter(Boolean).join(' · ');
      c.textContent = a.label;
      if (added) {
        const x = document.createElement('button');
        x.textContent = '✕';
        x.title = 'Take this ability away';
        x.onclick = () => this.removeAbility(si, key);
        c.append(x);
      }
      return c;
    };
    const stock = carriedBy(squad),
      mine = (this.abilities[si] || []).map(key => ({ key, a: this.abilityPool.find(p => p.key === key) })),
      kinds = new Set([...stock.map(a => a.kind), ...mine.map(m => m.a?.kind)]);
    for (const a of stock) row.append(chip(a, false));
    for (const m of mine) row.append(chip(m.a || { label: m.key, description: 'Not available any more' }, true, m.key));
    // offered: what the faction has, minus what every soldier of the squad already carries or the squad was given
    const types = squad.map(u => db.type(u)).filter(Boolean),
      options = this.abilityPool.filter(a => !mine.some(m => m.a?.kind === a.kind) && !types.every(t => ld.soldierKinds(t).has(a.kind)));
    if (options.length && (this.abilities[si] || []).length < ld.MAX_SQUAD_ABILITIES) {
      const sel = document.createElement('select');
      sel.setAttribute('aria-label', `Give squad ${si + 1} an ability`);
      const dup = new Map();
      for (const a of options) dup.set(a.label, (dup.get(a.label) || 0) + 1);
      sel.innerHTML =
        '<option value="">+ Give an ability…</option>' +
        options
          .map(
            a =>
              `<option value="${esc(a.key)}" title="${esc(a.description || '')}">${esc(a.label)}${dup.get(a.label) > 1 ? ' — ' + esc(a.from[0]) : ''}${timing(a) ? ' (' + esc(timing(a)) + ')' : ''}</option>`
          )
          .join('');
      sel.onchange = () => sel.value && this.addAbility(si, sel.value);
      row.append(sel);
    } else if (!options.length) {
      const none = document.createElement('small');
      none.style.color = 'var(--dim)';
      none.textContent = 'no more to give';
      row.append(none);
    }
    void kinds;
    return row;
  }
  // A weapon in words, from its data: range, cooldown, damage when the shot carries it, and what it cannot hit.
  weaponTag(w) {
    const hot = w.direct ? ' class="hot"' : '';
    const what = w.direct ? `${num(w.dps, 1)} dps` : `${w.shot.toLowerCase()} · every ${num(w.recharge, 0)} s`;
    const barred = w.blocked.length ? ` · not at ${w.blocked.join(', ')}` : '';
    return `<i${hot} title="${esc(w.label + ': range ' + w.range + ', ' + what + barred)}">${esc(w.label)} ${w.range} · ${esc(what)}${esc(barred)}</i>`;
  }

  async paint() {
    if (!this.view || !this.squads) return;
    const shown = this.scope === 'platoon' ? this.squads : [this.squads[this.selected.squad] || this.squads[0]];
    const types = shown.map(s => s.map(u => this.info(u)?.type || db.type(u)));
    // a squad view numbers its soldiers from 0, the platoon view by squad
    const key = shown.map(s => s.join(',')).join('|') + '#' + this.scope;
    if (key !== this.paintKey) {
      this.paintKey = key;
      this.el.loading.hidden = false;
      const reframe = this.reframe !== false;
      this.reframe = false;
      await this.view.show(types, { reframe });
      this.el.loading.hidden = true;
    }
    this.mark();
  }
  mark() {
    if (!this.view) return;
    const squad = this.scope === 'platoon' ? this.selected.squad : 0;
    this.view.mark({ selected: `${squad}:${this.selected.index}`, squad: this.scope === 'platoon' ? this.selected.squad : null });
  }
}
