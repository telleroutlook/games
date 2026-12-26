// 岩心纪 · 俯视像素矿洞渲染器（Canvas 2D，无第三方依赖）
// 深蓝岩层 + 琥珀灯火：静态地形绘入离屏画布（脏格重绘），水/建筑/居民/粒子每帧动态绘制，
// 光照用「黑暗层挖洞 + 琥珀加色辉光」合成。相机可平移缩放，像素 crisp（nearest-neighbor）。
import { TILE, BUILD, BUILD_INFO, TERRAIN_PROPS, TUNING } from './maps.mjs';

export const TILE_PX = 16; // 每格像素

// ---- 深蓝岩层色板 ----
const ROCK = {
  [TILE.BEDROCK]: '#0d1420',
  [TILE.SOIL]: '#4a5568',
  [TILE.SHALE]: '#2c3e58',
  [TILE.GRANITE]: '#1e2a44',
  [TILE.EMBER]: '#3d2f3a',
  [TILE.RUBBLE]: '#39435a',
  [TILE.FLOOR]: '#141c2c',
  [TILE.COAL]: '#23262f',
  [TILE.IRON]: '#7a4a38',
  [TILE.AMBER]: '#b9822e',
  [TILE.AQUIFER]: '#2b5878',
  [TILE.GAS]: '#55603c',
  [TILE.SPRING]: '#1d5f8a',
  [TILE.SEEP]: '#1d5f8a',
};
const BG = '#080d16'; // 画布底色（洞外虚空）

// 确定性哈希：岩层纹理噪点（同一格永远同一纹理）
function hash2(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  let terrain = document.createElement('canvas');
  let tctx = terrain.getContext('2d');
  let lightCv = document.createElement('canvas');
  let lctx = lightCv.getContext('2d');
  let W = 0, H = 0; // 地图格数
  let dpr = 1, cssW = 0, cssH = 0;
  const cam = { x: 0, y: 0, zoom: 2 };
  let hover = null; // { x, y, mode }

  function setMap(s) {
    W = s.w; H = s.h;
    terrain.width = W * TILE_PX; terrain.height = H * TILE_PX;
    lightCv.width = terrain.width; lightCv.height = terrain.height;
    tctx = terrain.getContext('2d');
    tctx.imageSmoothingEnabled = false;
    for (let i = 0; i < W * H; i++) drawTerrainTile(i, s);
    // 相机初始对准入口
    const [ex, ey] = s.entrance || [W >> 1, 4];
    cam.zoom = 2;
    centerOn(ex, ey);
  }

  function centerOn(tx, ty) {
    cam.x = tx * TILE_PX - cssW / (2 * cam.zoom);
    cam.y = ty * TILE_PX - cssH / (2 * cam.zoom);
    clampCam();
  }

  function clampCam() {
    const worldW = W * TILE_PX, worldH = H * TILE_PX;
    const viewW = cssW / cam.zoom, viewH = cssH / cam.zoom;
    cam.x = viewW >= worldW ? (worldW - viewW) / 2 : Math.max(0, Math.min(worldW - viewW, cam.x));
    cam.y = viewH >= worldH ? (worldH - viewH) / 2 : Math.max(0, Math.min(worldH - viewH, cam.y));
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    cssW = Math.max(1, rect.width); cssH = Math.max(1, rect.height);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    clampCam();
  }

  // ---- 静态地形格（离屏） ----
  function drawTerrainTile(i, s) {
    const x = i % W, y = (i / W) | 0;
    const t = s.terrain[i];
    const px = x * TILE_PX, py = y * TILE_PX;
    tctx.fillStyle = ROCK[t] || ROCK[TILE.FLOOR];
    tctx.fillRect(px, py, TILE_PX, TILE_PX);
    const r = hash2(x, y);
    // 岩层纹理：噪点明暗
    if (t !== TILE.FLOOR) {
      tctx.fillStyle = r > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.16)';
      const n = 3 + ((r * 5) | 0);
      for (let k = 0; k < n; k++) {
        const hx = hash2(x * 7 + k, y * 13 + k), hy = hash2(x * 17 + k, y * 3 + k);
        tctx.fillRect(px + ((hx * TILE_PX) | 0), py + ((hy * TILE_PX) | 0), 2, 2);
      }
      // 层理线（沉积岩感）
      if (t === TILE.SHALE || t === TILE.GRANITE || t === TILE.EMBER) {
        tctx.fillStyle = 'rgba(0,0,0,0.14)';
        tctx.fillRect(px, py + ((r * 10 + 3) | 0), TILE_PX, 1);
      }
    } else {
      // 已开凿地面： subtle 网格点
      tctx.fillStyle = 'rgba(255,255,255,0.03)';
      tctx.fillRect(px + 2, py + 2, 1, 1);
      tctx.fillRect(px + TILE_PX - 3, py + TILE_PX - 3, 1, 1);
    }
    // 矿脉斑点
    if (t === TILE.COAL) { tctx.fillStyle = '#0c0e14'; speckle(tctx, px, py, x, y, 5); }
    if (t === TILE.IRON) { tctx.fillStyle = '#c9764f'; speckle(tctx, px, py, x, y, 4); }
    if (t === TILE.AMBER) { tctx.fillStyle = '#f0c264'; speckle(tctx, px, py, x, y, 4); tctx.fillStyle = 'rgba(240,194,100,0.25)'; tctx.fillRect(px + 3, py + 3, TILE_PX - 6, TILE_PX - 6); }
    if (t === TILE.GAS) { tctx.fillStyle = '#8aa05a'; speckle(tctx, px, py, x, y, 4); }
    if (t === TILE.AQUIFER) { tctx.fillStyle = '#5fa8d0'; speckle(tctx, px, py, x, y, 4); }
    // 格线（极淡，帮助读格）
    tctx.fillStyle = 'rgba(0,0,0,0.10)';
    tctx.fillRect(px, py, TILE_PX, 1);
    tctx.fillRect(px, py, 1, TILE_PX);
  }
  function speckle(c, px, py, x, y, n) {
    for (let k = 0; k < n; k++) {
      const hx = hash2(x * 31 + k, y * 29 + k), hy = hash2(x * 41 + k, y * 37 + k);
      c.fillRect(px + 2 + ((hx * (TILE_PX - 5)) | 0), py + 2 + ((hy * (TILE_PX - 5)) | 0), 2, 2);
    }
  }

  function markDirty(s) {
    if (!s.dirty.size) return;
    for (const i of s.dirty) if (i >= 0 && i < W * H) drawTerrainTile(i, s);
    s.dirty.clear();
  }

  // ---- 主渲染 ----
  function render(s, now) {
    markDirty(s);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.imageSmoothingEnabled = false;
    // 相机变换
    ctx.setTransform(dpr * cam.zoom, 0, 0, dpr * cam.zoom, -cam.x * cam.zoom * dpr, -cam.y * cam.zoom * dpr);
    // 地形
    ctx.drawImage(terrain, 0, 0);
    // 可见范围
    const x0 = Math.max(0, (cam.x / TILE_PX) | 0);
    const y0 = Math.max(0, (cam.y / TILE_PX) | 0);
    const x1 = Math.min(W - 1, Math.ceil((cam.x + cssW / cam.zoom) / TILE_PX));
    const y1 = Math.min(H - 1, Math.ceil((cam.y + cssH / cam.zoom) / TILE_PX));
    drawWater(s, now, x0, y0, x1, y1);
    drawBuildings(s, now, x0, y0, x1, y1);
    drawResidents(s, now);
    drawFx(s, now);
    drawLighting(s, now);
    drawHover(s);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawWater(s, now, x0, y0, x1, y1) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * W + x;
        const d = s.water[i];
        if (d <= 0.05) continue;
        const px = x * TILE_PX, py = y * TILE_PX;
        // 深度分色
        let r, g, b;
        if (d < 1.5) { r = 61; g = 143; b = 176; }
        else if (d < 3) { r = 29; g = 95; b = 138; }
        else if (d < 5) { r = 22; g = 80; b = 122; }
        else { r = 18; g = 63; b = 94; }
        // 微光流动
        const sh = 0.5 + 0.5 * Math.sin(now * 2.1 + (x + y) * 0.85);
        const add = sh * 20 * Math.min(1, d / 3);
        ctx.fillStyle = `rgb(${(r + add * 0.4) | 0},${(g + add * 0.7) | 0},${(b + add) | 0})`;
        ctx.fillRect(px, py, TILE_PX, TILE_PX);
        // 泉眼/渗水：亮心
        const t = s.terrain[i];
        if (t === TILE.SPRING || t === TILE.SEEP) {
          ctx.fillStyle = 'rgba(150,220,255,0.5)';
          const pulse = 3 + Math.sin(now * 3 + x) * 1.5;
          ctx.fillRect(px + (TILE_PX - pulse) / 2, py + (TILE_PX - pulse) / 2, pulse, pulse);
        }
        // 深水泡沫点
        if (d >= TUNING.deepWater && hash2(x, y + ((now * 2) | 0)) > 0.8) {
          ctx.fillStyle = 'rgba(200,235,255,0.35)';
          ctx.fillRect(px + ((hash2(x, y) * 12) | 0), py + ((hash2(y, x) * 12) | 0), 2, 2);
        }
      }
    }
  }

  function drawBuildings(s, now, x0, y0, x1, y1) {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * W + x;
        const b = s.build[i];
        if (b === BUILD.NONE) continue;
        const px = x * TILE_PX, py = y * TILE_PX;
        if (b === BUILD.FARM) {
          ctx.fillStyle = '#4a3b2a'; ctx.fillRect(px + 1, py + 1, TILE_PX - 2, TILE_PX - 2);
          ctx.fillStyle = '#3a2e20';
          for (let k = 0; k < 3; k++) ctx.fillRect(px + 2, py + 3 + k * 4, TILE_PX - 4, 1);
          const crop = s.crop[i];
          if (crop > 1) {
            const t = Math.min(1, crop / 100);
            // 绿 → 金
            const cr = (127 + t * 85) | 0, cg = (176 - t * 21) | 0, cb = (105 - t * 46) | 0;
            ctx.fillStyle = `rgb(${cr},${cg},${cb})`;
            const h = 3 + t * 8;
            for (let k = 0; k < 4; k++) {
              const sx = px + 3 + k * 3;
              ctx.fillRect(sx, py + TILE_PX - 3 - h, 2, h);
            }
            if (crop >= 100) { ctx.fillStyle = '#ffe9a0'; ctx.fillRect(px + 4, py + 2, 2, 2); ctx.fillRect(px + 10, py + 3, 2, 2); }
          }
          // 湿度指示（田面反光）
          if (s.moist[i] >= TUNING.moistNeed) { ctx.fillStyle = 'rgba(90,160,210,0.18)'; ctx.fillRect(px + 1, py + 1, TILE_PX - 2, TILE_PX - 2); }
        } else if (b === BUILD.LAMP) {
          ctx.fillStyle = '#5a4a30'; ctx.fillRect(px + 6, py + 8, 4, 6); // 灯柱
          const fl = 0.8 + 0.2 * Math.sin(now * 6 + x * 2);
          ctx.fillStyle = `rgba(255,179,71,${fl})`; ctx.fillRect(px + 5, py + 4, 6, 5); // 火苗
          ctx.fillStyle = '#ffe9b0'; ctx.fillRect(px + 7, py + 5, 2, 2);
        } else if (b === BUILD.BED) {
          ctx.fillStyle = '#6e513a'; ctx.fillRect(px + 2, py + 4, TILE_PX - 4, TILE_PX - 7);
          ctx.fillStyle = '#d8cbb0'; ctx.fillRect(px + 3, py + 5, TILE_PX - 6, 4); // 枕头
          ctx.fillStyle = '#8a6a4a'; ctx.fillRect(px + 2, py + TILE_PX - 4, TILE_PX - 4, 2);
        } else if (b === BUILD.WORKSHOP) {
          ctx.fillStyle = '#2a2f3a'; ctx.fillRect(px + 1, py + 2, TILE_PX - 2, TILE_PX - 3);
          ctx.fillStyle = '#1a1e26'; ctx.fillRect(px + 3, py + 6, TILE_PX - 6, TILE_PX - 8);
          const glow = 0.6 + 0.4 * Math.sin(now * 5 + x);
          ctx.fillStyle = `rgba(255,120,40,${glow})`; ctx.fillRect(px + 5, py + 8, 6, 5); // 炉火
          ctx.fillStyle = '#5a6270'; ctx.fillRect(px + 2, py + 2, TILE_PX - 4, 2); // 烟囱
        } else if (b === BUILD.DAM) {
          ctx.fillStyle = '#5a6472'; ctx.fillRect(px + 1, py + 3, TILE_PX - 2, TILE_PX - 5);
          ctx.fillStyle = '#454e5a'; ctx.fillRect(px + 1, py + 3, TILE_PX - 2, 2);
          ctx.fillStyle = '#6e7886';
          for (let k = 0; k < 3; k++) ctx.fillRect(px + 2 + k * 5, py + 6, 3, 3);
        } else if (b === BUILD.WALL) {
          ctx.fillStyle = '#3a424e'; ctx.fillRect(px, py, TILE_PX, TILE_PX);
          ctx.fillStyle = '#2c333d';
          ctx.fillRect(px, py + 5, TILE_PX, 1); ctx.fillRect(px, py + 10, TILE_PX, 1);
          ctx.fillRect(px + 5, py, 1, 5); ctx.fillRect(px + 10, py + 5, 1, 5); ctx.fillRect(px + 5, py + 10, 1, 6);
        }
      }
    }
  }

  const ROLE_COLOR = { auto: '#8fb8d8', farm: '#8fc97a', mine: '#e0a45e' };
  function drawResidents(s, now) {
    for (const r of s.residents) {
      if (r.state==='duty') continue;
      const px = r.x * TILE_PX, py = r.y * TILE_PX;
      const bob = r.state === 'walk' ? Math.sin(now * 10 + r.id) * 1 : 0;
      // 影
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(px - 4, py + 3, 8, 3);
      if (r.state === 'down') {
        ctx.fillStyle = '#5a5f6a'; ctx.fillRect(px - 5, py - 1, 10, 5); // 倒下
        ctx.fillStyle = '#8a909a'; ctx.fillRect(px - 5, py - 1, 10, 2);
        continue;
      }
      if (r.age<18) {
        ctx.save();
        ctx.translate(px,py+4);
        const scale=0.5+r.age/40;
        ctx.scale(scale,scale);
        ctx.translate(-px,-py-4);
      }
      const col = ROLE_COLOR[r.role] || ROLE_COLOR.auto;
      const sleep = r.state === 'sleep';
      // 身
      ctx.fillStyle = sleep ? shade(col, -30) : col;
      ctx.fillRect(px - 3, py - 4 + bob, 6, 7);
      // 头
      ctx.fillStyle = sleep ? shade(col, -40) : shade(col, 30);
      ctx.fillRect(px - 3, py - 8 + bob, 6, 4);
      // 眼
      if (!sleep) { ctx.fillStyle = '#10141c'; ctx.fillRect(px - 2, py - 7 + bob, 1, 1); ctx.fillRect(px + 1, py - 7 + bob, 1, 1); }
      if (!sleep) {
        ctx.save();
        ctx.translate(px, py + bob);
        ctx.fillStyle = '#503225';
        ctx.fillRect(-3, 3, 2, 2); ctx.fillRect(1, 3, 2, 2);
        ctx.fillStyle = '#e09943';
        ctx.fillRect(-3,-10,6,3); ctx.fillRect(-4,-8,8,1);
        ctx.fillStyle = '#ffedac'; ctx.fillRect(-1,-10,2,2);
        ctx.fillStyle = r.age>=60 ? '#e5e2d7' : ['#c36832','#94472e','#dad0b4','#71342a'][r.id%4];
        ctx.fillRect(-3,-5,6,2); ctx.fillRect(-2,-3,4,2);
        ctx.restore();
      }
      if (r.age<18) ctx.restore();
      // 状态标记
      if (sleep) { ctx.fillStyle = 'rgba(200,220,255,0.7)'; ctx.fillRect(px + 4, py - 10, 2, 2); ctx.fillRect(px + 6, py - 12, 2, 2); }
      if (r.drowning) { ctx.fillStyle = 'rgba(120,200,255,0.8)'; ctx.fillRect(px - 4, py - 12, 8, 2); }
      if (r.shock > 0) { ctx.fillStyle = '#ff6a4a'; ctx.fillRect(px - 1, py - 13, 2, 3); }
    }
  }
  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.max(0, Math.min(255, (n >> 16) + amt));
    const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
    const b = Math.max(0, Math.min(255, (n & 255) + amt));
    return `rgb(${r},${g},${b})`;
  }

  function drawFx(s, now) {
    for (const f of s.fx) {
      const age = now - f.t;
      const life = f.type === 'boom' ? 0.7 : f.type === 'cavein' ? 0.9 : 0.55;
      if (age < 0 || age > life) continue;
      const k = age / life;
      const px = f.x * TILE_PX + TILE_PX / 2, py = f.y * TILE_PX + TILE_PX / 2;
      const alpha = 1 - k;
      if (f.type === 'dig') {
        ctx.fillStyle = `rgba(150,140,120,${alpha})`;
        for (let m = 0; m < 5; m++) {
          const a = hash2(f.x, f.y + m) * Math.PI * 2;
          const d = k * 14;
          ctx.fillRect(px + Math.cos(a) * d - 1, py + Math.sin(a) * d - 1 + k * k * 6, 2, 2);
        }
      } else if (f.type === 'build') {
        ctx.fillStyle = `rgba(255,200,110,${alpha})`;
        for (let m = 0; m < 6; m++) {
          const a = hash2(f.x + m, f.y) * Math.PI * 2;
          const d = k * 12;
          ctx.fillRect(px + Math.cos(a) * d - 1, py + Math.sin(a) * d - 1, 2, 2);
        }
      } else if (f.type === 'boom') {
        const rad = k * 34;
        const grd = ctx.createRadialGradient(px, py, 0, px, py, rad);
        grd.addColorStop(0, `rgba(255,230,150,${alpha})`);
        grd.addColorStop(0.5, `rgba(255,120,40,${alpha * 0.8})`);
        grd.addColorStop(1, 'rgba(120,30,10,0)');
        ctx.fillStyle = grd;
        ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
      } else if (f.type === 'cavein') {
        ctx.fillStyle = `rgba(120,120,130,${alpha * 0.8})`;
        for (let m = 0; m < 8; m++) {
          const a = hash2(f.x + m, f.y * 3) * Math.PI * 2;
          const d = k * 18;
          ctx.fillRect(px + Math.cos(a) * d - 1, py + Math.sin(a) * d - 1 + k * k * 10, 3, 3);
        }
      } else if (f.type === 'splash') {
        ctx.fillStyle = `rgba(140,210,255,${alpha})`;
        for (let m = 0; m < 6; m++) {
          const a = hash2(f.x, f.y + m * 7) * Math.PI * 2;
          const d = k * 13;
          ctx.fillRect(px + Math.cos(a) * d - 1, py + Math.sin(a) * d - 1, 2, 2);
        }
      } else if (f.type === 'harvest') {
        ctx.fillStyle = `rgba(212,175,55,${alpha})`;
        for (let m = 0; m < 5; m++) {
          const a = hash2(f.x + m, f.y) * Math.PI * 2;
          const d = k * 10;
          ctx.fillRect(px + Math.cos(a) * d - 1, py + Math.sin(a) * d - 1 - k * 4, 2, 2);
        }
      }
    }
  }

  function drawLighting(s, now) {
    // 黑暗层（世界尺寸），在灯/入口处挖洞
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, lightCv.width, lightCv.height);
    lctx.fillStyle = 'rgba(6,10,20,0.32)';
    lctx.fillRect(0, 0, lightCv.width, lightCv.height);
    lctx.globalCompositeOperation = 'destination-out';
    const punch = (cx, cy, radius, strength) => {
      const g = lctx.createRadialGradient(cx, cy, radius * 0.15, cx, cy, radius);
      g.addColorStop(0, `rgba(0,0,0,${strength})`);
      g.addColorStop(0.6, `rgba(0,0,0,${strength * 0.7})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      lctx.fillStyle = g;
      lctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    };
    // 入口微光
    if (s.entrance) punch(s.entrance[0] * TILE_PX + 8, s.entrance[1] * TILE_PX + 8, TILE_PX * 4.5, 0.75);
    // 琥珀灯
    for (const li of s.lamps) {
      const lx = (li % W) * TILE_PX + 8, ly = ((li / W) | 0) * TILE_PX + 8;
      const fl = 0.92 + 0.08 * Math.sin(now * 5 + li);
      punch(lx, ly, TILE_PX * (BUILD_INFO[BUILD.LAMP].light || 5.5) * fl, 1);
    }
    // 工坊炉火微光
    for (let i = 0; i < s.build.length; i++) {
      if (s.build[i] === BUILD.WORKSHOP) {
        punch((i % W) * TILE_PX + 8, ((i / W) | 0) * TILE_PX + 8, TILE_PX * 2.5, 0.6);
      }
    }
    lctx.globalCompositeOperation = 'source-over';
    // 合成黑暗层
    ctx.drawImage(lightCv, 0, 0);
    // 琥珀加色辉光
    ctx.globalCompositeOperation = 'lighter';
    for (const li of s.lamps) {
      const lx = (li % W) * TILE_PX + 8, ly = ((li / W) | 0) * TILE_PX + 8;
      const rad = TILE_PX * 3.2;
      const fl = 0.85 + 0.15 * Math.sin(now * 5 + li);
      const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, rad);
      g.addColorStop(0, `rgba(255,179,71,${0.30 * fl})`);
      g.addColorStop(0.5, `rgba(231,137,69,${0.14 * fl})`);
      g.addColorStop(1, 'rgba(231,137,69,0)');
      ctx.fillStyle = g;
      ctx.fillRect(lx - rad, ly - rad, rad * 2, rad * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  function drawHover(s) {
    if (!hover) return;
    const { x, y, mode } = hover;
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const px = x * TILE_PX, py = y * TILE_PX;
    ctx.lineWidth = 1.5;
    if (mode === 'build') {
      const i = y * W + x;
      const ok = s.terrain[i] === TILE.FLOOR && s.build[i] === BUILD.NONE;
      ctx.strokeStyle = ok ? 'rgba(140,230,140,0.9)' : 'rgba(240,100,90,0.9)';
    } else if (mode === 'remove') {
      ctx.strokeStyle = 'rgba(240,100,90,0.9)';
    } else {
      ctx.strokeStyle = 'rgba(255,235,180,0.85)';
    }
    ctx.strokeRect(px + 1, py + 1, TILE_PX - 2, TILE_PX - 2);
    if (mode === 'dig') {
      ctx.fillStyle = 'rgba(255,235,180,0.12)';
      ctx.fillRect(px + 1, py + 1, TILE_PX - 2, TILE_PX - 2);
    }
  }

  // ---- 坐标转换 ----
  function screenToTile(sx, sy) {
    const wx = cam.x + sx / cam.zoom;
    const wy = cam.y + sy / cam.zoom;
    return [Math.floor(wx / TILE_PX), Math.floor(wy / TILE_PX)];
  }
  function panBy(dxScreen, dyScreen) {
    cam.x -= dxScreen / cam.zoom;
    cam.y -= dyScreen / cam.zoom;
    clampCam();
  }
  function zoomAt(sx, sy, factor) {
    // 锚定光标下的世界点，缩放时该点保持不动
    const wx = cam.x + sx / cam.zoom, wy = cam.y + sy / cam.zoom;
    cam.zoom = Math.max(1, Math.min(4, cam.zoom * factor));
    cam.x = wx - sx / cam.zoom;
    cam.y = wy - sy / cam.zoom;
    clampCam();
  }

  return {
    cam, TILE_PX,
    setMap, resize, render, screenToTile, panBy, zoomAt, centerOn,
    setHover: (h) => { hover = h; },
    get size() { return { w: W, h: H }; },
  };
}