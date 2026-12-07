// Ship builder: ships earn experience for kills and survival, rank up, keep it through saves, and fight better.
import assert from 'node:assert/strict';
const xp = await import('../public/js/game/shipxp.js');
const { battleExperience, applyBattleConditions, spreadAutoDamage, conditionField } = await import('../public/js/game/shipcondition.js');

assert.deepEqual([0, 99, 100, 300, 700, 9999].map(xp.rankOf), [0, 0, 1, 2, 3, 3]);
assert.equal(xp.stars(300), '★★');
assert.equal(xp.progress(150), '150 of 300 XP');
assert.equal(xp.progress(800), '800 XP');
assert.deepEqual(conditionField({ xp: 120 }), { xp: 120 });
assert.deepEqual(conditionField({}), {});

const type = pop => ({ num: () => pop, list: () => [] });
const team = {},
  other = {};
const entity = more => ({ type: type(4), player: { team }, applyBonuses() {}, ...more });
const ship = entity({ unitName: 'Devastator' });
xp.takeRank(ship, { xp: 350 });
assert.equal(ship.vetRank, 2);
assert.equal(ship.unitName, 'Devastator (Elite)');
assert.equal(xp.rankBonus(ship), 1.1);
assert.equal(xp.rankBonus({}), 1);

// a kill's points are shared by damage; a fighter's damage counts for its carrier; fighters and friends are worth nothing
const second = entity({});
xp.takeRank(second, {});
const foe = entity({ player: { team: other } });
xp.recordHit(foe, 30, ship);
xp.recordHit(foe, 10, { squad: { carrier: second } });
xp.recordHit(foe, 99, { squad: {} });
xp.awardKill(foe);
xp.awardKill(foe);
assert.deepEqual([ship.xpEarned, second.xpEarned], [90, 30]);
ship.xpEarned = 120;
for (const worthless of [entity({ player: { team: other }, isFighter: true }), entity({})]) {
  xp.recordHit(worthless, 5, ship);
  xp.awardKill(worthless);
}
assert.equal(ship.xpEarned, 120);

// saved with the battle (also how the battle thread starts)
const saved = xp.veterancySave({ units: [ship, entity({})] }, () => 'r1');
assert.deepEqual(saved, [['r1', 2, 120]]);
const copy = entity({});
xp.veterancyRestore({}, saved, () => copy);
assert.deepEqual([copy.vetRank, copy.xpEarned], [2, 120]);

// survivors get their points on the map; the lost do not
const book = { entity: new Map([['0:0', ship], ['0:1', entity({ dead: true })]]) };
const experience = battleExperience(book);
assert.deepEqual(experience, { '0:0': 170 });
const record = { type: type(4), unitName: 'Devastator', xp: 200 },
  said = [];
const g = { fleets: [{ owner: 'Empire', units: [record] }] };
applyBattleConditions(g, { experience }, { me: 'Empire', galacticLog: { message: m => said.push(m) } });
assert.equal(record.xp, 370);
assert.deepEqual(said, ['Devastator is now Elite ★★']);

// auto-resolve: survival points only, and only for ships
const auto = { type: type(4) },
  squad = { type: { num: () => 1, list: () => ['X'] } };
spreadAutoDamage({ sides: [{ alive: [{ record: auto }, { record: squad }] }] });
assert.equal(auto.xp, 50);
assert.equal(squad.xp, undefined);

const sim = (await import('node:fs')).readFileSync(new URL('../public/js/game/sim.js', import.meta.url), 'utf8');
for (const hook of [/recordHit\(target, amount, opts\.from\)/, /awardKill\(u\)/, /f\(MOD\.FIRE_RATE\) \* rankBonus\(this\)/, /rankBonus\(u\) \* u\.shieldGenerators/])
  assert.match(sim, hook, 'a hook in sim.js');
console.log('ship experience ok: kills, survival, ranks, bonus, saves, auto-resolve');
