import { inApp } from './platform.js';
import { BUILD } from './build.js';

const REPO = 'hostileninja/Empire-At-War-Browser-Edition-Admirals-Directive';
const ASSET = 'AdmiralsDirective-setup.exe';
export const FEED = `https://api.github.com/repos/${REPO}/releases/latest`;
const downloadOf = asset => `https://github.com/${REPO}/releases/latest/download/${asset}`;
// the build offered on the site: the visitor's own system when the latest release has it, else Windows
const DESKTOP_STATE = 'Finds your game and mods by itself, and keeps itself up to date.';
const BUILDS = {
  windows: { asset: ASSET, name: 'Windows', badge: 'Desktop', needs: 'Windows 10 and 11', state: DESKTOP_STATE },
  macos: {
    asset: 'AdmiralsDirective-macos.dmg',
    name: 'macOS',
    badge: 'Desktop',
    needs: 'macOS 11 or newer, Apple silicon and Intel',
    state: DESKTOP_STATE
  },
  linux: {
    asset: 'AdmiralsDirective-linux-x86_64.AppImage',
    name: 'Linux',
    badge: 'Desktop',
    needs: 'Linux x86-64 AppImage',
    state: DESKTOP_STATE
  },
  android: {
    asset: 'AdmiralsDirective-android-arm64.apk',
    name: 'Android',
    badge: 'Android',
    needs: '64-bit Android phones and tablets',
    state: 'Make sure you get the game files onto your device.'
  }
};
const visitorSystem = () => {
  const agent = navigator.userAgent;
  if (/Android/.test(agent)) return 'android';
  if (/Windows/.test(agent) || /iPhone|iPad/.test(agent)) return 'windows';
  if (/Macintosh|Mac OS X/.test(agent)) return 'macos';
  if (/Linux|X11/.test(agent)) return 'linux';
  return 'windows';
};
let latestRelease = null;
const fetchLatestRelease = () =>
  (latestRelease ||= fetch(FEED, { cache: 'no-store', headers: { Accept: 'application/vnd.github+json' } })
    .then(response => (response.ok ? response.json() : null))
    .catch(() => null));

/** The build for this visitor's system when the latest release has it, else Windows; with that release. */
async function offeredBuild() {
  const release = await fetchLatestRelease();
  const own = BUILDS[visitorSystem()];
  const build = release?.assets?.some(asset => asset.name === own.asset) ? own : BUILDS.windows;
  return { build, release };
}

/** Where the app download for this visitor's system is (the Windows installer when there is none). */
export async function ownDownload() {
  const { build } = await offeredBuild();
  return downloadOf(build.asset);
}

const SKIP = 'swr-update-skip';

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const mb = n => (n / 1048576).toFixed(1) + ' MB';
const skipped = () => {
  try {
    return localStorage.getItem(SKIP) || '';
  } catch {
    return '';
  }
};

// The strip below is hidden on the launcher page (index.html: the site's own download is not on offer), so in the app every
// update message is a dialog over the launcher instead. An update is the one thing a player must not miss: it opens by
// itself when the app starts and a newer release is out, and again for anything the player asks ("Check for updates").
const DIALOG_STYLE = `
.upd-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(1,3,7,.82)}
.upd-card{box-sizing:border-box;width:min(540px,100%);max-height:90vh;overflow:auto;padding:26px 28px 22px;background:var(--bg,#010307);color:var(--bone,#e6dfcc);border:1px solid var(--line-hi,rgba(230,223,204,.3));border-top:3px solid var(--imp,#30d5c8);box-shadow:0 20px 70px rgba(0,0,0,.7)}
.upd-badge{font:700 11px/1.3 var(--disp,sans-serif);letter-spacing:.3em;text-transform:uppercase;color:var(--imp,#30d5c8)}
.upd-what{margin-top:8px;font:600 20px/1.25 var(--disp,sans-serif);letter-spacing:.06em;text-transform:uppercase}
.upd-state{margin-top:10px;font-size:15px;line-height:1.5}
.upd-note{margin-top:6px;font-size:12px;color:var(--bone-3,#9a9484)}
.upd-notes{max-height:min(34vh,16em);overflow:auto;margin:12px 0 0;padding:10px 12px;white-space:pre-wrap;font:12px/1.5 var(--mono,monospace);color:var(--bone-2,#c9c2ae);background:var(--well,rgba(230,223,204,.035));border:1px solid var(--line,rgba(230,223,204,.14))}
.upd-acts{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:20px}
.upd-acts button.primary{border-color:var(--imp,#30d5c8);color:var(--imp,#30d5c8)}
`;
let dialogBox = null;
function dialog({ badge, what, state, note = '', notes = '', acts = [] }) {
  if (!dialogBox) {
    if (!document.getElementById('upd-style')) {
      const css = el('style');
      css.id = 'upd-style';
      css.textContent = DIALOG_STYLE;
      document.head.append(css);
    }
    const overlay = el('div', 'upd-overlay'),
      card = el('div', 'upd-card');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'upd-what');
    overlay.setAttribute('aria-live', 'polite');
    const what = el('div', 'upd-what');
    what.id = 'upd-what';
    card.append(el('div', 'upd-badge'), what, el('div', 'upd-state'), el('div', 'upd-note'), el('pre', 'upd-notes'), el('div', 'upd-acts'));
    overlay.append(card);
    // Escape is "not now", but only while there is a way out: nobody closes an install halfway
    overlay.addEventListener('keydown', e => {
      if (e.key === 'Escape' && overlay.querySelector('.upd-acts').children.length) hide();
    });
    document.body.append(overlay);
    dialogBox = overlay;
  }
  const q = c => dialogBox.querySelector('.' + c);
  q('upd-badge').textContent = badge;
  q('upd-what').textContent = what;
  q('upd-state').textContent = state;
  q('upd-note').textContent = note;
  q('upd-note').hidden = !note;
  q('upd-notes').textContent = notes;
  q('upd-notes').hidden = !notes;
  q('upd-acts').replaceChildren(...acts);
  const first = q('upd-acts').querySelector('button');
  if (first) first.focus();
}

function strip({ badge, what, state, note = '', notes = '', acts = [] }) {
  if (inApp()) return dialog({ badge, what, state, note, notes, acts });
  $('desktop').classList.remove('hidden');
  $('deskBadge').textContent = badge;
  $('deskWhat').textContent = what;
  $('deskState').textContent = state;
  $('deskNote').textContent = note;
  $('deskNotes').textContent = notes;
  $('deskNotes').classList.toggle('hidden', !notes);
  $('deskActs').replaceChildren(...acts);
}
const hide = () => {
  if (dialogBox) {
    dialogBox.remove();
    dialogBox = null;
  } else $('desktop').classList.add('hidden');
};

export function desktopStrip() {
  return inApp() ? inTheApp() : onTheSite();
}

async function onTheSite() {
  const get = el('a', 'launch');
  get.setAttribute('download', '');
  const say = (build, note) => {
    get.textContent = `Download for ${build.name}`;
    get.href = downloadOf(build.asset);
    strip({ badge: build.badge, what: `Empire at War Browser Edition for ${build.name}`, state: build.state, note, acts: [get] });
  };
  say(BUILDS.windows, BUILDS.windows.needs);
  const { build, release } = await offeredBuild();
  if (!release) return;
  const file = release.assets?.find(asset => asset.name === build.asset);
  say(build, `Version ${release.tag_name.replace(/^v/, '')}${file?.size ? ' · ' + mb(file.size) : ''} · ${build.needs}`);
}

async function inTheApp() {
  const info = await fetch('api/app')
    .then(r => r.json())
    .catch(() => null);
  const line = $('appVersion');
  if (info) {
    line.classList.remove('hidden');
    const check = el('button', 'ask', 'Check for updates');
    check.onclick = () => look(true);
    const channel = await fetch('api/channel')
      .then(r => (r.ok ? r.json() : null))
      .catch(() => null);
    const nightly = channel?.channel === 'nightly';
    line.replaceChildren(`Desktop app ${info.version} · ${nightly ? 'nightly' : 'stable'} build ${BUILD} `, check);
    if (channel) channelSwitch(nightly, channel.site);
  }
  await look(false);
}

function channelSwitch(nightly, site) {
  const box = $('channel');
  if (!box) return;
  const option = (name, on, title, onclick) => {
    const b = button(name, on ? () => {} : onclick, on ? 'on' : '', title);
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(on));
    return b;
  };
  $('channelOptions').replaceChildren(
    option('Stable', !nightly, 'The files this version of the app shipped with', () => switchChannel('stable')),
    option('Nightly', nightly, 'The newest test build from ' + site.replace(/^https?:\/\//, ''), () => offerNightly(site))
  );
  box.classList.remove('hidden');
}

function offerNightly(site) {
  strip({
    badge: 'Nightly',
    what: 'Run the nightly build',
    state: `The app loads the newest test build from ${site.replace(/^https?:\/\//, '')} instead of the files it shipped with. It has the latest changes and can be broken; multiplayer finds nightly players only.`,
    note: 'Files are downloaded as they are used and kept for offline play. Switch back here at any time.',
    acts: [button('Use nightly', () => switchChannel('nightly')), button('Cancel', hide)]
  });
}

async function switchChannel(channel) {
  strip({
    badge: channel === 'nightly' ? 'Nightly' : 'Stable',
    what: 'Switching',
    state: channel === 'nightly' ? 'Checking the nightly build…' : 'Going back to the shipped files…'
  });
  const r = await fetch('api/channel?set=' + channel, { method: 'POST', headers: { 'x-swr': '1' } }).catch(e => ({ ok: false, text: async () => e.message }));
  if (!r.ok) {
    strip({ badge: 'Nightly', what: 'Could not switch', state: await r.text(), acts: [button('OK', hide)] });
    return;
  }
  location.reload();
}

async function look(asked) {
  if (asked) strip({ badge: 'Update', what: 'Checking for updates', state: 'Asking GitHub…' });
  const u = await fetch('api/update/check')
    .then(r => r.json())
    .catch(e => ({ error: e.message }));
  if (!u || !u.available) {
    if (asked)
      strip({
        badge: 'Update',
        what: u && u.error ? 'Could not check for updates' : 'Up to date',
        state: u && u.error ? u.error : `Version ${u.current} is the newest.`,
        acts: [button('OK', hide)]
      });
    return;
  }
  if (!asked && u.version === skipped()) return;
  strip({
    badge: 'Update',
    what: 'An update is ready',
    state: `Version ${u.version} is out and you have ${u.current}. Update now? The app closes, installs it and starts again by itself.`,
    note: u.date ? 'Released ' + new Date(u.date.replace(/ \+00:00:00$/, 'Z')).toLocaleDateString() : '',
    notes: u.notes || '',
    acts: [
      button('Update now', install, 'primary'),
      button('Later', hide, '', 'Asked again the next time the app starts'),
      button(
        'Skip this version',
        () => {
          try {
            localStorage.setItem(SKIP, u.version);
          } catch {}
          hide();
        },
        '',
        `Version ${u.version} is not offered again; a newer one will be`
      )
    ]
  });
}

function button(text, onclick, cls = '', title = '') {
  const b = el('button', cls, text);
  b.onclick = onclick;
  if (title) b.title = title;
  return b;
}

async function install() {
  const r = await fetch('api/update/install', { method: 'POST', headers: { 'X-SWR': '1' } });
  if (!r.ok) {
    strip({ badge: 'Update', what: 'The update could not start', state: await r.text(), acts: [button('OK', hide)] });
    return;
  }
  for (;;) {
    const p = await fetch('api/update/progress')
      .then(r => r.json())
      .catch(() => null);
    if (!p) return;
    if (p.state.startsWith('failed')) {
      strip({
        badge: 'Update',
        what: 'The update failed',
        state: p.state.slice(8) || p.state,
        note: 'Nothing was changed: this version goes on as it was.',
        acts: [button('OK', hide)]
      });
      return;
    }
    const pct = p.total ? ` ${Math.floor((p.got / p.total) * 100)}%` : p.got ? ' ' + mb(p.got) : '';
    strip({
      badge: 'Update',
      what: p.state === 'installing' ? 'Installing' : 'Downloading the update',
      state: p.state === 'installing' ? 'The app closes, installs the new version and starts again by itself.' : `Downloading${pct}…`
    });
    await new Promise(res => setTimeout(res, 300));
  }
}
