import assert from 'node:assert/strict';
import test from 'node:test';
import { Battle, aimedCombatant, battleInput } from '../windward/battle.mjs';
import { combatRules as rules } from '../windward/combat.mjs';
import { MAPS } from '../windward/maps.mjs';

const motion = { dx: 0, dz: 0, jump: false, sneak: false, sprint: false, pitch: 0, yaw: -Math.PI / 2 };
const attack = (battle, at) => {
  battle.input('one', { ...motion, attack: true }, at);
  battle.step(at);
};

test('melee uses the nearest visible living hitbox and stops at terrain and reach', () => {
  const front = { at: [2, 5, .5], hp: 1 };
  const back = { at: [3, 5, .5], hp: 1 };
  const eye = [.5, 6.4, .5];
  const ray = [1, 0, 0];
  const world = { cells: new Map() };
  assert.equal(aimedCombatant(world, eye, ray, [back, front]), front);
  front.hp = 0;
  assert.equal(aimedCombatant(world, eye, ray, [back, front]), back);
  world.cells.set('1,6,0', 'timber');
  assert.equal(aimedCombatant(world, eye, ray, [back]), null);
  world.cells.clear();
  assert.equal(aimedCombatant(world, eye, ray, [{ ...back, at: [4.1, 5, .5] }]), null);
  assert.equal(aimedCombatant(world, eye, ray, [{ ...back, at: [2, 5, 1] }]), null);
});

test('PvP enforces spawn protection and attack cooldown, counts a knockout and respawns', () => {
  const battle = new Battle(MAPS[0]);
  battle.world.npcs.length = 0;
  battle.join('one', 'One', 0);
  battle.join('two', 'Two', 0);
  const first = battle.players.get('one');
  const second = battle.players.get('two');
  first.at = [15.5, 5, 29.5];
  second.at = [17.5, 5, 29.5];
  attack(battle, 500);
  assert.equal(second.hp, rules.playerHp);
  attack(battle, 2_000);
  attack(battle, 2_100);
  assert.equal(second.hp, rules.playerHp - 1);
  for (let i = 1; i < rules.playerHp; i += 1) attack(battle, 2_000 + i * rules.cooldownMs);
  const knockedOutAt = 2_000 + (rules.playerHp - 1) * rules.cooldownMs;
  assert.equal(second.hp, 0);
  assert.equal(first.score, rules.playerPoints);
  assert.equal(second.deaths, 1);
  battle.step(knockedOutAt + rules.respawnMs);
  assert.equal(second.hp, rules.playerHp);
  assert.equal(second.spawn, 2);
  assert.equal(battle.snapshot(knockedOutAt + rules.respawnMs).players[1].shield, rules.shieldMs);
});

test('solo guard fights share the damage and score rules and require the target score', () => {
  const battle = new Battle(MAPS[0], { solo: true });
  battle.join('one', 'One', 0);
  const player = battle.players.get('one');
  const [guard] = battle.world.npcs;
  battle.world.npcs.length = 1;
  player.at = [18.5, 5, 29.5];
  guard.at = [19.7, 5, 29.5];
  for (let now = 100; now <= 3_800; now += 100) battle.step(now);
  assert.ok(player.hp < rules.playerHp, 'the guard damages the player');
  for (let i = 0; i < rules.guardHp; i += 1) attack(battle, 3_900 + i * rules.cooldownMs);
  assert.equal(guard.hp, 0);
  assert.equal(player.score, rules.guardPoints);
  battle.step(rules.roundMs);
  assert.deepEqual(battle.winners, []);
});

test('a winning score ends the round and intermission starts a clean round', () => {
  const battle = new Battle(MAPS[0]);
  battle.join('one', 'One', 0);
  battle.join('two', 'Two', 0);
  const first = battle.players.get('one');
  const second = battle.players.get('two');
  first.score = rules.winScore - rules.playerPoints;
  first.at = [15.5, 5, 29.5];
  second.at = [17.5, 5, 29.5];
  second.hp = 1;
  attack(battle, 2_000);
  assert.deepEqual(battle.winners, [{ id: 'one', name: 'One' }]);
  battle.step(2_000 + rules.intermissionMs);
  assert.equal(battle.winners, null);
  assert.equal(first.score, 0);
  assert.equal(second.hp, rules.playerHp);
  first.score = 2;
  second.score = 2;
  battle.step(battle.endsAt);
  assert.equal(battle.winners.length, 2);
});

test('server input ignores claimed positions, damage and score', () => {
  assert.equal(battleInput({ ...motion, dx: 2 }), null);
  assert.equal(battleInput({ ...motion, pitch: Infinity }), null);
  assert.deepEqual(battleInput({ ...motion, at: [1, 2, 3], damage: 20, score: 10 }),
    { ...motion, attack: false });
});
