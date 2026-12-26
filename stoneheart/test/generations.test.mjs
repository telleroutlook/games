import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,serialize,deserialize,stepGame,STEP,DAY_SECONDS,divide,setRole} from '../rules.mjs';
import {BUILD} from '../maps.mjs';
import {allocate,relatives,registry,expedition} from '../generations.mjs';

function nextYear(s){
  s.time.dayT=DAY_SECONDS-STEP/2;
  stepGame(s,STEP);
}
function household(){
  const s=createGame('spring',{mode:'sandbox'});
  const [a,b]=s.residents;
  a.spouse=b.id; b.spouse=a.id;
  a.bonds={2:6}; b.bonds={1:6};
  s.build.fill(BUILD.FARM,327,333);
  s.build.fill(BUILD.BED,387,393);
  s.res.grain=30;
  s.stats.harvests=8;
  s.ledger.days=[{income:20,meals:4}];
  return s;
}

test('怀孕跨存档，儿童不分工，成年后可工作，父母离世后田契交接',()=>{
  let s=household();
  nextYear(s);
  assert.ok(s.residents[0].expecting);
  s=deserialize(JSON.parse(JSON.stringify(serialize(s))));
  nextYear(s);
  const baby=s.residents.find(r=>r.generation===2);
  assert.deepEqual(baby.parents,[1,2]);
  assert.equal(baby.age,0);
  assert.equal(setRole(s,baby.id,'mine').ok,false);
  baby.age=17;
  s.society.owners[327]=1;
  s.residents[0].lifespan=s.residents[0].age+1;
  nextYear(s);
  assert.equal(s.society.owners[327],baby.id);
  assert.equal(setRole(s,baby.id,'farm').ok,true);
  assert.equal(s.residents.find(r=>r.id===2).spouse,null);
  assert.equal(s.history[0].cause,'寿终');
  assert.equal(registry(s).get(1).deceased,s.time.day);
});

test('共同祖先即使已经离世仍能排除近亲配对',()=>{
  const s=household();
  const [a,b]=s.residents;
  s.history=[{id:11,parents:[10]},{id:12,parents:[10]},{id:10,parents:[]}];
  a.parents=[11]; b.parents=[12];
  assert.equal(relatives(s,a,b),true);
  nextYear(s);
  assert.ok(!a.expecting);
});

test('分村携带未成年子女，守恒粮食和建材，两个世界及旧存档可读回',()=>{
  const s=household();
  for(let i=0;i<3;i++){
    const r=structuredClone(s.residents[2]);
    r.id=allocate(s);r.name='村民'+r.id;
    s.residents.push(r);
  }
  Object.assign(s.residents.at(-1),{age:5,guardian:1,parents:[1,2],generation:2});
  s.res.stone=80;
  const plan=expedition(s);
  s.petition={leader:plan.leader,since:1};
  const out=divide(s);
  assert.deepEqual(out.residents.map(r=>r.id),[1,2,7]);
  assert.equal(s.res.grain+out.res.grain,30);
  assert.equal(s.res.stone+out.res.stone+out.stats.beds*5+out.stats.farms*4,80);
  assert.equal(s.worlds.length,2);
  const w=deserialize(JSON.parse(JSON.stringify(serialize(out))));
  assert.equal(w.worlds[1],w);
  assert.equal(registry(w).size,7);
  assert.notEqual(w.terrain,w.worlds[0].terrain);
  w.res.grain=0;
  assert.equal(w.worlds[0].res.grain,24);
  stepGame(w,STEP);
  assert.equal(w.time.t,w.worlds[0].time.t);
  assert.notEqual(allocate(w),allocate(w.worlds[0]));
  const old=serialize(createGame('ash'));
  delete old.history;delete old.others;delete old.selected;
  for(const r of old.residents){delete r.age;delete r.parents;}
  assert.ok(deserialize(old).residents.every(r=>r.age>=18));
});
