import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAPS } from '../windward/maps.mjs';
import {
  bridgeCell, canIgnite, craft, createWorld, dig, litCount, nearestResident, place, serialize,
  stepPlayer, stepResidents, stepWisp,
} from '../windward/engine.mjs';

const routes = {
  'fern-sill': { first: [16.5, 23.3], length: 5, across: [0,-1], walk: [[16.5,12.6]] },
  'tide-eye': { first: [22.3, 25.5], length: 4, across: [-1,0], walk: [[12.5,25.5],[12.5,11.6]] },
};

function walk(world, [x,z], sneak = false) {
  for (let steps = 0; steps < 1000; steps += 1) {
    const dx = x - world.player.at[0];
    const dz = z - world.player.at[2];
    const remaining = Math.hypot(dx,dz);
    if (remaining < .045) return;
    const next = stepPlayer(world, .012, { dx: dx / remaining, dz: dz / remaining, sneak });
    assert.equal(next, null, 'player should remain on the route');
  }
  assert.fail(`player stuck at ${world.player.at} while walking to ${x},${z}`);
}

for (const map of MAPS) test(`build a crossing and restore the signal in ${map.id}`, () => {
  const world = createWorld(map);
  const route = routes[map.id];
  const resources = [...world.cells];
  for (const [id, count] of [['timber', 2], ['reed', 3], ['amber', 3]]) {
    const nearby = resources.filter(([spot, material]) => {
      const [x,,z] = spot.split(',').map(Number);
      return material === id && Math.hypot(x - map.spawn[0], z - map.spawn[2]) < 9;
    }).slice(0, count);
    assert.equal(nearby.length, count);
    for (const [spot] of nearby) assert.equal(dig(world, spot.split(',').map(Number)), true);
  }
  assert.equal(craft(world, 'plank'), true);
  assert.equal(craft(world, 'plank'), true);
  for (let i = 0; i < 3; i += 1) assert.equal(craft(world, 'lamp'), true);
  assert.equal(canIgnite(world), false);
  const [dx,dz] = route.across;
  walk(world, route.first);
  for (let i = 0; i < route.length; i += 1) {
    const spot = bridgeCell(world, [dx, -.55, dz]);
    assert.ok(spot, `bridge step ${i}`);
    assert.equal(place(world, spot, 'plank'), true);
    walk(world, [route.first[0] + dx * (i + 1), route.first[1] + dz * (i + 1)], true);
  }
  for (const stop of route.walk) walk(world, stop);
  for (const socket of map.sockets) assert.equal(place(world, socket, 'lamp'), true);
  assert.equal(litCount(world), 3);
  assert.equal(canIgnite(world), true);
  world.lit = true;
  assert.equal(createWorld(map, serialize(world)).lit, true);
  assert.equal(dig(world, map.sockets[0]), true);
  assert.equal(world.lit, false);
});

test('a lamp repels a wind wisp and a knockout respawns the explorer', () => {
  const map = MAPS[0];
  const world = createWorld(map);
  world.player.at = [16.5, 5, 16.5];
  world.wisp = [16.5, 5.9, 17.5];
  world.inventory.lamp = 1;
  assert.equal(place(world, [15,5,16], 'lamp'), true);
  assert.equal(stepWisp(world, .02), null);
  assert.equal(world.player.hp, 5);
  assert.ok(world.wisp[2] > 17.5);
  assert.equal(dig(world, [15,5,16]), true);
  assert.equal(stepWisp(world, .02), 'hit');
  assert.equal(world.player.hp, 4);
  assert.equal(stepWisp(world, .02), null);
  world.player.hurt = 0;
  world.player.hp = 1;
  assert.equal(stepWisp(world, .02), 'knocked-out');
  assert.deepEqual(world.player.at, map.spawn);
  assert.equal(world.player.hp, 5);
});

test('a crouched player can place a bridge block just under their feet', () => {
  const world = createWorld(MAPS[0]);
  world.player.at = [16.5, 4.9995, 23.1];
  world.player.grounded = true;
  world.inventory.plank = 2;
  const spot = bridgeCell(world, [0, -.55, -1]);
  assert.deepEqual(spot, [16, 4, 22]);
  assert.equal(place(world, spot, 'plank'), true);
  assert.equal(place(world, [16, 5, 22], 'plank'), false);
});

test('a resident walks up to the player and avoids edited terrain', () => {
  const map = MAPS[0];
  const world = createWorld({ ...map, npcs: [map.npcs[0]] });
  const guide = world.npcs[0];
  world.player.at = [16.5,5,34.5];
  const eye = [16.5,6.59,34.5];
  const aim = [0,0,-1];
  assert.equal(nearestResident(world, eye), null);
  for (let frame = 0; frame < 130; frame += 1) stepResidents(world, .02, eye, aim);
  assert.equal(nearestResident(world, eye, 3, aim), guide);
  assert.ok(guide.at[2] > guide.profile.position[2] + 1);

  const [x,y,z] = guide.at.map(Math.floor);
  assert.equal(dig(world, [x,y-1,z]), true);
  for (let frame = 0; frame < 100; frame += 1) {
    stepResidents(world, .02, eye, [0,0,1]);
    const [gx,gy,gz] = guide.at.map(Math.floor);
    assert.ok(guide.available);
    assert.ok(world.cells.has(`${gx},${gy-1},${gz}`));
    assert.ok(!world.cells.has(`${gx},${gy},${gz}`));
  }
});

test('a guard warns and winds up before attacking, and a lamp cancels the strike', () => {
  const world = createWorld(MAPS[0]);
  world.player.at = [50.5,5,39.5];
  const eye = [50.5,6.59,39.5];
  const tick = () => stepResidents(world, .02, eye, [-1,0,0]);
  assert.equal(tick()?.kind, 'warning');
  const waitFor = (kind) => {
    for (let frame = 0; frame < 200; frame += 1) {
      if (tick()?.kind === kind) return;
    }
    assert.fail(`guard should emit ${kind}`);
  };
  waitFor('windup');
  assert.equal(world.player.hp, 5);
  world.inventory.lamp = 1;
  assert.ok(place(world, [50,5,40], 'lamp'));
  for (let frame = 0; frame < 100; frame += 1) assert.notEqual(tick()?.kind, 'hit');
  assert.equal(world.player.hp, 5);
  assert.ok(dig(world, [50,5,40]));
  waitFor('hit');
  assert.equal(world.player.hp, 4);
});
