import { createWorld, stepPlayer, stepResidents, trace } from './engine.mjs';
import { attackDirection, combatRules as rules, damage, meleeTarget, roundWinners } from './combat.mjs';

const layouts = {
  'fern-sill': { spawns: [[15.5,5,29.5], [18.5,5,29.5], [16.5,5,25.5], [16.5,5,33.5]],
    guards: [[20.5,5,27.5], [13.5,5,31.5]] },
  'tide-eye': { spawns: [[25.5,5,25.5], [28.5,5,25.5], [27.5,5,22.5], [27.5,5,29.5]],
    guards: [[26.5,5,26.5], [30.5,5,28.5]] },
};
const idle = { dx: 0, dz: 0, jump: false, sneak: false, sprint: false };
const horizontalDistance = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

export function battleMap(map) {
  const { guards } = layouts[map.id];
  return { ...map, npcs: map.npcs.filter(({ hostile }) => hostile)
    .map((profile, i) => ({ ...profile, position: guards[i] })) };
}

export function battleInput(input) {
  if (![input.dx, input.dz, input.yaw, input.pitch].every(Number.isFinite)
      || Math.abs(input.yaw) > Math.PI || Math.abs(input.pitch) > 1.53) return null;
  const length = Math.hypot(input.dx, input.dz);
  if (length > 1.001) return null;
  const { dx, dz, yaw, pitch } = input;
  return { dx, dz, yaw, pitch, jump: input.jump === true, sneak: input.sneak === true,
    sprint: input.sprint === true, attack: input.attack === true };
}

export function aimedCombatant(world, eye, direction, targets) {
  return meleeTarget(eye, direction, targets, trace(world.cells, eye, direction, rules.reach)?.near);
}

function playerState(player, now) {
  const { id, name, at, yaw, hp, score, deaths, vy, grounded, spawn, shieldUntil, respawnAt } = player;
  return { id, name, at: [...at], yaw, hp, score, deaths, vy, grounded, spawn,
    height: player.height, shield: Math.max(0, shieldUntil - now),
    respawn: hp ? 0 : Math.max(0, respawnAt - now) };
}

export class Battle {
  players = new Map();
  events = [];
  winners = null;
  endsAt = 0;
  restartAt = 0;
  steppedAt = null;

  constructor(map, { solo = false } = {}) {
    this.solo = solo;
    this.world = createWorld(battleMap(map));
    this.guardStarts = this.world.npcs.map((npc) => structuredClone(npc));
    this.spawns = layouts[map.id].spawns;
    this.resetGuards();
  }

  resetGuards() {
    this.world.npcs.forEach((npc, i) => Object.assign(npc, structuredClone(this.guardStarts[i]), {
      id: `guard-${i}`, name: npc.profile.name, hp: rules.guardHp, respawnAt: 0, targetId: null,
    }));
  }

  join(id, name, now) {
    if (!this.players.size) this.start(now);
    const player = { id, name, score: 0, deaths: 0, spawn: 0, yaw: this.world.map.yaw, pitch: -.11 };
    this.spawnPlayer(player, now);
    this.players.set(id, player);
  }

  leave(id) {
    this.players.delete(id);
  }

  spawnPlayer(player, now) {
    const others = [...this.players.values()].filter((other) => other !== player && other.hp)
      .concat(this.world.npcs.filter((npc) => npc.hp && npc.available));
    const clearance = (point) => Math.min(...others.map(({ at }) => horizontalDistance(at, point)));
    const at = this.spawns.reduce((best, point) => clearance(point) > clearance(best) ? point : best);
    Object.assign(player, { at: [...at], vy: 0, grounded: false, hp: rules.playerHp, hurt: 0,
      shieldUntil: now + rules.shieldMs, respawnAt: 0, spawn: player.spawn + 1,
      motion: idle, inputAt: now, nextAttack: 0, pendingAttack: false, height: 1.72 });
  }

  start(now) {
    this.winners = null;
    this.endsAt = now + rules.roundMs;
    this.steppedAt = now;
    this.resetGuards();
    for (const player of this.players.values()) player.hp = 0;
    for (const player of this.players.values()) {
      player.score = 0;
      player.deaths = 0;
      this.spawnPlayer(player, now);
    }
  }

  input(id, motion, now) {
    const player = this.players.get(id);
    if (!player?.hp || this.winners) return;
    player.motion = motion;
    player.inputAt = now;
    player.yaw = motion.yaw;
    player.pitch = motion.pitch;
    player.pendingAttack ||= motion.attack;
  }

  finish(now) {
    const players = [...this.players.values()];
    this.winners = this.solo ? roundWinners(players.filter(({ score }) => score >= rules.winScore))
      : roundWinners(players);
    this.restartAt = now + rules.intermissionMs;
  }

  strike(attacker, victim, now) {
    const result = damage(victim, now);
    if (!result) return;
    const guard = Boolean(victim.profile);
    this.events.push({ result, from: attacker.id, to: victim.id, attacker: attacker.name, victim: victim.name });
    if (result !== 'knockout') return;
    victim.respawnAt = now + (guard ? rules.guardRespawnMs : rules.respawnMs);
    if (!guard) victim.deaths += 1;
    if (attacker.profile) return;
    attacker.score += guard ? rules.guardPoints : rules.playerPoints;
    if (attacker.score >= rules.winScore) this.finish(now);
  }

  attack(player, now) {
    if (player.nextAttack > now) return;
    player.nextAttack = now + rules.cooldownMs;
    const eye = [player.at[0], player.at[1] + (player.motion.sneak ? 1.34 : 1.59), player.at[2]];
    const targets = [...this.players.values()].filter((other) => other !== player);
    const hit = aimedCombatant(this.world, eye, attackDirection(player.yaw, player.pitch),
      [...targets, ...this.world.npcs]);
    if (hit) this.strike(player, this.players.get(hit.id) ?? hit, now);
  }

  step(now) {
    this.events = [];
    if (this.winners) {
      if (now < this.restartAt) return;
      this.start(now);
    }
    if (now >= this.endsAt) {
      this.finish(now);
      return;
    }
    const dt = Math.min(.15, Math.max(0, (now - this.steppedAt) / 1000));
    this.steppedAt = now;
    const steps = Math.max(1, Math.ceil(dt / .015));
    for (const player of this.players.values()) {
      if (!player.hp) {
        if (now >= player.respawnAt) this.spawnPlayer(player, now);
        continue;
      }
      const motion = now - player.inputAt < 330 ? player.motion : idle;
      player.height = motion.sneak ? 1.43 : 1.72;
      for (let i = 0; i < steps; i += 1) {
        const beforeFall = player.at;
        this.world.player = player;
        if (stepPlayer(this.world, dt / steps, motion) !== 'fell') continue;
        player.at = beforeFall;
        player.hp = 0;
        player.deaths += 1;
        player.respawnAt = now + rules.respawnMs;
        this.events.push({ result: 'fall', to: player.id, victim: player.name });
        break;
      }
    }
    for (const [i, npc] of this.world.npcs.entries()) {
      if (npc.hp || now < npc.respawnAt) continue;
      Object.assign(npc, structuredClone(this.guardStarts[i]), { hp: rules.guardHp, respawnAt: 0, targetId: null });
    }
    for (const player of this.players.values()) {
      if (this.winners) break;
      if (player.hp && player.pendingAttack) this.attack(player, now);
      player.pendingAttack = false;
    }
    if (this.winners) return;
    stepResidents(this.world, dt, null, null, {
      choosePlayer: (npc) => {
        let target;
        let distance = Infinity;
        for (const player of this.players.values()) {
          const range = horizontalDistance(player.at, npc.at);
          if (!player.hp || Math.abs(player.at[1] - npc.at[1]) >= 1.3 || range >= distance) continue;
          target = player;
          distance = range;
        }
        if (npc.targetId !== target?.id) npc.attackIn = 0;
        npc.targetId = target?.id;
        return target;
      },
      onGuardHit: (npc, player) => this.strike(npc, player, now),
    });
  }

  snapshot(now, events = this.events) {
    return {
      type: 'battle', remaining: Math.max(0, (this.winners ? this.restartAt : this.endsAt) - now),
      winners: this.winners, players: [...this.players.values()].map((player) => playerState(player, now)),
      npcs: this.world.npcs.map(({ id, at, hp, yaw, moving, stride, attackIn, available }) =>
        ({ id, at: [...at], hp, yaw, moving, stride, attackIn, available: available && hp > 0 })),
      events,
    };
  }
}
