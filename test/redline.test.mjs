import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IDLE, MAPS, POINT_LIMIT, STEP, createDriver, resolveContacts, signalPhase, stepDriver, stepTraffic,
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

test('a collision at 28 points caps penalties at 30 and a fresh start resets them', () => {
  const car = createDriver('a', '车手', map);
  Object.assign(car, { z: -25, x: -5.8, yaw: -Math.PI / 2, speed: 14, points: 28 });
  stepDriver(car, IDLE, map, STEP);
  assert.equal(car.points, POINT_LIMIT);
  assert.equal(car.out, true);
  assert.equal(car.event.kind, 'crash');
  assert.equal(car.event.added, 2);
  assert.equal(createDriver('a', '车手', map).points, 0);
});

test('rear contact eliminates the front driver regardless of iteration order', () => {
  for (const order of [false, true]) {
    const follower = Object.assign(createDriver('a', '后车', map), { z: -27, speed: 17 });
    const front = Object.assign(createDriver('b', '前车', map), { x: follower.x, z: -23.5, speed: 5 });
    resolveContacts(order ? [front, follower] : [follower, front], [], 1);
    assert.equal(front.out, true);
    assert.equal(front.event.kind, 'rear');
    assert.equal(front.points, POINT_LIMIT);
    assert.equal(follower.out, false);
    assert.equal(follower.points, 3);
  }
});

test('side impacts and a traffic rear impact in an online match retain their penalties', () => {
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

test('solo traffic stops short of a driver ahead and recovers from existing overlap', () => {
  for (const [axis, along, start, yaw, direction] of [
    ['ns', 'z', -24, 0, 1],
    ['ew', 'x', -24, -Math.PI / 2, -1],
  ]) {
    const side = axis === 'ns' ? 'x' : 'z';
    for (const separation of [3.5, 6]) {
      const driver = Object.assign(createDriver('solo', '车手', map), {
        [along]: start, [side]: -2.8, yaw, points: 28,
      });
      const follower = { traffic: true, axis, center: 0, direction, yaw, speed: 8.5,
        [along]: start - direction * separation, [side]: -2.8 };
      for (let frame = 0; frame < 90; frame += 1) {
        stepTraffic([follower], map, frame * STEP, STEP, driver);
        resolveContacts([driver], [follower], frame * STEP);
        assert.ok((driver[along] - follower[along]) * direction >= 4);
      }
      assert.equal(follower.speed, 0);
      assert.equal(follower[side], driver[side]);
      assert.equal(driver[along], start);
      assert.equal(driver.points, 28);
      assert.equal(driver.event, null);
      assert.equal(driver.out, false);

      driver[along] += direction * 6;
      stepTraffic([follower], map, 2, STEP, driver);
      assert.equal(follower.speed, 8.5);
    }
  }
});

test('a solo driver still gets a penalty for reversing into traffic', () => {
  const driver = Object.assign(createDriver('solo', '车手', map), { speed: -3 });
  const follower = { traffic: true, axis: 'ns', center: 0, direction: 1, yaw: 0, speed: 8.5,
    x: driver.x, z: driver.z - 3.5 };
  stepTraffic([follower], map, 1, STEP, driver);
  resolveContacts([driver], [follower], 1);
  assert.equal(driver.points, 3);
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
