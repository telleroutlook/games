// stoneheart/lineage-panel.mjs
//
// 族谱与分村面板（原生 DOM，无外部依赖，全部文本经 textContent 写入）。
//
// 用法：宿主每秒调用 renderLineage(root, s, act) 重绘。
//   - root 为容器，且自身应是滚动容器（overflow 由宿主样式决定）；
//     重绘前后保存/恢复 root.scrollTop，滚动位置不丢失。
//   - 选中人物与当前查看的村落索引保存在 root 上的私有状态里，重绘不丢失。
//   - 村落切换调用 act("switch", 数组索引)；分村申请按钮调用 act("split")。
//   - 人物点选与亲属跳转（跨村祖先/同辈/后代）为面板内部状态，点击后立即重绘。
//
// 数据结构约定：
//   s.worlds 为同一存档内独立聚落数组（含当前 s）。每个 w 有：
//     village 名称、residents 活人列表、res.grain、society.law、history 已逝名单。
//   活人与死者均有：id, name, age, parents(数字数组), born(出生模拟日，可负),
//   deceased(死亡日或空), generation(从 1 起), spouse(伴侣 id 或空), cause(死因或空)。

const STATE_KEY = "__lineagePanelState";

function getState(root) {
  if (!root[STATE_KEY]) {
    root[STATE_KEY] = { selectedId: null, villageIndex: 0 };
  }
  return root[STATE_KEY];
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function makeButton(label, onClick) {
  const b = make("button", "role-btn", label);
  b.type = "button";
  if (typeof onClick === "function") b.addEventListener("click", onClick);
  return b;
}

function num(v) {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function bornNum(p) {
  const b = num(p.born);
  return b === null ? 0 : b;
}

// 汇总全部聚落的人物索引：id -> { person, worldIndex, dead }；父母 id -> 子女数组。
// 跨村遍历（祖先/同辈/后代）都基于这份全局索引按 id 进行。
function buildIndex(s) {
  const worlds = Array.isArray(s.worlds) && s.worlds.length > 0 ? s.worlds : [s];
  const byId = new Map();
  const childrenOf = new Map();
  for (let worldIndex = 0; worldIndex < worlds.length; worldIndex += 1) {
    const w = worlds[worldIndex] || {};
    const groups = [
      { list: Array.isArray(w.residents) ? w.residents : [], dead: false },
      { list: Array.isArray(w.history) ? w.history : [], dead: true },
    ];
    for (const group of groups) {
      for (const p of group.list) {
        if (!p || p.id === undefined || p.id === null) continue;
        byId.set(p.id, { person: p, worldIndex, dead: group.dead });
        const parents = Array.isArray(p.parents) ? p.parents : [];
        for (const pid of parents) {
          if (!childrenOf.has(pid)) childrenOf.set(pid, []);
          childrenOf.get(pid).push(p);
        }
      }
    }
  }
  return { worlds, byId, childrenOf };
}

// 祖先：沿 parents 向上 BFS；seen 集合防止数据成环时死循环。
function ancestorsOf(startId, byId) {
  const found = [];
  const seen = new Set([startId]);
  let frontier = [startId];
  while (frontier.length > 0) {
    const next = [];
    for (const id of frontier) {
      const entry = byId.get(id);
      if (!entry) continue;
      const parents = Array.isArray(entry.person.parents) ? entry.person.parents : [];
      for (const pid of parents) {
        if (seen.has(pid)) continue;
        seen.add(pid);
        const parentEntry = byId.get(pid);
        if (parentEntry) found.push(parentEntry);
        next.push(pid);
      }
    }
    frontier = next;
  }
  return found;
}

// 后代：沿子女映射向下 BFS；seen 集合防止数据成环时死循环。
function descendantsOf(startId, childrenOf, byId) {
  const found = [];
  const seen = new Set([startId]);
  let frontier = [startId];
  while (frontier.length > 0) {
    const next = [];
    for (const id of frontier) {
      const kids = childrenOf.get(id) || [];
      for (const kid of kids) {
        if (!kid || kid.id === undefined || kid.id === null) continue;
        if (seen.has(kid.id)) continue;
        seen.add(kid.id);
        const entry = byId.get(kid.id);
        if (entry) found.push(entry);
        next.push(kid.id);
      }
    }
    frontier = next;
  }
  return found;
}

// 同辈：generation 相同的所有人（排除自身），按出生排序。
function peersOf(entry, byId) {
  const gen = entry.person.generation;
  const out = [];
  for (const pair of byId) {
    const id = pair[0];
    const e = pair[1];
    if (id === entry.person.id) continue;
    if (e.person.generation === gen) out.push(e);
  }
  out.sort((a, b) => bornNum(a.person) - bornNum(b.person));
  return out;
}

// 人物按钮标签：在世显示年龄；已故显示生卒与死因；不在当前查看村落时附注村名。
function personLabel(entry, worlds, currentIndex) {
  const p = entry.person;
  let label;
  if (entry.dead) {
    const born = num(p.born);
    const died = num(p.deceased);
    let span = "已故";
    if (born !== null && died !== null) {
      span += `，享年 ${died - born} 岁`;
    }
    if (p.cause) span += `，死因：${p.cause}`;
    label = `${p.name}（${span}）`;
  } else {
    const age = num(p.age);
    label = `${p.name}（在世${age !== null ? `，${age} 岁` : ""}）`;
  }
  if (entry.worldIndex !== currentIndex) {
    const w = worlds[entry.worldIndex];
    label += `〔${(w && w.village) || "他村"}〕`;
  }
  return label;
}

export function renderLineage(root, s, act) {
  if (!root || !s) return;
  const state = getState(root);
  if (state.world !== s) {
    state.world=s;
    state.villageIndex=s.worlds.indexOf(s);
    state.selectedId=null;
    root.scrollTop=0;
  }
  const indexed = buildIndex(s);
  const worlds = indexed.worlds;
  const byId = indexed.byId;
  const childrenOf = indexed.childrenOf;

  // 校正状态：村落索引越界则收敛；选中人物已不在册则清除。
  if (state.villageIndex > worlds.length - 1) state.villageIndex = worlds.length - 1;
  if (state.villageIndex < 0) state.villageIndex = 0;
  if (state.selectedId !== null && !byId.has(state.selectedId)) state.selectedId = null;

  const rerender = () => renderLineage(root, s, act);
  const jumpTo = (entry) => {
    state.selectedId = entry.person.id;
    root.scrollTop=0;
    rerender();
  };

  // 重绘前保存滚动位置，重建后恢复。
  const prevScroll = root.scrollTop;
  root.textContent = "";

  root.appendChild(make("div", "council-title", "族谱与分村"));

  // —— 顶部村落切换 ——
  const switchRow = make("div", "council-actions");
  worlds.forEach((w, i) => {
    const name = (w && w.village) || `聚落 ${i + 1}`;
    const label = i === state.villageIndex ? `▣ ${name}` : `▢ ${name}`;
    switchRow.appendChild(makeButton(label, () => {
      if (typeof act === "function") act("switch", i);
    }));
  });
  root.appendChild(switchRow);

  // —— 分村申请 ——
  if (s.petition) {
    root.appendChild(make("div", "note", `分村申请：${s.petition.text || "（无正文）"}`));
    const petitionRow = make("div", "council-actions");
    petitionRow.appendChild(makeButton("批准分村", () => {
      if (typeof act === "function") act("split");
    }));
    root.appendChild(petitionRow);
  }

  // —— 当前查看村落概况 ——
  const current = worlds[state.villageIndex] || {};
  const living = Array.isArray(current.residents) ? current.residents : [];
  const deadList = Array.isArray(current.history) ? current.history : [];
  const grain = current.res && num(current.res.grain) !== null ? current.res.grain : 0;
  const law = {commons:"公地制",house:"家产制",guild:"行会制"}[current.society.law];
  const info = make("div", "ledger");
  info.appendChild(make("div", null, `村落：${current.village || "未知"}`));
  info.appendChild(make("div", null, `粮食：${grain}`));
  info.appendChild(make("div", null, `律法：${law}`));
  info.appendChild(make("div", null, `人口：在世 ${living.length} 人，已故 ${deadList.length} 人`));
  info.appendChild(make("div","note","一日一岁 · 18 岁成年 · 60 岁后逐年减速"));
  if (worlds.length===1 && !s.petition) info.appendChild(make("div","note","达到 7 人后，拥挤、田租纠纷或派系分歧可能促成分村。"));
  root.appendChild(info);

  // —— 本村人物名单（按世代分组，在世在前）——
  const roster = make("div", "ledger");
  const byGen = new Map();
  const collect = (p, dead) => {
    if (!p || p.id === undefined || p.id === null) return;
    const g = num(p.generation) !== null ? num(p.generation) : 1;
    if (!byGen.has(g)) byGen.set(g, []);
    byGen.get(g).push({ person: p, worldIndex: state.villageIndex, dead });
  };
  for (const p of living) collect(p, false);
  for (const p of deadList) collect(p, true);
  const gens = Array.from(byGen.keys()).sort((a, b) => a - b);
  if (gens.length === 0) {
    roster.appendChild(make("div", "note", "本村暂无在册人物。"));
  }
  for (const g of gens) {
    roster.appendChild(make("div", null, `—— 第 ${g} 代 ——`));
    const entries = byGen.get(g).slice().sort((a, b) => {
      if (a.dead !== b.dead) return a.dead ? 1 : -1;
      return bornNum(a.person) - bornNum(b.person);
    });
    for (const e of entries) {
      const selected = state.selectedId === e.person.id;
      roster.appendChild(makeButton(
        (selected ? "◈ " : "") + personLabel(e, worlds, state.villageIndex),
        () => jumpTo(e),
      ));
    }
  }
  root.appendChild(roster);

  // —— 选中人物详情（亲属可跨村跳转）——
  if (state.selectedId !== null) {
    const entry = byId.get(state.selectedId);
    if (entry) {
      const title=make("div","council-title","人物详情");
      const detail = make("div", "ledger");
      const p = entry.person;
      const home = worlds[entry.worldIndex] || {};
      const gen = num(p.generation);
      detail.appendChild(make("div", null,
        `${p.name} · 第 ${gen !== null ? gen : "?"} 代 · ${home.village || "未知村落"}`));

      if (entry.dead) {
        const born = num(p.born);
        const died = num(p.deceased);
        let line = "已故。";
        if (born !== null) line += ` 生于${born<1?"开村前 "+(1-born)+" 年":"第 "+born+" 天"}。`;
        if (died !== null) line += ` 卒于第 ${died} 日。`;
        if (born !== null && died !== null) line += ` 享年 ${died - born} 岁。`;
        line += ` 死因：${p.cause || "不详"}。`;
        detail.appendChild(make("div", null, line));
      } else {
        const age = num(p.age);
        const born = num(p.born);
        let line = "在世。";
        if (age !== null) line += ` ${age} 岁。`;
        if (born !== null) line += ` 生于${born<1?"开村前 "+(1-born)+" 年":"第 "+born+" 天"}。`;
        detail.appendChild(make("div", null, line));
      }

      const addRelatives = (title, entries) => {
        detail.appendChild(make("div", null, title));
        if (!entries || entries.length === 0) {
          detail.appendChild(make("div", "note", "无"));
          return;
        }
        const row = make("div", "council-actions");
        for (const e of entries) {
          row.appendChild(makeButton(personLabel(e, worlds, state.villageIndex), () => jumpTo(e)));
        }
        detail.appendChild(row);
      };

      if (p.expecting) detail.appendChild(make("div","note","预计第 "+p.expecting.due+" 天迎来孩子"));
      if (p.guardian) addRelatives("监护人",[byId.get(p.guardian)].filter(Boolean));
      if (p.wardOf) addRelatives("义亲",[byId.get(p.wardOf)].filter(Boolean));
      // 三代视图只呈现直系关系，跨村查看不会改变当前管理的村庄。
      const tree=make("div","pedigree");
      function branch(ids,title) {
        const line=make("div","branch");
        line.appendChild(make("small",null,title));
        for (const id of ids) {
          const e=byId.get(id);
          if (!e) continue;
          const tag=e.worldIndex===worlds.indexOf(s) ? "" : " ↗";
          const button=makeButton(e.person.name+(e.dead?" †":"")+tag,()=>jumpTo(e));
          button.title=personLabel(e,worlds,worlds.indexOf(s));
          if(id===p.id) button.classList.add("on");
          line.appendChild(button);
        }
        if (line.childElementCount===1) line.appendChild(make("span","note","无记录"));
        tree.appendChild(line);
      }
      branch(p.parents||[],"父母");
      branch([p.id,p.spouse],"本人及伴侣");
      branch((childrenOf.get(p.id)||[]).map(kid=>kid.id),"子女");
      detail.appendChild(tree);
      detail.appendChild(make("div","note","† 已故　↗ 另一村　点击姓名查看家系"));
      if (p.former) addRelatives("已故伴侣",p.former.map(id=>byId.get(id)).filter(Boolean));

      // 跨村祖先 / 同辈 / 后代（BFS 已防环）
      addRelatives("祖先（跨村）：", ancestorsOf(p.id, byId));
      addRelatives("同辈：", peersOf(entry, byId));
      addRelatives("后代（跨村）：", descendantsOf(p.id, childrenOf, byId));

      root.insertBefore(title,roster);
      root.insertBefore(detail,roster);
    }
  }

  root.scrollTop = prevScroll;
}