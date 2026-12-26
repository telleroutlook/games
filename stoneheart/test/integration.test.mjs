import test from 'node:test';
import assert from 'node:assert/strict';
import { findPathAdjacent } from '../path.mjs';
import { createGame, stepGame, STEP, tileWalkable } from '../rules.mjs';
import { TILE, BUILD } from '../maps.mjs';

test('岩心纪：宁可绕路到矿脉侧面，也不穿过高成本水格', () => {
  const result = findPathAdjacent(4, 3, [0, 1], [3, 1], {
    walkable: (x, y) => x !== 3 || y !== 1,
    cost: (x, y) => (x === 2 && y === 1 ? 9 : 1),
  });
  assert.equal(result.stand[0], 3);
  assert.equal(result.path.length, 5);
});

test('岩层隔水，开渠后水流阻路，邻田受灌，筑坝后退水', () => {
  const s = createGame('spring');
  s.terrain.fill(TILE.SHALE);
  s.water.fill(0);
  s.residents = [];
  const i = 3 * s.w + 3;
  s.terrain[i] = TILE.SPRING;
  s.terrain[i + 2] = TILE.FLOOR;
  s.build[i + 2] = BUILD.FARM;
  const advance = () => { for (let k = 0; k < 1800; k++) stepGame(s, STEP); };
  advance();
  assert.equal(s.water[i + 2], 0);
  s.terrain[i + 1] = TILE.FLOOR;
  advance();
  assert.equal(tileWalkable(s, 4, 3), false);
  assert.ok(s.moist[i + 2] >= 25);
  s.build[i + 1] = BUILD.DAM;
  advance();
  assert.equal(s.water[i + 2], 0);
});