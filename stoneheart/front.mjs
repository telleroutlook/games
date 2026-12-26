// 三路共用东西两段，单位沿折线的弧长行走。战场只存居民 id，生命和死亡归村庄管理。
import { loseResident } from './generations.mjs';

export const roads=[104,240,376].map(y=>{
  const points=[[80,240],[240,240],[320,y],[640,y],[720,240],[880,240]];
  let length=0;
  const segments=points.slice(1).map(([x,y],i)=>{
    const [a,b]=points[i],n=Math.hypot(x-a,y-b);
    length+=n;
    return {a,b,dx:(x-a)/n,dy:(y-b)/n,n};
  });
  return {segments,length,y};
});

export function position(u) {
  const road=roads[u.lane];
  let d=u.side ? road.length-u.d : u.d;
  for(const {a,b,dx,dy,n} of road.segments){
    if(d<=n+1e-6) return [a+dx*d,b+dy*d];
    d-=n;
  }
  return [880,240];
}

export function mobilize(s,forces) {
  const t=s.treaty;
  const f=t.front={elapsed:0,units:[],flags:[0,0,0],gates:[100,100],walls:[],result:'',hits:0};
  for(const [side,w] of s.worlds.entries()){
    const {army,defense}=forces[side];
    f.walls.push(defense);
    const count=Math.min(w.res.grain,army.length);
    army.slice(0,count).forEach((r,index)=>{
      const equipped=w.res.iron>0;
      if(equipped) w.res.iron--;
      w.res.grain--;
      if(r.job) w.claimed.delete(r.job.i);
      Object.assign(r,{job:null,bed:-1,sleepTarget:-1,path:null,state:'duty',energy:Math.max(0,r.energy-15)});
      const lane=[1,0,2][index];
      f.units.push({id:r.id,side,name:r.name,index,lane,route:lane,d:0,order:'advance',
        equipped,mode:'march',cool:0,flash:0,health:r.health});
    });
  }
  t.round=1;
  return f;
}

export function issue(s,id,order) {
  const t=s.treaty;
  if(t.status!=='war'||!t.front) return false;
  const u=t.front.units.find(u=>u.id===id && s.worlds[u.side]===s && !u.out);
  if(!u) return false;
  if([0,1,2].includes(order)) {u.route=order; u.order='advance';}
  else if(['advance','guard','hold','withdraw'].includes(order)) {u.order=order; u.route=u.lane;}
  else return false;
  return true;
}

function releaseUnit(w,u) {
  const r=w.residents.find(r=>r.id===u.id);
  if(r?.state==='duty'){
    r.state='idle';
    r.x=w.entrance[0]+0.5; r.y=w.entrance[1]+0.5;
    if(r.health<=35) r.injuredUntil=w.time.day+2;
  }
}

export function standDown(s,reason) {
  const f=s.treaty.front;
  if(!f || f.result) return;
  f.result=reason;
  for(const u of f.units) releaseUnit(s.worlds[u.side],u);
}

function march(u,step) {
  const turning=u.route!==u.lane;
  if(turning && u.d<=160) u.lane=u.route;
  const goal=u.order==='hold'?u.d:u.order==='withdraw'?0:u.order==='guard'?112:
    u.route!==u.lane?160:roads[u.lane].length;
  const move=Math.sign(goal-u.d)*Math.min(step,Math.abs(goal-u.d));
  u.mode=move<0?'return':move>0?'march':'hold';
  u.d=Math.min(roads[u.lane].length,Math.max(0,u.d+move));
}

// 同一帧先计算双方攻击，再一并扣除生命，避免村庄数组顺序决定胜负。
export function advance(s,dt,report) {
  const t=s.treaty,f=t.front;
  f.elapsed+=dt;
  const active=f.units.filter(u=>!u.out);
  const targets=new Map(), damage=new Map();
  for(const u of active){
    u.flash=Math.max(0,u.flash-dt);
    u.cool=Math.max(0,u.cool-dt);
    const r=s.worlds[u.side].residents.find(r=>r.id===u.id);
    if(!r){u.out='lost';continue;}
    targets.set(u,r);
    u.health=r.health;
  }
  for(const [u,r] of targets){
    const [x,y]=position(u);
    let nearest=43,enemy=null;
    for(const v of targets.keys()){
      if(v.side===u.side) continue;
      const [a,b]=position(v);
      const d=Math.hypot(x-a,y-b);
      if(d<nearest) {nearest=d;enemy=v;}
    }
    u.target=enemy?.id;
    if(enemy && u.order!=='withdraw'){
      u.mode='fight';
      if(u.cool<=0){
        const force=12+r.skill.mine*0.7+r.mood/20+(u.equipped?7:0);
        const cover=enemy.d<185 ? f.walls[enemy.side] : 0;
        const hit=Math.round(force*(u.side===t.attacker?1:1.06)-(enemy.equipped?3:0)-cover);
        damage.set(enemy,(damage.get(enemy)||0)+hit);
        u.cool=1.35; f.hits++;
      }
    } else {
      march(u,dt*(24+r.energy/14+Math.min(4,r.skill.mine/3)));
      if(u.order==='withdraw' && u.d===0) {
        u.out='retired';releaseUnit(s.worlds[u.side],u);
        report(r.name+' 撤回村庄');
      }
    }
  }
  for(const [u,hit] of damage){
    const r=targets.get(u),w=s.worlds[u.side];
    r.health=Math.max(0,r.health-hit);u.health=r.health;u.flash=0.32;
    if(!r.health){
      t.losses[u.side]++;u.out='dead';
      loseResident(w,r,'战死',report);
    } else if(r.health<=16) {
      u.out='injured';releaseUnit(w,u);
      report(r.name+' 重伤退场');
    }
  }
  const live=active.filter(u=>!u.out);
  if(!live.length) return '双方撤离';
  for(const [lane,road] of roads.entries()){
    const holders=live.filter(u=>u.lane===lane && Math.abs(u.d-road.length/2)<48);
    const balance=holders.reduce((n,u)=>n+(u.side===0?1:-1),0);
    f.flags[lane]=Math.max(-1,Math.min(1,f.flags[lane]+balance*dt/2));
  }
  for(const u of live){
    if(u.d<roads[u.lane].length-1 || u.mode==='fight' || u.order!=='advance') continue;
    const held=f.flags.filter(v=>u.side===0?v>=0.99:v<=-0.99).length;
    if(!held) continue;
    u.mode='siege';
    const gate=1-u.side;
    f.gates[gate]=Math.max(0,f.gates[gate]-dt*(5+held*2)/(1+0.25*f.walls[gate]));
  }
  if(f.gates.every(n=>n<=0)) return '两座村门同时失守';
  if(f.gates[0]<=0) return 1;
  if(f.gates[1]<=0) return 0;
  if(f.elapsed>=120) return '远征补给耗尽';
  return null;
}
