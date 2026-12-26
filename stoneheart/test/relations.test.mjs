import assert from 'node:assert/strict';
import test from 'node:test';
import { createGame, serialize, deserialize, stepGame, STEP, DAY_SECONDS } from '../rules.mjs';
import { diplomacy, relationsDay } from '../relations.mjs';
import {issue,position} from '../front.mjs';
import { BUILD } from '../maps.mjs';

function pair(){
  const a=createGame('spring',{mode:'sandbox'}), b=createGame('spring',{mode:'sandbox'});
  a.worlds=b.worlds=[a,b];
  b.village='远灯';
  b.treaty=a.treaty;
  for(const r of b.residents) r.id+=4;
  for(const w of a.worlds) {
    w.nextResidentId=9;
    Object.assign(w.res,{stone:30,grain:15,iron:0});
  }
  return a.worlds;
}
function run(s,seconds){
  for(let i=0;i<seconds/STEP;i++) stepGame(s,STEP);
}
function next(s){
  for(const w of s.worlds) w.time.dayT=DAY_SECONDS-STEP/2;
  stepGame(s,STEP);
}

test('交易守恒，拒绝交易不扣行动，换村读档不重复结算',()=>{
  const [a,b]=pair();
  assert.ok(!diplomacy(a,'trade','stone','coal').ok);
  assert.ok(diplomacy(a,'trade','stone','grain').ok);
  assert.deepEqual([a.res.stone,b.res.stone,a.res.grain,b.res.grain],[24,36,18,12]);
  const loaded=deserialize(JSON.parse(JSON.stringify(serialize(b))));
  const other=loaded.worlds[0];
  assert.equal(loaded.treaty,other.treaty);
  assert.ok(!diplomacy(other,'gift','stone').ok);
  loaded.res.grain=0;
  next(loaded);
  assert.equal(loaded.treaty.trades,2);
  assert.equal(loaded.res.grain,3);
  assert.equal(loaded.res.stone,30);
});

test('出使后缔约，盟村援粮无需付款，不能对盟友直接宣战',()=>{
  const [a,b]=pair();
  a.treaty.relation=30;
  assert.ok(diplomacy(a,'visit').ok);
  assert.ok(diplomacy(b,'ally').ok);
  b.res.grain=0;
  next(a);
  assert.equal(b.res.grain,3);
  assert.equal(b.res.stone,30);
  assert.equal(a.treaty.aid,1);
  assert.ok(!diplomacy(a,'war').ok);
  assert.ok(diplomacy(a,'break').ok);
});

test('封锁切断贸易，长期对立会自行宣战，谈和后受停战期约束',()=>{
  const [a,b]=pair();
  diplomacy(a,'border');
  assert.ok(!diplomacy(b,'trade','stone','grain').ok);
  for(let d=0;d<16 && a.treaty.status==='peace';d++)next(b);
  assert.equal(a.treaty.status,'war');
  next(a);
  assert.equal(a.treaty.round,1);
  assert.equal(a.res.grain,10);
  assert.ok(diplomacy(b,'peace').ok);
  next(a);
  assert.equal(a.treaty.status,'truce');
  assert.ok(!diplomacy(a,'war').ok);
  for(let d=0;d<4;d++)next(a);
  assert.equal(a.treaty.status,'peace');
});

test('成年守军阵亡留档，子女继承，未成年人不参战',()=>{
  const [a,b]=pair();
  const [defender,child,minor,adult]=b.residents;
  child.age=9; minor.age=3;
  adult.age=61;adult.parents=[defender.id];
  b.build[327]=BUILD.FARM;
  b.society.owners[327]=defender.id;
  a.res.iron=6;
  for(const r of a.residents)r.skill.mine=20;
  assert.ok(diplomacy(a,'war').ok);
  run(a,25);
  assert.equal(a.res.iron,4);
  assert.equal(b.history[0].cause,'战死');
  assert.equal(b.society.owners[327],adult.id);
  assert.equal(child.health,100);
  assert.notEqual(minor.state,'duty');
  assert.equal(a.treaty.losses[1],1);
  run(b,30);
  assert.equal(a.treaty.status,'annexed');
  assert.equal(a.treaty.owner,0);
});

test('出征按实际军粮征召，缺粮的村庄不会派出虚构守军',()=>{
  const [a,b]=pair();
  b.res.grain=0;
  assert.equal(diplomacy(b,'war').ok,false);
  diplomacy(a,'war');
  assert.equal(a.treaty.front.units.length,2);
  assert.equal(a.res.grain,13);
  assert.equal(b.res.grain,0);
  run(a,8);
  assert.equal(a.treaty.status,'war');
  assert.deepEqual(a.treaty.front.gates,[100,100]);
});

test('商队在双方物资互补时自动等价交换，多余库存不会来回倒卖',()=>{
  const [a,b]=pair();
  a.res.iron=6;
  b.res.coal=8;
  next(a);
  assert.deepEqual([a.res.iron,b.res.iron,a.res.coal,b.res.coal],[4,2,3,5]);
  next(b);
  assert.equal(a.treaty.trades,1);
});

test('重伤者退出战场，读档后保留伤势',()=>{
  const [a,b]=pair();
  diplomacy(a,'war');
  run(a,26);
  const wounded=b.residents.find(r=>r.injuredUntil);
  assert.ok(wounded);
  const saved=deserialize(JSON.parse(JSON.stringify(serialize(a))));
  stepGame(saved,STEP);
  const patient=saved.worlds[1].residents.find(r=>r.id===wounded.id);
  assert.equal(patient.state,'infirmary');
  assert.equal(saved.treaty.status,'truce');
});

test('行军实时推进，切村读档保留位置，改道须返回岔口',()=>{
  const [a,b]=pair();
  diplomacy(a,'war');
  run(a,8);
  const u=a.treaty.front.units[0];
  assert.ok(u.d>160 && u.d<300);
  assert.equal(issue(b,u.id,2),false);
  assert.ok(issue(a,u.id,2));
  const saved=deserialize(JSON.parse(JSON.stringify(serialize(b))));
  const v=saved.treaty.front.units[0];
  assert.deepEqual(position(v),position(u));
  run(saved,1);
  assert.ok(v.d<u.d);
  run(saved,5);
  assert.equal(v.lane,2);
  assert.ok(position(v)[1]>240);
  assert.ok(issue(saved.worlds[0],v.id,'hold'));
  const p=position(v);
  run(saved,1);
  assert.deepEqual(position(v),p);
});

test('占领旗点后攻门，兼并保留居民和田契，按库存纳贡，可恢复自治',()=>{
  const [a,b]=pair();
  b.res.grain=0;
  b.society.owners[327]=5;
  b.build[327]=BUILD.FARM;
  const ids=b.residents.map(r=>r.id);
  diplomacy(a,'war');
  run(a,18);
  assert.ok(a.treaty.front.flags.includes(1));
  assert.equal(a.treaty.front.gates[1],100);
  run(b,25);
  assert.equal(a.treaty.status,'annexed');
  assert.deepEqual(b.residents.map(r=>r.id),ids);
  assert.equal(b.society.owners[327],5);
  const saved=deserialize(JSON.parse(JSON.stringify(serialize(b))));
  const home=saved.worlds[0];
  assert.equal(saved.treaty.owner,0);
  assert.equal(diplomacy(saved,'war').ok,false);
  Object.assign(saved.res,{stone:14,grain:9});
  const {stone,grain}=home.res;
  relationsDay(saved);
  assert.deepEqual([saved.res.stone,saved.res.grain],[12,8]);
  assert.deepEqual([home.res.stone,home.res.grain],[stone+2,grain+1]);
  assert.equal(diplomacy(saved,'release').ok,false);
  assert.ok(diplomacy(home,'release').ok);
  assert.equal(saved.treaty.status,'truce');
});

test('双方撤离后归营，战报不再推进',()=>{
  const [a,b]=pair();
  diplomacy(a,'war');
  run(a,3);
  for(const u of a.treaty.front.units) issue(a.worlds[u.side],u.id,'withdraw');
  run(a,5);
  assert.equal(b.treaty.status,'truce');
  const time=b.treaty.front.elapsed;
  run(b,1);
  assert.equal(b.treaty.front.elapsed,time);
  assert.ok(a.residents.every(r=>r.state!=='duty'));
});
