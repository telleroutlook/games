// 岩心纪 · 地图与定义： tile 语义、建筑、配方、资源、调参，以及两张独立地图（涌泉洞 / 灰烬脊）的确定性生成、
// 居民名池与目标链。纯数据 + 纯函数，可在 Node 测试（无 DOM、无 three.js）。

/** 确定性随机（mulberry32）：同一 seed 永远生成同一张洞，便于测试与「重开」复现 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- tile 语义 ----
export const TILE = {
  BEDROCK: 0, SOIL: 1, SHALE: 2, GRANITE: 3, RUBBLE: 4, FLOOR: 5,
  SPRING: 6, SEEP: 7, COAL: 8, IRON: 9, AMBER: 10, AQUIFER: 11, GAS: 12, EMBER: 13,
};

/** 每种岩层：名称、开凿耗时（秒）、产出、是否可凿、基础是否可走（水/建筑再修正） */
export const TERRAIN_PROPS = {
  [TILE.BEDROCK]: { name: '基岩', hardness: Infinity, diggable: false, walkable: false, desc: '洞窟的骨架，无法开凿。' },
  [TILE.SOIL]: { name: '表层土', hardness: 0.5, diggable: true, walkable: false, yield: { stone: 1 }, desc: '松软的浅层，一镐即开。' },
  [TILE.SHALE]: { name: '青页岩', hardness: 0.9, diggable: true, walkable: false, yield: { stone: 1 }, desc: '深蓝的层岩，藏着煤巷。' },
  [TILE.GRANITE]: { name: '辉岩', hardness: 1.7, diggable: true, walkable: false, yield: { stone: 2 }, desc: '最深的硬岩，石料多，但易塌方。' },
  [TILE.EMBER]: { name: '灰烬岩', hardness: 1.2, diggable: true, walkable: false, yield: { stone: 1 }, desc: '灰脊的烧结岩，瓦斯囊藏身其中。' },
  [TILE.RUBBLE]: { name: '塌方碎石', hardness: 0.7, diggable: true, walkable: true, yield: null, desc: '塌方留下的碎石，清理后可通行。' },
  [TILE.FLOOR]: { name: '地面', hardness: Infinity, diggable: false, walkable: true, desc: '已开凿的地面。' },
  [TILE.SPRING]: { name: '涌泉', hardness: Infinity, diggable: false, walkable: false, desc: '不断涌水的泉眼。' },
  [TILE.SEEP]: { name: '渗水', hardness: Infinity, diggable: false, walkable: false, desc: '缓缓渗水的水眼。' },
  [TILE.COAL]: { name: '煤巷', hardness: 1.2, diggable: true, walkable: false, yield: { coal: 2 }, desc: '黑色的煤 seam，工坊的燃料。' },
  [TILE.IRON]: { name: '铁脉', hardness: 1.8, diggable: true, walkable: false, yield: { iron: 2 }, desc: '锈色的铁脉，工具的原料。' },
  [TILE.AMBER]: { name: '琥珀晶洞', hardness: 1.0, diggable: true, walkable: false, yield: { amber: 1 }, desc: '暖光的晶洞，灯与心情的来源。' },
  [TILE.AQUIFER]: { name: '含水层', hardness: 1.1, diggable: true, walkable: false, yield: { stone: 1 }, desc: '潮湿的岩层——凿穿会溃水！' },
  [TILE.GAS]: { name: '瓦斯囊', hardness: 1.0, diggable: true, walkable: false, yield: { stone: 1 }, desc: '冒泡的岩层——凿穿会爆燃！' },
};

// ---- 建筑 ----
export const BUILD = { NONE: 0, LAMP: 1, FARM: 2, BED: 3, WORKSHOP: 4, DAM: 5, WALL: 6 };

export const BUILD_INFO = {
  [BUILD.LAMP]: { name: '琥珀灯', cost: { stone: 1, amber: 1 }, walkable: true, blocksWater: true, light: 5.5, desc: '暖黄的灯火，照亮洞窟、安抚心情。' },
  [BUILD.FARM]: { name: '农田', cost: { stone: 4 }, walkable: true, blocksWater: false, desc: '开垦的田垄，种着岩麦。旱田以 52% 速度生长，灌溉可提速。' },
  [BUILD.BED]: { name: '床', cost: { stone: 5 }, walkable: true, blocksWater: true, desc: '居民的睡处，恢复精力。一床一人。' },
  [BUILD.WORKSHOP]: { name: '工坊', cost: { stone: 8, coal: 3 }, walkable: false, blocksWater: true, desc: '锻造工具的炉火，消耗煤炭。' },
  [BUILD.DAM]: { name: '水坝', cost: { stone: 3 }, walkable: true, blocksWater: true, slow: true, desc: '挡水的石坝，居民可翻越（较慢）。' },
  [BUILD.WALL]: { name: '石墙', cost: { stone: 2 }, walkable: false, blocksWater: true, desc: '封闭房间的石墙，挡水也挡人。' },
};

export const RESOURCES = ['stone', 'coal', 'iron', 'amber', 'grain'];
export const RESOURCE_NAMES = { stone: '石料', coal: '煤炭', iron: '铁矿', amber: '琥珀', grain: '岩麦' };

// ---- 工坊锻造（全局升级，各一次） ----
export const CRAFTS = {
  pick: { name: '铁镐', cost: { iron: 3, coal: 2 }, desc: '开凿速度 +50%（玩家与矿工）。' },
  tools: { name: '农具', cost: { iron: 2, coal: 1 }, desc: '农作速度 +50%（整地与收获）。' },
  minersLamp: { name: '矿灯', cost: { iron: 2, amber: 1 }, desc: '矿工采掘速度 +50%。' },
};

// ---- 调参 ----
export const TUNING = {
  waterTick: 6,            // 水模拟每 6 个固定步跑一次（1x 下 10Hz）
  springOutput: 2.0,       // 涌泉每水 tick 注入量
  seepOutput: 0.8,         // 渗水每水 tick 注入量
  seepage: 0.045,          // 每水 tick 每格自然渗减
  maxWater: 8,
  deepWater: 4,            // 水深 >= 4 不可通行（溺水风险）
  drownWater: 5,           // 水深 >= 5 开始溺水
  cropFloodWater: 7,       // 水深 >= 7 作物泡水减产（高于泉池常水位 ~6.4，低于溃水 8）
  growRate: 0.55,          // 岩麦基础生长/秒（湿度达标时）
  dryFactor: 0.52,        // 旱田生长倍率
  moistNeed: 25,           // 全速生长所需湿度
  harvestYield: 3,         // 每次收获岩麦数
  hungerRate: 0.28,        // 饥饿/秒（满→空约 1.5 天）
  energyWork: 0.35,        // 工作/行走时精力/秒
  energyIdle: 0.10,
  energySleep: 4.0,        // 睡眠恢复/秒
  eatAt: 40,               // 低于此饥饿且有余粮即进食
  sleepAt: 22,             // 低于此精力即找床
  sleepUntil: 95,
  baseSpeed: 2.2,          // 居民基础移速（格/秒）
  caveInSpring: 0.05,      // 涌泉洞辉岩塌方率
  caveInAsh: 0.12,         // 灰烬脊塌方率
  gasFuse: 2.5,            // 瓦斯爆燃引信（秒）
  blastRadius: 2.5,
  blastDamage: 40,
  caveInDamage: 15,
  popCap: 10,
  arriveMood: 55,          // 吸引新居民所需平均情绪
};

// ---- 目标链辅助查询（goal 函数用，duck-typed 读取 state） ----
function eachFarm(s, fn) {
  for (let i = 0; i < s.terrain.length; i++) if (s.build[i] === BUILD.FARM) fn(i, i % s.w, (i / s.w) | 0);
}
function bestFarmMoist(s) { let m = 0; eachFarm(s, (i) => { m = Math.max(m, s.moist[i]); }); return m; }
function anyFarmMoist(s, t) { let ok = false; eachFarm(s, (i) => { if (s.moist[i] >= t) ok = true; }); return ok; }
function bestDamPond(s) {
  let best = 0;
  for (let i = 0; i < s.terrain.length; i++) {
    if (s.build[i] !== BUILD.DAM) continue;
    const x = i % s.w, y = (i / s.w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= s.w || ny >= s.h) continue;
      best = Math.max(best, s.water[ny * s.w + nx]);
    }
  }
  return best;
}
function anyDamPond(s, t) { return bestDamPond(s) >= t; }
function avgMood(s) {
  if (!s.residents.length) return 0;
  return s.residents.reduce((a, r) => a + r.mood, 0) / s.residents.length;
}

// ---- 地图生成 ----
const W = 60, H = 44;

function fillStrata(terrain, bands) {
  for (let y = 0; y < H; y++) {
    let t = bands[bands.length - 1][1];
    for (const [end, id] of bands) { if (y < end) { t = id; break; } }
    for (let x = 0; x < W; x++) terrain[y * W + x] = t;
  }
}
function border(terrain, rng, pillars) {
  for (let x = 0; x < W; x++) { terrain[x] = TILE.BEDROCK; terrain[(H - 1) * W + x] = TILE.BEDROCK; }
  for (let y = 0; y < H; y++) { terrain[y * W] = TILE.BEDROCK; terrain[y * W + W - 1] = TILE.BEDROCK; }
  for (let k = 0; k < pillars; k++) {
    const x = 3 + ((rng() * (W - 6)) | 0), y = 3 + ((rng() * (H - 6)) | 0);
    terrain[y * W + x] = TILE.BEDROCK;
    if (rng() < 0.5 && x + 1 < W - 1) terrain[y * W + x + 1] = TILE.BEDROCK;
  }
}
function carve(terrain, water, x0, y0, x1, y1, level = 0) {
  for (let y = Math.max(1, y0); y <= Math.min(H - 2, y1); y++)
    for (let x = Math.max(1, x0); x <= Math.min(W - 2, x1); x++) {
      const i = y * W + x;
      terrain[i] = TILE.FLOOR;
      if (level > 0) water[i] = Math.max(water[i], level);
    }
}
function blob(terrain, rng, type, cx, cy, count, bandOk) {
  let placed = 0, guard = 0;
  const cells = [[cx, cy]];
  while (placed < count && guard++ < 200) {
    const [bx, by] = cells[(rng() * cells.length) | 0];
    const x = bx + ((rng() * 3) | 0) - 1, y = by + ((rng() * 3) | 0) - 1;
    if (x < 2 || y < 2 || x >= W - 2 || y >= H - 2) continue;
    const i = y * W + x;
    if (bandOk && !bandOk(terrain[i])) continue;
    if (terrain[i] === TILE.FLOOR || terrain[i] === TILE.BEDROCK) continue;
    terrain[i] = type; cells.push([x, y]); placed++;
  }
}
function scatter(terrain, rng, type, count, bandOk) {
  let placed = 0, guard = 0;
  while (placed < count && guard++ < 800) {
    const x = 2 + ((rng() * (W - 4)) | 0), y = 2 + ((rng() * (H - 4)) | 0);
    const i = y * W + x;
    if (bandOk && !bandOk(terrain[i])) continue;
    if (terrain[i] === TILE.FLOOR || terrain[i] === TILE.BEDROCK) continue;
    terrain[i] = type; placed++;
  }
}
const inBand = (lo, hi) => (t) => t >= lo && t <= hi;

function generateSpring(seed) {
  const rng = mulberry32(seed);
  const terrain = new Uint8Array(W * H), water = new Float32Array(W * H);
  fillStrata(terrain, [[11, TILE.SOIL], [27, TILE.SHALE], [H, TILE.GRANITE]]);
  border(terrain, rng, 9);
  // 起始洞窟（入口附近）
  carve(terrain, water, 26, 2, 34, 7);
  // 涌泉 + 水潭 + 短渠（左上）
  const sx = 15, sy = 8;
  terrain[sy * W + sx] = TILE.SPRING;
  carve(terrain, water, sx - 2, sy - 2, sx + 2, sy + 2, 5);
  terrain[sy * W + sx] = TILE.SPRING;
  for (let y = sy + 3; y < sy + 9; y++) {           // 向南的引水渠
    const i = y * W + sx;
    if (terrain[i] !== TILE.BEDROCK) { terrain[i] = TILE.FLOOR; water[i] = 3; }
    if (terrain[i] !== TILE.BEDROCK) { const j = i + 1; if (terrain[j] !== TILE.BEDROCK) { terrain[j] = TILE.FLOOR; water[j] = 2; } }
  }
  // 天然小洞
  for (let k = 0; k < 5; k++) {
    const cx = 4 + ((rng() * (W - 8)) | 0), cy = 12 + ((rng() * (H - 16)) | 0);
    carve(terrain, water, cx - 1, cy - 1, cx + 1, cy + 1);
  }
  // 矿脉：煤（页岩带）、铁（辉岩带）、琥珀（近泉 + 散布）
  const shale = inBand(TILE.SHALE, TILE.SHALE), granite = inBand(TILE.GRANITE, TILE.GRANITE);
  for (let k = 0; k < 5; k++) blob(terrain, rng, TILE.COAL, 6 + ((rng() * (W - 12)) | 0), 13 + ((rng() * 12) | 0), 5, shale);
  for (let k = 0; k < 4; k++) blob(terrain, rng, TILE.IRON, 6 + ((rng() * (W - 12)) | 0), 30 + ((rng() * 10) | 0), 4, granite);
  for (let k = 0; k < 4; k++) blob(terrain, rng, TILE.AMBER, 6 + ((rng() * (W - 12)) | 0), 14 + ((rng() * 24) | 0), 3, (t) => t === TILE.SHALE || t === TILE.GRANITE);
  blob(terrain, rng, TILE.AMBER, sx + 3, sy + 1, 3, (t) => t === TILE.SHALE || t === TILE.GRANITE);
  // 含水层（潮湿、可见的风险）
  scatter(terrain, rng, TILE.AQUIFER, 12, (t) => t === TILE.SHALE || t === TILE.GRANITE);
  return { terrain, water, entrance: [30, 4], spawn: [[28, 4], [30, 5], [32, 4], [30, 6]] };
}

function generateAsh(seed) {
  const rng = mulberry32(seed);
  const terrain = new Uint8Array(W * H), water = new Float32Array(W * H);
  fillStrata(terrain, [[11, TILE.SOIL], [27, TILE.EMBER], [H, TILE.GRANITE]]);
  border(terrain, rng, 11);
  carve(terrain, water, 26, 2, 34, 7);
  // 渗水点（稀缺水源）+ 小水洼
  const seeps = [[12, 14], [44, 18], [22, 33], [40, 36]];
  for (const [x, y] of seeps) {
    terrain[y * W + x] = TILE.SEEP;
    carve(terrain, water, x - 1, y - 1, x + 1, y + 1, 3);
    terrain[y * W + x] = TILE.SEEP;
  }
  for (let k = 0; k < 4; k++) {
    const cx = 4 + ((rng() * (W - 8)) | 0), cy = 12 + ((rng() * (H - 16)) | 0);
    carve(terrain, water, cx - 1, cy - 1, cx + 1, cy + 1);
  }
  const ember = inBand(TILE.EMBER, TILE.EMBER), granite = inBand(TILE.GRANITE, TILE.GRANITE);
  for (let k = 0; k < 5; k++) blob(terrain, rng, TILE.COAL, 6 + ((rng() * (W - 12)) | 0), 13 + ((rng() * 13) | 0), 5, (t) => t === TILE.SHALE || t === TILE.EMBER);
  for (let k = 0; k < 4; k++) blob(terrain, rng, TILE.IRON, 6 + ((rng() * (W - 12)) | 0), 30 + ((rng() * 10) | 0), 4, granite);
  for (let k = 0; k < 5; k++) blob(terrain, rng, TILE.AMBER, 6 + ((rng() * (W - 12)) | 0), 14 + ((rng() * 24) | 0), 3, (t) => t === TILE.EMBER || t === TILE.GRANITE);
  // 瓦斯囊（灰脊的标志性风险，深层更多）
  scatter(terrain, rng, TILE.GAS, 16, (t) => t === TILE.EMBER || t === TILE.GRANITE);
  return { terrain, water, entrance: [30, 4], spawn: [[28, 4], [30, 5], [32, 4], [30, 6]] };
}

// ---- 目标链 ----
const springGoals = [
  { id: 'dig', text: '初辟岩窟', desc: '开凿 12 格新的地面', hint: '点「开凿」，从洞边的灰色岩壁向外拖动。居民开凿的格子也计入进度。', check: (s) => s.stats.dug >= 12, progress: (s) => `${Math.min(12, s.stats.dug)} / 12`, reward: { stone: 6 } },
  { id: 'lamp', text: '琥珀引路', desc: '放置 1 盏琥珀灯', hint: '点底部「建造」→ 第一项「琥珀灯」→ 洞内深色空地。每盏消耗 1 石料和 1 琥珀。', check: (s) => s.stats.lamps >= 1, progress: (s) => `${Math.min(1, s.stats.lamps)} / 1`, reward: { amber: 1 } },
  { id: 'beds', text: '安眠之所', desc: '建造 2 张床', hint: '点「建造」→「床」，再分别点两格空地。每张床消耗 5 石料。', check: (s) => s.stats.beds >= 2, progress: (s) => `${Math.min(2, s.stats.beds)} / 2`, reward: { stone: 6 } },
  { id: 'harvest', text: '第一茬岩麦', desc: '建成农田并收获一次成熟的岩麦', hint: '农田建在已开凿的地面上。先种三块旱田，再引水提速。', check: (s) => s.stats.harvests >= 1, progress: (s) => `${Math.min(1, s.stats.harvests)} / 1`, reward: { grain: 4 } },
  { id: 'irrigate', text: '引泉灌田', desc: '让一块农田的湿度达到 60（被水灌溉）', hint: '凿开引水渠让涌泉的水流过农田旁，或筑坝蓄起水池。', check: (s) => anyFarmMoist(s, 60), progress: (s) => `最高湿度 ${Math.round(bestFarmMoist(s))} / 60`, reward: { stone: 8 } },
  { id: 'dam', text: '筑坝蓄水', desc: '建成水坝，且坝后蓄起水深 ≥ 5 的水池', hint: '水坝挡水、居民可翻越。在通道处筑坝把水拦住。', check: (s) => anyDamPond(s, 5), progress: (s) => `坝后水深 ${bestDamPond(s).toFixed(1)} / 5`, reward: { stone: 8 } },
  { id: 'workshop', text: '工坊炉火', desc: '建成工坊并锻造任意一件工具', hint: '工坊需要 8 石料 + 3 煤炭。先开采煤巷（黑色岩层）。', check: (s) => s.stats.workshop >= 1 && s.stats.crafts >= 1, progress: (s) => `工坊 ${Math.min(1, s.stats.workshop)} · 锻造 ${Math.min(1, s.stats.crafts)}`, reward: { iron: 3 } },
  { id: 'home', text: '泉洞人家', desc: '人口达到 6 人，且平均情绪 ≥ 60', hint: '空床、三日稳产、余粮和好心情会吸引新居民加入。灯光与收获让人安心。', check: (s) => s.residents.length >= 6 && avgMood(s) >= 60, progress: (s) => `人口 ${s.residents.length}/6 · 情绪 ${Math.round(avgMood(s))}/60`, reward: { grain: 6 } },
];

const ashGoals = [
  { id: 'dig', text: '初辟岩窟', desc: '开凿 12 格新的地面', hint: '点「开凿」，从洞边的灰色岩壁向外拖动。居民开凿的格子也计入进度。', check: (s) => s.stats.dug >= 12, progress: (s) => `${Math.min(12, s.stats.dug)} / 12`, reward: { stone: 6 } },
  { id: 'lamp', text: '琥珀引路', desc: '放置 1 盏琥珀灯', hint: '点底部「建造」→ 第一项「琥珀灯」→ 洞内深色空地。每盏消耗 1 石料和 1 琥珀。', check: (s) => s.stats.lamps >= 1, progress: (s) => `${Math.min(1, s.stats.lamps)} / 1`, reward: { amber: 1 } },
  { id: 'beds', text: '安眠之所', desc: '建造 2 张床', hint: '点「建造」→「床」，再分别点两格空地。每张床消耗 5 石料。', check: (s) => s.stats.beds >= 2, progress: (s) => `${Math.min(2, s.stats.beds)} / 2`, reward: { stone: 6 } },
  { id: 'deep', text: '深入灰脊', desc: '开凿到第 36 行深的辉岩带', hint: '深层岩石更硬、石料更多，但塌方风险也更高。', check: (s) => s.stats.deepest >= 36, progress: (s) => `最深 ${Math.min(36, s.stats.deepest)} / 36`, reward: { stone: 8 } },
  { id: 'harvest', text: '第一茬岩麦', desc: '建成农田并收获一次成熟的岩麦', hint: '灰脊缺水：找到渗水点（小水眼），凿渠引水。', check: (s) => s.stats.harvests >= 1, progress: (s) => `${Math.min(1, s.stats.harvests)} / 1`, reward: { grain: 4 } },
  { id: 'ores', text: '避祸矿工', desc: '累计开采 10 格矿脉', hint: '瓦斯囊（冒泡的岩层）凿穿会爆燃——看到斑点先绕开，或算好退路。', check: (s) => s.stats.oresMined >= 10, progress: (s) => `${Math.min(10, s.stats.oresMined)} / 10`, reward: { iron: 3 } },
  { id: 'workshop', text: '工坊炉火', desc: '建成工坊并锻造任意一件工具', hint: '工坊需要 8 石料 + 3 煤炭。先开采煤巷。', check: (s) => s.stats.workshop >= 1 && s.stats.crafts >= 1, progress: (s) => `工坊 ${Math.min(1, s.stats.workshop)} · 锻造 ${Math.min(1, s.stats.crafts)}`, reward: { iron: 3 } },
  { id: 'home', text: '灰脊人家', desc: '人口达到 6 人，且平均情绪 ≥ 60', hint: '空床、三日稳产、余粮和好心情会吸引新居民加入。', check: (s) => s.residents.length >= 6 && avgMood(s) >= 60, progress: (s) => `人口 ${s.residents.length}/6 · 情绪 ${Math.round(avgMood(s))}/60`, reward: { grain: 6 } },
];

export const MAPS = {
  spring: {
    id: 'spring', name: '涌泉洞', seed: 20261226, size: [W, H],
    description: '地下涌泉终年不竭。凿渠引水灌田，或筑坝蓄洪成池——水能养地，也能冲路。',
    tag: '涌泉 · 灌溉 · 水患', caveIn: TUNING.caveInSpring,
    names: ['泉生', '澜心', '苔伯', '滴答', '涧娘', '涡隐', '砂粒', '澄波', '藻儿', '洑流'],
    goals: springGoals, generate: generateSpring,
  },
  ash: {
    id: 'ash', name: '灰烬脊', seed: 88122024, size: [W, H],
    description: '烧结的灰脊下瓦斯暗藏。深层辉岩石料丰饶，却处处塌方与爆燃的杀机。',
    tag: '瓦斯 · 塌方 · 深矿', caveIn: TUNING.caveInAsh,
    names: ['烬翁', '灰姑', '炭伯', '硫儿', '岩妹', '尘隐', '焰心', '坯子', '窑哥', '灶儿'],
    goals: ashGoals, generate: generateAsh,
  },
};