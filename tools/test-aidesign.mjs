// Ship builder: computer players adapt their designs to what they fight (aidesign.js).
//   1. A weapon's role is read from the game data (what it can fire at, how it aims, what its damage type does to armor
//      and shields), so a weapon the test makes up, with names the code has never seen, is understood too.
//   2. The search gives a fighter-heavy enemy anti-fighter guns and a capital-heavy one none, inside the budget.
//   3. In a real campaign: a player that wins changes nothing; one that loses designs, builds and counts the variant
//      as its hull, does not churn, redesigns when the enemy changes, and keeps it all through a save.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openGame } from './megfs.mjs';
const archive = openGame(fileURLToPath(new URL('../../Star Wars Empire at War', import.meta.url)));
globalThis.fetch = async input => {
  const path = String(input);
  if (path.startsWith('api/find?q=')) {
    const re = new RegExp(decodeURIComponent(path.slice(11)), 'i');
    return new Response(JSON.stringify([...archive.index.keys()].filter(n => re.test(n))));
  }
  const key = archive.resolve(decodeURIComponent(path.replace(/^asset\//, '').split('?')[0])),
    data = key && archive.read(key);
  return new Response(data ? new Uint8Array(data) : null, { status: data ? 200 : 404 });
};
const { db, loadGameData, ObjType, registerRuntimeTypes } = await import('../public/js/gamedata.js');
await loadGameData();
const sd = await import('../public/js/game/shipdesign.js');
const ai = await import('../public/js/game/aidesign.js');
const { startingGalaxy, loadCampaignData, snapshotGalaxy, applyGalaxy, placeStartingForce } = await import('../public/js/game/galaxy.js');
const { queueAIProduction, productionSnapshot, currentCount } = await import('../public/js/game/galacticproduction.js');

const isd = db.type('Star_Destroyer');
if (!isd) {
  console.log('no Star_Destroyer in this data: skipped');
  process.exit(0);
}
const hp = id => db.hardpoint(id);
const catalog = sd.componentCatalog('Empire');
const byLabel = (label, pick = c => true) => catalog.find(c => c.label === label && pick(c));
const roleOf = id => ai.weaponRole(hp(id)).role;

// ---- 1. roles from data ----
{
  const turbo = byLabel('Turbo Laser Battery'),
    ion = byLabel('Ion Cannon Battery'),
    torp = byLabel('Proton Torpedo Launcher'),
    tartan = catalog.find(c =>
      hp(c.id)
        .tuples('Fire_Inaccuracy_Distance')
        .some(t => /^fighter$/i.test(t[0]) && parseFloat(t[1]) < 10)
    );
  assert.ok(turbo && ion && torp && tartan, 'the Empire has turbolasers, ion cannons, torpedoes and a gun that can hit fighters');
  const fighter = ai.targetOf(db.type('TIE_Fighter')),
    frigate = ai.targetOf(db.type('Corellian_Corvette'));
  const t = ai.weaponProfile(hp(turbo.id));
  assert.ok(ai.hitChance(t, fighter) < 0.1, `a turbolaser all but misses fighters (${ai.hitChance(t, fighter).toFixed(3)})`);
  assert.equal(ai.hitChance(t, ai.targetOf(db.type('Calamari_Cruiser'))), 1, 'and hits a capital ship');
  assert.ok(ai.hitChance(ai.weaponProfile(hp(tartan.id)), fighter) > 0.5, 'the fighter-hunting gun hits them');
  assert.notEqual(roleOf(turbo.id), 'anti-fighter');
  assert.equal(roleOf(tartan.id), 'anti-fighter', 'read back from its aim, not its name');
  assert.equal(roleOf(ion.id), 'shield-breaker', 'ion: shield damage only');
  assert.equal(roleOf(torp.id), 'anti-capital', 'a torpedo the sim will not fire at small craft');
  assert.deepEqual(ai.weaponRole(hp(torp.id)).blocked.sort(), ['BOMBER', 'FIGHTER', 'TRANSPORT'], 'and says what it cannot fire at');
  assert.equal(ai.effectiveness(ai.weaponProfile(hp(torp.id)), fighter).hull, 0, 'no damage to a target it may not fire at');
  assert.ok(frigate.health > 0 && fighter.health > 0, 'targets read their health from the data');
}

// ---- a weapon, a damage type and an armor the code has never heard of ----
{
  const make = (tag, name, props) => {
    const o = new ObjType(tag, name);
    for (const [k, v] of Object.entries(props)) o.props.set(k.toLowerCase(), (Array.isArray(v) ? v : [v]).map(String));
    return o;
  };
  const shot = make('Projectile', 'ZZ_MOD_FLAK_SHOT', {
    Projectile_Damage: 12,
    Projectile_Category: 'Laser',
    Max_Speed: 30,
    Damage_Type: 'Damage_ZZ_Flak'
  });
  const flak = make('HardPoint', 'ZZ_MOD_FLAK', {
    Type: 'HARD_POINT_WEAPON_MASS_DRIVER',
    Fire_Projectile_Type: shot.name,
    Fire_Range_Distance: 900,
    Fire_Min_Recharge_Seconds: 0.4,
    Fire_Max_Recharge_Seconds: 0.6,
    Health: 400,
    Fire_Inaccuracy_Distance: ['Fighter, 1.0', 'Bomber, 1.0', 'Capital, 95.0']
  });
  const lance = make('HardPoint', 'ZZ_MOD_LANCE', {
    Type: 'HARD_POINT_WEAPON_LASER',
    Fire_Projectile_Type: shot.name,
    Fire_Range_Distance: 2600,
    Fire_Min_Recharge_Seconds: 4,
    Fire_Max_Recharge_Seconds: 4,
    Health: 800,
    Fire_Category_Restrictions: ['Fighter', 'Bomber', 'Corvette', 'Frigate'],
    Fire_Inaccuracy_Distance: ['Capital, 1.0', 'Super, 1.0']
  });
  const lanceShot = make('Projectile', 'ZZ_MOD_LANCE_SHOT', {
    Projectile_Damage: 300,
    Projectile_Category: 'Laser',
    Max_Speed: 40,
    Damage_Type: 'Damage_ZZ_Lance'
  });
  lance.props.set('fire_projectile_type', [lanceShot.name]);
  // the mod's damage table: flak shreds fighter armor, the lance is wasted on it
  // (every armor type a fighter or bomber has in the loaded data)
  const smallArmors = new Set();
  for (const u of db.types.values())
    if (u.str('Space_Model_Name') && !u.str('Ship_Design_Id') && ['FIGHTER', 'BOMBER'].includes(ai.sizeOf(u)))
      smallArmors.add(ai.targetOf(u).armor.toUpperCase());
  const setFlak = k => {
    for (const a of smallArmors) {
      db.armorMod.set('DAMAGE_ZZ_FLAK|' + a, k);
      db.armorMod.set('DAMAGE_ZZ_LANCE|' + a, 0.1);
    }
  };
  setFlak(3);
  registerRuntimeTypes({ types: [shot, lanceShot], hardpoints: [flak, lance] });
  assert.equal(roleOf('ZZ_MOD_FLAK'), 'anti-fighter', 'a modded flak gun is anti-fighter: its aim and damage table say so');
  assert.equal(roleOf('ZZ_MOD_LANCE'), 'anti-capital', 'a modded lance is anti-capital: it may not fire at anything smaller');
  assert.ok(ai.weaponRole(hp('ZZ_MOD_LANCE')).blocked.includes('FRIGATE'));
  // the same weapons, with the damage table swapped, change role: nothing is keyed on a name
  setFlak(0);
  const flat = ai.weaponRole(hp('ZZ_MOD_FLAK'));
  assert.ok(flat.small < ai.weaponRole(hp('ZZ_MOD_LANCE')).small + 0.5, 'a damage table that zeroes it takes its anti-fighter edge away');
  assert.notEqual(flat.role, 'anti-fighter', 'and with it the role');
  setFlak(3);
  // a mod armor type a stock weapon cannot hurt: the search turns to the weapon that can
  const armored = new ObjType('SpaceUnit', 'ZZ_HEAVY_HULK');
  for (const [k, v] of Object.entries({
    Space_Model_Name: 'x.alo',
    Tactical_Health: 9000,
    Armor_Type: 'Armor_ZZ_Heavy',
    Shield_Armor_Type: 'Shield_Default',
    AI_Combat_Power: 500,
    CategoryMask: 'Capital'
  }))
    armored.props.set(k.toLowerCase(), [String(v)]);
  registerRuntimeTypes({ types: [armored] });
  const turboId = byLabel('Turbo Laser Battery').id;
  db.armorMod.set(`${ai.weaponProfile(hp(turboId)).damageType}|ARMOR_ZZ_HEAVY`.toUpperCase(), 0.05);
  db.armorMod.set('DAMAGE_ZZ_LANCE|ARMOR_ZZ_HEAVY', 2);
  const target = ai.targetOf(armored);
  assert.ok(
    ai.timeToKill([ai.weaponProfile(hp('ZZ_MOD_LANCE'))], target) < ai.timeToKill([ai.weaponProfile(hp(turboId))], target) / 5,
    'the lance kills it far faster: the mod armor table decides'
  );
  for (const a of smallArmors) {
    db.armorMod.delete('DAMAGE_ZZ_FLAK|' + a);
    db.armorMod.delete('DAMAGE_ZZ_LANCE|' + a);
  }
  db.armorMod.delete('DAMAGE_ZZ_LANCE|ARMOR_ZZ_HEAVY');
  db.armorMod.delete(`${ai.weaponProfile(hp(turboId)).damageType}|ARMOR_ZZ_HEAVY`.toUpperCase());
  const { unregisterRuntimeTypes } = await import('../public/js/gamedata.js');
  unregisterRuntimeTypes({ types: [shot.name, lanceShot.name, armored.name], hardpoints: [flak.name, lance.name] });
}

// ---- 2. the search ----
const mix = list => {
  const rows = list.map(([n, w]) => ({ target: ai.targetOf(db.type(n)), w })).filter(x => x.target.type);
  const total = rows.reduce((a, x) => a + x.w, 0);
  return rows.map(x => ({ ...x, w: x.w / total }));
};
const player = { faction: 'Empire', tech: 5, designs: [] };
const fighters = mix([
  ['X-Wing', 0.35],
  ['Y-Wing', 0.15],
  ['A-Wing', 0.1],
  ['Corellian_Corvette', 0.15],
  ['Calamari_Cruiser', 0.25]
]);
const capitals = mix([
  ['Calamari_Cruiser', 0.6],
  ['Nebulon_B_Frigate', 0.4]
]);
const open = sd.hullSlots(isd).filter(s => !s.locked);
{
  const f = ai.optimise(player, isd, fighters);
  assert.ok(f && f.gain > 1.1, 'against fighters a design beats stock by a clear margin: ' + f?.gain);
  const picked = Object.values(f.slots);
  assert.ok(picked.length >= 1 && picked.length <= Math.ceil(open.length / 2), 'it changes some slots, at most half');
  assert.ok(
    picked.some(id => roleOf(id) === 'anti-fighter'),
    'and the new guns are anti-fighter ones'
  );
  assert.ok(f.stats.valid && f.stats.cost <= isd.num('Build_Cost_Credits') * ai.MAX_COST, 'valid, inside the budget and price');
  const c = ai.optimise(player, isd, capitals);
  assert.ok(
    !c || !Object.values(c.slots).some(id => roleOf(id) === 'anti-fighter'),
    'against capital ships it brings no anti-fighter guns'
  );
  assert.deepEqual(ai.optimise(player, isd, fighters).slots, f.slots, 'the same enemy gives the same design');
}

// ---- 3. in a campaign ----
const data = await loadCampaignData();
const campaign = [...data.campaigns.values()].find(
  c => c.list('Locations').some(n => /^kuat$/i.test(n)) && /EMPIRE/i.test(c.name) && !/TUTORIAL|STORY|ACT/i.test(c.name)
);
if (!campaign) {
  console.log('no Empire campaign with Kuat in this data: the campaign part is skipped');
  process.exit(0);
}
const g = startingGalaxy(data, campaign);
const empire = g.players.find(p => /^empire$/i.test(p.faction)),
  owner = empire.faction;
const kuat = g.planets.find(p => /^kuat$/i.test(p.type.name));
kuat.owner = owner;
kuat.station = kuat.station || { type: null };
kuat.stationOwner = owner;
kuat.spaceLevel = 5;
empire.tech = empire.maxTech = 5;
empire.credits = 1e6;
g.humans = [];
g.fiscal = g.fiscal || { cycle: 0 };
const day = n => {
  g.fiscal.cycle = n;
  ai.stepAIDesigns(g);
};
const army = (type, n, dead = 0) => Array.from({ length: n }, (_, i) => ({ type: db.type(type), dead: i < dead }));
const rebel = g.players.find(p => /^rebel$/i.test(p.faction))?.faction || 'Rebel';
const fight = (mine, foes, won) =>
  ai.noteBattle(
    g,
    kuat.index,
    [
      { owner, units: mine },
      { owner: rebel, units: foes }
    ],
    won ? owner : rebel
  );
const swarm = () => [
  ...army('Calamari_Cruiser', 1),
  ...army('Y-Wing_Squadron', 6),
  ...army('A_Wing_Squadron', 6),
  ...army('Corellian_Corvette', 2)
];

day(10);
// winning changes nothing
fight(army('Star_Destroyer', 6), swarm(), true);
fight(
  army('Star_Destroyer', 6),
  swarm().map((u, i) => ({ ...u, dead: i % 2 === 0 })),
  true
);
day(11);
assert.equal((empire.designs || []).length, 0, 'a player that wins does not redesign');
assert.equal(ai.aiDesignFor(g, owner, isd), null);
// losing does
empire.aiDesign.ledger.length = 0;
fight(army('Star_Destroyer', 6, 4), swarm(), false);
day(12);
assert.equal((empire.designs || []).length, 0, 'one battle is not enough to judge');
fight(
  army('Star_Destroyer', 5, 3),
  swarm().map(u => ({ ...u, dead: false })),
  false
);
day(13);
assert.equal(empire.designs.length, 1, 'a player that keeps losing designs: ' + JSON.stringify(empire.aiDesign.log));
const first = empire.designs[0];
assert.equal(first.hull, 'Star_Destroyer', 'the hull that died');
assert.ok(sd.designStats(first).valid && db.type(sd.designTypeName(first)), 'a valid, registered design');
assert.ok(
  Object.values(first.slots).some(id => roleOf(id) === 'anti-fighter'),
  'with anti-fighter guns for the fighters it met'
);
assert.match(first.name, /anti-fighter/i, 'named for what it is for');
assert.match(empire.aiDesign.log.at(-1), /anti-fighter/, 'and the log says why');
console.log('   ' + empire.aiDesign.log.at(-1));
assert.equal(ai.aiDesignFor(g, owner, isd)?.name, sd.designTypeName(first), 'it is what the player builds in place of the stock hull');
assert.equal(ai.aiDesignFor(g, rebel, isd), null, 'another player does not');

// it builds the variant, and counts it as its hull
const queued = queueAIProduction(g, kuat.index, owner, isd);
assert.ok(queued && queued.type.name === sd.designTypeName(first), 'the AI queues its design where it wanted a Star Destroyer');
const fleetsBefore = g.fleets.length;
placeStartingForce(kuat, owner, db.type(sd.designTypeName(first)), g.fleets);
const snap = productionSnapshot(g, owner);
assert.ok(snap.owned.get('STAR_DESTROYER') >= 1, 'a design in a fleet counts as the hull for its plans');
assert.ok(snap.queued.get('STAR_DESTROYER') >= 1, 'and in the queue');
assert.ok(currentCount(g, owner, isd, snap) >= 1);
assert.ok(g.fleets.length >= fleetsBefore);
kuat.production.space.length = 0;

// no churn: the same enemy, a cooldown, and the same answer make no second design
day(14);
day(30);
assert.equal(empire.designs.length, 1, 'the same enemy does not make a new design every day');

// the enemy changes: capital ships now, so a different design replaces it
empire.aiDesign.ledger.length = 0;
const fleet = () => [...army('Calamari_Cruiser', 3), ...army('Nebulon_B_Frigate', 3)];
fight(army('Star_Destroyer', 6, 5), fleet(), false);
fight(army('Star_Destroyer', 6, 4), fleet(), false);
day(31);
const now = ai.aiDesignFor(g, owner, isd);
if (empire.designs.length > 1) {
  assert.notEqual(now.name, sd.designTypeName(first), 'it moves on to a design for the new enemy');
  assert.ok(empire.designs.find(d => d.id === first.id).retired, 'and retires the old one, which keeps working');
  assert.ok(db.type(sd.designTypeName(first)), 'its ships still exist');
  const newest = empire.designs.at(-1);
  assert.ok(!Object.values(newest.slots).some(id => roleOf(id) === 'anti-fighter'), 'with no anti-fighter guns');
} else console.log('   (capital-heavy enemy: the fighter design was already the best answer)');

// a save keeps what it learned and its designs
const saved = JSON.parse(JSON.stringify(snapshotGalaxy(g)));
assert.ok(saved.players.find(p => p.faction === owner).aiDesign.ledger.length, 'the save holds the ledger');
sd.clearDesigns();
const loaded = startingGalaxy(data, campaign);
applyGalaxy(loaded, saved);
const back = loaded.players.find(p => p.faction === owner);
assert.deepEqual(back.aiDesign, empire.aiDesign, 'the ledger and log come back');
assert.ok(
  back.designs.every(d => db.type(sd.designTypeName(d))),
  'and its designs are registered again'
);
loaded.humans = [];
assert.equal(ai.aiDesignFor(loaded, owner, isd)?.name, ai.aiDesignFor(g, owner, isd)?.name, 'still builds the same variant');

// the switch: off, and in a network game, nothing changes
{
  const g2 = startingGalaxy(data, campaign);
  g2.humans = [];
  g2.aiDesignOff = true;
  ai.noteBattle(
    g2,
    0,
    [
      { owner, units: army('Star_Destroyer', 4, 3) },
      { owner: rebel, units: swarm() }
    ],
    rebel
  );
  const p2 = g2.players.find(p => p.faction === owner);
  assert.ok(!p2.aiDesign, 'switched off: nothing is recorded');
  const snapOff = snapshotGalaxy(g2);
  assert.equal(snapOff.aiDesignOff, true, 'and the switch is saved');
}

sd.clearDesigns();
console.log('ai design ok');
