import {BUILD,TUNING} from './maps.mjs';
import {trust} from './community.mjs';

export function life(id,day=1) {
  const age=20+(id*7)%13;
  return {age,born:day-age,parents:[],generation:1,lifespan:67+(id*11)%18};
}
export function registry(s) {
  return new Map(s.worlds.flatMap(w=>[...w.history,...w.residents]).map(r=>[r.id,r]));
}

// 共同祖先三代以内及直系亲属不能结伴，历史人物和外村亲属也参与判断。
export function relatives(s,a,b) {
  const all=registry(s);
  function ancestors(r) {
    const seen=new Map([[r.id,0]]);
    for(const [id,d] of seen) {
      const p=all.get(id);
      for(const x of [...(p?.parents||[]),p?.wardOf].filter(Boolean))
        if(!seen.has(x)) seen.set(x,d+1);
    }
    return seen;
  }
  const left=ancestors(a), right=ancestors(b);
  if(left.has(b.id)||right.has(a.id)) return true;
  return [...left].some(([id,d])=>d<=3 && right.get(id)<=3);
}

export function allocate(s) {
  const id=Math.max(...s.worlds.map(w=>w.nextResidentId));
  for(const w of s.worlds) w.nextResidentId=id+1;
  return id;
}

// 迁走或去世时清理本地关系，亲缘记录保留在族谱中。
export function release(s,leaving,report) {
  const c=s.society;
  const gone=new Set(leaving.map(r=>r.id));
  const stay=s.residents.filter(r=>!gone.has(r.id));
  for(const r of leaving) if(r.job) s.claimed.delete(r.job.i);
  for(const r of stay) {
    if(gone.has(r.spouse)) { (r.former??=[]).push(r.spouse); r.spouse=null; r.mourning=s.time.day+3; }
    if(gone.has(r.mentor)) { r.mentor=null; r.lessons=0; }
    if(gone.has(r.partner)) r.partner=null;
    if(gone.has(r.guardian)) r.guardian=null;
  }
  c.cases=c.cases.filter(x=>!gone.has(x.a)&&!gone.has(x.b));
  for(const [i,id] of Object.entries(c.owners)) {
    if(gone.has(id)) {
      const adults=stay.filter(r=>r.age>=18);
      const heir=adults.find(r=>r.parents.includes(id)) ||
        adults.find(r=>r.wardOf===id) ||
        adults.find(r=>leaving.find(p=>p.id===id)?.spouse===r.id) ||
        adults.find(r=>r.master===id && r.study==='farm');
      if(heir) {
        c.owners[i]=heir.id;
        c.transfers++;
        report(heir.name+' 继承了田契（'+(i%s.w)+'，'+Math.floor(i/s.w)+'）');
      } else delete c.owners[i];
    }
    if(c.shared[i]) c.shared[i]=c.shared[i].filter(x=>!gone.has(x)&&x!==c.owners[i]);
    if(!c.owners[i] || !c.shared[i]?.length) delete c.shared[i];
  }
  s.residents=stay;
}

export function ageVillage(s,report) {
  const dead=[];
  for(const r of s.residents) {
    r.age++;
    if(r.age===18) {
      r.guardian=null;
      report(r.name+' 成年，可参加劳动与表决');
    }
    if(r.age===60) report(r.name+' 步入老年，劳动速度逐年降低');
    if(r.age>=r.lifespan || r.exposure>=180) {
      const cause=r.age>=r.lifespan?'寿终':r.hunger<=0?'饥荒':'水患';
      archive(s,r,cause,report);
      dead.push(r);
    }
  }
  if(dead.length) release(s,dead,report);
  assignGuardians(s);
}

function archive(s,r,cause,report) {
  const {id,name,age,born,parents,spouse,generation,wardOf,master,former}=r;
  s.history.push({id,name,age,born,parents,spouse,generation,wardOf,master,former,deceased:s.time.day,cause});
  report(name+' 因'+cause+' 离世，享年 '+age+' 岁');
}
export function loseResident(s,r,cause,report) {
  archive(s,r,cause,report);
  release(s,[r],report);
  assignGuardians(s);
}
function assignGuardians(s) {
  for(const child of s.residents.filter(r=>r.age<18)) {
    const adults=s.residents.filter(r=>r.age>=18);
    child.guardian=(adults.find(r=>child.parents.includes(r.id)) ||
      adults.find(r=>r.id===child.guardian) || adults[0])?.id;
  }
}

const names=Array.from('砾溪岚铜萤青星苔松砚雪岩鸣谷沐梨');
export function grow(s,canFeed,make,report) {
  const day=s.time.day;
  for(const a of [...s.residents]) {
    if(!a.expecting || a.expecting.due>day) continue;
    const {other,generation}=a.expecting;
    a.expecting=null;
    const id=allocate(s);
    const name=names[id%16]+names[Math.floor(id/16)%16];
    const baby=make(s,id,name,Math.floor(a.x),Math.floor(a.y));
    Object.assign(baby,{age:0,born:day,parents:[a.id,other],guardian:a.id,generation,
      bonds:{[a.id]:6,[other]:6}});
    for(const p of s.residents.filter(r=>baby.parents.includes(r.id))) {
      (p.bonds??={})[id]=7;
      p.lastBirth=day;
    }
    s.residents.push(baby);
    report(a.name+' 家迎来第 '+generation+' 代新生儿 '+name);
  }
  if(s.residents.some(r=>r.expecting)) return true;
  const beds=s.build.filter(b=>b===BUILD.BED).length;
  if(beds<2 || s.residents.length>=Math.min(beds+2,TUNING.popCap) || !canFeed(s.residents.length+1)) return false;
  const ready=r=>r.age>=18 && r.age<=45 && r.health>=60 && r.mood>=45 &&
    r.hunger>=25 && day-(r.lastBirth??-10)>=5;
  const couples=s.residents.filter(r=>r.spouse>r.id && ready(r))
    .sort((a,b)=>(a.lastBirth||0)-(b.lastBirth||0));
  for(const a of couples) {
    const b=s.residents.find(r=>r.id===a.spouse);
    if(!b || !ready(b) || Math.min(trust(a,b),trust(b,a))<4 || relatives(s,a,b)) continue;
    a.expecting={due:day+1,other:b.id,generation:Math.max(a.generation,b.generation)+1};
    report(a.name+' 与 '+b.name+' 预计明年迎来孩子，幼年可与家人同住');
    return true;
  }
  return false;
}

export function expedition(s) {
  if(s.worlds.length>=2 || s.residents.length<7) return null;
  const people=s.residents;
  const crowded=people.length>=s.build.filter(b=>b===BUILD.BED).length;
  const proposals=[];
  for(const a of people.filter(r=>r.spouse>r.id)) {
    const ids=new Set([a.id,a.spouse]);
    const group=people.filter(r=>ids.has(r.id) || (r.age<18 && ids.has(r.guardian)));
    const contested=s.society.cases.some(x=>ids.has(x.a)||ids.has(x.b));
    const dissent=group.some(r=>r.age>=18 && r.faction!==s.society.law);
    if(!crowded && !contested && !dissent) continue;
    if(group.length>5 || group.some(r=>r.expecting||r.state==='down') ||
      people.filter(r=>r.age>=18&&!group.includes(r)).length<2) continue;
    const farms=Math.ceil(group.length*0.65);
    const stone=farms*4+group.length*5;
    const grain=group.length*2;
    if(s.res.stone<stone || s.res.grain<grain+people.length-group.length) continue;
    const reason=contested?'田租争议':dissent?'议会分歧':'床位紧张';
    proposals.push({leader:a.id,group,stone,grain,farms,score:2*Number(contested)+Number(dissent),
      text:reason+'，'+group.map(r=>r.name).join('、')+' 希望另立聚落。携带 '+stone+' 石料建田和床，另带 '+grain+' 岩麦。'});
  }
  return proposals.sort((a,b)=>b.score-a.score)[0];
}
