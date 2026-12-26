import { BUILD, RESOURCE_NAMES, RESOURCES } from './maps.mjs';
import { mobilize, advance, standDown } from './front.mjs';

const batch={stone:6,coal:3,iron:2,amber:1,grain:3};
export const charterBetween=()=>({
  status:'peace',relation:10,until:0,round:0,stances:['open','open'],log:[],
  trades:0,last:[-1,-1],wars:0,losses:[0,0],aid:0,score:0,attacker:0
});
const day=s=>s.time.day;
const adults=w=>w.residents.filter(r=>r.age>=18 && r.state!=='down');
const open=t=>t.stances.every(v=>v==='open');
const allies=t=>t.status==='alliance';
function note(s,text,delta=0) {
  const t=s.treaty;
  t.relation=Math.max(-100,Math.min(100,t.relation+delta));
  t.log.unshift('第 '+day(s)+' 天 · '+text);
  t.log.length=Math.min(60,t.log.length);
  return text;
}
function send(a,b,key,n) {
  a.res[key]-=n;
  b.res[key]+=n;
}
const lot=k=>RESOURCE_NAMES[k]+' ×'+batch[k];
function swap(a,b,give,want) {
  send(a,b,give,batch[give]);
  send(b,a,want,batch[want]);
  a.treaty.trades++;
  return note(a,a.village+' 以'+lot(give)+'换回'+lot(want),5);
}
function ties([a,b]) {
  return a.residents.filter(r=>b.residents.some(p=>r.parents.includes(p.id) ||
    p.parents.includes(r.id) || r.parents.some(id=>p.parents.includes(id)) ||
    r.master===p.id || p.master===r.id || r.wardOf===p.id || p.wardOf===r.id)).length;
}
function fighters(w) {
  return adults(w).filter(r=>r.age<60 && !(r.injuredUntil>day(w)) && !r.expecting && r.hunger>15 && r.health>35)
    .sort((a,b)=>strength(b)-strength(a)).slice(0,Math.min(3,Math.ceil(adults(w).length/2)));
}
const strength=r=>r.health/25+r.energy/30+r.mood/40+r.skill.mine/5;
function declare(s) {
  const t=s.treaty;
  Object.assign(t,{status:'war',round:0,score:0,attacker:s.worlds.indexOf(s),wars:t.wars+1});
  mobilize(s,s.worlds.map(muster));
  return note(s,s.village+' 宣战，远征队已向三岔峡谷进发',-45);
}
function truce(s,reason) {
  const t=s.treaty;
  standDown(s,reason);
  t.status='truce';t.until=day(s)+5;
  t.relation=Math.max(-35,t.relation);
  return note(s,reason+'，双方停战至第 '+t.until+' 天');
}

export function diplomacy(s,action,give,want) {
  const t=s.treaty,i=s.worlds.indexOf(s),other=s.worlds[1-i];
  const fail=message=>({ok:false,message});
  if(!other) return fail('尚未分村');
  if(t.status==='annexed'){
    if(t.owner!==i) return fail('属地不再独立开展外交');
    if(action==='release'){
      t.owner=null;
      return {ok:true,message:truce(s,s.village+' 恢复了邻村自治')};
    }
    if(action!=='gift') return fail('两地已统一，只能调拨补给或恢复自治');
  }
  if(t.last[i]===day(s) && action!=='peace') return fail('本村今天已行动');
  if(!adults(s).length || !adults(other).length) return fail('双方都需要成年代表');
  if(t.status==='war' && action!=='peace') return fail('战争期间只能求和');
  let message;
  if(action==='trade' || action==='gift') {
    if(t.status!=='annexed' && !open(t)) return fail('双方都要开放商路');
    if(!RESOURCES.includes(give) || s.res[give]<batch[give]) return fail('本村货物不足一批');
    if(action==='trade'){
      if(!RESOURCES.includes(want)||give===want) return fail('请选择不同的货物');
      if(other.res[want]<batch[want]) return fail('对方库存不足一批');
      if(want==='grain' && other.res.grain<3+other.residents.length) return fail('对方要保留一轮口粮');
      message=swap(s,other,give,want);
    } else {
      send(s,other,give,batch[give]);
      message=note(s,s.village+' 赠送'+lot(give),12);
    }
  } else if(action==='border') {
    const close=t.stances[i]==='open';
    if(close && allies(t)) return fail('请先解除盟约');
    t.stances[i]=close?'closed':'open';
    message=note(s,s.village+(close?' 封闭商路':' 重开商路'),close?-12:4);
  } else if(action==='visit'){
    if(s.res.grain<1) return fail('出使需要 1 岩麦');
    s.res.grain--;
    message=note(s,s.village+' 派出使节，消耗 1 岩麦',10);
  } else if(action==='ally'){
    if(t.status!=='peace' || !open(t) || t.relation<40) return fail('需和平、双方通商且关系达到 40');
    t.status='alliance';
    message=note(s,'双方缔结互助盟约',8);
  } else if(action==='break' && allies(t)){
    t.status='peace';
    message=note(s,s.village+' 退出盟约',-30);
  } else if(action==='war'){
    if(t.status!=='peace') return fail('盟约或停战期内不能宣战');
    if(!fighters(s).length || !s.res.grain) return fail('缺少可出征的成年人或军粮');
    message=declare(s);
  } else if(action==='peace' && t.status==='war'){
    if(!t.front) return fail('部队集结中');
    const cost=ties(s.worlds)?1:3;
    if(s.res.stone<cost) return fail('求和需要石料 ×'+cost);
    send(s,other,'stone',cost);
    message=truce(s,s.village+' 交付 '+cost+' 石料求和');
  } else return fail('当前无法执行该行动');
  t.last[i]=day(s);
  return {ok:true,message};
}

export function muster(w) {
  const army=fighters(w);
  const iron=Math.min(w.res.iron,army.length);
  const defense=w.worlds.indexOf(w)===w.treaty.attacker?0:Math.min(4,w.build.filter(b=>b===BUILD.WALL).length);
  const power=army.reduce((sum,r)=>sum+strength(r),0)+iron*2+defense;
  return {army,iron,defense,power};
}

export function stepFront(s,dt) {
  const t=s.treaty;
  if(t.status!=='war') return;
  // 旧存档的战争尚无战场，首次推进时整编一次。
  if(!t.front) mobilize(s,s.worlds.map(muster));
  const result=advance(s,dt,text=>note(s,text));
  if(result===null) return;
  if(typeof result==='string') return truce(s,result);
  const capital=s.worlds[result],district=s.worlds[1-result];
  const message=capital.village+' 攻破村门，兼并 '+district.village;
  standDown(s,message);
  Object.assign(t,{status:'annexed',owner:result,annexedOn:day(s),tribute:{stone:0,grain:0}});
  return note(s,message);
}

function collect(s) {
  const t=s.treaty, home=s.worlds[t.owner],district=s.worlds[1-t.owner];
  if(!home.residents.length) {
    t.owner=null;
    return truce(s,'主村无人居住，属地恢复自治');
  }
  const grain=Math.min(2,Math.max(0,district.res.grain-2*district.residents.length));
  const stone=Math.min(4,Math.max(0,district.res.stone-12));
  for(const [k,n] of Object.entries({grain,stone})){
    send(district,home,k,n);
    t.tribute[k]+=n;
  }
  if(grain||stone) note(s,district.village+' 上缴岩麦 ×'+grain+'、石料 ×'+stone);
}

// 两村完成各自日结后统一结算，每天只执行一次。
export function relationsDay(s) {
  const t=s.treaty, villages=s.worlds;
  if(villages.length!==2) return;
  if(t.status==='war') return;
  if(t.status==='annexed') return collect(s);
  if(t.status==='truce' && day(s)>=t.until) {
    t.status='peace';
    return note(s,'停战期满，恢复和平，本日议会优先斡旋');
  }
  if(villages.some(w=>!adults(w).length)) return;
  const kin=ties(villages);
  const difference=villages[0].society.law!==villages[1].society.law;
  const shortage=w=>w.res.grain<w.residents.length;
  const tension=(difference?2:0)+(open(t)?0:5)+(villages.some(shortage)?3:0);
  t.relation=Math.max(-100,Math.min(100,t.relation+Math.min(3,kin)-tension));
  if(open(t)){
    const before=t.trades+t.aid;
    for(const [i,w] of villages.entries()){
      const peer=villages[1-i];
      if(!shortage(w) || peer.res.grain<peer.residents.length+3) continue;
      if(allies(t)) {
        send(peer,w,'grain',3);
        t.aid++;
        note(s,peer.village+' 履约救济，送出 3 岩麦',4);
        break;
      }
      const payment=['stone','coal','iron','amber'].find(k=>w.res[k]>=batch[k]);
      if(payment) {swap(w,peer,payment,'grain');break;}
    }
    // 商队先补口粮，再交换双方真正短缺且对方有两批以上的货物。
    if(before===t.trades+t.aid && !villages.some(shortage)){
      const [a,b]=villages;
      const surplus=(w,k)=>k==='grain' ? w.res.grain-2*w.residents.length-4 : w.res[k];
      const exports=(from,to)=>RESOURCES.find(k=>surplus(from,k)>=2*batch[k] && to.res[k]<batch[k]);
      const give=exports(a,b),want=exports(b,a);
      if(give && want) swap(a,b,give,want);
    }
  }
  if(allies(t) && t.relation<0) {
    t.status='peace';
    note(s,'互信耗尽，盟约解散');
  } else if(t.status==='peace' && open(t) && t.relation>=60){
    t.status='alliance';
    note(s,'两村议会通过互助盟约');
  } else if(t.status==='peace' && t.relation<=-60){
    const attacker=villages.find(w=>w.res.grain>=3 && fighters(w).length &&
      (w.society.cases.length || !open(t) || villages.some(shortage)));
    if(attacker) declare(attacker);
  }
}
