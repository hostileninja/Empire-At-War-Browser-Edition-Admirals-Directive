// Ship builder: experience and rank for individual ships (not fighter squadrons, stations or troop transports).
// A galaxy ship carries `xp`; it stays through refits and is lost with the ship. In battle a ship earns points for
// destroying enemy ships and stations, and for coming out alive. Each rank makes it fire and recharge its shields faster.
//
//   battle start  takeRank          the entity gets its rank (and says so beside its name)
//   in battle     recordHit         who is damaging whom; fighters count for their carrier    (sim.js hook)
//                 awardKill         its points are shared by the damage each ship did          (sim.js hook)
//                 rankBonus         fire rate and shield recharge                            (sim.js hooks)
//   saved battle  veterancySave / veterancyRestore, also how the battle thread starts        (savegame.js hooks)
//   battle end    experienceFor     what each survivor earned (shipcondition.js)
// This file imports nothing, so the battle thread and tests can use it.

export const RANKS = ['Regular', 'Veteran', 'Elite', 'Legendary'];
export const THRESHOLDS = [0, 100, 300, 700];
export const SURVIVE_XP = 50;
export const KILL_XP_PER_POP = 30,
  STATION_XP = 150;
export const RANK_BONUS = 0.05; // per rank

export const rankOf = xp => THRESHOLDS.findLastIndex(at => (xp || 0) >= at);
export const rankName = xp => RANKS[rankOf(xp)];
export const stars = xp => '★'.repeat(rankOf(xp));
export const progress = xp => {
  const next = THRESHOLDS[rankOf(xp) + 1];
  return next === undefined ? `${xp || 0} XP` : `${xp || 0} of ${next} XP`;
};

export const earnsXp = u => !!u?.type && !u.carries && !u.type.list('Squadron_Units').length;

export const rankBonus = e => 1 + RANK_BONUS * (e.vetRank || 0);

export function takeRank(e, record) {
  if (!e || e.isSquad || e.fighters || e.isStation) return;
  e.vetRank = rankOf(record?.xp);
  e.xpEarned ||= 0;
  if (!e.vetRank) return;
  e.applyBonuses?.();
  if (e.unitName) e.unitName = `${e.unitName} (${RANKS[e.vetRank]})`;
}

export function killValue(victim) {
  if (!victim || victim.isSquad || victim.squad || victim.isFighter) return 0;
  if (victim.isStation) return STATION_XP;
  return KILL_XP_PER_POP * Math.max(0, victim.type?.num('Population_Value', 0) || 0);
}

// Notes the damage a ship (or a fighter it launched) does to an enemy worth points.
export function recordHit(target, amount, from) {
  const ship = from.vetRank !== undefined ? from : (from.squad?.carrier ?? from.carrier);
  if (ship?.vetRank === undefined || target.dead || !(amount > 0)) return;
  if (target.player?.team === ship.player?.team || !killValue(target)) return;
  const hits = (target.xpFrom ||= new Map());
  hits.set(ship, (hits.get(ship) || 0) + amount);
}

// A destroyed enemy's points, shared by the damage each ship did to it.
export function awardKill(victim) {
  const hits = victim.xpFrom;
  if (!hits) return;
  victim.xpFrom = null;
  const total = [...hits.values()].reduce((a, v) => a + v, 0),
    value = killValue(victim);
  for (const [ship, amount] of hits) ship.xpEarned = (ship.xpEarned || 0) + Math.round((value * amount) / total);
}

export const experienceFor = e => SURVIVE_XP + (e.xpEarned || 0);

export function veterancySave(w, ref) {
  const list = w.units.filter(u => !u.dead && u.vetRank !== undefined).map(u => [ref(u), u.vetRank, u.xpEarned || 0]);
  return list.length ? list : undefined;
}

export function veterancyRestore(w, saved, get) {
  for (const [r, rank, earned] of saved || []) {
    const u = get(r);
    if (!u) continue;
    u.vetRank = rank;
    u.xpEarned = earned;
    if (rank) u.applyBonuses?.();
  }
}
