export const combatRules = Object.freeze({
  playerHp: 5, guardHp: 3, reach: 3.1, cooldownMs: 420,
  playerPoints: 2, guardPoints: 1, winScore: 10, roundMs: 180_000,
  intermissionMs: 8_000, respawnMs: 2_000, shieldMs: 1_800, guardRespawnMs: 6_000,
});

export function attackDirection(yaw, pitch) {
  return [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
}

export function meleeTarget(origin, direction, targets, obstruction) {
  let nearest = null;
  let limit = Math.min(combatRules.reach, obstruction ?? Infinity);
  for (const actor of targets) {
    if (actor.hp <= 0 || actor.available === false) continue;
    const radius = actor.radius ?? .37;
    const height = actor.height ?? 1.72;
    const offsets = [radius, 0, radius];
    const sizes = [radius, height, radius];
    let enter = 0;
    let exit = limit;
    for (let i = 0; i < 3; i += 1) {
      const low = actor.at[i] - offsets[i] - origin[i];
      const high = actor.at[i] + sizes[i] - origin[i];
      if (Math.abs(direction[i]) < 1e-8) {
        if (low > 0 || high < 0) exit = -1;
        continue;
      }
      const first = low / direction[i];
      const second = high / direction[i];
      enter = Math.max(enter, Math.min(first, second));
      exit = Math.min(exit, Math.max(first, second));
    }
    if (enter > exit || enter >= limit) continue;
    nearest = actor;
    limit = enter;
  }
  return nearest;
}

export function damage(actor, now, amount = 1) {
  if (!actor.hp || actor.shieldUntil > now) return null;
  actor.hp = Math.max(0, actor.hp - amount);
  return actor.hp ? 'hit' : 'knockout';
}

export function roundWinners(players) {
  const score = Math.max(0, ...players.map((player) => player.score));
  return score ? players.filter((player) => player.score === score).map(({ id, name }) => ({ id, name })) : [];
}
