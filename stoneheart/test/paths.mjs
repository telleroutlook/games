import {createGame,placeBuild,setRole,STEP,DAY_SECONDS,stepGame} from '../rules.mjs';
import {BUILD} from '../maps.mjs';
import assert from 'node:assert/strict';
const outcomes=new Set();
for(const id of ['spring','ash']) for(const layout of ['commons','house','guild']){
 const s=createGame(id,{mode:'sandbox'});
 Object.assign(s.res,{stone:150,grain:60,coal:20,amber:10});
 function add(x,y,b){assert.ok(placeBuild(s,x,y,b).ok)}
 for(let j=0;j<6;j++){
   add(27+j,5,BUILD.FARM);
   if(layout!=='commons')add(27+j,6,BUILD.BED);
 }
 add(30,4,BUILD.LAMP);
 if(layout==='guild'){
   add(33,5,BUILD.WORKSHOP);
   for(const r of s.residents)setRole(s,r.id,'farm');
 }
 for(let day=1;day<=15;day++){
   for(let i=0;i<DAY_SECONDS/STEP;i++)stepGame(s,STEP);
 }
 const c=s.society;
 outcomes.add(c.law);
 assert.equal(s.stats.collapses,0);
 assert.ok(s.res.grain>0);
 for(const r of s.residents){
   const seen=new Set();
   let senior=r;
   while(senior){
     assert.ok(!seen.has(senior.id),'师承不应成环');
     seen.add(senior.id);
     senior=s.residents.find(other=>other.id===senior.master);
   }
 }
 console.log({id,layout,law:c.law,grain:s.res.grain,households:s.residents.filter(r=>r.spouse).length/2,
   deeds:Object.keys(c.owners).length,resolved:c.resolved,pending:c.cases.length,
   transfers:c.transfers,graduates:c.graduates});
}
assert.equal(outcomes.size,3,'富粮开局应能产生三种制度');
