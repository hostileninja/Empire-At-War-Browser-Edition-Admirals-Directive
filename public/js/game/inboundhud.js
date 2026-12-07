// The countdown for your own fleets on their way into a battle (see inbound.js). The enemy's are not announced.
const huds = new WeakMap();
const ARRIVED_FOR = 6;

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const ships = n => `${n} ${n === 1 ? 'unit' : 'units'}`;

// The lines to show at battle time `time` for the side on `team`.
export function inboundLines(cb, team, time) {
  const lines = [];
  for (const wave of cb?.inbound || []) {
    if (cb[wave.side]?.team !== team) continue;
    if (time < wave.at) lines.push(`Reinforcements in ${clock(Math.ceil(wave.at - time))} (${ships(wave.units.length)})`);
    else if (time < wave.at + ARRIVED_FOR) lines.push('Reinforcements have arrived');
  }
  return lines;
}

export function inboundHud(ui) {
  const cb = ui.game?.setup?.campaign;
  if (!cb?.inbound) return;
  let hud = huds.get(ui);
  if (!hud) {
    const el = document.createElement('div');
    el.style.cssText =
      'position:fixed;left:50%;top:9vh;transform:translateX(-50%);z-index:15;display:none;pointer-events:none;white-space:pre;' +
      'text-align:center;font:600 13px "Segoe UI",sans-serif;color:#fff;background:rgba(6,14,24,.85);border:1px solid #4fb3ff;padding:5px 14px';
    document.body.appendChild(el);
    huds.set(ui, (hud = { el, text: '' }));
    // the battle's screen goes away without telling us
    const timer = setInterval(() => {
      if (performance.now() - hud.drawn < 1000) return;
      el.style.display = 'none';
      if (ui.game.over) {
        clearInterval(timer);
        el.remove();
        huds.delete(ui);
      }
    }, 500);
  }
  hud.drawn = performance.now();
  const text = ui.game.over ? '' : inboundLines(cb, ui.player?.team?.id, ui.world.time).join('\n');
  if (text !== hud.text) hud.el.textContent = hud.text = text;
  hud.el.style.display = text ? 'block' : 'none';
}
