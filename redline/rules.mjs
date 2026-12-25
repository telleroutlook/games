export const LIMIT = 168;
export const ROAD_HALF = 7;
export const ALLEY_HALF = 3.15;
export const ROAD_CENTERS = [-144, -96, -48, 0, 48, 96, 144];
export const MAPS = {
  harbor: { name: '霓虹港', x: ROAD_CENTERS, z: ROAD_CENTERS, spawn: [0, -25],
    alleys: [[-24, -48, 0], [72, 0, 48], [-72, 48, 96]] },
  highlands: { name: '赤岭旧城', x: [-144, -96, -64, -16, 32, 80, 144],
    z: [-144, -112, -64, -16, 48, 96, 144], spawn: [-16, -41],
    alleys: [[8, -64, -16], [-40, -16, 48], [56, 48, 96], [112, -112, -64]] },
};
export const POINT_LIMIT = 30;
export const SPEED_LIMIT = 90;
export const STEP = 1 / 60;
export const IDLE = Object.freeze({ throttle: 0, brake: 0, steer: 0, handbrake: false });

const penalties = {
  crash: [3, '碰撞事故'], red: [3, '闯红灯'], speeding: [2, '持续超速'],
  wrongWay: [2, '逆向行驶'], rear: [POINT_LIMIT, '遭到后方追尾'],
};
const clamped = (value, min, max) => Math.min(max, Math.max(min, value));

export function readInput(value) {
  if (!value || !['throttle', 'brake', 'steer'].every((key) => Number.isFinite(value[key]))) return null;
  return {
    throttle: clamped(value.throttle, 0, 1), brake: clamped(value.brake, 0, 1),
    steer: clamped(value.steer, -1, 1), handbrake: value.handbrake === true,
  };
}

export function signalPhase(seconds, x, z) {
  const phase = (seconds + ((x + z + 336) % 11)) % 22;
  if (phase < 10) return 'ns';
  if (phase >= 11 && phase < 21) return 'ew';
  return 'all-red';
}

export function nearestRoad(centers, coordinate) {
  return centers.reduce((best, center) => Math.abs(center - coordinate) < Math.abs(best - coordinate) ? center : best);
}

export function createDriver(id, name, map, slot = 0) {
  const [x, z] = map.spawn;
  const avenues = map.x.toSorted((a, b) => Math.abs(a - x) - Math.abs(b - x));
  return {
    id, name, slot, x: avenues[slot % avenues.length] - 2.8,
    z: z - (slot === avenues.length ? 10 : 0), yaw: 0, speed: 0, points: 0,
    distance: 0, out: false, event: null, eventId: 0, crashAt: -Infinity, speedFor: 0, wrongFor: 0,
  };
}

function charge(driver, kind, seconds) {
  if (driver.out) return;
  const [points, reason] = penalties[kind];
  const added = Math.min(points, POINT_LIMIT - driver.points);
  driver.points += added;
  driver.event = { id: ++driver.eventId, reason, added, kind };
  if (kind === 'crash') driver.crashAt = seconds;
  if (driver.points >= POINT_LIMIT) {
    driver.out = true;
    driver.speed = 0;
  }
}

export function onStreet(map, x, z, margin = 0) {
  const edge = ROAD_HALF - margin;
  return Math.abs(x - nearestRoad(map.x, x)) <= edge || Math.abs(z - nearestRoad(map.z, z)) <= edge
    || map.alleys.some(([center, from, to]) => z >= from && z <= to && Math.abs(x - center) <= ALLEY_HALF - margin);
}

function drivable(map, x, z) {
  return Math.abs(x) <= LIMIT - 1 && Math.abs(z) <= LIMIT - 1 && onStreet(map, x, z, 1.12);
}

export function stepDriver(driver, input, map, seconds, dt = STEP) {
  if (driver.out) return;
  const originX = driver.x;
  const originZ = driver.z;
  const speed = driver.speed;
  // The brake pedal engages reverse only once the car is at a standstill.
  const acceleration = input.throttle * (speed < -.15 ? 16 : 10.8)
    - input.brake * (speed > .35 ? 18 : 4.2) - speed * (input.handbrake ? 2.65 : .29);
  let next = clamped(speed + acceleration * dt, -7, 34);
  if (!input.throttle && !input.brake && Math.abs(next) < .13) next = 0;
  const turn = Math.min(1, Math.abs(next) / 3.6) * (input.handbrake ? 2.3 : 1.82) / (1 + Math.abs(next) * .043);
  driver.yaw = ((driver.yaw - input.steer * Math.sign(next) * turn * dt + Math.PI * 3) % (2 * Math.PI)) - Math.PI;
  const dx = Math.sin(driver.yaw) * next * dt;
  const dz = Math.cos(driver.yaw) * next * dt;
  if (drivable(map, originX + dx, originZ + dz)) {
    driver.x += dx;
    driver.z += dz;
  } else {
    // Permit sliding along the curb but stop movement into the city block.
    if (drivable(map, originX + dx, originZ)) driver.x += dx;
    if (drivable(map, driver.x, originZ + dz)) driver.z += dz;
    const blocked = Math.hypot(dx - (driver.x - originX), dz - (driver.z - originZ)) / dt;
    if (blocked > 1.4 && seconds - driver.crashAt > 1.35) charge(driver, 'crash', seconds);
    next *= .62;
  }
  if (driver.out) return;
  driver.speed = next;
  driver.distance += Math.hypot(driver.x - originX, driver.z - originZ);
  const junctionX = nearestRoad(map.x, driver.x);
  const junctionZ = nearestRoad(map.z, driver.z);
  const laneX = driver.x - junctionX;
  const laneZ = driver.z - junctionZ;
  const onX = Math.abs(laneX) < ROAD_HALF;
  const onZ = Math.abs(laneZ) < ROAD_HALF;
  if (onX && onZ) {
    const crossedNS = Math.abs(originZ - junctionZ) >= ROAD_HALF
      && Math.abs(originX - junctionX) < ROAD_HALF;
    const crossedEW = Math.abs(originX - junctionX) >= ROAD_HALF
      && Math.abs(originZ - junctionZ) < ROAD_HALF;
    const phase = signalPhase(seconds, junctionX, junctionZ);
    if ((crossedNS && phase !== 'ns') || (crossedEW && phase !== 'ew')) charge(driver, 'red', seconds);
  }
  driver.speedFor = Math.abs(next) * 3.6 > SPEED_LIMIT + 3 ? driver.speedFor + dt : 0;
  if (driver.speedFor >= 2.5) {
    charge(driver, 'speeding', seconds);
    driver.speedFor = 0;
  }
  const wrongWay = next > 4 && ((onX && !onZ && Math.abs(dz) > Math.abs(dx) && laneX * dz > .06)
    || (onZ && !onX && Math.abs(dx) > Math.abs(dz) && laneZ * dx < -.06));
  driver.wrongFor = wrongWay ? driver.wrongFor + dt : 0;
  if (driver.wrongFor >= 3) {
    charge(driver, 'wrongWay', seconds);
    driver.wrongFor = 0;
  }
}

const HALF_LENGTH = 1.96;
const HALF_WIDTH = .93;

function projections(car, other) {
  const x = other.x - car.x;
  const z = other.z - car.z;
  const sine = Math.sin(car.yaw);
  const cosine = Math.cos(car.yaw);
  const angle = other.yaw - car.yaw;
  const parallel = Math.abs(Math.cos(angle));
  const perpendicular = Math.abs(Math.sin(angle));
  const forward = sine * x + cosine * z;
  const side = cosine * x - sine * z;
  const forwardLimit = HALF_LENGTH * (1 + parallel) + HALF_WIDTH * perpendicular;
  const sideLimit = HALF_WIDTH * (1 + parallel) + HALF_LENGTH * perpendicular;
  return {
    forward, side, forwardLimit, sideLimit,
    overlaps: Math.abs(forward) < forwardLimit && Math.abs(side) < sideLimit,
  };
}

function rearContact(follower, front, placement) {
  const approach = follower.speed * Math.cos(follower.yaw - front.yaw);
  return placement.forward < -1.65 && Math.abs(placement.side) < 1.4
    && approach > 2.2 && approach - front.speed > 1.2;
}

export function resolveContacts(drivers, traffic, seconds) {
  for (const [index, a] of drivers.entries()) {
    if (a.out) continue;
    for (const b of drivers.slice(index + 1).concat(traffic)) {
      if (a.out || b.out) continue;
      if (Math.abs(a.x - b.x) > 4.4 || Math.abs(a.z - b.z) > 4.4) continue;
      const ab = projections(a, b);
      const ba = projections(b, a);
      if (!ab.overlaps || !ba.overlaps) continue;
      // Only player-to-player impacts can eliminate the car in front immediately.
      const front = b.traffic ? null : rearContact(a, b, ba) ? b : rearContact(b, a, ab) ? a : null;
      if (front) charge(front, 'rear', seconds);
      const closing = Math.hypot(Math.sin(a.yaw) * a.speed - Math.sin(b.yaw) * b.speed,
        Math.cos(a.yaw) * a.speed - Math.cos(b.yaw) * b.speed);
      if (closing <= 1.1 || (ab.forward * a.speed + ba.forward * b.speed <= 0 && !front)) continue;
      if (a !== front && seconds - a.crashAt > 1.35) charge(a, 'crash', seconds);
      if (!b.traffic && b !== front && seconds - b.crashAt > 1.35) charge(b, 'crash', seconds);
      if (ab.forward * a.speed > 0) a.speed *= .25;
      if (!b.traffic && ba.forward * b.speed > 0) b.speed *= .25;
    }
  }
}

export function createTraffic(map) {
  const traffic = [];
  for (const [index, center] of map.x.entries()) {
    const initialZ = -128 + index * 22;
    const z = Math.abs(initialZ - map.spawn[1]) < 12 ? initialZ + 20 : initialZ;
    traffic.push({ id: `traffic-n-${index}`, traffic: true, slot: index, x: center - 2.8,
      z, yaw: 0, speed: 7, axis: 'ns', center, direction: 1 });
    traffic.push({ id: `traffic-e-${index}`, traffic: true, slot: index + 2, x: 123 - index * 24,
      z: map.z[index] - 2.8, yaw: -Math.PI / 2, speed: 7, axis: 'ew', center: map.z[index], direction: -1 });
  }
  return traffic;
}

export function stepTraffic(traffic, map, seconds, dt = STEP, leadDriver) {
  for (const car of traffic) {
    const ns = car.axis === 'ns';
    const along = ns ? 'z' : 'x';
    const side = ns ? 'x' : 'z';
    const crossroads = ns ? map.z : map.x;
    const upcoming = car.direction > 0 ? crossroads.find((center) => center > car[along])
      : crossroads.findLast((center) => center < car[along]);
    const distance = (upcoming - car[along]) * car.direction;
    const phase = ns ? signalPhase(seconds, car.center, upcoming) : signalPhase(seconds, upcoming, car.center);
    car.speed = distance >= ROAD_HALF + 1.8 && distance <= ROAD_HALF + 3.3 && phase !== car.axis ? 0 : 8.5;
    let travel = car.speed * dt;
    if (leadDriver && !leadDriver.out && leadDriver.speed >= 0 && Math.cos(leadDriver.yaw - car.yaw) > .7) {
      const { forward, side: offset, forwardLimit, sideLimit } = projections(car, leadDriver);
      if (forward > 1.65 && Math.abs(offset) < sideLimit) {
        // Keep the bumpers apart even when the driver stops abruptly between ticks.
        travel = Math.min(travel, forward - forwardLimit - .12);
        car.speed = Math.max(0, travel / dt);
      }
    }
    car[along] += travel * car.direction;
    if (Math.abs(car[along]) > LIMIT - 4) {
      // Turn around at the quiet end of the avenue.
      car[along] = Math.sign(car[along]) * (LIMIT - 4);
      car.direction *= -1;
      car.yaw = ns ? (car.direction > 0 ? 0 : Math.PI) : car.direction * Math.PI / 2;
      car[side] = car.center + (ns ? -1 : 1) * car.direction * 2.8;
    }
  }
}
