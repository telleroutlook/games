// Threedog 3.2.2 未单独导出 Heap，升级引擎时检查路径。
import { Heap } from '../node_modules/threedog/core/base/heap.js';

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * A* 寻路。from/to 为 [x, y] 整数格。
 * @param {number} w @param {number} h
 * @param {[number, number]} from @param {[number, number]} to
 * @param {{ walkable: (x: number, y: number) => boolean, cost?: (x: number, y: number) => number, maxNodes?: number }} opts
 * @returns {[number, number][] | null} 含起终点的路径，或不可达时 null
 */
export function findPath(w, h, from, to, opts) {
  const { walkable, cost = () => 1, maxNodes = 20000 } = opts;
  const [sx, sy] = from, [tx, ty] = to;
  if (sx === tx && sy === ty) return walkable(sx, sy) ? [[sx, sy]] : null;
  if (!walkable(tx, ty) || !walkable(sx, sy)) return null;
  const n = w * h;
  const g = new Float64Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const idx = (x, y) => y * w + x;
  const hFn = (x, y) => Math.abs(x - tx) + Math.abs(y - ty);
  const open = new Heap((a, b) => a.f < b.f || (a.f === b.f && a.h < b.h));
  const si = idx(sx, sy);
  g[si] = 0;
  open.push({ i: si, x: sx, y: sy, g: 0, f: hFn(sx, sy), h: hFn(sx, sy) });
  let seen = 0;
  while (open.size) {
    const cur = open.pop();
    if (closed[cur.i]) continue;
    closed[cur.i] = 1;
    if (cur.x === tx && cur.y === ty) {
      const path = [];
      let i = cur.i;
      while (i !== -1) { path.push([i % w, (i / w) | 0]); i = came[i]; }
      return path.reverse();
    }
    if (++seen > maxNodes) return null;
    for (const [dx, dy] of DIRS) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (!walkable(nx, ny)) continue;
      const ni = idx(nx, ny);
      if (closed[ni]) continue;
      const ng = cur.g + cost(nx, ny);
      if (ng < g[ni]) {
        g[ni] = ng; came[ni] = cur.i;
        const hh = hFn(nx, ny);
        open.push({ i: ni, x: nx, y: ny, g: ng, f: ng + hh, h: hh });
      }
    }
  }
  return null;
}

/**
 * 在目标周围找一格可站立且可达的位置（采矿/耕种时目标格本身不可走）。
 * @returns {{ path: [number, number][], stand: [number, number] } | null}
 */
export function findPathAdjacent(w, h, from, target, opts) {
  let best = null, cheapest = Infinity;
  for (const [dx, dy] of DIRS) {
    const ax = target[0] + dx, ay = target[1] + dy;
    if (ax < 0 || ay < 0 || ax >= w || ay >= h) continue;
    const path = findPath(w, h, from, [ax, ay], opts);
    if (!path) continue;
    const weight = path.slice(1).reduce((sum, [x, y]) => sum + (opts.cost?.(x, y) ?? 1), 0);
    if (weight < cheapest) {
      cheapest = weight;
      best = { path, stand: [ax, ay] };
    }
  }
  return best;
}
