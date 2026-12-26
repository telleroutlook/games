// node stoneheart/test/century.mjs — 两图各百年，富粮开局，无玩家干预。
import assert from 'node:assert/strict';
import {createGame,stepGame,placeBuild,STEP,DAY_SECONDS} from '../rules.mjs';
import {BUILD} from '../maps.mjs';
import {registry,relatives} from '../generations.mjs';

for(const id of ['spring','ash']) {
  const s=createGame(id,{mode:'sandbox'});
  Object.assign(s.res,{stone:160,grain:60,amber:10});
  for(let i=0;i<8;i++){
    if(i<6) assert.ok(placeBuild(s,27+i,5,BUILD.FARM).ok);
    assert.ok(placeBuild(s,26+i,6,BUILD.BED).ok);
  }
  assert.ok(placeBuild(s,30,4,BUILD.LAMP).ok);
  let splitDay;
  for(let year=1;year<=100;year++){
    for(let i=0;i<DAY_SECONDS/STEP;i++) stepGame(s,STEP);
    if(s.worlds.length===2) splitDay??=year;
    const all=registry(s);
    assert.equal(all.size,s.worlds.reduce((n,w)=>n+w.history.length+w.residents.length,0));
    for(const w of s.worlds) {
      assert.equal(w.time.day,s.time.day);
      for(const r of w.residents) {
        assert.equal(r.age,w.time.day-r.born);
        for(const parent of r.parents) assert.ok(all.has(parent));
        if(r.spouse) {
          assert.equal(all.get(r.spouse).spouse,r.id);
          assert.ok(!relatives(s,r,all.get(r.spouse)));
        }
      }
      for(const owner of Object.values(w.society.owners)) assert.ok(w.residents.some(r=>r.id===owner));
    }
  }
  assert.equal(s.worlds.length,2);
  const generation=Math.max(...Array.from(registry(s).values(),r=>r.generation));
  assert.ok(generation>=3);
  for(const w of s.worlds){
    assert.ok(w.history.length && w.residents.length);
    console.log({village:w.village,splitDay,generation,alive:w.residents.length,dead:w.history.length,grain:w.res.grain});
  }
}
