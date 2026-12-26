import { instruction, suggest } from './guide.mjs';
import { renderEnvoys } from './envoy-panel.mjs';
import { openFront, drawFront } from './front-view.mjs';
import { diplomacy } from './relations.mjs';
import { renderLineage } from './lineage-panel.mjs';
import { renderCouncil } from './council.mjs';
import { reserve, supply, trust } from './community.mjs';
// 岩心纪 · 主控制：DOM 接线、拖划开凿、建造、存档、面板、事件链、音效
import {
  createGame, stepGame, digTile, placeBuild, removeBuild, craft, setRole,
  divide, councilAction, dailyNeed, capacity, serialize, deserialize, STEP, DAY_SECONDS,
} from './rules.mjs';
import { MAPS, TILE, BUILD, BUILD_INFO, CRAFTS, RESOURCES, RESOURCE_NAMES } from './maps.mjs';
import { createRenderer } from './render.mjs';
import { createAudio } from './audio.mjs';

const $ = (id) => document.getElementById(id);

// ---- 名称表 ----
const TERRAIN_NAMES = {
  [TILE.BEDROCK]: '基岩', [TILE.SOIL]: '土层', [TILE.SHALE]: '页岩', [TILE.GRANITE]: '辉岩',
  [TILE.EMBER]: '烬岩', [TILE.RUBBLE]: '碎石', [TILE.FLOOR]: '地面', [TILE.SPRING]: '涌泉',
  [TILE.SEEP]: '渗水', [TILE.COAL]: '煤脉', [TILE.IRON]: '铁矿', [TILE.AMBER]: '琥珀矿',
  [TILE.AQUIFER]: '含水层', [TILE.GAS]: '瓦斯囊',
};
const TERRAIN_DESC = {
  [TILE.GRANITE]: '坚硬，开凿可能塌方', [TILE.EMBER]: '炽热，开凿可能塌方',
  [TILE.GAS]: '凿穿会爆燃！', [TILE.AQUIFER]: '凿穿会溃水！',
  [TILE.COAL]: '可采煤炭', [TILE.IRON]: '可采铁矿', [TILE.AMBER]: '可采琥珀',
  [TILE.SPRING]: '不断涌水', [TILE.SEEP]: '缓慢渗水', [TILE.BEDROCK]: '无法开凿',
};
const STATE_NAMES = { infirmary:'养伤', duty:'出征', idle: '闲待', walk: '行走', work: '工作', sleep: '睡眠', rest: '歇息', flee: '逃离', down: '倒下' };
const ROLE_NAMES = { auto: '自动', farm: '农作', mine: '采矿' };
const CAT_CLASS = { 水: 'water', 险: 'danger', 食: 'food', 人: 'people', 建: 'build', 标: 'goal', 产: 'prod' };

// ---- 全局状态 ----
let renderer = null, audio = null;
let state = null;
let speed = 1;            // 0=暂停 1/2/4
let tool = 'dig';         // dig|build|remove|inspect
let buildSel = BUILD.LAMP;
let lastEventId = 0, lastAutoT = 0, shownGoalIndex = -1;
const expandedEvents = new Set();
let logScrollTop = 0;
let uiFastAcc = 0, uiSlowAcc = 0;
let acc = 0, lastFrame = 0;

// 指针
const pointers = new Map();
let dragMode = null;      // dig|pan|pinch|null
let lastDig = null;
let panStart = null;
let pinchStart = null;

// ---- DOM 引用 ----
const field = $('field');
const resBar = $('resBar'), dayLabel = $('dayLabel'), timeLabel = $('timeLabel');
const mapTag = $('mapTag'), btnMode = $('btnMode'), btnMute = $('btnMute');
const goalToast = $('goalToast'), goalTitle = $('goalTitle'), goalDesc = $('goalDesc'), goalHint = $('goalHint');
const toastEl = $('toast');
const tabGoal = $('tabGoal'), tabRes = $('tabRes'), tabLog = $('tabLog'), tabCraft = $('tabCraft');
const inspectBox = $('inspectBox'), buildBox = $('buildBox');
const mapDialog = $('mapDialog'), mapCards = $('mapCards');
const helpDialog = $('helpDialog'), confirmDialog = $('confirmDialog');
const confirmTitle = $('confirmTitle'), confirmBody = $('confirmBody'), confirmOk = $('confirmOk');

let activeTab = 'goal';

// ---- 工具函数 ----
function saveKey(mapId) { return `stoneheart:v1:${mapId}`; }
function hasSave(mapId) { try { return !!localStorage.getItem(saveKey(mapId)); } catch { return false; } }

function saveGame(silent) {
  if (!state) return false;
  try {
    localStorage.setItem(saveKey(state.mapId), JSON.stringify(serialize(state)));
    if (!silent) toast('已存档');
    return true;
  } catch (e) { if (!silent) toast('存档失败：' + e.message); return false; }
}
function loadGame(mapId) {
  try {
    const raw = localStorage.getItem(saveKey(mapId));
    if (!raw) return false;
    state = deserialize(JSON.parse(raw));
    afterStateChange();
    return true;
  } catch (e) { toast('读档失败：' + e.message); return false; }
}

let toastTimer = 0;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 2200);
}

function confirmBox(title, body, okText = '确定') {
  return new Promise((resolve) => {
    confirmTitle.textContent = title;
    confirmBody.textContent = body;
    confirmOk.textContent = okText;
    confirmDialog.returnValue = '';
    confirmDialog.addEventListener('close', () => resolve(confirmDialog.returnValue === 'ok'), { once: true });
    confirmDialog.showModal();
  });
}

function lineTiles(x0, y0, x1, y1) {
  const pts = [];
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy, x = x0, y = y0, guard = 0;
  while (guard++ < 200) {
    pts.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
  return pts;
}

// ---- 玩家动作 ----
function doDig(x, y, quiet) {
  const r = digTile(state, x, y);
  if (r.ok) audio.dig();
  else if (!quiet) { audio.deny(); if (r.reason) toast(r.reason); }
  return r;
}
function doBuild(x, y) {
  const r = placeBuild(state, x, y, buildSel);
  if (r.ok) {
    audio.build();
    toast(`${BUILD_INFO[buildSel].name} 建成`);
    updateFastHud();
  }
  else {
    audio.deny();
    toast(!goalToast.hidden && !mark.hidden ? r.reason+'，试试金框位置' : r.reason);
  }
  return r;
}
function doRemove(x, y) {
  const r = removeBuild(state, x, y);
  if (r.ok) { audio.remove(); toast('已拆除，回收半数石料'); }
  else { audio.deny(); toast(r.reason); }
  return r;
}

// ---- 新局 / 状态切换 ----
function newGame(id, mode) {
  state = createGame(id, { mode });
  afterStateChange();
  toast(`进入${MAPS[id].name}·${mode === 'sandbox' ? '沙盒' : '目标'}`);
}
function afterStateChange() {
  renderer.setMap(state);
  buildSel=BUILD.LAMP;
  setTool('dig');
  lastEventId = state.nextEventId - 1;
  lastAutoT = state.time.t;
  shownGoalIndex = -1;
  expandedEvents.clear();
  logScrollTop = 0;
  mapTag.textContent = MAPS[state.mapId].name;
  btnMode.textContent = state.mode === 'goal' ? '目标' : '沙盒';
  inspectBox.hidden = true;
  renderBuildBox();
  updateFastHud();
  updateSlowHud();
}

// ---- 主循环 ----
function frame(now) {
  requestAnimationFrame(frame);
  if (!lastFrame) lastFrame = now;
  let dt = (now - lastFrame) / 1000;
  lastFrame = now;
  if (dt > 0.25) dt = 0.25;
  if (state) {
    if (speed > 0 && !mapDialog.open) {
      const peaceful=state.treaty.status!=='war';
      acc += dt * speed;
      let steps = 0;
      while (acc >= STEP && steps < 24) { stepGame(state, STEP); acc -= STEP; steps++; }
      if (steps >= 24) acc = 0;
      if(peaceful && state.treaty.status==='war'){
        setSpeed(1);
        updateSlowHud();
        toast('两村开战，已调至 1 倍速。点击「进入战场」指挥');
      }
    }
    pruneFx();
    pollEvents();
    renderer.render(state, state.time.t);
    drawFront(state);
    if (state.time.t - lastAutoT >= 30) { lastAutoT = state.time.t; saveGame(true); }
    uiFastAcc += dt; if (uiFastAcc >= 0.2) { uiFastAcc = 0; updateFastHud(); }
    uiSlowAcc += dt; if (uiSlowAcc >= 1.0) { uiSlowAcc = 0; updateSlowHud(); }
  }
}
function pruneFx() {
  if (state.fx.length > 48) {
    const t = state.time.t;
    state.fx = state.fx.filter((f) => t - f.t < 1.2);
  }
}

// ---- 事件轮询 → 音效 ----
function pollEvents() {
  for (const ev of state.events) {
    if (ev.id <= lastEventId) continue;
    lastEventId = ev.id;
    if (ev.cat === '险') {
      if (ev.text.includes('爆燃') || ev.text.includes('爆炸')) audio.boom(); else audio.cavein();
    } else if (ev.cat === '水') {
      if (ev.text.includes('溃') || ev.text.includes('淹') || ev.text.includes('涌')) audio.splash();
    } else if (ev.cat === '人' && ev.text.includes('新居民')) audio.arrival();
    else if (ev.cat === '标' && ev.text.includes('目标达成')) audio.goal();
    else if (ev.cat === '产') audio.harvest();
  }
}

// ---- HUD（快/慢） ----
function updateFastHud() {
  if (!state) return;
  // 资源
  let html = '';
  for (const k of RESOURCES) {
    html += `<span class="res ${k}"><i></i>${RESOURCE_NAMES[k]} <b>${Math.floor(state.res[k] || 0)}</b></span>`;
  }
  resBar.innerHTML = html;
  // 时钟
  dayLabel.textContent = `第 ${state.time.day} 天`;
  const frac = state.time.dayT / DAY_SECONDS;
  const totalMin = frac * 24 * 60;
  const h = Math.floor(totalMin / 60) % 24, m = Math.floor(totalMin % 60);
  timeLabel.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  // 速度
  $('btnPause').textContent = speed === 0 ? '▶' : '⏸';
  for (const b of document.querySelectorAll('#speedBox [data-speed]')) {
    b.classList.toggle('on', +b.dataset.speed === speed);
  }
  // 建造可负担
  for (const btn of buildBox.querySelectorAll('.build-btn')) {
    const info = BUILD_INFO[+btn.dataset.build];
    let ok = true;
    for (const [k, v] of Object.entries(info.cost)) if ((state.res[k] || 0) < v) ok = false;
    btn.classList.toggle('poor', !ok);
  }
  // 目标提示
  if (state.mode === 'goal') {
    const gi = state.goalIndex;
    if (gi !== shownGoalIndex) {
      shownGoalIndex = gi;
      const g = state.goals[gi];
      if (g && !g.done) {
        goalTitle.textContent = `目标 ${gi + 1}/${state.goals.length}：${g.def.text}`;
        goalDesc.textContent = g.def.desc;
        goalHint.textContent = g.def.hint;
        goalToast.hidden = false;
      } else {
        goalToast.hidden = true;
      }
    }
  } else {
    goalToast.hidden = true;
  }
  refreshGuide();
}

const lampIcon='<i class="lamp-icon" aria-hidden="true"></i>';
const guideAction=$('guideAction'), mark=$('guideMark');
function guideText(text){
  if(goalHint.textContent!==text) goalHint.textContent=text;
}
function refreshGuide(){
  const goal=state.mode==='goal' && state.goals[state.goalIndex]?.def;
  $('guideResume').hidden=!goal || !goalToast.hidden;
  const step=goal && !goalToast.hidden && instruction(state);
  const selected=step && (step.dig ? tool==='dig' : tool==='build' && buildSel===step.build);
  const ready=selected && !step.missing?.length;
  const toolBtn=document.querySelector('[data-tool="build"]');
  toolBtn.classList.toggle('guide-next',!!step?.build && tool!=='build');
  for(const btn of buildBox.children)
    btn.classList.toggle('guide-next',step?.build===Number(btn.dataset.build) && !selected);
  mark.hidden=true;
  if(!step) guideAction.hidden=true;
  if(!goal || goalToast.hidden) return;
  if(goal.check(state)){
    guideText(speed?'已完成，正在更新目标。':'已完成。点击顶部 1× 继续。');
    return;
  }
  if(!step){
    if(goal.id==='harvest') guideText('岩麦成熟后由居民自动收割。可用 4× 加速，或在「居民」中指定农作。');
    else if(goal.id==='workshop' && state.stats.workshop) guideText('工坊已建好。打开「锻造」选择一件工具，在手机上先点右上角 ☰。');
    else guideText(goal.hint);
    return;
  }
  if(ready) guideAction.hidden=true;
  const target=ready && suggest(state,renderer,$('stage'),goalToast,step.dig);
  const icon=step.build===BUILD.LAMP?lampIcon+' ':'';
  const action=selected?'定位建议位置':step.dig?'选择开凿':icon+'选择'+step.name;
  if(guideAction.dataset.action!==action){guideAction.innerHTML=action;guideAction.dataset.action=action;}
  guideAction.hidden=!!target || !!step.missing?.length;
  if(step.dig) {
    goalDesc.textContent='开凿 12 格 · '+goal.progress(state);
    guideText(target?'从金框岩壁向外拖动。居民也会帮忙开凿。':goal.hint);
  } else {
    const extra=goal.id==='beds'?' · '+goal.progress(state):goal.id==='harvest'?' · 已种 '+state.stats.farms+' 块':'';
    goalDesc.textContent=goal.desc+extra;
    if(step.missing.length) guideText('还缺 '+step.missing.join('、')+'。先用「开凿」采集岩石或对应矿脉。');
    else if(!selected) guideText('点下方按钮，或点底部「建造」→「'+step.name+'」。需 '+step.cost+'。');
    else if(!target) guideText('已选'+step.name+'。请移到洞内空地，或先开凿更多地面。');
    else guideText('已选'+step.name+'，点金框放置，也可点其他深色空地。');
  }
  if(target) {
    mark.hidden=false;
    Object.assign(mark.style,{left:target.left+'px',top:target.top+'px',width:target.size+'px',height:target.size+'px'});
    const symbol=step.dig?'⛏':step.build===BUILD.LAMP?lampIcon:'+';
    if(mark.dataset.symbol!==symbol){mark.innerHTML=symbol;mark.dataset.symbol=symbol;}
  }
}
guideAction.onclick=()=>{
  const step=instruction(state);
  if(!step) return;
  if(step.build) {buildSel=step.build;renderBuildBox();}
  setTool(step.dig?'dig':'build');
  if(step.build) buildBox.querySelector('[data-build="'+step.build+'"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  renderer.cam.zoom=2;
  renderer.centerOn(...state.entrance);
  refreshGuide();
};
$('guideResume').onclick=()=>{goalToast.hidden=false;refreshGuide();};

function updateSlowHud() {
  if (!state) return;
  mapTag.textContent = state.worlds.length>1 ? state.village : MAPS[state.mapId].name;
  document.querySelector('[data-tab="lineage"]').textContent=state.petition?'族谱·':'族谱';
  const war=state.treaty.status==='war';
  const diplomacyTab=document.querySelector('[data-tab="envoys"]');
  const annexed=state.treaty.status==='annexed';
  if(annexed) mapTag.textContent+=(state.worlds[state.treaty.owner]===state?' · 主村':' · 属地');
  $('btnFront').hidden=!state.treaty.front;
  $('btnFront').textContent=war?'进入战场':'战报';
  diplomacyTab.textContent=war?'交战':annexed?'领土':'外交';
  diplomacyTab.classList.toggle('war',war);
  const pending=state.society.cases.length;
  document.querySelector('[data-tab="council"]').textContent=pending ? '议事·'+pending : '议事';
  if (activeTab === 'goal') renderGoalTab();
  else if (activeTab === 'res') renderResTab();
  else if (activeTab === 'council') renderCouncil($('tabCouncil'), state, (action,value)=>{
    toast(councilAction(state,action,value));
    updateSlowHud();
  });
  else if (activeTab === 'lineage') renderLineage($('tabLineage'),state,(action,index)=>{
    const target=action==='split' ? divide(state) : state.worlds[index];
    if (!target) return toast('当前迁移条件不足');
    state=target;
    afterStateChange();
    saveGame(true);
    toast('正在管理 '+state.village);
  });
  else if (activeTab === 'envoys') showEnvoys();
  else if (activeTab === 'log') renderLogTab();
  else if (activeTab === 'craft') renderCraftTab();
}

function enterFront() {
  openFront(state,setSpeed,()=>speed,()=>saveGame(true));
}
function showEnvoys() {
  const panel=$('tabEnvoys');
  // 保留下拉框内正在进行的选择，防止重绘打断键盘或触屏操作。
  if (panel.querySelector('select:focus') && panel.matches(':hover') && state.treaty.status!=='war') return;
  renderEnvoys(panel,state,async(action,give,want)=>{
    const village=state;
    if(action==='war' && !await confirmBox('向邻村宣战','两军将立即出发。居民可能阵亡，村门失守的一方将被兼并。','宣战')) return;
    if(action==='release' && !await confirmBox('恢复自治','属地将停止上缴物资，五天停战期后可独立外交。','恢复自治')) return;
    if(state!==village) return;
    const result=diplomacy(state,action,give,want);
    toast(result.message);
    if(!result.ok) return;
    audio.click();
    if(action==='war') {
      setSpeed(1);
      enterFront();
    }
    saveGame(true);
    updateFastHud();
    updateSlowHud();
  });
  if(!state.treaty.front || panel.querySelector('.open-front')) return;
  const button=document.createElement('button');
  button.className='open-front';
  button.textContent=state.treaty.status==='war'?'进入战场 · 三岔峡谷':'查看战报 · 三岔峡谷';
  button.onclick=enterFront;
  panel.prepend(button);
}

// ---- 侧栏页签 ----
function renderGoalTab() {
  if (state.mode === 'sandbox') {
    tabGoal.innerHTML = `<p class="note">沙盒模式：无目标约束，自由经营你的洞窟聚落。</p>` + statsHtml();
    return;
  }
  let html = '';
  state.goals.forEach((g, i) => {
    const cls = g.done ? 'done' : i === state.goalIndex ? 'current' : 'future';
    html += `<div class="goal ${cls}">
      <div class="goal-head">${g.done ? '✓ ' : i === state.goalIndex ? '▸ ' : ''}${g.def.text}</div>`;
    if (!g.done && i === state.goalIndex) {
      html += `<div class="goal-desc">${g.def.desc}</div>
        <div class="goal-prog">${g.def.progress(state)}</div>
        <div class="goal-hint">提示：${g.def.hint}</div>`;
    } else if (g.done) {
      html += `<div class="goal-desc muted">${g.def.desc}</div>`;
    }
    html += `</div>`;
  });
  tabGoal.innerHTML = html;
}
function statsHtml() {
  const s = state.stats;
  return `<div class="stats">
    <span>开凿 ${s.dug}</span><span>最深 ${s.deepest}</span><span>采矿 ${s.oresMined}</span>
    <span>收获 ${s.harvests}</span><span>塌方 ${s.caveIns}</span><span>爆燃 ${s.explosions}</span>
    <span>溃水 ${s.floods}</span><span>新居民 ${s.arrivals}</span>
  </div>`;
}

function bar(v, cls) {
  const w = Math.max(0, Math.min(100, v));
  return `<span class="bar ${cls}"><i style="width:${w}%"></i></span>`;
}
function renderResTab() {
  if (!state.residents.length) { tabRes.innerHTML = `<p class="note">村中已无人居住。可在族谱查看逝者、切换到另一村，或重开此地图。</p>`; return; }
  const n = state.residents.length;
  const last = state.ledger.days.at(-1);
  let html = `<div class="ledger"><b>粮仓 · ${state.res.grain} 岩麦</b>
    <div>安全储量 ${reserve(state)} · 可供约 ${(state.res.grain/dailyNeed(n)).toFixed(1)} 天</div>
    <div>${last ? '昨日收 '+last.income+' · 吃掉 '+last.meals : '首日记账中'} · 今日已吃 ${state.ledger.meals}</div>
    <div>近 ${state.ledger.days.length} 日均收 ${supply(state).toFixed(1)} · 日需 ${dailyNeed(n).toFixed(1)}</div>
    <div>田地产能上限 ${capacity(state).toFixed(1)} / 天</div>
    <div>${capacity(state)<dailyNeed(n) ? '产能不足，增田或引水灌溉' : state.res.grain>reserve(state) ? '超储部分将在日结时损失一半' : '迁入一人需日均收 '+dailyNeed(n+1).toFixed(2)+'，至少观察三天'}</div></div>`;
  for (const r of state.residents) {
    const ties = state.residents.filter(b=>trust(r,b)).sort((a,b)=>Math.abs(trust(r,b))-Math.abs(trust(r,a)))
      .map(b=>`${b.name} ${trust(r,b)>=4?'信任':trust(r,b)<=-3?'不满':'交情'} ${trust(r,b)}`).join(' · ');
    html += `<div class="resident" data-rid="${r.id}">
      <div class="res-head">
        <b class="res-name">${r.name} · ${r.age}岁</b>
        <span class="badge role-${r.role}">${r.age<18?"成长中":ROLE_NAMES[r.role]}</span>
        <span class="badge state-${r.state}">${STATE_NAMES[r.state] || r.state}</span>
      </div>
      <div class="needs">
        <label>饱 ${bar(r.hunger, 'hunger')}</label>
        <label>力 ${bar(r.energy, 'energy')}</label>
        <label>情 ${bar(r.mood, 'mood')}</label>
        <label>健 ${bar(r.health, 'health')}</label>
      </div>
      <div class="ties">${ties || '尚未结交'}<br>${r.memory || '等待相遇'} · 心情 ${(r.social||0)>=0?'+':''}${r.social||0}</div>
      <div class="roles">
        ${r.age<18 ? '<span class="note">成年后参与劳动</span>' : ['auto', 'farm', 'mine'].map((ro) =>
          `<button type="button" class="role-btn ${r.role === ro ? 'on' : ''}" data-rid="${r.id}" data-role="${ro}">${ROLE_NAMES[ro]}</button>`
        ).join('')}
      </div>
    </div>`;
  }
  tabRes.innerHTML = html;
  tabRes.querySelectorAll('.res-name').forEach((el) => {
    el.onclick = () => {
      const rid = +el.closest('.resident').dataset.rid;
      const r = state.residents.find((x) => x.id === rid);
      if (r) { renderer.centerOn(Math.floor(r.x), Math.floor(r.y)); showInspect(Math.floor(r.x), Math.floor(r.y)); }
    };
  });
  tabRes.querySelectorAll('.role-btn').forEach((b) => {
    b.onclick = () => {
      const r = setRole(state, +b.dataset.rid, b.dataset.role);
      if (r.ok) { audio.click(); updateSlowHud(); } else { audio.deny(); toast(r.reason); }
    };
  });
}

function renderLogTab() {
  const st = tabLog.scrollTop; // 保持滚动位置（1Hz 重建不打断阅读）
  const evs = state.events.slice(-60).reverse();
  let html = '';
  for (const ev of evs) html += eventHtml(ev, 0);
  tabLog.innerHTML = html || '<p class="note">暂无事件。</p>';
  tabLog.scrollTop = st;
  tabLog.querySelectorAll('.ev.has-causes').forEach((el) => {
    el.querySelector('.ev-text').onclick = () => {
      const id = +el.dataset.eid;
      if (expandedEvents.has(id)) expandedEvents.delete(id); else expandedEvents.add(id);
      audio.click();
      renderLogTab();
    };
  });
}
function eventHtml(ev, depth) {
  const causes = (ev.causes || []).filter((c) => c != null);
  const hasC = causes.length > 0 && depth < 4;
  const expanded = expandedEvents.has(ev.id);
  let inner = `<div class="ev ${hasC ? 'has-causes' : ''} ${expanded ? 'open' : ''}" data-eid="${ev.id}" style="--depth:${depth}">
    <span class="ev-cat ${CAT_CLASS[ev.cat] || ''}">${ev.cat}</span>
    <span class="ev-text">${ev.text}${hasC ? ' <i class="chain">↳ 因果</i>' : ''}</span>
    <span class="ev-day">第${ev.day}天</span>`;
  if (hasC && expanded) {
    inner += `<div class="ev-chain">`;
    for (const cid of causes) {
      const ce = state.events.find((e) => e.id === cid);
      if (ce) inner += eventHtml(ce, depth + 1);
      else inner += `<div class="ev gone" style="--depth:${depth + 1}"><span class="ev-text muted">（更早的因果已滚出记录）</span></div>`;
    }
    inner += `</div>`;
  }
  inner += `</div>`;
  return inner;
}

function renderCraftTab() {
  let html = '';
  if (state.stats.workshop < 1) html += `<p class="note">需先建成工坊（8 石料 + 3 煤炭）才能锻造。</p>`;
  for (const [id, c] of Object.entries(CRAFTS)) {
    const done = state.crafts[id];
    const costStr = Object.entries(c.cost).map(([k, v]) => `${v} ${RESOURCE_NAMES[k]}`).join('、');
    const afford = Object.entries(c.cost).every(([k, v]) => (state.res[k] || 0) >= v);
    const can = !done && state.stats.workshop >= 1 && afford;
    html += `<div class="craft ${done ? 'done' : ''}">
      <div class="craft-head"><b>${c.name}</b>${done ? '<span class="badge done-badge">已锻造</span>' : ''}</div>
      <div class="craft-desc">${c.desc}</div>
      <div class="craft-cost">消耗：${costStr}</div>
      ${done ? '' : `<button type="button" class="craft-btn" data-craft="${id}" ${can ? '' : 'disabled'}>锻造</button>`}
    </div>`;
  }
  tabCraft.innerHTML = html;
  tabCraft.querySelectorAll('.craft-btn').forEach((b) => {
    b.onclick = () => {
      const r = craft(state, b.dataset.craft);
      if (r.ok) { audio.craft(); toast('锻造完成'); updateSlowHud(); updateFastHud(); }
      else { audio.deny(); toast(r.reason); }
    };
  });
}

// ---- 查看 ----
function showInspect(x, y) {
  if (!state || x < 0 || y < 0 || x >= state.w || y >= state.h) { inspectBox.hidden = true; return; }
  const i = y * state.w + x;
  const t = state.terrain[i];
  let html = `<div class="ins-head"><b>(${x}, ${y})</b> ${TERRAIN_NAMES[t] || '?'}</div>`;
  if (TERRAIN_DESC[t]) html += `<div class="ins-desc">${TERRAIN_DESC[t]}</div>`;
  const d = state.water[i];
  if (d > 0.05) html += `<div class="ins-row">水深 ${d.toFixed(1)}${d >= 4 ? ' <span class="warn">· 不可通行</span>' : ''}</div>`;
  if (state.build[i] !== BUILD.NONE) {
    const info = BUILD_INFO[state.build[i]];
    html += `<div class="ins-row">建筑：${info.name}</div>`;
    if (state.build[i] === BUILD.FARM) {
      const deed = state.residents.find(r=>r.id===state.society.owners[i]);
      const disputed = state.society.cases.some(x=>x.i===i);
      html += `<div class="ins-row">经营权 · ${deed?.name || '公地'}${disputed?' · 争议中':''}</div>`;
    }
    if (state.build[i] === BUILD.FARM) html += `<div class="ins-row">岩麦 ${Math.round(state.crop[i])}/100 · 湿度 ${Math.round(state.moist[i])}</div>`;
  }
  // 附近居民
  const r = state.residents.find((rr) => Math.floor(rr.x) === x && Math.floor(rr.y) === y)
    || state.residents.find((rr) => Math.abs(rr.x - x - 0.5) <= 1 && Math.abs(rr.y - y - 0.5) <= 1);
  if (r) {
    html += `<div class="ins-res"><b>${r.name}</b> · ${r.age<18?"成长中":ROLE_NAMES[r.role]} · ${STATE_NAMES[r.state] || r.state}</div>
      <div class="needs">
        <label>饱 ${bar(r.hunger, 'hunger')}</label><label>力 ${bar(r.energy, 'energy')}</label>
        <label>情 ${bar(r.mood, 'mood')}</label><label>健 ${bar(r.health, 'health')}</label>
      </div>`;
    if (r.job) html += `<div class="ins-desc">正在：${r.job.kind === 'mine' ? '采矿' : r.job.kind === 'farm' ? '农作' : r.job.kind}</div>`;
  }
  html += `<div class="ins-actions"><button type="button" id="insLocate">定位</button><button type="button" id="insClose">关闭</button></div>`;
  inspectBox.innerHTML = html;
  inspectBox.hidden = false;
  $('insLocate').onclick = () => renderer.centerOn(x, y);
  $('insClose').onclick = () => { inspectBox.hidden = true; };
}

// ---- 建造选择栏 ----
function renderBuildBox() {
  buildBox.innerHTML = '';
  for (const id of [BUILD.LAMP, BUILD.FARM, BUILD.BED, BUILD.WORKSHOP, BUILD.DAM, BUILD.WALL]) {
    const info = BUILD_INFO[id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'build-btn' + (id === buildSel ? ' on' : '');
    btn.dataset.build = id;
    const costStr = Object.entries(info.cost).map(([k, v]) => `${v}${RESOURCE_NAMES[k]}`).join(' ');
    btn.innerHTML = `<b>${id===BUILD.LAMP?lampIcon+' ':''}${info.name}</b><small>${costStr}</small>`;
    btn.onclick = () => { buildSel = id; audio.click(); renderBuildBox(); refreshGuide(); };
    buildBox.appendChild(btn);
  }
}

// ---- 地图选择 ----
function renderMapCards() {
  mapCards.innerHTML = '';
  for (const id of ['spring', 'ash']) {
    const m = MAPS[id];
    const has = hasSave(id);
    const card = document.createElement('div');
    card.className = 'map-card';
    card.innerHTML = `
      <h3>${m.name} <span class="tag">${m.tag}</span></h3>
      <p>${m.description}</p>
      <div class="map-actions">
        <button type="button" data-map="${id}" data-act="new" class="primary">新开局</button>
        ${has ? `<button type="button" data-map="${id}" data-act="continue">继续</button>` : ''}
      </div>`;
    mapCards.appendChild(card);
  }
  mapCards.querySelectorAll('button').forEach((b) => {
    b.onclick = async () => {
      const id = b.dataset.map, act = b.dataset.act;
      // 先建立状态再关对话框，避免 close 回退逻辑与选择竞争
      if (act === 'continue') {
        if (!loadGame(id)) { toast('读档失败'); return; }
      } else {
        if (hasSave(id) && !await confirmBox('重新开局', '新进度将覆盖这张地图的存档。', '重开')) return;
        newGame(id, 'goal');
      }
      mapDialog.close();
    };
  });
}

// ---- 指针交互 ----
function canvasPos(e) {
  const rect = field.getBoundingClientRect();
  return [e.clientX - rect.left, e.clientY - rect.top];
}
function onPointerDown(e) {
  audio.unlock();
  field.setPointerCapture(e.pointerId);
  const [sx, sy] = canvasPos(e);
  pointers.set(e.pointerId, { x: sx, y: sy });
  if (pointers.size === 2) {
    // 双指：平移/缩放
    dragMode = 'pinch';
    lastDig = null;
    const [a, b] = [...pointers.values()];
    pinchStart = {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2,
      zoom: renderer.cam.zoom, camx: renderer.cam.x, camy: renderer.cam.y,
    };
    e.preventDefault();
    return;
  }
  if (pointers.size > 1) { e.preventDefault(); return; }
  // 单指
  if (e.button === 2 || e.button === 1) {
    dragMode = 'pan';
    panStart = { x: sx, y: sy, camx: renderer.cam.x, camy: renderer.cam.y };
    e.preventDefault();
    return;
  }
  const [tx, ty] = renderer.screenToTile(sx, sy);
  if (tool === 'dig') {
    dragMode = 'dig';
    lastDig = [tx, ty];
    doDig(tx, ty);
  } else if (tool === 'build') {
    doBuild(tx, ty);
  } else if (tool === 'remove') {
    doRemove(tx, ty);
  } else if (tool === 'inspect') {
    showInspect(tx, ty);
    audio.click();
  }
  e.preventDefault();
}
function onPointerMove(e) {
  if (!pointers.has(e.pointerId)) {
    // 悬停（未按下）
    if (state && e.pointerType === 'mouse') {
      const [sx, sy] = canvasPos(e);
      const [tx, ty] = renderer.screenToTile(sx, sy);
      renderer.setHover({ x: tx, y: ty, mode: tool === 'inspect' ? 'dig' : tool });
    }
    return;
  }
  const [sx, sy] = canvasPos(e);
  pointers.set(e.pointerId, { x: sx, y: sy });
  if (dragMode === 'pinch' && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    const factor = dist / (pinchStart.dist || 1);
    renderer.cam.zoom = Math.max(1, Math.min(4, pinchStart.zoom * factor));
    // 锚定初始 pinch 中心对应的世界点，使其跟随当前中心（缩放+平移）
    const w0x = pinchStart.camx + pinchStart.cx / pinchStart.zoom;
    const w0y = pinchStart.camy + pinchStart.cy / pinchStart.zoom;
    renderer.cam.x = w0x - cx / renderer.cam.zoom;
    renderer.cam.y = w0y - cy / renderer.cam.zoom;
    clampCamPublic();
    e.preventDefault();
    return;
  }
  if (dragMode === 'pan' && panStart) {
    renderer.cam.x = panStart.camx - (sx - panStart.x) / renderer.cam.zoom;
    renderer.cam.y = panStart.camy - (sy - panStart.y) / renderer.cam.zoom;
    clampCamPublic();
    e.preventDefault();
    return;
  }
  if (dragMode === 'dig' && state) {
    const [tx, ty] = renderer.screenToTile(sx, sy);
    if (!lastDig || lastDig[0] !== tx || lastDig[1] !== ty) {
      const from = lastDig || [tx, ty];
      for (const [lx, ly] of lineTiles(from[0], from[1], tx, ty)) doDig(lx, ly, true);
      lastDig = [tx, ty];
    }
    renderer.setHover({ x: tx, y: ty, mode: 'dig' });
    e.preventDefault();
  }
}
function onPointerUp(e) {
  pointers.delete(e.pointerId);
  if (pointers.size < 2 && dragMode === 'pinch') { dragMode = null; pinchStart = null; }
  if (pointers.size === 0) { dragMode = null; lastDig = null; panStart = null; }
}
function clampCamPublic() {
  // 借用 renderer 内部 clamp：通过 centerOn 不可行，直接调 panBy(0,0) 触发 clamp
  renderer.panBy(0, 0);
}

function onWheel(e) {
  if (!state) return;
  e.preventDefault();
  const [sx, sy] = canvasPos(e);
  renderer.zoomAt(sx, sy, e.deltaY < 0 ? 1.15 : 1 / 1.15);
}

// ---- 键盘 ----
function onKey(e) {
  if ($('frontDialog').open) return;
  if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (!state) return;
  const k = e.key;
  if (k === ' ') { e.preventDefault(); togglePause(); }
  else if (k === '1') setSpeed(1);
  else if (k === '2') setSpeed(2);
  else if (k === '3') setSpeed(4);
  else if (k === 'Escape') {
    if (!inspectBox.hidden) inspectBox.hidden = true;
    else if (tool !== 'dig') setTool('dig');
  }
  else if (k === 'ArrowLeft') renderer.panBy(40, 0);
  else if (k === 'ArrowRight') renderer.panBy(-40, 0);
  else if (k === 'ArrowUp') renderer.panBy(0, 40);
  else if (k === 'ArrowDown') renderer.panBy(0, -40);
  else if (k === '+' || k === '=') renderer.zoomAt(field.clientWidth / 2, field.clientHeight / 2, 1.2);
  else if (k === '-') renderer.zoomAt(field.clientWidth / 2, field.clientHeight / 2, 1 / 1.2);
}
function togglePause() { speed = speed === 0 ? 1 : 0; if (speed === 0) saveGame(true); audio.click(); updateFastHud(); }
function setSpeed(s) { speed = s; audio.click(); updateFastHud(); }
function setTool(t) {
  tool = t;
  for (const b of document.querySelectorAll('#toolBox [data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
  buildBox.hidden = t !== 'build';
  if (state) { renderer.setHover(null); refreshGuide(); }
  audio.click();
}

// ---- 初始化 ----
function init() {
  renderer = createRenderer(field);
  audio = createAudio();
  btnMute.textContent = audio.muted ? '🔇' : '🔊';

  // 画布
  field.addEventListener('pointerdown', onPointerDown);
  field.addEventListener('pointermove', onPointerMove);
  field.addEventListener('pointerup', onPointerUp);
  field.addEventListener('pointercancel', onPointerUp);
  field.addEventListener('pointerleave', () => { if (state) renderer.setHover(null); });
  field.addEventListener('wheel', onWheel, { passive: false });
  field.addEventListener('contextmenu', (e) => e.preventDefault());
  renderer.resize();
  new ResizeObserver(()=>{ renderer.resize(); if(state) refreshGuide(); }).observe(field);
  window.addEventListener('resize', () => renderer.resize());

  // 顶栏
  $('btnPause').onclick = togglePause;
  for (const b of document.querySelectorAll('#speedBox [data-speed]')) b.onclick = () => setSpeed(+b.dataset.speed);
  $('btnFront').onclick=enterFront;
  $('btnSave').onclick = () => saveGame(false);
  $('btnLoad').onclick = () => { if (state && loadGame(state.mapId)) toast('已读档'); else toast('无存档'); };
  $('btnRestart').onclick = async () => {
    if (await confirmBox('重新开始', '将重置这张地图的所有村落和族谱，旧存档会被新进度覆盖。确定？', '重开')) {
      newGame(state.mapId, state.mode);
    }
  };
  btnMode.onclick = () => {
    if (!state) return;
    state.mode = state.mode === 'goal' ? 'sandbox' : 'goal';
    btnMode.textContent = state.mode === 'goal' ? '目标' : '沙盒';
    shownGoalIndex = -1;
    audio.click();
    toast(state.mode === 'goal' ? '目标模式' : '沙盒模式');
    updateSlowHud();
  };
  $('btnHelp').onclick = () => helpDialog.showModal();
  btnMute.onclick = () => { audio.setMuted(!audio.muted); btnMute.textContent = audio.muted ? '🔇' : '🔊'; };
  $('btnMaps').onclick = () => { if (state) saveGame(true); renderMapCards(); mapDialog.showModal(); };
  $('btnSide').onclick = () => document.body.classList.toggle('side-open');
  $("closeSide").onclick = () => document.body.classList.remove("side-open");

  // 工具栏
  for (const b of document.querySelectorAll('#toolBox [data-tool]')) b.onclick = () => setTool(b.dataset.tool);
  $('btnZoomIn').onclick = () => renderer.zoomAt(field.clientWidth / 2, field.clientHeight / 2, 1.2);
  $('btnZoomOut').onclick = () => renderer.zoomAt(field.clientWidth / 2, field.clientHeight / 2, 1 / 1.2);
  $('goalClose').onclick = () => { goalToast.hidden = true; refreshGuide(); };

  // 页签
  for (const b of document.querySelectorAll('#tabs [data-tab]')) {
    b.onclick = () => {
      activeTab = b.dataset.tab;
      for (const t of document.querySelectorAll('#tabs [data-tab]')) t.classList.toggle('on', t === b);
      for (const p of document.querySelectorAll('.tabpane')) p.classList.toggle('on', p.id === 'tab' + activeTab[0].toUpperCase() + activeTab.slice(1));
      logScrollTop = 0;
      updateSlowHud();
      audio.click();
    };
  }

  // 对话框
  mapDialog.addEventListener('close', () => { if (!state) newGame('spring', 'goal'); });
  document.addEventListener('keydown', onKey);
  // 首次手势解锁音频
  const unlockOnce = () => { audio.unlock(); window.removeEventListener('pointerdown', unlockOnce); window.removeEventListener('keydown', unlockOnce); };
  window.addEventListener('pointerdown', unlockOnce);
  window.addEventListener('keydown', unlockOnce);
  // 页面隐藏时存档
  window.addEventListener('pagehide', () => { if (state) saveGame(true); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && state) saveGame(true); });

  // 启动：显示地图选择
  renderMapCards();
  mapDialog.showModal();
  requestAnimationFrame(frame);
}

init();
