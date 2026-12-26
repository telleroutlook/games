import { BUILD } from './maps.mjs';
// 议事面板：田产制投票、纠纷调解、师徒与派系展示
// 每秒重绘，保留滚动位置；仅依赖 DOM，无额外依赖。

const LAWS = [
  ["commons", "公地制"],
  ["house", "家产制"],
  ["guild", "行会制"],
];

const FACTIONS = [
  ["commons", "平民"],
  ["house", "家户"],
  ["guild", "行会"],
];

function lawName(law) {
  return (LAWS.find(([k]) => k === law) || [law, law])[1];
}

function factionName(f) {
  return (FACTIONS.find(([k]) => k === f) || [f, f || "无派"])[1];
}

function coord(i, w) {
  return `${i % w},${Math.floor(i / w)}`;
}

function node(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function section(root, title) {
  const box = node("div", "ledger");
  box.appendChild(node("strong", "council-title", title));
  root.appendChild(box);
  return box;
}

function row(box, label, value) {
  const r = node("div", "note");
  r.appendChild(node("span", null, label + "："));
  r.appendChild(node("b", null, value));
  box.appendChild(r);
}

export function renderCouncil(el, s, act) {
  if (!el || !s) return;

  // 保留滚动位置
  const scroll = el.scrollTop;

  // 每秒重绘：清空后重建
  el.textContent = "";

  const society = s.society || { law: "commons", cases: [], owners: {}, resolved: 0 };
  const residents = s.residents || [];
  const byId = new Map(residents.map((r) => [r.id, r]));
  const nameOf = (id) => (id == null || id === "" ? "—" : byId.get(id)?.name ?? `#${id}`);

  // ── 田产制与投票 ──────────────────────────────
  const lawBox = section(el, "田产制");
  row(lawBox, "现行", lawName(society.law));
  lawBox.appendChild(node("div","note",society.ballot));
  lawBox.appendChild(node("div","note","每三天考虑改制。提案须未倒下的成年居民过半支持，每天限一次。"));
  const voteRow = node("div", "council-actions");
  for (const [key, label] of LAWS) {
    const btn = node("button", "role-btn", label);
    if (key === society.law) btn.classList.add('on');
    btn.disabled = key === society.law || society.lastVote===s.time.day;
    btn.addEventListener("click", () => act("law", key));
    voteRow.appendChild(btn);
  }
  lawBox.appendChild(voteRow);

  const hint = {
    commons:'全体共耕。建床让伴侣成家，或建工坊并安排专职居民，可改变派系力量。',
    house:'首收者领契，同户优先耕作。义亲可接班，外户代收需分出贡献。',
    guild:'首收者领契，出师的农徒可接班。师徒互信也会影响投票。'
  };
  lawBox.appendChild(node("div","note",hint[society.law]));
  // ── 派系人数 ──────────────────────────────────
  const counts = {};
  for (const r of residents.filter(r=>r.age>=18)) counts[r.faction] = (counts[r.faction] || 0) + 1;
  const facBox = section(el, "派系");
  for (const [key, label] of FACTIONS) {
    row(facBox, label, `${counts[key] || 0} 人`);
  }

  if (society.cases.length) {
    const notice=node("button","role-btn","查看待决纠纷 · "+society.cases.length);
    notice.onclick=()=>{ el.scrollTop=caseBox.offsetTop-lawBox.offsetTop; };
    lawBox.appendChild(notice);
  }
  // ── 每户：师徒、配偶、收养、田契 ───────────────
  const famBox = section(el, "家庭与师承");
  row(famBox, "出师 / 交接", society.graduates+" 人 / "+society.transfers+" 次");
  if (residents.length === 0) {
    famBox.appendChild(node("div", "note", "暂无居民"));
  }
  for (const r of residents) {
    const line = node("div", "note council-person");
    const parts = [`${r.name}（${r.age<18?"未成年":factionName(r.faction)}）`];
    if (r.reason) parts.push(r.reason);
    if (r.spouse) parts.push(`配偶 ${nameOf(r.spouse)}`);
    if (r.wardOf) parts.push(`义亲 · ${nameOf(r.wardOf)} 家`);
    if (r.mentor) parts.push(`师从 ${nameOf(r.mentor)}`);
    if (r.master) parts.push("出师于 "+nameOf(r.master));
    if (r.mentor) parts.push("授课 "+r.lessons+"/8");
    parts.push("农 "+r.skill.farm.toFixed(1)+" · 矿 "+r.skill.mine.toFixed(1));
    if (r.trade) parts.push(r.trade === "mine" ? "采矿" : "耕作");
    if (r.credits != null) parts.push(`贡献 ${r.credits}`);
    line.appendChild(node("strong", null, parts.shift()));
    line.appendChild(node("div", null, parts.join(" · ")));
    famBox.appendChild(line);
  }

  // ── 田契 ──────────────────────────────────────

  const plotBox = section(el, "田契");
  const plots = Object.entries(society.owners || {});
  if (plots.length === 0) {
    plotBox.appendChild(node("div", "note", "无人持有田契"));
  }
  for (const [idx, ownerId] of plots) {
    row(plotBox, `地块 ${coord(Number(idx), s.w)}`, nameOf(ownerId)+(society.shared[idx]?" · 共耕 "+society.shared[idx].map(nameOf).join("、"):""));
  }
  const unowned = s.build.filter(b=>b===BUILD.FARM).length - plots.length;
  if (unowned > 0) row(plotBox, "公地/未分配", `${unowned} 块`);

  // ── 纠纷 ──────────────────────────────────────
  const caseBox = section(el, "纠纷");
  row(caseBox, "已决", String(society.resolved ?? 0));
  caseBox.appendChild(node("div","note","第 2 次日结起尝试调解，第 4 次仍无解则归公三天。"));
  const cases = society.cases || [];
  if (cases.length === 0) {
    caseBox.appendChild(node("div", "note", "暂无纠纷"));
  }
  for (const c of cases) {
    const item = node("div", "note");
    item.textContent = `地块 ${coord(c.i, s.w)}：${nameOf(c.a)} 与 ${nameOf(c.b)}，历 ${c.age ?? 0} 天`;
    const btns = node("div", "council-actions");
    const med = node("button", "role-btn", "请第三人调解");
    med.addEventListener("click", () => act("mediate", c.i));
    const ret = node("button", "role-btn", "归公");
    ret.addEventListener("click", () => act("return", c.i));
    btns.appendChild(med);
    btns.appendChild(ret);
    item.appendChild(btns);
    caseBox.appendChild(item);
  }

  if (cases.length) lawBox.after(caseBox);
  // 恢复滚动位置（每秒重绘后保持）
  el.scrollTop = scroll;
}
