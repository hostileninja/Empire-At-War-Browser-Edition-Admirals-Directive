// Merge the latest upstream (Glenn332's repository) into the ship builder branch, then check the ship builder still
// works. See docs/shipbuilder/UPSTREAM.md.
//   node tools/shipbuilder-sync.mjs            fetch, merge upstream/main, run the tests, refresh the hooks patch
//   node tools/shipbuilder-sync.mjs --check    only show what upstream has that we don't (changes nothing)
//   node tools/shipbuilder-sync.mjs --patch    only refresh docs/shipbuilder/upstream-hooks.patch
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BRANCH = 'shipbuilder',
  UPSTREAM = 'upstream/main';
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const tryGit = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
const say = s => console.log(s);
const flag = f => process.argv.includes(f);

// The upstream files the ship builder hooks into (see UPSTREAM.md).
const HOOKED = [
  'public/js/gamedata.js',
  'public/js/icons.js',
  'public/js/game/hud.js',
  'public/js/game/galacticencyclopedia.js',
  'public/js/game/sim.js',
  'public/js/game/galacticproduction.js',
  'public/js/game/galaxy.js',
  'public/js/game/galactic.js',
  'public/js/game/galactichud.js',
  'public/js/game/spacemirror.js',
  'public/js/game/spacebattleworker.js',
  'public/js/game/combatmods.js',
  'public/js/game/abilities.js',
  'public/js/game/ui.js',
  'public/js/game/spacebattlehooks.js',
  'public/js/game/campaignbattle.js',
  'public/js/game/galacticautoresolve.js',
  'public/js/game/galacticbattles.js',
  'public/js/game/aiplans.js',
  'public/js/game/land.js',
  'public/js/game/galacticai.js',
  'public/js/game/planetoverview.js',
  'public/js/game/spacecampaignworker.js',
  'public/js/game/galacticmpbattle.js',
  'public/js/game/commands.js',
  'public/js/game/savegame.js',
  'public/js/game/spacecampaign.js',
  'public/js/main.js',
  'public/js/game/pathcore.js',
  'public/js/game/pathfind.js',
  'public/js/game/pathworker.js',
  'public/js/game/render.js'
];
const TESTS = ['test-shipdesign.mjs', 'test-shipdesign-battle.mjs', 'test-shipdesign-galaxy.mjs', 'test-shipdesign-hull-gate.mjs', 'test-shipdesign-squadrons.mjs', 'test-shipdesign-limits.mjs', 'test-shipdeploy.mjs', 'test-galacticterritory.mjs', 'test-shipcode.mjs', 'test-shipresearch.mjs', 'test-shiproster.mjs', 'test-unitstatus.mjs', 'test-shipchoice.mjs', 'test-shipxp.mjs', 'test-shipstats.mjs', 'test-shipcondition.mjs', 'test-aidesign.mjs', 'test-landdesign.mjs', 'test-landdesign-battle.mjs', 'test-boarding.mjs', 'test-inbound.mjs', 'test-wrecks.mjs', 'test-module-graph.mjs'];

function writePatch() {
  const diff = git('diff', `${UPSTREAM}...HEAD`, '--', ...HOOKED);
  const file = path.join(root, 'docs/shipbuilder/upstream-hooks.patch');
  writeFileSync(file, diff + '\n');
  say(`hooks patch refreshed: docs/shipbuilder/upstream-hooks.patch (${diff.split('\n').length} lines)`);
}

if (git('rev-parse', '--abbrev-ref', 'HEAD') !== BRANCH) {
  say(`You are not on the '${BRANCH}' branch. Run: git checkout ${BRANCH}`);
  process.exit(1);
}
if (flag('--patch')) {
  writePatch();
  process.exit(0);
}
const dirty = git('status', '--porcelain', '--untracked-files=no');
if (dirty && !flag('--check')) {
  say('There are uncommitted changes. Commit or stash them first:\n' + dirty);
  process.exit(1);
}

say('Fetching upstream…');
git('fetch', 'upstream');
const incoming = git('log', '--oneline', `HEAD..${UPSTREAM}`);
if (!incoming) {
  say('Already up to date with upstream.');
  process.exit(0);
}
const n = incoming.split('\n').length;
say(`${n} new upstream commit${n === 1 ? '' : 's'}:\n` + incoming.split('\n').slice(0, 30).join('\n') + (n > 30 ? '\n…' : ''));
const touched = git('diff', '--name-only', `HEAD...${UPSTREAM}`, '--', ...HOOKED);
say(touched ? `\nThey touch hooked files (check these after the merge):\n${touched}` : '\nNone of them touch a hooked file.');
if (flag('--check')) process.exit(0);

say('\nMerging…');
const merge = tryGit('merge', '--no-edit', UPSTREAM);
if (merge.status !== 0) {
  const conflicts = git('diff', '--name-only', '--diff-filter=U');
  say('\nThe merge stopped on conflicts in:\n' + conflicts);
  say('\nResolve them (docs/shipbuilder/UPSTREAM.md, "Resolving a conflict"), then:');
  say('  git add <files> && git commit');
  say('  node tools/shipbuilder-sync.mjs --patch');
  say('  ' + TESTS.map(t => `node tools/${t}`).join(' && '));
  say('Or back out with: git merge --abort');
  process.exit(2);
}
say('Merged cleanly. Running the ship builder tests…');
let failed = 0;
for (const t of TESTS) {
  const r = spawnSync(process.execPath, [path.join('tools', t)], { cwd: root, encoding: 'utf8' });
  const last = (r.stdout + r.stderr).trim().split('\n').at(-1);
  say(`  ${r.status === 0 ? 'ok  ' : 'FAIL'} ${t}  ${r.status === 0 ? last.slice(0, 90) : ''}`);
  if (r.status !== 0) {
    failed++;
    say((r.stdout + r.stderr).trim().split('\n').slice(-8).join('\n'));
  }
}
writePatch();
if (failed) {
  say(`\n${failed} test(s) failed after the update. The merge is committed; fix forward, or undo it with: git reset --hard ORIG_HEAD`);
  process.exit(3);
}
say('\nAll good. Commit the refreshed hooks patch when convenient: git commit -am "Refresh upstream hooks patch"');
