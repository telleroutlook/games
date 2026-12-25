import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IDLE, MAPS, POINT_LIMIT, STEP, createDriver, resolveContacts, signalPhase, stepDriver,
} from '../redline/rules.mjs';

const map = MAPS.harbor;

test('the same street can be entered at a green light or penalized at a red light', () => {
  for (const [time, points] of [[0, 0], [11, 3]]) {
    for (const selected of Object.values(MAPS)) {
      const car = createDriver('a', '车手', selected);
      const intersection = selected.x[3];
      const cross = selected.z[3];
      Object.assign(car, { x: intersection - 2.8, z: cross - 7.05, speed: 10 });
      // Offset each case to the desired phase at this specific intersection.
      const seconds = time - ((intersection + cross + 336) % 11) + 22;
      assert.equal(signalPhase(seconds, intersection, cross), time === 0 ? 'ns' : 'ew');
      stepDriver(car, IDLE, selected, seconds);
      assert.equal(car.points, points);
      assert.ok(car.z > cross - 7);
    }
  }
});

test('a collision at 9 points eliminates the driver and a fresh start resets the penalty', () => {
  const car = createDriver('a', '车手', map);
  Object.assign(car, { z: -25, x: -5.8, yaw: -Math.PI / 2, speed: 14, points: 9 });
  stepDriver(car, IDLE, map, STEP);
  assert.equal(car.points, POINT_LIMIT);
  assert.equal(car.out, true);
  assert.equal(car.event.kind, 'crash');
  assert.equal(createDriver('a', '车手', map).points, 0);
});

test('rear contact eliminates the front driver regardless of iteration order', () => {
  for (const order of [false, true]) {
    const follower = Object.assign(createDriver('a', '后车', map), { z: -27, speed: 17 });
    const front = Object.assign(createDriver('b', '前车', map), { x: follower.x, z: -23.5, speed: 5 });
    resolveContacts(order ? [front, follower] : [follower, front], [], 1);
    assert.equal(front.out, true);
    assert.equal(front.event.kind, 'rear');
    assert.equal(follower.out, false);
    assert.equal(follower.points, 3);
  }
});

test('side impacts and being rear-ended by traffic count as regular accidents', () => {
  const car = createDriver('a', '车手', map);
  const lateral = Object.assign(createDriver('b', '车手', map), { x: -5, z: car.z, speed: 9, yaw: Math.PI / 2 });
  resolveContacts([car, lateral], [], 1);
  assert.equal(car.points, 3);
  assert.equal(lateral.points, 3);
  const traffic = { ...car, traffic: true, z: -28.5, speed: 12 };
  resolveContacts([car], [traffic], 3);
  assert.equal(car.points, 6);
  assert.equal(car.out, false);
});

test('alley entrances add driveable connections between the main roads', () => {
  for (const selected of Object.values(MAPS)) {
    const [x, from, to] = selected.alleys[0];
    const car = createDriver('a', '车手', selected);
    Object.assign(car, { x, z: (from + to) / 2, speed: 10 });
    const start = car.z;
    stepDriver(car, IDLE, selected, 0);
    assert.ok(car.z > start);
    assert.equal(car.points, 0);
    car.x += 3.5;
    stepDriver(car, IDLE, selected, STEP);
    assert.equal(car.event.kind, 'crash');
  }
});
