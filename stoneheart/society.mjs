import { relatives } from './generations.mjs';
import { BUILD } from './maps.mjs';
import { trust, contacts, family, kin } from './community.mjs';

export const charter = () => ({
  law:'commons', owners:{}, cases:[], resolved:0, publicUntil:{}, shared:{},
  lastVote:0, ballot:'尚未表决', transfers:0, graduates:0
});
export const citizen = () => ({
  skill:{farm:0,mine:0}, credits:0, faction:'commons', lessons:0, tension:0, court:{}
});
const titles = { commons:'公地', house:'家产', guild:'行会' };
const person = (s,id) => s.residents.find(r=>r.id===id);
const favor = (a,b,n) => {
  a.bonds ??= {};
  a.bonds[b.id] = Math.max(-10,Math.min(10,trust(a,b)+n));
};
const experienced = r => r.skill[r.trade] >= 6;

export function forgetPlot(s,i) {
  const c=s.society;
  delete c.owners[i];
  delete c.publicUntil[i];
  delete c.shared[i];
  c.cases=c.cases.filter(x=>x.i!==i);
}
export function plotPriority(s,r,i) {
  const owner = person(s,s.society.owners[i]);
  if (!owner) return 0;
  if (owner===r || kin(owner,r)) return -3;
  if (s.society.shared[i]?.includes(r.id)) return -2;
  return 0;
}

// 粮食归仓，田契决定经营优先权、贡献分成和接班人。
export function produce(s,r,trade,i,report) {
  const c=s.society;
  r.skill[trade]=Math.min(20,r.skill[trade]+(trade==='mine'?0.25:1));
  r.trade = r.skill.mine>r.skill.farm?'mine':'farm';
  if (trade==='mine') {
    if (r.skill.mine%1===0 && r.skill.mine<20) r.credits++;
    return;
  }
  r.credits+=2;
  if (c.law==='commons' || c.publicUntil[i]>s.time.day) return;
  const owner=person(s,c.owners[i]);
  if (!owner) {
    c.owners[i]=r.id;
    report(r.name+' 首收取得田契 · '+point(s,i));
    return;
  }
  if (owner===r || c.shared[i]?.includes(r.id)) return;
  r.credits--;
  owner.credits++;
  if (kin(owner,r) || r.mentor===owner.id || c.cases.some(x=>x.i===i)) return;
  if (trust(r,owner)>=5 && owner.credits<=r.credits) {
    favor(r,owner,-1);
    return;
  }
  favor(r,owner,-2);
  c.cases.push({i,a:r.id,b:owner.id,age:0});
  report(r.name+' 代收后向 '+owner.name+' 交出 1 点贡献，提出分成异议 · '+point(s,i));
}
const point=(s,i)=> (i%s.w)+','+Math.floor(i/s.w);

function decide(s,x,method,report) {
  const c=s.society, a=person(s,x.a), b=person(s,x.b);
  if (method==='return') {
    delete c.owners[x.i];
    delete c.shared[x.i];
    c.publicUntil[x.i]=s.time.day+3;
    favor(b,a,-2);
    report(point(s,x.i)+' 归公三天，原持契人 '+b.name+' 对 '+a.name+' 不满');
  } else {
    const judge=s.residents.filter(r=>r.age>=18 && r!==a && r!==b && r.state!=='down' && r.energy>=20 &&
      !kin(r,a) && !kin(r,b) && trust(a,r)>=0 && trust(b,r)>=0)
      .sort((u,v)=>trust(a,v)+trust(b,v)-trust(a,u)-trust(b,u))[0];
    if (!judge) return '暂无双方认可且体力足够的外户调解人';
    judge.energy-=8;
    const payment=Math.min(1,b.credits);
    b.credits-=payment; a.credits+=payment;
    (c.shared[x.i] ??= []).push(a.id);
    favor(a,b,3); favor(b,a,1);
    favor(a,judge,2); favor(b,judge,2);
    report(judge.name+' 调解成功，'+b.name+' 退还 '+payment+' 点贡献，'+a.name+' 获得免租共耕权');
  }
  c.resolved++;
  c.cases=c.cases.filter(y=>y!==x);
  return '纠纷已处理';
}

function vote(s,proposal,report) {
  const c=s.society;
  const active=s.residents.filter(r=>r.age>=18 && r.state!=='down');
  // 无田的独立居民可以追随有深交的师傅，正在争租的人坚持自己的主张。
  const endorsements=active.filter(r=>{
    if (r.faction!=='commons' || proposal==='commons' || c.cases.some(x=>x.a===r.id)) return false;
    const teacher=person(s,r.master);
    return teacher?.faction===proposal && active.includes(teacher) && trust(r,teacher)>=5;
  });
  const n=active.filter(r=>r.faction===proposal).length+endorsements.length;
  const pass=n>active.length/2;
  c.ballot='第 '+s.time.day+' 天 · '+titles[proposal]+' '+n+'/'+active.length+' 票'+(pass?'通过':'未过半');
  if (endorsements.length) c.ballot+=' · '+endorsements.map(r=>r.name).join('、')+' 随师投票';
  c.lastVote=s.time.day;
  if (pass && c.law!==proposal) {
    if (proposal==='commons') {
      c.resolved+=c.cases.length;
      c.owners={}; c.shared={}; c.cases=[];
    }
    c.law=proposal;
  }
  report(c.ballot);
  return c.ballot;
}

export function motion(s,type,value,report) {
  if (type==='law' && Object.hasOwn(titles,value)) {
    if (s.society.lastVote===s.time.day) return '今日已表决';
    return vote(s,value,report);
  }
  const x=s.society.cases.find(x=>x.i===Number(value));
  if (!x || !['mediate','return'].includes(type)) return '议案已失效';
  return decide(s,x,type,report);
}

function lineageIncludes(s,teacher,id) {
  const seen=new Set();
  while (teacher) {
    if (teacher.id===id || seen.has(teacher.id)) return true;
    seen.add(teacher.id);
    teacher=person(s,teacher.master);
  }
  return false;
}

export function encounter(s,walkable,report) {
  for (const a of s.residents) {
    if (a.age<18 || a.state==='down') continue;
    const peers=contacts(s,a,walkable);
    // 成年单身居民在相遇时优先结识年龄相近的外户同伴。
    if (!a.spouse && a.state==='idle') {
      const peer=peers.filter(b=>b.age>=18 && !b.spouse && b.state==='idle' &&
        Math.abs(a.age-b.age)<=15 && trust(a,b)>=0 && trust(a,b)<5 && !relatives(s,a,b))
        .sort((b,c)=>Math.abs(a.age-b.age)-Math.abs(a.age-c.age))[0];
      if(peer) favor(a,peer,1);
    }
    for (const b of peers) {
      if (b.age>=18 && trust(a,b)>=4 && trust(b,a)>=4) a.court[b.id]=(a.court[b.id]||0)+1;
    }
    if (!a.mentor && !a.master) {
      const teacher=peers.filter(b=>b.age>=18 && !b.mentor && !lineageIncludes(s,b,a.id) && experienced(b) && trust(a,b)>=2 &&
        (a.role==='auto'||a.role===b.trade) && b.skill[b.trade]>=a.skill[b.trade]+4 &&
        !s.residents.some(r=>r.mentor===b.id))
        .sort((b,d)=>trust(a,d)-trust(a,b))[0];
      if (teacher) {
        a.mentor=teacher.id; a.study=teacher.trade;
        report(a.name+' 跟随 '+teacher.name+' 学习'+(a.study==='farm'?'耕种':'采矿'));
      }
    }
    const teacher=peers.find(b=>b.id===a.mentor);
    if (!teacher || teacher.energy<25 || teacher.state==='sleep' || a.state==='sleep') continue;
    // 贡献可换取脱产教学，资历尚浅的师傅需付出更多体力。
    if (teacher.credits>=2) teacher.credits--;
    else teacher.energy-=2;
    a.skill[a.study]=Math.min(20,a.skill[a.study]+0.5);
    a.lessons++;
    if (a.lessons>=8) {
      a.master=teacher.id; a.mentor=null;
      a.trade=a.study;
      favor(a,teacher,3); favor(teacher,a,2);
      s.society.graduates++;
      report(a.name+' 已出师，可接管 '+teacher.name+' 的行会田契');
    }
  }
}

function households(s,report) {
  const people=s.residents;
  let seats=s.build.reduce((n,b)=>n+Number(b===BUILD.BED),0)-
    people.filter(r=>r.spouse).length;
  for (const a of people) {
    if (a.age<18 || a.mourning>s.time.day || a.state==='down' || a.spouse) continue;
    if (a.immigrant && !a.wardOf && seats>=1 && !people.some(r=>r.age>=18 && r!==a && !r.spouse && trust(a,r)>=4 && trust(r,a)>=4)) {
      const host=people.find(b=>b.spouse && b.id<b.spouse && trust(a,b)>=4 &&
        !people.some(r=>r.wardOf===b.id));
      if (host) {
        a.wardOf=host.id;
        report(host.name+' 家接纳 '+a.name+' 为义亲，获得接班资格');
        continue;
      }
    }
    if (seats<2) continue;
    const b=people.filter(b=>b!==a && b.age>=18 && !(b.mourning>s.time.day) && b.state!=='down' && !b.spouse && !relatives(s,a,b) &&
      trust(a,b)>=4 && trust(b,a)>=4 && a.court[b.id]>=6 && b.court[a.id]>=6)
      .sort((b,d)=>a.court[d.id]-a.court[b.id])[0];
    if (!b) continue;
    a.spouse=b.id; b.spouse=a.id; seats-=2;
    report(a.name+' 与 '+b.name+' 结为伴侣，共享田地经营权');
  }
}

// 每日议程先处理旧案，再根据利益和职业重新结盟。
export function assembly(s,report) {
  const c=s.society;
  households(s,report);
  for (const x of [...c.cases]) {
    x.age++;
    if (x.age>=4) decide(s,x,'return',report);
    else if (x.age>=2) decide(s,x,'mediate',report);
  }
  for (const a of s.residents) {
    const cases=c.cases.filter(x=>x.a===a.id || x.b===a.id);
    a.tension=cases.length*8;
    const specialist=a.role!=='auto' || a.master || s.residents.some(b=>b.mentor===a.id);
    const previous=a.faction;
    a.faction=cases.some(x=>x.a===a.id) ? 'commons' :
      specialist && s.build.includes(BUILD.WORKSHOP) ? 'guild' :
      a.spouse || a.wardOf ? 'house' : 'commons';
    if (previous!==a.faction) {
      a.reason=cases.some(x=>x.a===a.id) ? '分成争议' :
        a.faction==='guild' ? '工坊与师承' : a.faction==='house' ? '家庭经营' : '支持公地';
      report(a.name+' 因'+a.reason+'转而支持'+titles[a.faction]+'制');
    }
  }
  if (s.time.day%3===0 && c.lastVote!==s.time.day) {
    const choices=Object.keys(titles);
    const count=k=>s.residents.filter(r=>r.age>=18 && r.faction===k && r.state!=='down').length;
    // 同票时给在野提案争取跨派支持的机会。
    const best=choices.sort((a,b)=>count(b)-count(a) || Number(a===c.law)-Number(b===c.law))[0];
    if (best!==c.law) vote(s,best,report);
  }
  for (const [idx,id] of Object.entries(c.owners)) {
    const i=Number(idx);
    if (c.cases.some(x=>x.i===i)) continue;
    const owner=person(s,id);
    const heir=s.residents.find(r=>r.age>=18 && r.state!=='down' && (c.law==='guild'
      ? r.master===id && r.study==='farm' : r.wardOf===family(owner)));
    if (!heir || heir===owner || Object.values(c.owners).includes(heir.id)) continue;
    c.owners[i]=heir.id;
    if (c.shared[i]) c.shared[i]=c.shared[i].filter(id=>id!==heir.id);
    // 原持契人保留共耕权，交接不会让师傅立刻向徒弟交租。
    (c.shared[i] ??= []).push(owner.id);
    c.transfers++;
    report(owner.name+' 将 '+point(s,i)+' 的田契交给 '+heir.name);
  }
}
