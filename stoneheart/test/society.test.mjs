import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,serialize,deserialize,councilAction,removeBuild,tileWalkable} from '../rules.mjs';
import {assembly,produce,encounter} from '../society.mjs';
import {BUILD} from '../maps.mjs';
const noop=()=>{};
const plot=5*60+30;

function dispute() {
  const s=createGame('spring');
  s.society.law='house';
  s.build[plot]=BUILD.FARM;
  s.stats.farms++;
  for(const r of s.residents.slice(0,2)) produce(s,r,'farm',plot,noop);
  return s;
}

test('第三人调解退租，共耕权跨存档保留，拆田后失效',()=>{
  const s=dispute();
  const [a,b,j]=s.residents;
  assert.equal(s.society.cases.length,1);
  assert.equal(a.credits,3);
  councilAction(s,'mediate',plot);
  assert.equal(j.energy,72);
  assert.equal(a.credits,2);
  assert.equal(b.credits,2);
  const saved=JSON.parse(JSON.stringify(serialize(s)));
  const restored=deserialize(saved);
  produce(restored,restored.residents[1],'farm',plot,noop);
  assert.equal(restored.society.cases.length,0);
  assert.equal(restored.residents[1].credits,4);
  removeBuild(restored,30,5);
  assert.equal(restored.society.owners[plot],undefined);
  assert.equal(restored.society.shared[plot],undefined);
});

test('没有中立调解人时案件延续，四次日结后归公三天',()=>{
  const s=dispute();
  // 两户各两人，配偶均不能作为中立人，家产制仍占多数。
  for (const [a,b] of [[1,3],[2,4]]) {
    s.residents[a-1].spouse=b;
    s.residents[b-1].spouse=a;
  }
  assert.match(councilAction(s,'mediate',plot),/暂无/);
  for(let day=2;day<=5;day++){
    s.time.day=day;
    assembly(s,noop);
  }
  assert.equal(s.society.publicUntil[plot],8);
  produce(s,s.residents[0],'farm',plot,noop);
  assert.equal(s.society.owners[plot],undefined);
});

test('师承不成环，授课八次后出师，农事学徒可接管行会田契',()=>{
  const s=createGame('spring');
  s.residents.length=2;
  const [a,b]=s.residents;
  a.trade='farm'; a.skill.farm=8;
  a.bonds={2:6}; b.bonds={1:6};
  s.society.law='guild';
  s.build[plot]=BUILD.FARM;
  s.society.owners[plot]=a.id;
  for(let i=0;i<8;i++) encounter(s,tileWalkable,noop);
  assert.equal(b.master,a.id);
  assert.equal(b.skill.farm,4);
  b.skill.farm=16;
  encounter(s,tileWalkable,noop);
  assert.equal(a.mentor,undefined);
  assembly(s,noop);
  assert.equal(s.society.owners[plot],b.id);
  assert.deepEqual(s.society.shared[plot],[a.id]);
});

test('有床位和长期互信才能成家，义亲有继承权',()=>{
  const s=createGame('ash');
  const [a,b,d]=s.residents;
  a.bonds={2:5}; b.bonds={1:6}; d.bonds={1:6}; d.immigrant=true;
  for(let i=0;i<6;i++) encounter(s,tileWalkable,noop);
  assembly(s,noop);
  assert.ok(!a.spouse);
  s.build.fill(BUILD.BED,plot+1,plot+4);
  s.build[plot]=BUILD.FARM;
  s.society.law='house';s.society.owners[plot]=a.id;
  assembly(s,noop);
  assert.equal(a.spouse,b.id);
  assert.equal(b.spouse,a.id);
  assert.equal(d.wardOf,a.id);
  assert.equal(s.society.owners[plot],d.id);
});

test('平票维持原制，次日出师者可追随师傅投票，旧存档可升级',()=>{
  const save=serialize(createGame('ash'));
  delete save.society;
  for (const r of save.residents) delete r.skill;
  const s=deserialize(save);
  const [a,b,d]=s.residents;
  a.faction=b.faction='house';
  assert.match(councilAction(s,'law','house'),/未过半/);
  assert.match(councilAction(s,'law','guild'),/今日/);
  s.time.day++;
  d.master=a.id;d.bonds={1:6};
  assert.match(councilAction(s,'law','house'),/随师/);
  assert.equal(s.society.law,'house');
  assert.deepEqual(s.residents[0].skill,{farm:0,mine:0});
});
