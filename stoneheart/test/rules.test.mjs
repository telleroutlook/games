import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, stepGame, digTile, placeBuild, removeBuild, craft, setRole, serialize, deserialize, tileWalkable, STEP } from '../rules.mjs';
import { TILE, BUILD, MAPS } from '../maps.mjs';

const idx = (s, x, y) => y * s.w + x;

test('createGame spring: dimensions, residents, starting resources', () => {
  const s = createGame('spring');
  assert.equal(s.w, 60);
  assert.equal(s.h, 44);
  assert.equal(s.residents.length, 4);
  assert.equal(s.res.stone, 12);
  assert.equal(s.res.grain, 4);
  assert.equal(s.res.amber, 1);
  assert.equal(s.mode, 'goal');
  assert.equal(s.goals.length, 8);
  assert.equal(s.map.id, 'spring');
});

test('createGame ash: distinct map, works', () => {
  const s = createGame('ash');
  assert.equal(s.residents.length, 4);
  assert.equal(s.map.id, 'ash');
  assert.notEqual(s.map.seed, MAPS.spring.seed);
});

test('createGame sandbox mode', () => {
  const s = createGame('spring', { mode: 'sandbox' });
  assert.equal(s.mode, 'sandbox');
});

test('stepGame runs 600 steps without throwing; residents stay valid', () => {
  const s = createGame('spring');
  for (let k = 0; k < 600; k++) stepGame(s, STEP);
  assert.ok(s.time.t > 9.9);
  for (const r of s.residents) {
    assert.ok(r.health >= 0 && r.health <= 100);
    assert.ok(r.hunger >= 0 && r.hunger <= 100);
    assert.ok(Number.isFinite(r.x) && Number.isFinite(r.y));
  }
});

test('residents autonomously mine over time', () => {
  const s = createGame('spring');
  for (let k = 0; k < 1200; k++) stepGame(s, STEP);
  assert.ok(s.stats.dug >= 1, 'a resident should have excavated at least one tile');
});

test('digTile excavates exposed rock and yields', () => {
  const s = createGame('spring');
  const before = s.stats.dug;
  const res = digTile(s, 25, 4); // adjacent to cavern FLOOR at (26,4), SOIL band
  assert.ok(res.ok, res.reason);
  assert.equal(s.terrain[idx(s, 25, 4)], TILE.FLOOR);
  assert.equal(s.stats.dug, before + 1);
  assert.ok(s.res.stone >= 12); // SOIL yields stone
});

test('digTile refuses unexposed rock', () => {
  const s = createGame('spring');
  const res = digTile(s, 5, 20); // deep interior, no FLOOR neighbour
  assert.equal(res.ok, false);
  assert.match(res.reason, /需从已有地面/);
});

test('digTile refuses bedrock', () => {
  const s = createGame('spring');
  const res = digTile(s, 0, 0); // border bedrock
  assert.equal(res.ok, false);
});

test('placeBuild lamp deducts resources and registers', () => {
  const s = createGame('spring');
  const res = placeBuild(s, 30, 4, BUILD.LAMP);
  assert.ok(res.ok, res.reason);
  assert.equal(s.build[idx(s, 30, 4)], BUILD.LAMP);
  assert.equal(s.res.amber, 0);
  assert.equal(s.res.stone, 11);
  assert.equal(s.stats.lamps, 1);
  assert.equal(s.lamps.length, 1);
});

test('placeBuild refuses insufficient resources', () => {
  const s = createGame('spring');
  s.res.stone = 0;
  const res = placeBuild(s, 30, 4, BUILD.BED);
  assert.equal(res.ok, false);
  assert.match(res.reason, /资源不足/);
});

test('placeBuild refuses on unexcavated rock', () => {
  const s = createGame('spring');
  const res = placeBuild(s, 5, 20, BUILD.LAMP);
  assert.equal(res.ok, false);
});

test('removeBuild refunds half cost', () => {
  const s = createGame('spring');
  placeBuild(s, 30, 4, BUILD.BED); // cost stone 5
  const after = s.res.stone; // 12 - 5 = 7
  removeBuild(s, 30, 4);
  assert.equal(s.res.stone, after + 2); // floor(5/2) = 2
  assert.equal(s.build[idx(s, 30, 4)], BUILD.NONE);
});

test('water: spring pool holds water and spring stays active', () => {
  const s = createGame('spring');
  const si = idx(s, 15, 8);
  assert.ok(s.water[si] > 0);
  for (let k = 0; k < 60; k++) stepGame(s, STEP);
  assert.ok(s.water[si] > 3, 'spring should keep producing');
  let wet = 0;
  for (let i = 0; i < s.water.length; i++) if (s.water[i] > 0.5) wet++;
  assert.ok(wet > 10);
});

test('farm irrigated by adjacent water gains moisture and grows', () => {
  const s = createGame('spring');
  // (14,8) is spring-pool FLOOR with water 5; build a farm on it
  assert.equal(s.terrain[idx(s, 14, 8)], TILE.FLOOR);
  s.res.stone = 10;
  const res = placeBuild(s, 14, 8, BUILD.FARM);
  assert.ok(res.ok, res.reason);
  for (let k = 0; k < 600; k++) stepGame(s, STEP); // 10s
  assert.ok(s.moist[idx(s, 14, 8)] > 20, 'moisture should rise near water');
  assert.ok(s.crop[idx(s, 14, 8)] > 0, 'crops should start growing');
});

test('serialize/deserialize round-trip preserves world', () => {
  const s = createGame('spring');
  digTile(s, 25, 4);
  placeBuild(s, 30, 4, BUILD.LAMP);
  for (let k = 0; k < 120; k++) stepGame(s, STEP);
  const save = serialize(s);
  assert.equal(save.version, 1);
  const s2 = deserialize(save);
  assert.equal(s2.terrain[idx(s2, 25, 4)], TILE.FLOOR);
  assert.equal(s2.build[idx(s2, 30, 4)], BUILD.LAMP);
  assert.equal(s2.residents.length, s.residents.length);
  assert.ok(Math.abs(s2.time.t - s.time.t) < 1e-6);
  assert.equal(s2.res.stone, s.res.stone);
  assert.equal(s2.res.amber, s.res.amber);
  assert.equal(s2.stats.dug, s.stats.dug);
  assert.equal(s2.lamps.length, 1);
});

test('deserialize rejects bad version', () => {
  assert.throws(() => deserialize({ version: 2 }), /bad save version/);
});

test('goal 0 completes after digging 12 tiles', () => {
  const s = createGame('spring');
  const tiles = [];
  for (let y = 2; y <= 7; y++) tiles.push([25, y]);
  for (let y = 2; y <= 7; y++) tiles.push([35, y]);
  for (const [x, y] of tiles) assert.ok(digTile(s, x, y).ok);
  assert.ok(s.stats.dug >= 12);
  for (let k = 0; k < 70; k++) stepGame(s, STEP); // >1s triggers checkGoals
  assert.equal(s.goals[0].done, true);
  assert.equal(s.goalIndex, 1);
});

test('gas dig ignites a fuse then explodes', () => {
  const s = createGame('spring');
  s.terrain[idx(s, 25, 7)] = TILE.GAS; // adjacent to cavern (26,7)
  const res = digTile(s, 25, 7);
  assert.ok(res.ok);
  assert.ok(s.fuses.length >= 1, 'fuse should be lit');
  for (let k = 0; k < 200; k++) stepGame(s, STEP); // > 2.5s fuse
  assert.equal(s.stats.explosions, 1);
  assert.equal(s.fuses.length, 0);
});

test('aquifer dig floods', () => {
  const s = createGame('spring');
  s.terrain[idx(s, 25, 6)] = TILE.AQUIFER;
  digTile(s, 25, 6);
  assert.ok(s.water[idx(s, 25, 6)] >= 7, 'breached aquifer should release water');
});

test('craft requires a workshop', () => {
  const s = createGame('spring');
  assert.equal(craft(s, 'pick').ok, false);
  s.stats.workshop = 1;
  s.res.iron = 3; s.res.coal = 2;
  assert.ok(craft(s, 'pick').ok);
  assert.equal(s.crafts.pick, true);
  assert.equal(s.stats.crafts, 1);
});

test('setRole changes a resident role and releases job', () => {
  const s = createGame('spring');
  const r = s.residents[0];
  assert.ok(setRole(s, r.id, 'mine').ok);
  assert.equal(r.role, 'mine');
  assert.equal(setRole(s, r.id, 'nope').ok, false);
});

test('tileWalkable: floor yes, rock no, deep water no', () => {
  const s = createGame('spring');
  assert.ok(tileWalkable(s, 30, 4)); // cavern FLOOR
  assert.equal(tileWalkable(s, 5, 20), false); // unexcavated rock
  s.water[idx(s, 30, 4)] = 5;
  assert.equal(tileWalkable(s, 30, 4), false); // deep water blocks
});

test('event chain: hazard events carry causes', () => {
  const s = createGame('spring');
  s.terrain[idx(s, 25, 7)] = TILE.GAS;
  digTile(s, 25, 7);
  for (let k = 0; k < 200; k++) stepGame(s, STEP);
  const boom = s.events.find((e) => e.cat === '险' && /爆燃/.test(e.text));
  assert.ok(boom, 'explosion event logged');
  assert.ok(boom.causes.length >= 1, 'explosion chains to a cause');
});