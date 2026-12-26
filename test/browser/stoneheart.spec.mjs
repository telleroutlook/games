import { test, expect } from '@playwright/test';

test('岩心纪切图保存并可读回两张地图', async ({page}) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/stoneheart/');
  for (const id of ['spring', 'ash']) {
    await page.click(`[data-map="${id}"][data-act="new"]`);
    await page.click('#btnMaps');
    expect(await page.evaluate(id => JSON.parse(localStorage.getItem('stoneheart:v1:'+id)).mapId,id)).toBe(id);
  }
  await page.reload();
  for (const id of ['spring', 'ash']) {
    await page.click(`[data-map="${id}"][data-act="continue"]`);
    await page.click('[data-tab=res]');
    await expect(page.locator('#tabRes .ledger')).toContainText('日需');
    await expect(page.locator('.ties')).toHaveCount(4);
    await page.click('[data-tab=council]');
    const council=page.locator('#tabCouncil');
    await expect(council).toContainText('公地制');
    await council.getByRole('button',{name:'家产制'}).click();
    await expect(council).toContainText('未过半');
    await page.click('#btnSave');
    await page.click('#btnMaps');
  }
  expect(errors).toEqual([]);
});

import {createGame,serialize} from '../../stoneheart/rules.mjs';
import {produce} from '../../stoneheart/society.mjs';
import {BUILD} from '../../stoneheart/maps.mjs';

test('手机议事面板调解田租并保存共耕协议',async({page})=>{
  const s=createGame('spring');
  s.society.law='house';
  const i=5*s.w+30;
  s.build[i]=BUILD.FARM;
  for(const r of s.residents.slice(0,2)) produce(s,r,'farm',i,()=>{});
  await page.setViewportSize({width:390,height:820});
  await page.addInitScript(save=>localStorage.setItem('stoneheart:v1:spring',JSON.stringify(save)),serialize(s));
  await page.goto('/stoneheart/');
  await page.click('[data-map=spring][data-act=continue]');
  await page.click('#btnSide');
  await page.click('[data-tab=council]');
  await page.getByRole('button',{name:'请第三人调解'}).click();
  await expect(page.locator('#tabCouncil')).toContainText('共耕 澜心');
  await page.click('#closeSide');
  await page.click('#btnSave');
  expect(await page.evaluate(i=>JSON.parse(localStorage.getItem('stoneheart:v1:spring')).society.shared[i],i)).toEqual([2]);
});

test('族谱可查逝者并分村，切换管理村落后存档能恢复',async({page})=>{
  const s=createGame('spring');
  s.res.stone=80;
  s.res.grain=24;
  s.residents[0].spouse=2;
  s.residents[1].spouse=1;
  for(let id=5;id<=7;id++){
    s.residents.push({...structuredClone(s.residents[2]),id,name:'岩'+id});
  }
  s.nextResidentId=9;
  s.history=[{id:8,parents:[],age:70,name:'翠岩',born:-70,deceased:0,generation:1,cause:'寿终'}];
  s.residents[2].parents=[8];
  s.residents[2].generation=2;
  s.petition={leader:1,since:1,text:'分村'};
  await page.goto('/stoneheart/');
  await page.evaluate(save=>localStorage.setItem('stoneheart:v1:spring',JSON.stringify(save)),serialize(s));
  await page.reload();
  await page.click('[data-act=continue]');
  await page.click('[data-tab=lineage]');
  const tab=page.locator('#tabLineage');
  await tab.getByRole('button',{name:/翠岩/}).click();
  await tab.locator('.pedigree').getByText('苔伯').click();
  await expect(tab.locator('.pedigree .on')).toContainText('苔伯');
  await tab.getByText('批准分村').click();
  await expect(tab).toContainText('村落：涌泉洞·远灯');
  await page.reload();
  await page.click('[data-act=continue]');
  await page.click('[data-tab=lineage]');
  await expect(tab).toContainText('村落：涌泉洞·远灯');
  await tab.getByRole('button',{name:/初岩/}).click();
  await expect(tab).toContainText('村落：涌泉洞·初岩');
  await expect(tab).toContainText('在世 5 人');
});

test('分村后双方各可行动一次，宣战确认，读档保留战况',async({page})=>{
  const a=createGame('spring'), b=createGame('spring');
  a.worlds=b.worlds=[a,b]; b.village='远灯';
  b.treaty=a.treaty;
  for(const r of b.residents)r.id+=4;
  for(const w of a.worlds){
    w.nextResidentId=9;
    Object.assign(w.res,{stone:30,grain:15,iron:4});
  }
  await page.goto('/stoneheart/');
  await page.evaluate(save=>localStorage.setItem('stoneheart:v1:spring',JSON.stringify(save)),serialize(a));
  await page.reload();
  await page.click('[data-act=continue]');
  await page.click('[data-tab=envoys]');
  const panel=page.locator('#tabEnvoys');
  await panel.locator('select').nth(0).selectOption('stone');
  await panel.locator('select').nth(1).selectOption('grain');
  await panel.getByRole('button',{name:/交换|交易|贸易/}).first().click();
  await expect(panel).toContainText('换回');
  await page.click('[data-tab=lineage]');
  await page.locator('#tabLineage').getByRole('button',{name:/远灯/}).click();
  await page.click('[data-tab=envoys]');
  await panel.getByRole('button',{name:/宣战/}).click();
  await page.click('#confirmOk');
  await expect(page.locator('#frontDialog')).toBeVisible();
  await page.locator('#frontSpeed').getByText('暂停').click();
  await page.locator('#orders').getByText('南路').click();
  await page.click('#frontSave');
  await page.reload();
  await page.click('[data-act=continue]');
  await page.click('[data-tab=envoys]');
  await panel.getByRole('button',{name:/进入战场/}).click();
  await expect(page.locator('#orders .chosen')).toHaveText('南路');
  await page.click('#frontBack');
  const save=await page.evaluate(()=>JSON.parse(localStorage.getItem('stoneheart:v1:spring')));
  expect(save.treaty.trades).toBe(1);
  expect(save.treaty.attacker).toBe(1);
});

import {diplomacy} from '../../stoneheart/relations.mjs';
import {stepGame,STEP} from '../../stoneheart/rules.mjs';

test('攻门读档后实时兼并，属地不能独立宣战，主村可恢复自治',async({page})=>{
  const a=createGame('ash'), b=createGame('ash');
  b.village='灰烬脊·远灯';
  a.worlds=b.worlds=[a,b];
  b.treaty=a.treaty;
  b.res.grain=0;
  for(const r of b.residents)r.id+=4;
  a.nextResidentId=b.nextResidentId=9;
  diplomacy(a,'war');
  for(let i=0;i<45/STEP && a.treaty.front.gates[1]>18;i++)stepGame(a,STEP);
  expect(a.treaty.status).toBe('war');
  await page.goto('/stoneheart/');
  await page.evaluate(save=>localStorage.setItem('stoneheart:v1:ash',JSON.stringify(save)),serialize(b));
  await page.reload();
  await page.click('[data-act=continue]');
  await page.click('[data-tab=envoys]');
  const panel=page.locator('#tabEnvoys');
  await expect(panel).toContainText('属地没有独立外交权');
  await expect(panel.getByRole('button',{name:'宣战'})).toHaveCount(0);
  await page.click('[data-tab=lineage]');
  await page.locator('#tabLineage').getByRole('button',{name:/初岩/}).click();
  await page.click('[data-tab=envoys]');
  await panel.getByText('恢复属地自治').click();
  await page.click('#confirmOk');
  await expect(panel).toContainText('停战到期');
});

for (const [id,width,height] of [['spring',390,820],['ash',844,390],['spring',1280,820]]) {
  test('开局引导可直接点灯、摆床并收起恢复 '+id+' '+width,async({browser})=>{
    const page=await browser.newPage({viewport:{width,height},hasTouch:width!==1280});
    try {
      await page.goto('/stoneheart/');
      await page.click(`[data-map="${id}"][data-act=new]`);
      await page.click('[data-speed="4"]');
      const action=page.locator('#guideAction');
      await expect(action).toHaveText('选择琥珀灯');
      await page.click('#goalClose');
      await expect(page.locator('#guideMark')).toBeHidden();
      await page.click('#guideResume');
      await action.click();
      await expect(page.locator('.build-btn.on')).toContainText('琥珀灯');
      const place=async()=>{
        const mark=page.locator('#guideMark');
        await expect(mark).toBeVisible();
        const box=await mark.boundingBox();
        const x=box.x+box.width/2,y=box.y+box.height/2;
        expect(await page.evaluate(([x,y])=>document.elementFromPoint(x,y).id,[x,y])).toBe('field');
        if(width===1280) await page.mouse.click(x,y);
        else await page.touchscreen.tap(x,y);
      };
      await place();
      await expect(action).toHaveText('选择床');
      await action.click();
      await place();
      await expect(page.locator('#goalDesc')).toContainText('1 / 2');
      await place();
      await page.click('#btnSave');
      const stats=await page.evaluate(id=>JSON.parse(localStorage.getItem('stoneheart:v1:'+id)).stats,id);
      expect(stats.lamps).toBe(1);
      expect(stats.beds).toBe(2);
    } finally { await page.close(); }
  });
}
