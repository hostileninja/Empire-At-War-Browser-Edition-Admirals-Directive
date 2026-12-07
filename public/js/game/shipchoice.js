// Ship builder: choosing which ship arrives. The reinforcement menu keeps one entry per type; right-clicking it lists
// the ships behind that entry, and picking one places that ship. A plain click brings the strongest.
//
//   menu         chosenShipSlot  adds the right-click list to an entry          (page)
//   order        chosenShip      sends the pick with the reinforce command      (page)
//   arrival      conditionReinforcement (shipcondition.js) decides the ship     (battle thread)
//   back         ui.shipArrived  drops it from the list and gives it its name   (page)
// Single-player campaign battles only.
import { db } from '../gamedata.js';
import { takeUnitName } from './unitnames.js';
import { conditionOf, shipStrength, byStrength } from './shipcondition.js';
import { rankName, stars, RANKS, rankOf } from './shipxp.js';

const label = t => db.t(t.str('Text_ID')) || t.name;
const bookOf = ui => (ui.game?.mirror && !ui.game.setup?.net ? ui.game.campaignBook : null);

// The ships of a type still in the reserve, strongest first.
export function reserveShips(book, team, type, arrived = new Set()) {
  return (book?.waiting || [])
    .filter(u => u.team === team && u.type === type && u.eid === undefined && !arrived.has(u.gid))
    .sort(byStrength);
}

export function shipLine(u) {
  const hull = conditionOf(u),
    lost = u.cond?.hp?.filter(x => !(x > 0)).length || 0;
  return {
    name: u.unitName || label(u.type),
    strength: shipStrength(u),
    full: u.type?.num?.('AI_Combat_Power', 0) || 0,
    rank: `${stars(u.xp)} ${rankName(u.xp)}`.trim(),
    condition: hull >= 0.999 && !lost ? 'Full' : `Hull ${Math.round(hull * 100)}%${lost ? `, ${lost} lost` : ''}`
  };
}

function listen(ui) {
  if (ui.arrivedShips) return;
  ui.arrivedShips = new Set();
  ui.shipArrived = (entity, gid) => {
    ui.arrivedShips.add(gid);
    const u = bookOf(ui)?.waiting.find(x => x.gid === gid);
    if (u?.unitName) takeUnitName(entity, rankOf(u.xp) ? `${u.unitName} (${RANKS[rankOf(u.xp)]})` : u.unitName);
  };
}

let popup = null;
function closeList() {
  if (!popup) return;
  popup.el.remove();
  removeEventListener('pointerdown', popup.outside, true);
  removeEventListener('keydown', popup.key, true);
  popup = null;
}

function openList(ui, type, ships, x, y, full) {
  closeList();
  const el = document.createElement('div');
  el.setAttribute('role', 'menu');
  el.style.cssText =
    'position:fixed;z-index:10000;background:#06101c;border:1px solid #2b6aa0;color:#dce8f4;font:13px sans-serif;padding:4px;max-height:60vh;overflow:auto';
  const title = document.createElement('div');
  title.textContent = full ? `${label(type)}: no room to call one in yet` : `${label(type)}: choose a ship`;
  title.style.cssText = 'padding:4px 8px;color:#7f95ab';
  el.append(title);
  for (const u of ships) {
    const line = shipLine(u),
      b = document.createElement('button');
    b.setAttribute('role', 'menuitem');
    b.style.cssText =
      'display:grid;grid-template-columns:180px 110px 130px 110px;gap:8px;width:100%;text-align:left;background:none;border:0;color:inherit;font:inherit;padding:5px 8px;cursor:pointer';
    for (const text of [line.name, `Strength ${line.strength}/${line.full}`, line.condition, line.rank])
      b.append(Object.assign(document.createElement('span'), { textContent: text }));
    b.onpointerenter = () => (b.style.background = '#12304c');
    b.onpointerleave = () => (b.style.background = 'none');
    b.disabled = full;
    if (full) b.style.cursor = 'default';
    b.onclick = () => {
      closeList();
      ui.startPlacing(type, false);
      ui.wantedShip = { type, gid: u.gid, name: line.name };
    };
    el.append(b);
  }
  document.body.append(el);
  const box = el.getBoundingClientRect();
  el.style.left = Math.max(4, Math.min(x, innerWidth - box.width - 4)) + 'px';
  el.style.top = Math.max(4, Math.min(y, innerHeight - box.height - 4)) + 'px';
  popup = {
    el,
    outside: e => !el.contains(e.target) && closeList(),
    key: e => e.key === 'Escape' && closeList()
  };
  addEventListener('pointerdown', popup.outside, true);
  addEventListener('keydown', popup.key, true);
}

// Hooked where the reinforcement menu makes an entry.
export function chosenShipSlot(ui, slot, type) {
  if (!bookOf(ui) || type.list('Squadron_Units').length) return;
  listen(ui);
  // stars on the entry for the best rank waiting behind it
  const best = reserveShips(bookOf(ui), ui.game.human.team.id, type, ui.arrivedShips).reduce((a, u) => Math.max(a, u.xp || 0), 0);
  if (rankOf(best)) {
    const mark = Object.assign(document.createElement('i'), { textContent: stars(best) });
    mark.style.cssText = 'position:absolute;right:1px;top:0;font:bold 11px sans-serif;color:#ffd738;text-shadow:0 0 2px #000;pointer-events:none';
    slot.append(mark);
  }
  // an ordinary click forgets a pick that was never placed
  slot.addEventListener('mousedown', e => e.button === 0 && (ui.wantedShip = null));
  slot.addEventListener('contextmenu', e => {
    e.preventDefault();
    e.stopPropagation();
    const ships = reserveShips(bookOf(ui), ui.game.human.team.id, type, ui.arrivedShips);
    if (ships.length) openList(ui, type, ships, e.clientX, e.clientY, slot.classList.contains('dis'));
  });
}

// Hooked where the reinforce command is made.
export function chosenShip(ui, type) {
  const want = ui.wantedShip;
  if (!want || want.type !== type) return {};
  ui.wantedShip = null;
  return { ship: want.gid };
}
