// 每 20 模拟秒结算一次。关系是有方向的，受助者记住施助者。
export const trust = (a,b) => a.bonds?.[b.id] || 0;
export const family = r => r.spouse ? Math.min(r.id,r.spouse) : r.guardian || r.wardOf || r.id;
export const kin = (a,b) => family(a)===family(b);
export const nearby = (a,b) => a !== b && a.state!=="duty" && b.state!=="duty" && Math.hypot(a.x-b.x,a.y-b.y) <= 5;
export const reserve = s => 2 * s.residents.length + 4;

function remember(a,b,delta,reason,report) {
  a.bonds ??= {};
  const before = trust(a,b);
  const after = Math.max(-10, Math.min(10,before+delta));
  a.bonds[b.id] = after;
  a.memory = reason;
  if (before < 4 && after >= 4) report(a.name+' 开始信任 '+b.name+' · '+reason);
  if (before > -3 && after <= -3) report(a.name+' 对 '+b.name+' 心生不满 · '+reason);
  if (before < 0 && after >= 0) report(a.name+' 与 '+b.name+' 和解了');
}

// 短程步行可达才算相遇，避免隔着巷壁交换口粮。
export function contacts(s, a, walkable) {
  const origin = (a.y|0)*s.w+(a.x|0);
  const seen = new Set([origin]);
  let frontier = [origin];
  for (let step=0; step<6; step++) {
    const next = [];
    for (const i of frontier) {
      for (const j of [i-1,i+1,i-s.w,i+s.w]) {
        if (seen.has(j) || Math.abs(j%s.w-i%s.w)>1 || !walkable(s,j%s.w,Math.floor(j/s.w))) continue;
        seen.add(j);
        next.push(j);
      }
    }
    frontier = next;
  }
  return s.residents.filter(b=>nearby(a,b) && seen.has((b.y|0)*s.w+(b.x|0)) && b.state!=='down');
}

export function meet(s,report,walkable) {
  const people = s.residents;
  for (const a of people) {
    const peers = contacts(s,a,walkable);
    const support = b => trust(b,a) + (kin(a,b) ? 5 : 0);
    if (a.state === 'down') {
      const carer = peers.filter(b => b.age>=18 && b.energy >= 35 && b.hunger > 25 && trust(b,a) >= 0)
        .sort((b,c)=>support(c)-support(b))[0];
      if (carer && !a.nursed) {
        a.nursed = true;
        carer.energy -= 10;
        a.recoverIn -= trust(carer,a) >= 4 ? 24 : 14;
        remember(a,carer,5,carer.name+' 照顾了我',report);
        report(carer.name+' 照料 '+a.name+'，消耗 10 精力');
      }
      continue;
    }
    if (s.res.grain === 0 && a.hunger < 25) {
      const donor = peers.filter(b=>b.hunger>55).sort((b,c)=>support(c)-support(b))[0];
      if (donor && support(donor)>=2) {
        donor.hunger-=18;
        a.hunger+=18;
        remember(a,donor,3,donor.name+' 分了口粮',report);
        report(donor.name+' 分粮给 '+a.name+'，双方饱食度一减一增 18');
      } else if (donor) remember(a,donor,-2,donor.name+' 有余粮却没分给我',report);
    }
    const partner = peers.find(b=>a.job && b.job?.kind===a.job.kind);
    if (partner) remember(a,partner,2,'与 '+partner.name+' 一同劳动',report);
    else if (a.state==='idle' && a.hunger>=40) {
      // 闲聊只维系少数密友，其他关系靠共同劳动和照护建立。
      const close = people.filter(b=>!a.parents.includes(b.id) && !b.parents.includes(a.id) && trust(a,b)>=4).length;
      const friend = peers.filter(b=>b.state==='idle' && b.hunger>=40 &&
        (trust(a,b)<0 || (close<2 && trust(a,b)<4)))
        .sort((b,c)=>Math.hypot(b.x-a.x,b.y-a.y)-Math.hypot(c.x-a.x,c.y-a.y))[0];
      if (friend) remember(a,friend,1,'与 '+friend.name+' 一起休息',report);
    }
  }
  for (const a of people) {
    const peers = contacts(s,a,walkable);
    a.social = Math.min(10, peers.reduce((n,b)=>n+(trust(a,b)>=4 ? 4 : trust(a,b)<=-3 ? -6 : 0),0));
    a.partner = peers.find(b=>trust(a,b)>=4 && trust(b,a)>=4)?.id;
  }
}

// 只统计实际收割，不把任务奖励误算为稳定产能。
export function settle(s, yieldPerHarvest) {
  const ledger = s.ledger;
  const total = s.stats.harvests * yieldPerHarvest;
  ledger.days.push({ income: total - ledger.last, meals: ledger.meals });
  ledger.days = ledger.days.slice(-3);
  ledger.last = total;
  ledger.meals = 0;
}
export function supply(s) {
  const days = s.ledger.days;
  return days.reduce((n,d)=>n+d.income,0) / Math.max(1,days.length);
}
