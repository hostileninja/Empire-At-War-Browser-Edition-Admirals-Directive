// Boarding on screen: the Board button for selected carriers, and a bar under each ship being boarded.
import { wingsLeft } from './boarding.js';
import { ids } from './commands.js';

const huds = new WeakMap();

function make(ui) {
  const hud = { armed: false, label: '' };
  const b = document.createElement('button');
  b.style.cssText =
    'position:fixed;left:50%;bottom:23vh;transform:translateX(-50%);z-index:15;display:none;font:600 13px "Segoe UI",sans-serif;' +
    'color:#fff;background:rgba(6,14,24,.9);border:1px solid #4fb3ff;padding:6px 14px;cursor:pointer';
  document.body.appendChild(b);
  hud.button = b;
  const carriers = () => ui.selection.filter(s => !s.dead && s.player === ui.player && !s.isSquad && wingsLeft(s) > 0);
  const arm = on => {
    hud.armed = on;
    document.body.style.cursor = on ? 'crosshair' : '';
  };
  b.addEventListener('click', () => arm(!hud.armed));
  // While armed, the next left click picks the target; right click or Escape cancels.
  const onDown = e => {
    if (!hud.armed || e.target === b) return;
    e.stopPropagation();
    e.preventDefault();
    const target = e.button === 0 ? ui.pick(e.clientX, e.clientY) : null;
    const mine = carriers();
    if (target && mine.length) ui.game.command({ c: 'board', u: ids(mine), t: target.id });
    arm(false);
  };
  const onKey = e => {
    if (hud.armed && e.key === 'Escape') {
      e.stopPropagation();
      arm(false);
    }
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('keydown', onKey, true);
  hud.carriers = carriers;
  hud.arm = arm;
  // the battle's screen goes away without telling us
  const timer = setInterval(() => {
    if (performance.now() - hud.drawn < 1000) return;
    arm(false);
    b.style.display = 'none';
    if (ui.game.over) {
      clearInterval(timer);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      b.remove();
      huds.delete(ui);
    }
  }, 500);
  return hud;
}

export function boardingHud(ui, g) {
  let hud = huds.get(ui);
  if (!hud) huds.set(ui, (hud = make(ui)));
  hud.drawn = performance.now();
  const mine = hud.carriers();
  let label = '';
  if (mine.length) {
    const wings = mine.reduce((n, s) => n + wingsLeft(s), 0),
      wait = Math.ceil(Math.min(...mine.map(s => s.boardingWait || 0)));
    label = hud.armed ? 'Click an enemy capital ship (Esc to cancel)' : `Board (${wings})` + (wait > 0 ? ` · ${wait} s` : '');
  } else if (hud.armed) hud.arm(false);
  if (label !== hud.label) {
    hud.label = label;
    hud.button.textContent = label;
  }
  hud.button.style.display = label ? '' : 'none';
  const p = {};
  for (const s of ui.world.units) {
    const info = s.boardingInfo;
    if (!info || s.dead || !ui.sees(s)) continue;
    ui.screenOf(s, p);
    if (p.behind) continue;
    drawBar(g, p.x, p.y + 34, info);
  }
}

function drawBar(g, x, y, info) {
  const w = 96,
    seg = w / info.rooms,
    left = Math.round(x - w / 2);
  g.save();
  g.fillStyle = 'rgba(0,0,0,.75)';
  g.fillRect(left - 3, y - 3, w + 6, 24);
  for (let i = 0; i < info.rooms; i++) {
    g.fillStyle = i < info.taken ? '#ff8a3d' : '#3a5a78';
    g.fillRect(left + i * seg + 1, y, seg - 2, 5);
  }
  g.font = 'bold 11px "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.fillStyle = '#fff';
  g.fillText(info.boarders ? `Boarders ${info.boarders} · Crew ${info.crew}` : info.locked ? 'Engines restarting' : 'Craft inbound', x, y + 17);
  g.restore();
}
