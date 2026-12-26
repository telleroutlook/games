// stoneheart/envoy-panel.mjs
// 使节面板：两村外交侧栏（290px，中文，原生 DOM）。
//
// 用法：游戏循环每秒调用 renderEnvoys(root, s, act)。
//   root  —— 侧栏容器元素；
//   s     —— 当前村状态（s.worlds 为两村数组，s.treaty 为双边外交状态）；
//   act   —— 动作分发函数，如 act("trade", give, want)、act("border")。
//
// 渲染约定：
//   - 全部文本经 textContent 写入，不使用 innerHTML；
//   - 复用现有样式类 .council-title / .ledger / .note / .role-btn / .council-actions；
//   - 每秒重绘时保留滚动位置与下拉框选中项（状态未变化时直接跳过重绘）。

// 资源顺序、中文名与单价（stone 1 / coal 2 / iron 3 / amber 6 / grain 2）。
const RES_ORDER = ["stone", "coal", "iron", "amber", "grain"];
const RES_NAME = { stone: "石料", coal: "煤炭", iron: "铁矿", amber: "琥珀", grain: "粮食" };
const RES_VALUE = { stone: 1, coal: 2, iron: 3, amber: 6, grain: 2 };
const BATCH_VALUE = 6; // 每批总价值

const STATUS_LABEL = { peace: "和平", alliance: "结盟", war: "战争", truce: "停战" };

// 分村条件文案（与游戏内分村规则保持一致，可按需调整）。
const SPLIT_CONDITIONS = [
  "至少 7 人，伴侣因拥挤、政见或租约纠纷希望迁出。",
  "为迁出家庭备足建田、铺床的石料和每人 2 份岩麦，原村至少留下两名成年人和一轮口粮。",
  "在「族谱」批准，或等待申请持续三年。",
];

const LOG_LIMIT = 50; // 日志最多展示条数

// 每个 root 的上次渲染快照，用于「状态未变则跳过重绘」。
const snapCache = new WeakMap();

// ---------- 基础工具 ----------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}

function addSection(root, titleText) {
  const wrap = el("div");
  wrap.style.margin = "10px 0";
  wrap.appendChild(el("div", "council-title", titleText));
  const body = el("div");
  wrap.appendChild(body);
  root.appendChild(wrap);
  return body;
}

function makeButton(label, onClick, title) {
  const btn = el("button", "role-btn", label);
  btn.type = "button";
  if (title) btn.title = title;
  btn.addEventListener("click", onClick);
  return btn;
}

function resVal(res, key) {
  return res && Number.isFinite(res[key]) ? res[key] : 0;
}

function popOf(w) {
  return Array.isArray(w.residents) ? w.residents.length : 0;
}

function stanceLabel(st) {
  if (st === "open") return "开放";
  if (st === "closed") return "关闭";
  return "未知";
}

function relationLabel(r) {
  if (r >= 60) return "亲密";
  if (r >= 30) return "友好";
  if (r >= 10) return "友善";
  if (r > -10) return "中立";
  if (r > -30) return "冷淡";
  if (r > -60) return "敌对";
  return "交恶";
}

function relationColor(r) {
  if (r >= 30) return "#6a996a";
  if (r <= -30) return "#c96a6a";
  return "#9a9a8a";
}

function formatDay(until) {
  if (typeof until === "number") return `第 ${until} 日`;
  return String(until);
}

function batchQty(type) {
  const v = RES_VALUE[type];
  return Number.isFinite(v) && v > 0 ? BATCH_VALUE / v : 0;
}

// ---------- 重绘状态保留 ----------

function captureState(root) {
  const state = { scrollTop: root.scrollTop, selects: {}, scrolls: {} };
  root.querySelectorAll("select[data-key]").forEach((sel) => {
    state.selects[sel.dataset.key] = sel.value;
  });
  root.querySelectorAll("[data-scroll]").forEach((node) => {
    state.scrolls[node.dataset.scroll] = node.scrollTop;
  });
  return state;
}

function restoreState(root, prev) {
  root.querySelectorAll("select[data-key]").forEach((sel) => {
    const v = prev.selects[sel.dataset.key];
    if (v == null) return;
    const exists = Array.from(sel.options).some((o) => o.value === v);
    if (exists) sel.value = v;
  });
  Object.keys(prev.scrolls).forEach((key) => {
    const node = root.querySelector(`[data-scroll="${key}"]`);
    if (node) node.scrollTop = prev.scrolls[key];
  });
  root.scrollTop = prev.scrollTop;
}

// 快照：覆盖所有影响渲染的输入（当前村、两村、外交状态）。
function snapshotOf(s, worlds) {
  try {
    return JSON.stringify({
      me: { v: s.village, r: s.res, n: popOf(s) },
      w: worlds.map((w) => ({ v: w.village, r: w.res, n: popOf(w) })),
      day:s.time.day, t: s.treaty || null,
    });
  } catch {
    return null; // 序列化失败时总是重绘
  }
}

// ---------- 不足两村：分村条件 ----------

function buildSplitPanel(root) {
  root.appendChild(el("div", "council-title", "使节面板"));
  root.appendChild(
    el("div", "note", "当前仅有一村，尚无外交对象。分村建立第二村后，可在此开展贸易与外交。")
  );
  root.appendChild(el("div", "council-title", "分村条件"));
  const box = el("div", "note");
  SPLIT_CONDITIONS.forEach((c) => box.appendChild(el("div", null, "· " + c)));
  root.appendChild(box);
}

// ---------- 两村外交面板 ----------

function buildDiplomacyPanel(root, s, other, worlds, fire, prev) {
  const treaty = s.treaty || {};
  const myIdx = worlds.indexOf(s);
  if(treaty.status==="annexed"){
    const used=treaty.last[myIdx]===s.time.day;
    const ruler=worlds[treaty.owner], subject=worlds[1-treaty.owner];
    const box=addSection(root,"领土管理");
    box.appendChild(el("div","ledger",ruler.village+" 已兼并 "+subject.village+" · 第 "+treaty.annexedOn+" 天"));
    for(const w of [ruler,subject]) {
      box.appendChild(el("div","note",w.village+" · "+w.residents.length+" 人 · 岩麦 "+w.res.grain+" · 石料 "+w.res.stone));
    }
    box.appendChild(el("p","note","累计上缴岩麦 "+treaty.tribute.grain+"，石料 "+treaty.tribute.stone+"。属地保留两轮口粮和 12 石料，每日上缴余量中的最多 2 岩麦、4 石料。"));
    if(myIdx===treaty.owner){
      const row=el("div","council-actions");
      for(const key of RES_ORDER) {
        const button=makeButton("拨 "+batchQty(key)+" "+RES_NAME[key],()=>fire("gift",key));
        button.disabled=used || s.res[key]<batchQty(key);
        row.appendChild(button);
      }
      box.append(row,makeButton("恢复属地自治",()=>fire("release")));
    } else box.appendChild(el("p","note","属地没有独立外交权。可从族谱切换至主村。"));
    const log=addSection(root,"领土纪事");
    for(const entry of treaty.log.slice(0,12)) log.appendChild(el("p","note",entry));
    return;
  }
  const otherIdx = other ? worlds.indexOf(other) : -1;
  const stances = Array.isArray(treaty.stances) ? treaty.stances : [];
  const used = treaty.last[myIdx]===s.time.day;
  const myStance = myIdx >= 0 ? stances[myIdx] : null;
  const otherStance = otherIdx >= 0 ? stances[otherIdx] : null;

  root.appendChild(el("div", "council-title", "使节面板"));
  root.appendChild(
    el(
      "div",
      "note",
      `本村 ${s.village}（${popOf(s)} 人）　对方 ${other.village}（${popOf(other)} 人）`
    )
  );

  // ---- 关系状态 ----
  const relBody = addSection(root, "关系状态");
  const status = treaty.status;
  relBody.appendChild(el("div", "note", `状态：${STATUS_LABEL[status] || String(status ?? "未知")}`));

  relBody.appendChild(el("div","note",used?"本村今日已行动":"本村今日可行动 1 次"));
  const relation = Number.isFinite(Number(treaty.relation)) ? Number(treaty.relation) : 0;
  const clamped = Math.max(-100, Math.min(100, relation));
  relBody.appendChild(el("div", "note", `关系：${relation}（${relationLabel(clamped)}）`));

  const track = el("div");
  track.style.cssText =
    "height:8px;border-radius:4px;overflow:hidden;margin:4px 0;background:rgba(128,128,128,0.25);";
  const fill = el("div");
  fill.style.cssText = `height:100%;width:${(clamped + 100) / 2}%;background:${relationColor(clamped)};`;
  track.appendChild(fill);
  relBody.appendChild(track);

  if (status === "truce" && treaty.until != null) {
    relBody.appendChild(el("div", "note", `停战到期：${formatDay(treaty.until)}`));
  }
  if (status === "war") {
    relBody.appendChild(el("div", "note", `军队正在峡谷行军，点击进入战场指挥`));
  }
  relBody.appendChild(el("div", "note", `累计交易：${Number.isFinite(treaty.trades) ? treaty.trades : 0} 次`));

  relBody.appendChild(el("div","note",`援粮 ${treaty.aid} 次 · 阵亡 本村 ${treaty.losses[myIdx]} / 对方 ${treaty.losses[otherIdx]}`));
  // ---- 双方库存 ----
  const invBody = addSection(root, "双方库存");
  const ledger = el("div", "ledger");
  const table = el("table");
  table.style.width = "100%";
  table.style.borderCollapse = "collapse";
  table.style.tableLayout = "fixed";
  table.style.fontSize = "12px";

  const cg = el("colgroup");
  [38, 16, 23, 23].forEach((p) => {
    const col = el("col");
    col.style.width = p + "%";
    cg.appendChild(col);
  });
  table.appendChild(cg);

  const thead = el("thead");
  const headRow = el("tr");
  ["资源", "值", "本村", "对方"].forEach((h) => {
    const th = el("th", null, h);
    th.style.textAlign = "left";
    headRow.appendChild(th);
  });
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = el("tbody");
  RES_ORDER.forEach((k) => {
    const tr = el("tr");
    tr.appendChild(el("td", null, RES_NAME[k]));
    tr.appendChild(el("td", null, RES_VALUE[k]));
    tr.appendChild(el("td", null, resVal(s.res, k)));
    tr.appendChild(el("td", null, resVal(other.res, k)));
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);

  ledger.appendChild(table);
  invBody.appendChild(ledger);

  // ---- 商路 ----
  const borderBody = addSection(root, "商路");
  borderBody.appendChild(
    el("div", "note", `本村商路：${stanceLabel(myStance)}　对方商路：${stanceLabel(otherStance)}`)
  );
  const borderActions = el("div", "council-actions");
  borderActions.appendChild(
    makeButton(
      myStance === "open" ? "关闭本村商路" : "开放本村商路",
      () => fire("border"),
      "开关本村商路"
    )
  );
  borderBody.appendChild(borderActions);

  // ---- 交易 ----
  const tradeBody = addSection(root, "交易");
  tradeBody.appendChild(
    el(
      "div",
      "note",
      `每批总价值 ${BATCH_VALUE}：` +
        RES_ORDER.map((k) => `${RES_NAME[k]}×${batchQty(k)}`).join(" / ")
    )
  );

  const giveSel = el("select");
  giveSel.setAttribute("aria-label","出货");
  giveSel.dataset.key = "give";
  giveSel.style.margin = "2px 4px 2px 0";
  RES_ORDER.forEach((k) => {
    const opt = el("option", null, `${RES_NAME[k]}（值${RES_VALUE[k]}）`);
    opt.value = k;
    giveSel.appendChild(opt);
  });
  const giveRow = el("div");
  giveRow.appendChild(el("span", null, "出货："));
  giveRow.appendChild(giveSel);
  tradeBody.appendChild(giveRow);

  const wantSel = el("select");
  wantSel.setAttribute("aria-label","进货");
  wantSel.dataset.key = "want";
  wantSel.style.margin = "2px 4px 2px 0";
  RES_ORDER.forEach((k) => {
    const opt = el("option", null, `${RES_NAME[k]}（值${RES_VALUE[k]}）`);
    opt.value = k;
    wantSel.appendChild(opt);
  });
  const wantRow = el("div");
  wantRow.appendChild(el("span", null, "进货："));
  wantRow.appendChild(wantSel);
  tradeBody.appendChild(wantRow);

  const preview = el("div", "note");
  tradeBody.appendChild(preview);
  function updatePreview() {
    const g = giveSel.value;
    const w = wantSel.value;
    preview.textContent =
      `本批：出货 ${RES_NAME[g]}×${batchQty(g)} → 进货 ${RES_NAME[w]}×${batchQty(w)}` +
      `（双方各值 ${BATCH_VALUE}）`;
  }
  giveSel.addEventListener("change", updatePreview);
  wantSel.addEventListener("change", updatePreview);

  // 初始选中与上次一致（重绘后由 restoreState 恢复，这里保证预览同步）。
  const initGive = RES_ORDER.includes(prev.selects.give) ? prev.selects.give : "stone";
  const initWant = RES_ORDER.includes(prev.selects.want) ? prev.selects.want : "grain";
  giveSel.value = initGive;
  wantSel.value = initWant;
  updatePreview();

  const tradeActions = el("div", "council-actions");
  tradeActions.appendChild(
    makeButton("交换一批", () => fire("trade", giveSel.value, wantSel.value), "按等值一批交换")
  );
  tradeActions.appendChild(
    makeButton("赠送一批", () => fire("gift", giveSel.value), "赠送一批给对方")
  );
  tradeBody.appendChild(tradeActions);

  // ---- 外交行动 ----
  const dipBody = addSection(root, "外交行动");
  const dipActions = el("div", "council-actions");
  dipActions.appendChild(makeButton("使节", () => fire("visit"), "派遣使节"));
  dipActions.appendChild(makeButton("结盟", () => fire("ally"), "与对方结盟"));
  dipActions.appendChild(makeButton("退盟", () => fire("break"), "退出盟约"));
  dipActions.appendChild(makeButton("宣战", () => fire("war"), "向对方宣战"));
  dipActions.appendChild(makeButton("求和", () => fire("peace"), "向对方求和"));
  dipBody.appendChild(dipActions);
  const atWar=status==='war', allied=status==='alliance';
  const trading=!atWar && myStance==='open' && otherStance==='open';
  const allowed=[!atWar, status==='peace' && trading && relation>=40, allied, status==='peace', atWar];
  Array.from(dipActions.children).forEach((button,i)=>button.disabled=(used && i!==4) || !allowed[i]);
  for(const button of tradeActions.children) button.disabled=used || !trading;
  borderActions.firstChild.disabled=used || atWar || allied;
  dipBody.appendChild(el("div","note",atWar ? "可付石料求和，重伤者会退出战场。" :
    "派使消耗 1 岩麦。关系达到 40 且双方通商可结盟，盟友自动援粮。"));
  if(atWar) {
    tradeBody.parentElement.hidden=true;
    borderBody.parentElement.hidden=true;
  }

  // ---- 日志（最新在前） ----
  const logBody = addSection(root, "日志");
  const logBox = el("div");
  logBox.dataset.scroll = "log";
  logBox.style.maxHeight = "160px";
  logBox.style.overflowY = "auto";
  const log = Array.isArray(treaty.log) ? treaty.log : [];
  const shown = log.slice(0, LOG_LIMIT);
  if (shown.length === 0) {
    logBox.appendChild(el("div", "note", "暂无记录。"));
  } else {
    shown.forEach((entry) => logBox.appendChild(el("div", "note", String(entry))));
    if (log.length > shown.length) {
      logBox.appendChild(
        el("div", "note", `（仅显示最近 ${shown.length} 条，共 ${log.length} 条）`)
      );
    }
  }
  logBody.appendChild(logBox);
}

// ---------- 入口 ----------

export function renderEnvoys(root, s, act) {
  if (!root || !s) return;

  // 始终记录最新 act，按钮回调经 fire 读取，避免重绘间隔内 act 变化导致过期。
  root.__envoyAct = act;
  const fire = (action, ...args) => {
    const a = root.__envoyAct;
    if (typeof a === "function") a(action, ...args);
  };

  const worlds = Array.isArray(s.worlds) ? s.worlds.filter(Boolean) : [];
  const other = worlds.find((w) => w !== s) || null;

  // 状态未变化则跳过重绘（滚动与下拉选项自然保留）。
  const snap = snapshotOf(s, worlds);
  if (snap != null && snapCache.get(root) === snap) return;
  snapCache.set(root, snap);

  const prev = captureState(root);
  root.textContent = "";
  root.style.width = "100%";
  root.style.boxSizing = "border-box";

  if (worlds.length < 2 || !other) {
    buildSplitPanel(root);
  } else {
    buildDiplomacyPanel(root, s, other, worlds, fire, prev);
  }

  restoreState(root, prev);
}