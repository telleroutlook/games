import { generateWorld } from './maps.mjs';

export const blocks = {
  turf: { name: '风苔', color: '#6d966e', time: 0.32 },
  shale: { name: '青页岩', color: '#617888', time: 0.62 },
  timber: { name: '云杉木', color: '#a47952', time: 0.45 },
  reed: { name: '风苇', color: '#bdae64', time: 0.25 },
  amber: { name: '潮珀', color: '#e78945', time: 0.58 },
  plank: { name: '栈木', color: '#d5a06a', time: 0.32 },
  lamp: { name: '风灯', color: '#fbd78b', time: 0.24 },
  core: { name: '信风台', color: '#78c8bf' },
  bedrock: { name: '老岩', color: '#414952' },
};

export const belt = ['turf', 'shale', 'timber', 'reed', 'amber', 'plank', 'lamp'];
export const recipes = {
  plank: { cost: { timber: 1 }, count: 4 },
  lamp: { cost: { reed: 1, amber: 1 }, count: 1 },
};
export const key = (x, y, z) => `${x},${y},${z}`;
const RADIUS = 0.29;
const HEIGHT = 1.72;
const EPS = 0.001;
const INSIDE = (value, min, max) => value >= min && value < max;

export function createWorld(map, saved) {
  const cells = generateWorld(map);
  const changes = new Map();
  const inventory = Object.fromEntries(belt.map((id) => [id, 0]));
  if (saved?.version === 1) {
    for (const [spot, id] of Object.entries(saved.edits ?? {})) {
      if (!/^\d+,\d+,\d+$/.test(spot)) continue;
      const where = spot.split(',').map(Number);
      if (!inBounds(map, ...where) || protectedCell(cells.get(spot)) || campFloor(map, where)
        || spawnSpace(map, where) || (id !== null && !belt.includes(id))) continue;
      setCell(cells, spot, id);
      changes.set(spot, id);
    }
    for (const id of belt) {
      if (Number.isSafeInteger(saved.inventory?.[id])) inventory[id] = Math.max(0, Math.min(999, saved.inventory[id]));
    }
  }
  const player = { at: [...map.spawn], vy: 0, grounded: false, hp: 5, hurt: 0 };
  const npcs = map.npcs.map((profile) => ({
    profile, at: [...profile.position], yaw: 0, stride: 0, moving: false, available: true,
    waypoint: null, patrol: 0, retry: 0, greeted: false, linesRead: 0,
    engaging: false, alert: false, attackIn: 0, cooldown: 0,
  }));
  return { map, cells, changes, inventory, player, npcs, wisp: [...map.wisp],
    lit: Boolean(saved?.lit && litCount({ cells, map }) === map.sockets.length) };
}

export function serialize(world) {
  return { version: 1, edits: Object.fromEntries(world.changes), inventory: world.inventory, lit: world.lit };
}

function inBounds(map, x, y, z) {
  return INSIDE(x, 0, map.size[0]) && INSIDE(z, 0, map.size[1]) && INSIDE(y, 1, 22);
}

function protectedCell(id) {
  return id === 'bedrock' || id === 'core';
}

function setCell(cells, spot, id) {
  if (id) cells.set(spot, id);
  else cells.delete(spot);
}

function edit(world, at, id) {
  const spot = key(...at);
  setCell(world.cells, spot, id);
  world.changes.set(spot, id);
  if (litCount(world) < world.map.sockets.length) world.lit = false;
}

export function litCount({ map, cells }) {
  return map.sockets.filter((spot) => cells.get(key(...spot)) === 'lamp').length;
}

export function canIgnite(world, at = world.player.at, reach = 3.4) {
  const distance = Math.hypot(...at.map((n, i) => n - world.map.core[i] - .5));
  return !world.lit && distance <= reach && litCount(world) === world.map.sockets.length;
}

export function canDig(world, at, id = world.cells.get(key(...at))) {
  return Boolean(blocks[id]?.time && !campFloor(world.map, at) && world.inventory[id] < 999);
}

export function dig(world, at) {
  const id = world.cells.get(key(...at));
  if (!canDig(world, at, id)) return false;
  edit(world, at, null);
  world.inventory[id] += 1;
  return true;
}

export function campFloor(map, [x, y, z]) {
  return y < map.spawn[1] && Math.hypot(x + .5 - map.spawn[0], z + .5 - map.spawn[2]) < 2;
}

function spawnSpace(map, [x, y, z]) {
  const [sx, sy, sz] = map.spawn;
  return x === Math.floor(sx) && z === Math.floor(sz) && y >= sy && y < sy + 2;
}

function overlapsBlock([px, py, pz], [x, y, z]) {
  return px + RADIUS - EPS >= x && px - RADIUS + EPS < x + 1
    && pz + RADIUS - EPS >= z && pz - RADIUS + EPS < z + 1
    && py + HEIGHT - EPS >= y && py + EPS < y + 1;
}

export function canPlace(world, at, id) {
  return Boolean(world.inventory[id] && inBounds(world.map, ...at) && !world.cells.has(key(...at))
    && !spawnSpace(world.map, at) && !overlapsBlock(world.player.at, at));
}

export function place(world, at, id) {
  if (!canPlace(world, at, id)) return false;
  edit(world, at, id);
  world.inventory[id] -= 1;
  return true;
}

export function canCraft(world, id) {
  if (!Object.hasOwn(recipes, id)) return false;
  const recipe = recipes[id];
  return recipe && world.inventory[id] + recipe.count <= 999
    && Object.entries(recipe.cost).every(([type, count]) => world.inventory[type] >= count);
}

export function craft(world, id) {
  if (!canCraft(world, id)) return false;
  const recipe = recipes[id];
  for (const [type, count] of Object.entries(recipe.cost)) world.inventory[type] -= count;
  world.inventory[id] += recipe.count;
  return true;
}

export function respawn(world) {
  Object.assign(world.player, { at: [...world.map.spawn], vy: 0, grounded: false, hp: 5, hurt: 2 });
}

function collides(cells, [px, py, pz]) {
  for (let x = Math.floor(px - RADIUS + EPS); x <= Math.floor(px + RADIUS - EPS); x += 1) {
    for (let y = Math.floor(py + EPS); y <= Math.floor(py + HEIGHT - EPS); y += 1) {
      for (let z = Math.floor(pz - RADIUS + EPS); z <= Math.floor(pz + RADIUS - EPS); z += 1) {
        if (cells.has(key(x, y, z))) return true;
      }
    }
  }
  return false;
}

function moveAxis(world, axis, distance, ledgeGuard) {
  if (!distance) return true;
  const at = world.player.at;
  const from = at[axis];
  at[axis] += distance;
  const test = [...at];
  test[1] -= 0.09;
  if (ledgeGuard && !collides(world.cells, test)) {
    at[axis] = from;
    return false;
  }
  if (!collides(world.cells, at)) return true;
  let free = 0;
  let blocked = 1;
  for (let i = 0; i < 8; i += 1) {
    const middle = (free + blocked) / 2;
    at[axis] = from + distance * middle;
    if (collides(world.cells, at)) blocked = middle;
    else free = middle;
  }
  at[axis] = from + distance * free;
  return false;
}

export function stepPlayer(world, dt, { dx, dz, jump, sneak, sprint }) {
  const p = world.player;
  p.hurt = Math.max(0, p.hurt - dt);
  const speed = sneak ? 1.65 : sprint ? 5.65 : 4.25;
  const ledgeGuard = sneak && p.grounded && !jump;
  moveAxis(world, 0, dx * speed * dt, ledgeGuard);
  moveAxis(world, 2, dz * speed * dt, ledgeGuard);
  if (jump && p.grounded) p.vy = 6.7;
  p.vy = Math.max(-16, p.vy - 20 * dt);
  const unobstructed = moveAxis(world, 1, p.vy * dt, false);
  p.grounded = !unobstructed && p.vy < 0;
  if (!unobstructed) p.vy = 0;
  if (p.at[1] < 0.35) {
    respawn(world);
    return 'fell';
  }
  return null;
}

export function trace(cells, origin, vector, reach = 5.4) {
  const cell = origin.map(Math.floor);
  const motion = vector.map(Math.sign);
  const delta = vector.map((value) => value ? Math.abs(1 / value) : Infinity);
  const next = vector.map((value, axis) => value
    ? ((value > 0 ? cell[axis] + 1 : cell[axis]) - origin[axis]) / value
    : Infinity);
  let near = 0;
  let face;
  while (near <= reach) {
    const id = cells.get(key(...cell));
    if (id) return { id, at: [...cell], face, near };
    const axis = next[0] <= Math.min(next[1], next[2]) ? 0 : next[1] <= next[2] ? 1 : 2;
    if (next[axis] === Infinity) break;
    face = [...cell];
    cell[axis] += motion[axis];
    near = next[axis];
    next[axis] += delta[axis];
  }
  return null;
}

const cardinal = [[1,0], [0,1], [-1,0], [0,-1]];
const patrolStops = [[3,-2], [2,3], [-3,2], [-2,-3]];
const separation = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const cellCenter = ([x, y, z]) => [Math.floor(x) + .5, y, Math.floor(z) + .5];

function walkable(cells, [x, y, z]) {
  x = Math.floor(x);
  z = Math.floor(z);
  return cells.has(key(x, y - 1, z)) && !cells.has(key(x, y, z)) && !cells.has(key(x, y + 1, z));
}

function residentStep(world, npc, destination, stopRange) {
  const start = cellCenter(npc.at);
  const queue = [{ at: start, first: null }];
  const seen = new Set([key(...start)]);
  let best = queue[0];
  let remaining = separation(start, destination);
  for (const node of queue) {
    const range = separation(node.at, destination);
    if (range <= stopRange) return node.first;
    if (range < remaining) {
      best = node;
      remaining = range;
    }
    const [x, y, z] = node.at;
    for (const [dx, dz] of cardinal) {
      const next = [x + dx, y, z + dz];
      const spot = key(...next);
      if (seen.has(spot) || separation(next, npc.profile.position) > 6) continue;
      seen.add(spot);
      if (!walkable(world.cells, next)) continue;
      if (Math.abs(y - world.player.at[1]) < 1.3 && separation(next, world.player.at) < .85) continue;
      queue.push({ at: next, first: node.first ?? next });
    }
  }
  return best.first;
}

function visibleResident(world, npc, eye, range, aim) {
  if (!npc.available) return Infinity;
  const offset = npc.at.map((n, i) => n - eye[i] + (i === 1 ? 1.1 : 0));
  const distance = Math.hypot(...offset);
  if (distance >= range) return Infinity;
  if (distance < .01) return distance;
  const direction = offset.map((n) => n / distance);
  if (aim && direction.reduce((dot, n, i) => dot + n * aim[i], 0) < .74) return Infinity;
  return trace(world.cells, eye, direction, distance) ? Infinity : distance;
}

export function nearestResident(world, eye, range = 3, aim) {
  let nearest = null;
  for (const npc of world.npcs) {
    if (npc.profile.hostile) continue;
    const distance = visibleResident(world, npc, eye, range, aim);
    if (distance < range) {
      nearest = npc;
      range = distance;
    }
  }
  return nearest;
}

function alertGuard(world, npc) {
  const player = world.player.at;
  const range = npc.alert ? 9 : 6.5;
  return separation(player, npc.profile.position) < range
    && Math.abs(npc.at[1] - player[1]) < 1.3
    && visibleResident(world, npc, [player[0], player[1] + 1.1, player[2]], range) < range
    && !nearLamp(world, player, 4);
}

function guardStrike(world, npc, dt, onGuardHit) {
  const player = world.player;
  npc.cooldown = Math.max(0, npc.cooldown - dt);
  const distance = separation(npc.at, player.at);
  const midpoint = [(npc.at[0] + player.at[0]) / 2, npc.at[1], (npc.at[2] + player.at[2]) / 2];
  const inReach = npc.alert && distance < 1.5 && Math.abs(npc.at[1] - player.at[1]) < .9
    && walkable(world.cells, midpoint);
  if (!inReach) {
    npc.attackIn = 0;
    return null;
  }
  if (npc.attackIn > 0) {
    npc.attackIn = Math.max(0, npc.attackIn - dt);
    if (npc.attackIn) return null;
    npc.cooldown = 1.7;
    if (onGuardHit) return onGuardHit(npc, player);
    if (player.hurt) return null;
    player.hurt = 1.4;
    player.hp -= 1;
    if (player.hp) return 'hit';
    respawn(world);
    return 'knocked-out';
  }
  if (npc.cooldown) return null;
  npc.attackIn = .85;
  return 'windup';
}

export function stepResidents(scene, dt, eye, aim, { choosePlayer, onGuardHit } = {}) {
  const approaching = choosePlayer ? null : nearestResident(scene, eye, 10, aim);
  let event;
  for (const npc of scene.npcs) {
    if (npc.hp === 0) continue;
    const selected = choosePlayer?.(npc);
    const world = choosePlayer ? { ...scene, player: selected ?? { at: [0, -100, 0] } } : scene;
    const player = world.player.at;
    npc.moving = false;
    const current = cellCenter(npc.at);
    if (!walkable(world.cells, current) || collides(world.cells, npc.at)) {
      const [x, y, z] = current;
      const recovery = [current, ...cardinal.map(([dx, dz]) => [x + dx, y, z + dz])]
        .find((at) => walkable(world.cells, at));
      npc.available = Boolean(recovery);
      if (!recovery) {
        npc.alert = false;
        npc.attackIn = 0;
        continue;
      }
      npc.at = recovery;
      npc.waypoint = null;
    }
    npc.available = true;
    if (npc.profile.hostile) {
      const alert = alertGuard(world, npc);
      if (alert && !npc.alert && !event) event = { kind: 'warning', npc };
      npc.alert = alert;
      const kind = guardStrike(world, npc, dt, onGuardHit);
      if (kind === 'knocked-out') return { kind, npc };
      if (kind === 'hit' || (kind && !event)) event = { kind, npc };
    }
    const engaging = npc.alert || (npc === approaching && Math.abs(npc.at[1] - player[1]) < 1.3);
    if (engaging !== npc.engaging) {
      npc.engaging = engaging;
      npc.retry = 0;
    }
    const stopRange = npc.alert ? 1.35 : 2.2;
    if (engaging && separation(npc.at, player) <= stopRange) {
      npc.yaw = Math.atan2(player[0] - npc.at[0], player[2] - npc.at[2]);
      npc.waypoint = null;
      continue;
    }
    npc.retry = Math.max(0, npc.retry - dt);
    if (npc.waypoint && !walkable(world.cells, npc.waypoint)) npc.waypoint = null;
    if (!npc.waypoint && !npc.retry) {
      const [dx, dz] = patrolStops[npc.patrol];
      const [x, y, z] = npc.profile.position;
      const origin = cellCenter(npc.at);
      npc.waypoint = separation(npc.at, origin) > .001 ? origin
        : residentStep(world, npc, engaging ? player : [x + dx, y, z + dz], engaging ? stopRange : 0);
      if (!npc.waypoint) {
        if (!engaging) npc.patrol = (npc.patrol + 1) % patrolStops.length;
        npc.retry = .45;
      }
    }
    if (!npc.waypoint) continue;
    const [x, y, z] = npc.at;
    const dx = npc.waypoint[0] - x;
    const dz = npc.waypoint[2] - z;
    const range = Math.hypot(dx, dz);
    const speed = npc.alert ? 3.3 : engaging ? 2.55 : 1.65;
    const travel = Math.min(range, dt * speed);
    if (!travel) {
      if (!range) npc.waypoint = null;
      continue;
    }
    const next = [x + dx * travel / range, y, z + dz * travel / range];
    if (collides(world.cells, next) || !walkable(world.cells, next)
      || (Math.abs(y - player[1]) < 1.3 && separation(next, player) < .75)) {
      npc.waypoint = null;
      npc.retry = .25;
      continue;
    }
    npc.at = next;
    npc.yaw = Math.atan2(dx, dz);
    npc.moving = true;
    npc.stride += travel * 9;
    if (travel === range) {
      npc.at = npc.waypoint;
      npc.waypoint = null;
    }
  }
  return event;
}

export function bridgeCell(world, direction) {
  const [px, py, pz] = world.player.at;
  if (!world.player.grounded || direction[1] > -.24) return null;
  const across = Math.abs(direction[0]) > Math.abs(direction[2]);
  const dx = across ? Math.sign(direction[0]) : 0;
  const dz = across ? 0 : Math.sign(direction[2]);
  const y = Math.floor(py - .16);
  let x = Math.floor(px);
  let z = Math.floor(pz);
  if (!world.cells.has(key(x, y, z))) {
    x -= dx;
    z -= dz;
  }
  const edge = across ? (dx > 0 ? x+1-px : px-x) : (dz > 0 ? z+1-pz : pz-z);
  const spot = [x + dx, y, z + dz];
  return edge < .46 && edge > -.32 && inBounds(world.map, ...spot)
    && world.cells.has(key(x, y, z)) && !world.cells.has(key(...spot))
    && !world.cells.has(key(spot[0], y + 1, spot[2])) ? spot : null;
}

export function nearLamp(world, at, radius) {
  const [x, y, z] = at.map(Math.floor);
  for (let cx = x - radius; cx <= x + radius; cx += 1) {
    for (let cz = z - radius; cz <= z + radius; cz += 1) {
      for (let cy = y - 2; cy <= y + 2; cy += 1) {
        if ((cx + 0.5 - at[0]) ** 2 + (cy + 0.5 - at[1]) ** 2 + (cz + 0.5 - at[2]) ** 2 <= radius ** 2
          && world.cells.get(key(cx, cy, cz)) === 'lamp') return true;
      }
    }
  }
  return false;
}

export function stepWisp(world, dt) {
  const p = world.player;
  const toward = p.at.map((n, i) => n - world.wisp[i] + (i === 1 ? .9 : 0));
  const range = Math.hypot(...toward);
  const campDistance = Math.hypot(...p.at.map((n, i) => n - world.map.spawn[i]));
  if (world.lit || range > 22 || range < .01 || campDistance < 4.5) return null;
  const direction = toward.map((n) => n / range);
  if (nearLamp(world, p.at, 4)) {
    const retreat = world.wisp.map((n,i) => n - direction[i] * dt * 1.2);
    if (!world.cells.has(key(...retreat.map(Math.floor)))) world.wisp = retreat;
    return null;
  }
  if (trace(world.cells, world.wisp, direction, Math.max(0, range - .27))) {
    const above = [world.wisp[0], world.wisp[1] + dt * .65, world.wisp[2]];
    if (above[1] < p.at[1] + 3 && !world.cells.has(key(...above.map(Math.floor)))) world.wisp = above;
    return null;
  }
  if (range > 0.75) world.wisp = world.wisp.map((n,i) => n + direction[i] * dt * 1.65);
  if (range < 1.35 && !p.hurt) {
    p.hurt = 1.4;
    p.hp -= 1;
    if (!p.hp) {
      respawn(world);
      return 'knocked-out';
    }
    return 'hit';
  }
  return null;
}
