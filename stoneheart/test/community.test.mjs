import test from 'node:test';
import assert from 'node:assert/strict';
import { meet, trust } from '../community.mjs';
import { STEP, createGame, stepGame, serialize, deserialize, tileWalkable } from '../rules.mjs';
import { BUILD, TILE } from '../maps.mjs';

function pair() {
  const s = createGame('spring');
  s.residents.length = 2;
  const [a,b] = s.residents;
  a.x=29.5; b.x=31.5; a.y=b.y=5.5;
  s.res.grain=0;
  return {s,a,b,visit:()=>meet(s,()=>{},tileWalkable)};
}

test('相互信任后分粮，饱食总量不变，关系和账本能读回',()=>{
  const {s,a,b,visit}=pair();
  for(let i=0;i<4;i++) visit();
  assert.equal(a.partner,b.id);
  a.hunger=15; b.hunger=80;
  visit();
  assert.equal(a.hunger,33);
  assert.equal(b.hunger,62);
  assert.ok(trust(a,b)>trust(b,a));
  s.ledger.meals=3;
  const loaded=deserialize(JSON.parse(JSON.stringify(serialize(s))));
  assert.equal(trust(...loaded.residents),trust(a,b));
  assert.deepEqual(loaded.ledger,s.ledger);
});

test('隔墙没有互动，接触后缺粮生怨，一起休息能和解',()=>{
  const {s,a,b,visit}=pair();
  a.hunger=10;
  s.terrain.fill(TILE.SHALE);
  for(const x of [29,31]) s.terrain[5*s.w+x]=TILE.FLOOR;
  visit();
  assert.equal(trust(a,b),0);
  s.terrain[5*s.w+30]=TILE.FLOOR;
  visit();visit();
  assert.ok(a.social<0);
  a.hunger=65;
  for(let k=0;k<4;k++) visit();
  assert.equal(trust(a,b),0);
});

test('照护消耗精力，每次倒下只能加速一次，生命归零仍可恢复',()=>{
  const {s,a,b,visit}=pair();
  a.health=0;
  stepGame(s,STEP);
  const energy=b.energy;
  visit();visit();
  assert.equal(b.energy,energy-10);
  assert.equal(a.recoverIn,31);
  for(let k=0;k<32/STEP;k++) stepGame(s,STEP);
  assert.ok(a.health>0);
});

test('疲劳居民保留床位，走到床边并恢复精力',()=>{
  const {s,a}=pair();
  s.build[5*s.w+32]=BUILD.BED;
  a.energy=10;
  for(let k=0;k<10/STEP;k++) stepGame(s,STEP);
  assert.equal(a.state,'sleep');
  assert.ok(a.energy>10);
});
