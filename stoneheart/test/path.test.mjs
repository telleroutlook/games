import assert from 'node:assert/strict';
import test from 'node:test';
import { findPath, findPathAdjacent } from '../path.mjs';

test('findPath: open grid shortest path', () => {
  const path = findPath(5, 5, [0, 0], [4, 4], { walkable: () => true });
  assert.ok(path);
  assert.deepEqual(path[0], [0, 0]);
  assert.deepEqual(path[path.length - 1], [4, 4]);
  assert.equal(path.length, 9); // Manhattan 8 + endpoints
});

test('findPath: unwalkable target → null', () => {
  const path = findPath(5, 5, [0, 0], [4, 4], { walkable: (x, y) => !(x === 4 && y === 4) });
  assert.equal(path, null);
});

test('findPath: routes around a wall through the gap', () => {
  // vertical wall at x=2 for y<=3; gap at (2,4)
  const walkable = (x, y) => !(x === 2 && y <= 3);
  const path = findPath(5, 5, [0, 2], [4, 2], { walkable });
  assert.ok(path);
  assert.deepEqual(path[path.length - 1], [4, 2]);
  assert.ok(path.some(([x, y]) => x === 2 && y === 4), 'must pass the gap');
});

test('findPath: unreachable → null', () => {
  // fully walled-off target
  const walkable = (x, y) => !(x === 4 && y === 4) && !(x === 3 && y === 4) && !(x === 4 && y === 3);
  const path = findPath(5, 5, [0, 0], [4, 4], { walkable });
  assert.equal(path, null);
});

test('findPathAdjacent: stands next to an unwalkable target', () => {
  const walkable = (x, y) => !(x === 2 && y === 2);
  const res = findPathAdjacent(5, 5, [0, 0], [2, 2], { walkable });
  assert.ok(res);
  const [sx, sy] = res.stand;
  assert.equal(Math.abs(sx - 2) + Math.abs(sy - 2), 1);
  assert.ok(walkable(sx, sy));
  assert.deepEqual(res.path[res.path.length - 1], res.stand);
});

test('findPath: cost function prefers cheap tiles', () => {
  // two routes; the one through y=0 is cheap, y=4 is expensive
  const walkable = () => true;
  const cost = (x, y) => (y === 4 ? 100 : 1);
  const path = findPath(5, 5, [0, 0], [4, 0], { walkable, cost });
  assert.ok(path);
  assert.ok(path.every(([x, y]) => y === 0), 'should stay on the cheap row');
});