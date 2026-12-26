import { charterBetween, relationsDay, stepFront } from './relations.mjs';
import { life, allocate, release, ageVillage, grow, expedition } from './generations.mjs';
import { charter, citizen, motion, assembly, encounter, produce, plotPriority, forgetPlot } from './society.mjs';

const record = s => text => logEvent(s,'人',text,[]);
export const councilAction = (s,action,value) => motion(s,action,value,record(s));

// 岩心纪 · 规则网络：世界模拟（水、作物、居民、风险、事件链、目标、存档）。
// 纯逻辑，无 DOM / three.js，可在 Node 测试。固定步长 STEP = 1/60（沿用 Threedog core/time/time.js 约定）。
// 寻路复用 ./path.mjs 的 A*（Threedog nav 为 Recast 3D + wasm，不适用纯 Canvas 2D 网格，故自写网格寻路）。

import { MAPS, TILE, BUILD, TERRAIN_PROPS, BUILD_INFO, CRAFTS, TUNING, mulberry32 } from './maps.mjs';
import { findPath, findPathAdjacent } from './path.mjs';

import { meet, nearby, reserve, settle, supply } from './community.mjs';

export const STEP = 1 / 60;
export const DAY_SECONDS = 240;
const WATER_INTERVAL = TUNING.waterTick * STEP; // 0.1s
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// ---- 可序列化随机（mulberry32 单步，状态只是一个整数，便于存档） ----
function rngNext(state) {
  let a = (state.rng = (state.rng + 0x6d2b79f5) >>> 0);
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ---- 创建世界 ----
export function createGame(mapId, opts = {}) {
  const map = MAPS[mapId];
  if (!map) throw new Error('unknown map: ' + mapId);
  const gen = map.generate(map.seed);
  const [w, h] = map.size;
  const n = w * h;
  const state = {
    society: charter(),
    mapId, map, w, h,
    ledger: { days: [], meals: 0, last: 0 },
    terrain: gen.terrain, water: gen.water,
    build: new Uint8Array(n),
    crop: new Float32Array(n), moist: new Float32Array(n),
    flooded: new Uint8Array(n),
    res: { stone: 12, coal: 0, iron: 0, amber: 1, grain: 4 },
    crafts: { pick: false, tools: false, minersLamp: false },
    residents: [],
    stats: { dug: 0, lamps: 0, beds: 0, farms: 0, dams: 0, walls: 0, workshop: 0, crafts: 0, harvests: 0, oresMined: 0, deepest: 0, caveIns: 0, explosions: 0, floods: 0, arrivals: 0, collapses: 0 },
    events: [], nextEventId: 1,
    goals: map.goals.map((def) => ({ def, done: false, doneAt: null })),
    goalIndex: 0, mode: opts.mode === 'sandbox' ? 'sandbox' : 'goal',
    time: { t: 0, day: 1, dayT: 0 },
    waterAcc: 0, goalAcc: 0, dayAcc: 0,
    rng: (map.seed ^ 0x9e3779b9) >>> 0,
    fuses: [], claimed: new Set(), lamps: [],
    lastHazard: null,
    dirty: new Set(), fx: [],
    nextResidentId: 1,
    entrance: gen.entrance,
  };
  state.worlds=[state];
  state.treaty=charterBetween();
  state.village=map.name+'·初岩';
  state.history=[];
  state.petition=null;
  for (const [x, y] of gen.spawn) {
    state.residents.push(makeResident(state, state.nextResidentId++, map.names[state.residents.length], x, y));
  }
  // 初始已深的泉池标记为「已淹」，避免开局把泉眼误计为溃水事件
  for (let i = 0; i < n; i++) if (state.water[i] >= TUNING.deepWater) state.flooded[i] = 1;
  return state;
}

function makeResident(state, id, name, x, y) {
  return {
    ...citizen(), ...life(id,state.time.day), id, name, x: x + 0.5, y: y + 0.5, role: 'auto',
    hunger: 70, energy: 80, mood: 60, health: 100,
    state: 'idle', path: null, pathI: 0, job: null, sleepTarget: -1,
    bed: -1, recoverIn: 0, shock: 0, wanderCd: 0, drowning: false, fleeFrom: null,
  };
}

// ---- 通行性（寻路与移动共用） ----
export function tileWalkable(state, x, y) {
  if (x < 0 || y < 0 || x >= state.w || y >= state.h) return false;
  const i = y * state.w + x;
  const b = state.build[i];
  if (b === BUILD.WORKSHOP || b === BUILD.WALL) return false;
  const t = state.terrain[i];
  if (t === TILE.BEDROCK || t === TILE.SPRING || t === TILE.SEEP) return false;
  if (TERRAIN_PROPS[t] && TERRAIN_PROPS[t].diggable) return false; // 未开凿的岩层
  if (state.water[i] >= TUNING.deepWater) return false;            // 深水阻路
  return true;
}
export function tileCost(state, x, y) {
  const i = y * state.w + x;
  let c = 1;
  if (state.terrain[i] === TILE.RUBBLE) c = 1.6;
  if (state.build[i] === BUILD.DAM) c = 1.8;
  const wv = state.water[i];
  if (wv >= 1 && wv < TUNING.deepWater) c = 1 + wv * 0.3;
  return c;
}
function moveSpeed(state, r) {
  const i = (r.y | 0) * state.w + (r.x | 0);
  let s = TUNING.baseSpeed;
  if (state.terrain[i] === TILE.RUBBLE || state.build[i] === BUILD.DAM) s *= 0.6;
  const wv = state.water[i];
  if (wv >= 1 && wv < TUNING.deepWater) s *= 0.7;
  return s;
}

// ---- 事件（连锁后果：causes 指向前因事件 id，UI 可回溯整条链） ----
function logEvent(state, cat, text, causes = [], tile = null) {
  const ev = { id: state.nextEventId++, t: state.time.t, day: state.time.day, cat, text, causes: causes.filter((c) => c != null), tile };
  state.events.push(ev);
  if (state.events.length > 300) state.events.splice(0, state.events.length - 300);
  return ev.id;
}

// ---- 水模拟（细胞自动机，每 0.1s 一次） ----
function stepWater(state) {
  const { w, h, terrain, water, build } = state;
  const n = w * h;
  // 水源
  for (let i = 0; i < n; i++) {
    const t = terrain[i];
    if (t === TILE.SPRING) water[i] = Math.min(TUNING.maxWater, water[i] + TUNING.springOutput);
    else if (t === TILE.SEEP) water[i] = Math.min(TUNING.maxWater, water[i] + TUNING.seepOutput);
  }
  // 均衡流动（从快照计算，避免顺序偏置）
  const snap = water.slice();
  const delta = new Float32Array(n);
  const blocked = (i) => {
    const b = build[i];
    if (b !== BUILD.NONE && BUILD_INFO[b] && BUILD_INFO[b].blocksWater) return true;
    const t = terrain[i];
    return t !== TILE.FLOOR && t !== TILE.SPRING && t !== TILE.SEEP;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const wi = snap[i];
      if (blocked(i) || wi <= 0.01) continue;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (blocked(j)) continue;
        const diff = wi - snap[j];
        if (diff <= 0.01) continue;
        let f = diff * 0.2;
        if (f > wi * 0.4) f = wi * 0.4;
        delta[i] -= f; delta[j] += f;
      }
    }
  }
  // 渗减 + 更新 + 淹水检测
  let floodedNow = 0;
  for (let i = 0; i < n; i++) {
    let v = water[i] + delta[i];
    if (v > 0) v = Math.max(0, v - TUNING.seepage);
    v = clamp(v, 0, TUNING.maxWater);
    water[i] = v;
    const deep = v >= TUNING.deepWater ? 1 : 0;
    if (deep && !state.flooded[i]) {
      // 新淹水：若淹到农田/建筑，记事件（连锁：溃水→淹田）
      if (build[i] === BUILD.FARM) {
        logEvent(state, '水', '大水淹了农田，岩麦泡水受损', state.lastHazard ? [state.lastHazard.id] : [], [i % w, (i / w) | 0]);
      }
      state.stats.floods++;
    }
    state.flooded[i] = deep;
    floodedNow += deep;
  }
  state.dirty.add(-1); // 水面整体重绘标记
}

// ---- 湿度与作物 ----
function stepMoistCrops(state, dt) {
  const { w, h, terrain, water, build, moist, crop } = state;
  const n = w * h;
  const growRate = TUNING.growRate * (state.crafts.tools ? 1.5 : 1);
  for (let i = 0; i < n; i++) {
    if (build[i] !== BUILD.FARM) continue;
    // 湿度目标：自身水 ×8 + 邻格水 ×4
    const x = i % w, y = (i / w) | 0;
    let target = water[i] * 8;
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      target += water[ny * w + nx] * 4;
    }
    target = clamp(target, 0, 100);
    const m = moist[i];
    moist[i] = m + clamp(target - m, -3 * dt, 3 * dt);
    // 作物生长
    if (water[i] >= TUNING.cropFloodWater) {
      crop[i] = Math.max(0, crop[i] - 2 * dt); // 泡水减产（真正的溃水才淹田，常灌溉不淹）
    } else if (moist[i] >= TUNING.moistNeed) {
      crop[i] = Math.min(100, crop[i] + growRate * dt);
    } else {
      crop[i] = Math.min(100, crop[i] + growRate * TUNING.dryFactor * dt);
    }
  }
}

// ---- 居民：需求、情绪、睡眠、进食 ----
function moodTarget(state, r) {
  let t = 50 - (r.mourning>state.time.day ? 12 : 0) + (r.social || 0) - r.tension + Math.min(5,Math.floor(r.credits/8));
  for (const li of state.lamps) {
    const lx = li % state.w, ly = (li / state.w) | 0;
    if (Math.abs(lx + 0.5 - r.x) <= 5 && Math.abs(ly + 0.5 - r.y) <= 5) { t += 20; break; }
  }
  if (r.hunger < 30) t -= 15;
  if (r.energy < 25) t -= 10;
  if (r.shock > 0) t -= 20;
  if (r.health < 50) t -= 10;
  if (r.state === 'sleep') t += 5;
  if (r.state === 'rest') t -= 10;
  return clamp(t, 0, 100);
}
function freeBed(state, r) {
  for (let i = 0; i < state.build.length; i++) {
    if (state.build[i] !== BUILD.BED) continue;
    if (r.bed === i) continue;
    let taken = false;
    for (const o of state.residents) if (o !== r && o.bed === i) { taken = true; break; }
    if (!taken) return i;
  }
  return -1;
}
function nearestWalkable(state, x, y, maxDist = 12) {
  let best = -1, bestD = Infinity;
  for (let dy = -maxDist; dy <= maxDist; dy++) {
    for (let dx = -maxDist; dx <= maxDist; dx++) {
      const nx = x + dx, ny = y + dy;
      if (!tileWalkable(state, nx, ny)) continue;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = ny * state.w + nx; }
    }
  }
  return best;
}
/** 逃离危险源：找可达且离 from 最远的地面 */
function fleeTarget(state, x, y, from) {
  let best = -1, bestD = -1;
  for (let i = 0; i < state.terrain.length; i++) {
    const tx = i % state.w, ty = (i / state.w) | 0;
    if (!tileWalkable(state, tx, ty)) continue;
    const d = from ? Math.hypot(tx - from[0], ty - from[1]) : Math.hypot(tx - x, ty - y);
    if (d > bestD) { bestD = d; best = i; }
  }
  return best;
}

// ---- 工作：采矿 / 收获 ----
function exposed(state, i) {
  const x = i % state.w, y = (i / state.w) | 0;
  for (const [dx, dy] of DIRS) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= state.w || ny >= state.h) continue;
    const nt = state.terrain[ny * state.w + nx];
    if (nt === TILE.FLOOR || nt === TILE.RUBBLE) return true;
  }
  return false;
}
// 邻格是否有明水（>=1）：居民不凿贴水的格，避免自行溃池、淹自己的巷道。
// 玩家仍可手动凿穿（溃池/淹田是策略与风险的一部分）；含水层溃水另计。
function nearWater(state, i) {
  const x = i % state.w, y = (i / state.w) | 0;
  for (const [dx, dy] of DIRS) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= state.w || ny >= state.h) continue;
    if (state.water[ny * state.w + nx] >= 1) return true;
  }
  return false;
}
function findMineJob(state, r) {
  const from = [clamp(r.x | 0, 0, state.w - 1), clamp(r.y | 0, 0, state.h - 1)];
  const cands = [];
  for (let i = 0; i < state.terrain.length; i++) {
    const t = state.terrain[i];
    const p = TERRAIN_PROPS[t];
    if (!p || !p.diggable) continue;
    if (state.build[i] !== BUILD.NONE || state.claimed.has(i)) continue;
    if (!exposed(state, i)) continue;
    if (nearWater(state, i)) continue; // 不凿贴水的格（护住泉池与灌溉渠）
    const x = i % state.w, y = (i / state.w) | 0;
    const isOre = t === TILE.COAL || t === TILE.IRON || t === TILE.AMBER;
    const dist = Math.abs(x - from[0]) + Math.abs(y - from[1]);
    const score = (isOre ? 0 : 1000) + dist;
    cands.push({ i, x, y, score, isOre, t });
  }
  if (!cands.length) return null;
  cands.sort((a, b) => a.score - b.score);
  const opts = { walkable: (x, y) => tileWalkable(state, x, y), cost: (x, y) => tileCost(state, x, y) };
  // 依次尝试候选（矿优先），跳过不可达的（如孤立洞窟里的矿脉），取首个可抵达者
  for (let k = 0; k < cands.length && k < 24; k++) {
    const c = cands[k];
    const res = findPathAdjacent(state.w, state.h, from, [c.x, c.y], opts);
    if (!res) continue;
    state.claimed.add(c.i);
    return { kind: 'mine', i: c.i, stand: res.stand, path: res.path, progress: 0, ore: c.isOre, tile: c.t };
  }
  return null;
}
function findHarvestJob(state, r) {
  const from = [clamp(r.x | 0, 0, state.w - 1), clamp(r.y | 0, 0, state.h - 1)];
  let best = null;
  for (let i = 0; i < state.build.length; i++) {
    if (state.build[i] !== BUILD.FARM || state.crop[i] < 100 || state.claimed.has(i)) continue;
    const x = i % state.w, y = (i / state.w) | 0;
    const dist = Math.abs(x - from[0]) + Math.abs(y - from[1]) + plotPriority(state,r,i);
    if (!best || dist < best.dist) best = { i, x, y, dist };
  }
  if (!best) return null;
  const path = findPath(state.w, state.h, from, [best.x, best.y], {
    walkable: (x, y) => tileWalkable(state, x, y), cost: (x, y) => tileCost(state, x, y),
  });
  if (!path) return null;
  state.claimed.add(best.i);
  return { kind: 'harvest', i: best.i, stand: [best.x, best.y], path, progress: 0 };
}
function releaseJob(state, r) {
  if (r.job) { state.claimed.delete(r.job.i); r.job = null; }
}
function completeMine(state, r) {
  const i = r.job.i, t = r.job.tile;
  if (state.terrain[i] !== t) { state.claimed.delete(i); r.job = null; r.state = "idle"; return; }
  const p = TERRAIN_PROPS[t];
  produce(state,r,'mine',i,record(state));
  const x = i % state.w, y = (i / state.w) | 0;
  state.terrain[i] = TILE.FLOOR;
  state.dirty.add(i);
  state.stats.dug++;
  state.stats.deepest = Math.max(state.stats.deepest, y);
  if (p.yield) for (const [k, v] of Object.entries(p.yield)) state.res[k] = (state.res[k] || 0) + v;
  // 矿脉与险层记录开凿事件，作为后续风险事件的因（连锁可查）
  const isOre = t === TILE.COAL || t === TILE.IRON || t === TILE.AMBER;
  const isHazard = t === TILE.GRANITE || t === TILE.EMBER || t === TILE.GAS || t === TILE.AQUIFER;
  let mineEv = null;
  if (isOre) {
    state.stats.oresMined++;
    const names = { [TILE.COAL]: '煤', [TILE.IRON]: '铁矿', [TILE.AMBER]: '琥珀' };
    mineEv = logEvent(state, '产', `${r.name} 凿开了${names[t]}（${x},${y}）`, [], [x, y]);
  } else if (isHazard) {
    mineEv = logEvent(state, '产', `${r.name} 开凿了${p.name}（${x},${y}）`, [], [x, y]);
  }
  state.claimed.delete(i);
  r.job = null; r.state = 'idle';
  const causes = mineEv ? [mineEv] : [];
  // 风险结算
  if (t === TILE.GRANITE || t === TILE.EMBER) tryCaveIn(state, i, causes);
  else if (t === TILE.GAS) igniteGas(state, i, causes);
  else if (t === TILE.AQUIFER) breachAquifer(state, i, causes);
}
function completeHarvest(state, r) {
  const i = r.job.i;
  if (state.build[i] !== BUILD.FARM || state.crop[i] < 100) {
    releaseJob(state, r);
    r.state = 'idle';
    return;
  }
  state.crop[i] = 0;
  state.res.grain += TUNING.harvestYield;
  state.stats.harvests++;
  produce(state,r,'farm',i,record(state));
  state.claimed.delete(i);
  r.job = null; r.state = 'idle';
  logEvent(state, '食', `${r.name} 收获了岩麦 ×${TUNING.harvestYield}`, [], [i % state.w, (i / state.w) | 0]);
  state.fx.push({ type: 'harvest', x: i % state.w, y: (i / state.w) | 0, t: state.time.t });
}

// ---- 风险：塌方 / 瓦斯 / 溃水 ----
function tryCaveIn(state, i, causes) {
  if (rngNext(state) >= state.map.caveIn) return null;
  const x = i % state.w, y = (i / state.w) | 0;
  state.terrain[i] = TILE.RUBBLE;
  state.dirty.add(i);
  for (const r of state.residents) {
    if (Math.hypot(r.x - x - 0.5, r.y - y - 0.5) <= 1.5) {
      r.health -= TUNING.caveInDamage; r.shock = 8; r.mood = Math.max(0, r.mood - 10);
      if (r.health <= 0) collapse(state, r);
    }
  }
  state.stats.caveIns++;
  const id = logEvent(state, '险', `塌方！（${x},${y}）碎石封住了去路`, causes, [x, y]);
  state.lastHazard = { id, t: state.time.t };
  state.fx.push({ type: 'cavein', x, y, t: state.time.t });
  return id;
}
function igniteGas(state, i, causes) {
  const x = i % state.w, y = (i / state.w) | 0;
  state.terrain[i] = TILE.FLOOR;
  state.dirty.add(i);
  const fuse = { x, y, t: TUNING.gasFuse, causes };
  state.fuses.push(fuse);
  for (const r of state.residents) {
    if (Math.hypot(r.x - x - 0.5, r.y - y - 0.5) <= 3 && r.state !== 'down') {
      r.state = 'flee'; r.fleeFrom = [x, y]; r.path = null; releaseJob(state, r);
    }
  }
  const id = logEvent(state, '险', `瓦斯囊被凿穿！（${x},${y}）引信点燃，居民四散避让`, causes, [x, y]);
  state.lastHazard = { id, t: state.time.t };
  fuse.causes = [id];
  return id;
}
function breachAquifer(state, i, causes) {
  state.water[i] = TUNING.maxWater;
  const x = i % state.w, y = (i / state.w) | 0;
  const id = logEvent(state, '水', `含水层溃水！（${x},${y}）大水涌出，低处将成泽国`, causes, [x, y]);
  state.lastHazard = { id, t: state.time.t };
  state.fx.push({ type: 'splash', x, y, t: state.time.t });
  return id;
}
function explode(state, f) {
  const { x, y } = f, R = TUNING.blastRadius;
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= state.w || ny >= state.h) continue;
    if (Math.hypot(dx, dy) > R) continue;
    const i = ny * state.w + nx;
    if (TERRAIN_PROPS[state.terrain[i]] && TERRAIN_PROPS[state.terrain[i]].diggable) { state.terrain[i] = TILE.RUBBLE; state.dirty.add(i); }
    if (state.build[i] !== BUILD.NONE) { forgetPlot(state,i); state.build[i] = BUILD.NONE; state.dirty.add(i); }
  }
  for (const r of state.residents) {
    if (Math.hypot(r.x - x - 0.5, r.y - y - 0.5) <= R) {
      r.health -= TUNING.blastDamage; r.shock = 10; r.mood = Math.max(0, r.mood - 15);
      if (r.health <= 0) collapse(state, r);
    }
  }
  state.stats.explosions++;
  state.lamps = state.lamps.filter((li) => state.build[li] === BUILD.LAMP);
  logEvent(state, '险', `瓦斯爆燃！（${x},${y}）方圆 ${R} 格俱成焦土`, f.causes, [x, y]);
  state.fx.push({ type: 'boom', x, y, t: state.time.t });
}
function stepFuses(state, dt) {
  for (let k = state.fuses.length - 1; k >= 0; k--) {
    const f = state.fuses[k];
    f.t -= dt;
    if (f.t <= 0) { explode(state, f); state.fuses.splice(k, 1); }
  }
}
function collapse(state, r) {
  if (r.state === 'down') return;
  r.health = 0; r.state = 'down'; r.nursed = false; r.bed = -1; r.sleepTarget = -1; r.recoverIn = 45; r.path = null; releaseJob(state, r);
  state.stats.collapses++;
  logEvent(state, '人', `${r.name} 伤重倒下，需要静养`, [], [r.x | 0, r.y | 0]);
}

// ---- 居民主循环 ----
function stepResidents(state, dt) {
  for (const r of state.residents) {
    if(r.state==='duty' && state.treaty.status==='war' && state.treaty.front) continue;
    // 需求衰减
    r.hunger = clamp(r.hunger - TUNING.hungerRate * dt, 0, 100);
    if (r.shock > 0) r.shock = Math.max(0, r.shock - dt);
    // 情绪趋近目标
    const mt = moodTarget(state, r);
    r.mood += clamp(mt - r.mood, -2 * dt, 2 * dt);
    // 健康
    const ti = (r.y | 0) * state.w + (r.x | 0);
    const deep = state.water[ti] >= TUNING.drownWater;
    r.exposure = deep || r.hunger<=0 ? (r.exposure||0)+dt : 0;
    if (r.hunger <= 0) r.health -= 3 * dt;
    if (deep) r.health -= 5 * dt;
    if (r.health > 0 && !deep && r.hunger > 30 && r.energy > 20 && r.health < 100) r.health += (r.injuredUntil>state.time.day ? 0.15 : 1) * dt;
    r.health = clamp(r.health, 0, 100);
    if (r.health <= 0 && r.state !== 'down') { collapse(state, r); continue; }
    // 溺水逃离
    if (deep && r.state !== 'down' && r.state !== 'flee') {
      if (!r.drowning) { r.drowning = true; logEvent(state, '水', `${r.name} 被深水围困，正在挣扎`, [], [r.x | 0, r.y | 0]); }
      const safe = nearestWalkable(state, r.x | 0, r.y | 0, 10);
      if (safe >= 0) {
        const path = findPath(state.w, state.h, [r.x | 0, r.y | 0], [safe % state.w, (safe / state.w) | 0], { walkable: (x, y) => y*state.w+x === ti || tileWalkable(state, x, y), cost: (x, y) => tileCost(state, x, y) });
        if (path) { releaseJob(state,r); r.sleepTarget = r.bed = -1; r.state = 'flee'; r.path = path; r.pathI = 1; r.fleeFrom = null; }
      }
      continue;
    }
    if (!deep) r.drowning = false;
    // 进食
    if (r.hunger < TUNING.eatAt && state.res.grain >= 1 && r.state !== 'sleep' && r.state !== 'down') {
      state.ledger.meals++; state.res.grain -= 1; r.hunger = 100;
      if (state.res.grain === 0) logEvent(state, '食', '粮仓见底了，居民开始挨饿', []);
    }
    // 倒下恢复
    if (r.state === 'down') {
      r.recoverIn -= dt;
      if (r.recoverIn <= 0) { r.health = 40; r.state = 'idle'; logEvent(state, '人', `${r.name} 昏倒后苏醒，慢慢恢复了`, []); }
      continue;
    }
    if (r.injuredUntil>state.time.day && !deep && r.state!=='flee') {
      r.energy=Math.min(100,r.energy+dt);
      r.state='infirmary';
      continue;
    }
    if (r.state==='infirmary') r.state='idle';
    if (r.state==='duty') {
      r.duty=(r.duty||0)-dt;
      if(r.duty<=0) r.state='idle';
      continue;
    }
    // 睡眠 / 休息
    if (r.state === 'sleep') {
      r.energy = Math.min(100, r.energy + TUNING.energySleep * dt);
      if (r.energy >= TUNING.sleepUntil) { r.state = 'idle'; r.bed = -1; }
      continue;
    }
    if (r.state === 'rest') {
      r.energy = Math.min(100, r.energy + 1.5 * dt);
      if (r.energy >= 60) r.state = 'idle';
      continue;
    }
    if (r.bed >= 0 && state.build[r.bed] !== BUILD.BED) {
      r.sleepTarget = r.bed = -1;
      r.path = null;
      r.state = 'idle';
    }
    if (r.energy < TUNING.sleepAt && r.sleepTarget < 0 && r.state !== 'sleep' && r.state !== 'down' && r.state !== 'flee') {
      releaseJob(state, r); r.path = null; r.sleepTarget = -1;
      const bed = freeBed(state, r);
      if (bed >= 0) {
        const bx = bed % state.w, by = (bed / state.w) | 0;
        const path = findPath(state.w, state.h, [r.x | 0, r.y | 0], [bx, by], { walkable: (x, y) => tileWalkable(state, x, y), cost: (x, y) => tileCost(state, x, y) });
        if (path) { r.bed = bed; r.state = 'walk'; r.path = path; r.pathI = 1; r.sleepTarget = bed; continue; }
      }
      r.state = 'rest'; continue;
    }
    // 移动
    if (r.state === 'walk' || r.state === 'flee') {
      // 逃离但尚无路径：算一条远离危险源的路
      if (r.state === 'flee' && !r.path) {
        const safe = fleeTarget(state, r.x | 0, r.y | 0, r.fleeFrom);
        if (safe >= 0) {
          const path = findPath(state.w, state.h, [r.x | 0, r.y | 0], [safe % state.w, (safe / state.w) | 0], { walkable: (x, y) => y*state.w+x === ti || tileWalkable(state, x, y), cost: (x, y) => tileCost(state, x, y) });
          if (path && path.length > 1) { r.path = path; r.pathI = 1; }
        }
        if (!r.path) { r.state = 'idle'; r.fleeFrom = null; continue; }
      }
      if (!r.path || r.pathI >= r.path.length) {
        if (r.state === 'flee') { r.state = 'idle'; r.fleeFrom = null; }
        else if (r.job) { r.state = 'work'; }
        else if (r.sleepTarget >= 0) { r.state = 'sleep'; r.sleepTarget = -1; }
        else r.state = 'idle';
        continue;
      }
      const [tx, ty] = r.path[r.pathI];
      const dx = tx + 0.5 - r.x, dy = ty + 0.5 - r.y;
      const d = Math.hypot(dx, dy);
      const sp = moveSpeed(state, r) * dt;
      if (d <= sp) { r.x = tx + 0.5; r.y = ty + 0.5; r.pathI++; }
      else { r.x += (dx / d) * sp; r.y += (dy / d) * sp; }
      // 路径被堵（洪水/塌方）→ 重算
      if (r.pathI < r.path.length && !tileWalkable(state, r.path[r.pathI][0], r.path[r.pathI][1])) {
        const dest = r.path[r.path.length - 1];
        const np = findPath(state.w, state.h, [r.x | 0, r.y | 0], dest, { walkable: (x, y) => tileWalkable(state, x, y), cost: (x, y) => tileCost(state, x, y) });
        if (np) { r.path = np; r.pathI = 1; }
        else {
          releaseJob(state, r); r.path = null; r.state = 'idle'; r.sleepTarget = r.bed = -1;
          if (state.lastHazard && state.time.t - state.lastHazard.t < 30)
            logEvent(state, '人', `${r.name} 的路被堵住了，只好停下`, [state.lastHazard.id], [r.x | 0, r.y | 0]);
        }
      }
      continue;
    }
    // 工作
    if (r.state === 'work' && r.job) {
      const rate = r.job.kind === 'mine'
        ? (1 / (TERRAIN_PROPS[r.job.tile].hardness || 1)) * (state.crafts.pick ? 1.5 : 1) * (r.job.ore && state.crafts.minersLamp ? 1.5 : 1)
        : (state.crafts.tools ? 1.5 : 1);
      const teamwork = r.partner && state.residents.some(b => b.id === r.partner && nearby(r,b) && b.job?.kind === r.job.kind);
      const skill = r.skill[r.job.kind === 'mine' ? 'mine' : 'farm'];
      r.job.progress += rate * Math.max(0.5, 1 - Math.max(0,r.age-60)*0.02) * (1 + skill * 0.02) * dt * 0.5 * (teamwork ? 1.25 : 1) * (r.mood < 35 ? 0.75 : 1);
      r.energy = Math.max(0, r.energy - TUNING.energyWork * dt);
      if (r.job.progress >= 1) {
        if (r.job.kind === 'mine') completeMine(state, r); else completeHarvest(state, r);
      }
      continue;
    }
    // 空闲：找活或闲逛
    r.energy = Math.max(0, r.energy - TUNING.energyIdle * dt);
    r.wanderCd -= dt;
    r.jobCd = Math.max(0, (r.jobCd || 0) - dt);
    if (r.age>=18 && r.jobCd <= 0) {
      if (r.role === 'farm' || r.role === 'auto') {
        const j = findHarvestJob(state, r);
        if (j) { r.job = j; r.state = 'walk'; r.path = j.path; r.pathI = 1; r.sleepTarget = -1; continue; }
      }
      if (r.role === 'mine' || (r.role === 'auto' && state.res.stone < 48)) {
        const j = findMineJob(state, r);
        if (j) { r.job = j; r.state = 'walk'; r.path = j.path; r.pathI = 1; r.sleepTarget = -1; continue; }
      }
      r.jobCd = 0.6; // 一时没找到活，稍后再试（避免每帧寻路）
    }
    if (r.wanderCd <= 0) {
      r.wanderCd = 10 + rngNext(state) * 8;
      const lamp = state.lamps[r.id % state.lamps.length];
      const [cx,cy] = lamp == null ? state.entrance : [lamp % state.w, Math.floor(lamp/state.w)];
      const offset = () => Math.floor(rngNext(state)*5)-2;
      const spot = nearestWalkable(state, cx+offset(), cy+offset(), 3);
      if (spot >= 0) {
        const path = findPath(state.w, state.h, [r.x | 0, r.y | 0], [spot % state.w, (spot / state.w) | 0], { walkable: (x, y) => tileWalkable(state, x, y), cost: (x, y) => tileCost(state, x, y) });
        if (path && path.length > 1) { r.state = 'walk'; r.path = path; r.pathI = 1; r.job = null; }
      }
    }
  }
}

// ---- 每日：人口增长 ----
export function dailyNeed(population) {
  return population * DAY_SECONDS * TUNING.hungerRate / (100 - TUNING.eatAt);
}

// 收成可能集中在同一天，再用现有田地的生产上限校验迁入条件。
export function capacity(state) {
  let farms = 0;
  for (let i = 0; i < state.build.length; i++) {
    if (state.build[i] === BUILD.FARM && state.water[i] < TUNING.deepWater)
      farms += state.moist[i] >= TUNING.moistNeed ? 1 : TUNING.dryFactor;
  }
  return farms * DAY_SECONDS * TUNING.growRate * TUNING.harvestYield / 100 * (state.crafts.tools ? 1.5 : 1);
}

function dailyCheck(state) {
  ageVillage(state,record(state));
  assembly(state,record(state));
  settle(state, TUNING.harvestYield);
  const excess = state.res.grain - reserve(state);
  if (excess > 0) {
    const lost = Math.ceil(excess / 2);
    state.res.grain -= lost;
    logEvent(state, '食', '超出干燥储位，岩麦霉变 ×' + lost, []);
  }
  const supported=n=>state.ledger.days.length>=2 && Math.min(supply(state),capacity(state))>=dailyNeed(n) && state.res.grain>=n;
  const reserved=grow(state,supported,makeResident,record(state));
  const plan=expedition(state);
  if (plan) {
    const since=state.petition?.leader===plan.leader ? state.petition.since : state.time.day;
    state.petition={leader:plan.leader,since,text:plan.text+' 持续三年后自行迁出。'};
    if(since===state.time.day) record(state)(plan.text);
    if(state.time.day-since>=3) divide(state);
  } else state.petition=null;
  if (reserved || state.residents.length >= TUNING.popCap) return;
  if (state.residents.length>=4 && state.time.day%3!==0) return;
  let beds = 0;
  for (let i = 0; i < state.build.length; i++) if (state.build[i] === BUILD.BED) beds++;
  const freeBeds = beds - state.residents.length;
  const mood = state.residents.length ? state.residents.reduce((a, r) => a + r.mood, 0) / state.residents.length : 0;
  const demand = dailyNeed(state.residents.length + 1);
  if (freeBeds >= 1 && state.ledger.days.length >= 3 && Math.min(supply(state), capacity(state)) >= demand &&
       state.res.grain >= state.residents.length + 2 && state.residents.every(r => r.hunger >= 25 && r.state !== "down") && mood >= TUNING.arriveMood) {
    const id=allocate(state);
    const name=state.map.names[id-1] || `旅人${id}`;
    const [ex, ey] = state.entrance;
    state.residents.push(makeResident(state, id, name, ex, ey));
    state.residents.at(-1).immigrant = true;
    state.stats.arrivals++;
    logEvent(state, '人', `新居民${name}循着灯火加入了聚落`, []);
  }
}

// ---- 目标 ----
function checkGoals(state) {
  if (state.mode !== 'goal') return;
  const g = state.goals[state.goalIndex];
  if (!g || g.done) return;
  if (g.def.check(state)) {
    g.done = true; g.doneAt = state.time.t;
    for (const [k, v] of Object.entries(g.def.reward || {})) state.res[k] = (state.res[k] || 0) + v;
    logEvent(state, '标', `目标达成：${g.def.text} —— ${g.def.desc}`, []);
    state.goalIndex++;
    if (state.goalIndex >= state.goals.length) logEvent(state, '标', '所有目标达成！洞窟从此安定，可继续沙盒经营。', []);
  }
}

// ---- 主步进 ----
export function stepGame(state, dt) {
  // 只推进本步开始时存在的聚落，避免新村在成立当天多走一帧。
  const count=state.worlds.length;
  const before=state.time.day;
  for(let i=0;i<count;i++) {
    const w=state.worlds[i];
    tick(w,dt);
    if(w!==state) w.fx.length=0;
  }
  if(count===2 && state.treaty.status==='war') {
    const outcome=stepFront(state.worlds[0],dt);
    if(outcome) for(const w of state.worlds) logEvent(w,'人',outcome,[]);
  }
  if(count===2 && before!==state.time.day) {
    const home=state.worlds[0];
    const previous=home.treaty.log[0];
    relationsDay(home);
    if(home.treaty.log[0]!==previous)
      for(const w of state.worlds) logEvent(w,'人',home.treaty.log[0],[]);
  }
}
function tick(state,dt) {
  const interval = Math.floor(state.time.t / 20);
  state.time.t += dt;
  if (Math.floor(state.time.t / 20) !== interval) {
    meet(state, record(state), tileWalkable);
    encounter(state, tileWalkable, record(state));
  }
  state.time.dayT += dt;
  if (state.time.dayT >= DAY_SECONDS) { state.time.dayT -= DAY_SECONDS; state.time.day++; dailyCheck(state); }
  state.waterAcc += dt;
  while (state.waterAcc >= WATER_INTERVAL) { state.waterAcc -= WATER_INTERVAL; stepWater(state); }
  stepMoistCrops(state, dt);
  stepFuses(state, dt);
  stepResidents(state, dt);
  state.goalAcc += dt;
  if (state.goalAcc >= 1) { state.goalAcc = 0; checkGoals(state); }
}

// ---- 玩家动作 ----
export function digTile(state, x, y) {
  if (x < 0 || y < 0 || x >= state.w || y >= state.h) return { ok: false, reason: '越界' };
  const i = y * state.w + x;
  const t = state.terrain[i];
  const p = TERRAIN_PROPS[t];
  if (!p || !p.diggable) return { ok: false, reason: '无法开凿' };
  if (state.build[i] !== BUILD.NONE) return { ok: false, reason: '先拆除建筑' };
  if (!exposed(state, i)) return { ok: false, reason: '需从已有地面开凿' };
  state.terrain[i] = TILE.FLOOR;
  state.dirty.add(i);
  state.stats.dug++;
  if ([TILE.COAL, TILE.IRON, TILE.AMBER].includes(t)) state.stats.oresMined++;
  state.stats.deepest = Math.max(state.stats.deepest, y);
  if (p.yield) for (const [k, v] of Object.entries(p.yield)) state.res[k] = (state.res[k] || 0) + v;
  state.fx.push({ type: 'dig', x, y, t: state.time.t });
  const causes = [];
  if (t === TILE.GRANITE || t === TILE.EMBER) tryCaveIn(state, i, causes);
  else if (t === TILE.GAS) igniteGas(state, i, causes);
  else if (t === TILE.AQUIFER) breachAquifer(state, i, causes);
  return { ok: true };
}
export function placeBuild(state, x, y, buildId) {
  if (x < 0 || y < 0 || x >= state.w || y >= state.h) return { ok: false, reason: '越界' };
  const i = y * state.w + x;
  if (state.terrain[i] !== TILE.FLOOR) return { ok: false, reason: '需建在已开凿的地面上' };
  if (state.build[i] !== BUILD.NONE) return { ok: false, reason: '此处已有建筑' };
  const info = BUILD_INFO[buildId];
  if (!info) return { ok: false, reason: '未知建筑' };
  for (const [k, v] of Object.entries(info.cost)) if ((state.res[k] || 0) < v) return { ok: false, reason: `资源不足（需${v}${k === 'stone' ? '石料' : k === 'coal' ? '煤炭' : k === 'iron' ? '铁矿' : k === 'amber' ? '琥珀' : '岩麦'}）` };
  for (const [k, v] of Object.entries(info.cost)) state.res[k] -= v;
  state.build[i] = buildId;
  state.dirty.add(i);
  if (buildId === BUILD.LAMP) { state.stats.lamps++; state.lamps.push(i); }
  if (buildId === BUILD.BED) state.stats.beds++;
  if (buildId === BUILD.FARM) { state.stats.farms++; state.crop[i] = 0; state.moist[i] = 0; }
  if (buildId === BUILD.DAM) state.stats.dams++;
  if (buildId === BUILD.WALL) state.stats.walls++;
  if (buildId === BUILD.WORKSHOP) state.stats.workshop++;
  logEvent(state, '建', `建成了${info.name}（${x},${y}）`, []);
  state.fx.push({ type: 'build', x, y, t: state.time.t });
  return { ok: true };
}
export function removeBuild(state, x, y) {
  if (x < 0 || y < 0 || x >= state.w || y >= state.h) return { ok: false, reason: '越界' };
  const i = y * state.w + x;
  const b = state.build[i];
  if (b === BUILD.NONE) return { ok: false, reason: '此处无建筑' };
  const info = BUILD_INFO[b];
  for (const [k, v] of Object.entries(info.cost)) state.res[k] = (state.res[k] || 0) + Math.floor(v / 2);
  forgetPlot(state,i); state.build[i] = BUILD.NONE;
  state.dirty.add(i);
  if (b === BUILD.LAMP) { state.stats.lamps--; state.lamps = state.lamps.filter((li) => li !== i); }
  if (b === BUILD.BED) state.stats.beds--;
  if (b === BUILD.FARM) { state.stats.farms--; state.crop[i] = state.moist[i] = 0; }
  if (b === BUILD.DAM) state.stats.dams--;
  if (b === BUILD.WALL) state.stats.walls--;
  if (b === BUILD.WORKSHOP) state.stats.workshop--;
  for (const r of state.residents) if (r.bed === i) { r.bed = -1; if (r.state === 'sleep') r.state = 'idle'; }
  logEvent(state, '建', `拆除了${info.name}（${x},${y}），回收了半数石料`, []);
  return { ok: true };
}
export function craft(state, craftId) {
  const c = CRAFTS[craftId];
  if (!c) return { ok: false, reason: '未知锻造' };
  if (state.crafts[craftId]) return { ok: false, reason: '已锻造' };
  if (state.stats.workshop < 1) return { ok: false, reason: '需先建成工坊' };
  for (const [k, v] of Object.entries(c.cost)) if ((state.res[k] || 0) < v) return { ok: false, reason: '资源不足' };
  for (const [k, v] of Object.entries(c.cost)) state.res[k] -= v;
  state.crafts[craftId] = true;
  state.stats.crafts++;
  logEvent(state, '建', `工坊锻造了${c.name}：${c.desc}`, []);
  return { ok: true };
}
export function setRole(state, residentId, role) {
  const r = state.residents.find((x) => x.id === residentId);
  if (!r) return { ok: false, reason: '无此居民' };
  if (r.state==='duty') return {ok:false,reason:'出征期间不能调岗'};
  if (r.age<18) return {ok:false,reason:'成年后才能分工'};
  if (!['auto', 'farm', 'mine'].includes(role)) return { ok: false, reason: '未知分工' };
  r.role = role;
  releaseJob(state, r);
  if (r.state === 'work' || r.state === 'walk') r.state = 'idle';
  return { ok: true };
}

// ---- 存档（version 1，windward 式 serialize/deserialize） ----
export function serialize(state) {
  const save=saveVillage(state);
  save.treaty=structuredClone(state.treaty);
  save.selected=state.worlds.indexOf(state);
  save.others=state.worlds.filter(w=>w!==state).map(saveVillage);
  return save;
}
function saveVillage(state) {
  const base = state.map.generate(state.map.seed);
  const edits = [];
  for (let i = 0; i < state.terrain.length; i++) {
    if (state.terrain[i] !== base.terrain[i] || state.build[i] !== BUILD.NONE) edits.push([i, state.terrain[i], state.build[i]]);
  }
  const r1 = (v) => Math.round(v * 100) / 100;
  return {
    village:state.village, history:structuredClone(state.history), petition:structuredClone(state.petition),
    version: 1, society: structuredClone(state.society), ledger: structuredClone(state.ledger), mapId: state.mapId, mode: state.mode,
    t: state.time.t, day: state.time.day, dayT: state.time.dayT, rng: state.rng,
    res: { ...state.res }, crafts: { ...state.crafts }, stats: { ...state.stats },
    edits,
    water: Array.from(state.water, r1),
    moist: Array.from(state.moist, r1),
    crop: Array.from(state.crop, r1),
    residents: state.residents.map((r) => ({ ...structuredClone(r), path: null, job: r.job ? { ...r.job, path: null } : null })),
    goalIndex: state.goalIndex, goalsDone: state.goals.map((g) => g.done),
    events: state.events.slice(-100), nextEventId: state.nextEventId, nextResidentId: state.nextResidentId,
    fuses: state.fuses.map((f) => ({ ...f })),
  };
}
export function deserialize(save) {
  const selected=loadVillage(save);
  const worlds=(save.others||[]).map(loadVillage);
  worlds.splice(save.selected||0,0,selected);
  const treaty=structuredClone(save.treaty||charterBetween());
  for(const w of worlds) { w.worlds=worlds; w.treaty=treaty; }
  return selected;
}
function loadVillage(save) {
  if (!save || save.version !== 1) throw new Error('bad save version');
  const state = createGame(save.mapId, { mode: save.mode });
  const base = state.map.generate(state.map.seed);
  for (const [i, t, b] of save.edits) { state.terrain[i] = t; state.build[i] = b; }
  state.water = Float32Array.from(save.water);
  state.moist = Float32Array.from(save.moist);
  state.crop = Float32Array.from(save.crop);
  state.res = { ...save.res }; state.crafts = { ...save.crafts }; state.stats = { ...save.stats };
  state.time = { t: save.t, day: save.day, dayT: save.dayT };
  state.ledger = save.ledger || { days: [], meals: 0, last: save.stats.harvests * TUNING.harvestYield };
  state.rng = save.rng;
  state.village=save.village || state.village;
  state.history=structuredClone(save.history||[]);
  state.petition=structuredClone(save.petition||null);
  state.society = structuredClone(save.society || charter());
  state.residents = save.residents.map((r) => ({ ...citizen(), ...life(r.id,save.day), ...structuredClone(r), path: null, pathI: 0, job: null, sleepTarget: -1, bed: r.state === 'sleep' ? r.bed : -1, state: ['walk','work','flee'].includes(r.state) ? 'idle' : r.state }));
  state.goals.forEach((g, k) => { g.done = save.goalsDone[k]; g.doneAt = g.done ? save.t : null; });
  state.goalIndex = save.goalIndex;
  state.events = save.events; state.nextEventId = save.nextEventId; state.nextResidentId = save.nextResidentId;
  state.fuses = save.fuses;
  state.lamps = [];
  for (let i = 0; i < state.build.length; i++) if (state.build[i] === BUILD.LAMP) state.lamps.push(i);
  state.claimed = new Set();
  state.dirty = new Set(); state.fx = []; state.lastHazard = null;
  state.waterAcc = 0; state.goalAcc = 0;
  return state;
}
export function divide(s) {
  const plan=expedition(s);
  if(!plan || s.petition?.leader!==plan.leader) return null;
  const {group,stone,grain,farms}=plan;
  const out=createGame(s.mapId,{mode:'sandbox'});
  const gen=s.map.generate(s.map.seed+101);
  out.terrain=gen.terrain;
  out.water=gen.water;
  out.rng^=101;
  out.village=s.map.name+'·远灯';
  out.time={...s.time};
  out.nextResidentId=s.nextResidentId;
  out.res={stone,grain,coal:0,iron:0,amber:0};
  for(let j=0;j<group.length;j++) placeBuild(out,27+j,6,BUILD.BED);
  for(let j=0;j<farms;j++) placeBuild(out,27+j,5,BUILD.FARM);
  s.res.stone-=stone;
  s.res.grain-=grain;
  release(s,group,record(s));
  out.residents=group;
  for(const [j,r] of group.entries()) {
    Object.assign(r,{x:27.5+j,y:4.5,job:null,path:null,state:'idle',bed:-1,sleepTarget:-1,
      role:'auto',partner:null,tension:0,jobCd:0,drowning:false});
    if(!group.some(b=>b.id===r.mentor)) { r.mentor=null; r.lessons=0; }
  }
  s.petition=null;
  out.treaty=s.treaty;
  out.worlds=s.worlds;
  out.worlds.push(out);
  const text=group.map(r=>r.name).join('、')+' 携 '+stone+' 石料和 '+grain+' 岩麦迁往 '+out.village+'，独立经营';
  record(s)(text); record(out)(text);
  return out;
}
