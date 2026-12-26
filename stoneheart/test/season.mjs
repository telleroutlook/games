// node stoneheart/test/season.mjs — 同等建材，入口旱田，无后续玩家操作。
import {createGame,STEP,DAY_SECONDS,stepGame,placeBuild} from '../rules.mjs';
import {BUILD} from '../maps.mjs';
import assert from 'node:assert/strict';
for (const id of ['spring','ash']) {
  for (const fields of [3,6]) {
    const s = createGame(id);
    s.res.stone = 80;
    for (let j=0;j<fields;j++) assert.ok(placeBuild(s,27+j,5,BUILD.FARM).ok);
    for (let j=0;j<6;j++) assert.ok(placeBuild(s,27+j,6,BUILD.BED).ok);
    for (let day=1;day<=30;day++) {
      for (let i=0;i<DAY_SECONDS/STEP;i++) stepGame(s,STEP);
      if ([3,10,30].includes(day))
        console.log({id,fields,day,grain:s.res.grain,people:s.residents.length,
          harvests:s.stats.harvests,collapses:s.stats.collapses});
    }
    assert.equal(s.stats.collapses,0);
    assert.ok(s.stats.harvests>=fields*18);
  }
}
