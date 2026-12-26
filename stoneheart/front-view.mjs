import {position, roads, issue} from './front.mjs';
import {paintPass} from './front-art.mjs';

const color=['#54e7dd','#ff9660'];
const modes={march:'行军',return:'回撤',hold:'驻守',fight:'交锋',siege:'攻门',dead:'阵亡',injured:'伤退',retired:'归营',lost:'离队'};
const lanes=['北','中','南'];
const $=id=>document.getElementById(id);
let art,focus,view,rosterKey;
function terrain(){
  if(!art) {
    art=document.createElement('canvas');
    art.width=960;art.height=480;
    paintPass(art.getContext('2d'));
  }
  return art;
}
function label(ctx,x,y,text,tint){
  ctx.font='bold 15px system-ui';
  ctx.textAlign='center';
  ctx.lineWidth=4;ctx.strokeStyle='#081427';
  ctx.strokeText(text,x,y);
  ctx.fillStyle=tint;ctx.fillText(text,x,y);
}
function paint(ctx,f){
  ctx.drawImage(terrain(),0,0);
  for(const [i,road] of roads.entries()){
    const v=f.flags[i], y=road.y;
    const tint=Math.abs(v)>.99?color[v>0?0:1]:'#e0dac1';
    ctx.fillStyle='#503627';ctx.fillRect(477,y-28,5,30);
    ctx.fillStyle=tint;ctx.fillRect(482,y-28,20,12);ctx.fillRect(482,y-16,11,4);
    ctx.fillStyle='#0b1824';ctx.fillRect(455,y+10,50,7);
    ctx.fillStyle=color[v>=0?0:1];ctx.fillRect(456,y+11,48*Math.abs(v),5);
    label(ctx,480,y-36,lanes[i]+'路',tint);
  }
  for(const side of [0,1]){
    const x=side?880:80;
    ctx.fillStyle='#0a1524';ctx.fillRect(x-47,174,94,10);
    ctx.fillStyle=color[side];ctx.fillRect(x-45,176,90*f.gates[side]/100,6);
    label(ctx,x,166,'村门 '+Math.ceil(f.gates[side])+'%',color[side]);
  }
  for(const u of f.units){
    if(u.out) continue;
    const [x,y0]=position(u),y=y0+[0,-17,17][u.index];
    const tint=color[u.side];
    ctx.save();ctx.translate(Math.round(x),Math.round(y));
    ctx.lineWidth=2;
    if(u.id===focus) {
      ctx.strokeStyle='#ffdf90';ctx.beginPath();ctx.ellipse(0,5,16,8,0,0,Math.PI*2);ctx.stroke();
    }
    label(ctx,0,-23,u.name,tint);
    ctx.fillStyle='#0b1222';ctx.fillRect(-15,-19,30,5);
    ctx.fillStyle=u.health<35?'#ff6767':tint;ctx.fillRect(-14,-18,28*u.health/100,3);
    const stride=['march','return'].includes(u.mode)?Math.round(Math.sin(f.elapsed*14)*2):0;
    ctx.scale(u.side?-1:1,1);
    ctx.fillStyle='#201c2b';ctx.fillRect(-6+stride,2,5,6);ctx.fillRect(2-stride,2,5,6);
    ctx.fillStyle=u.flash>0?'#fff':tint;ctx.fillRect(-7,-6,14,10);ctx.fillRect(-9,-11,18,4);
    ctx.fillStyle='#ffca80';ctx.fillRect(-5,-7,10,5);
    ctx.fillStyle='#261e28';ctx.fillRect(2,-6,2,2);
    ctx.fillStyle=u.equipped?'#e1edff':'#995b39';ctx.fillRect(-6,-15,12,5);
    ctx.fillStyle='#492c21';ctx.fillRect(-8,-2,9,8);
    ctx.fillStyle=tint;ctx.fillRect(-6,-1,5,5);
    ctx.fillStyle='#f6e6cc';ctx.fillRect(6,-2,u.cool>1.08?22:11,3);
    ctx.restore();
  }
}
function button(text,fn){
  const b=document.createElement('button');b.textContent=text;b.onclick=fn;return b;
}
export function drawFront(s){
  if(!$('frontDialog').open) return;
  const f=s.treaty.front;
  if(!f || view!==s){$('frontDialog').close();return;}
  const side=s.worlds.indexOf(s);
  const own=f.units.filter(u=>u.side===side);
  const selected=own.find(u=>u.id===focus&&!u.out)||own.find(u=>!u.out);
  focus=selected?.id;
  paint($('pass').getContext('2d'),f);
  $('frontClock').textContent=f.result || '远征 '+Math.floor(f.elapsed)+' / 120 秒';
  const key=[focus,f.result,...f.units.map(u=>[u.out||u.mode,u.health,u.order,u.route])].join('|');
  if(key===rosterKey) return;
  rosterKey=key;
  $('frontRoster').replaceChildren();
  for(const team of [0,1]){
    const group=document.createElement('div');
    group.style.setProperty('--team',color[team]);
    const title=document.createElement('b');
    title.textContent=s.worlds[team].village+(team===side?' · 我方':'');
    group.append(title);
    for(const u of f.units.filter(v=>v.side===team)){
      const b=button(u.name+' · '+(modes[u.out||u.mode]||'驻守')+' '+Math.ceil(u.health),()=>{focus=u.id;drawFront(s);});
      b.disabled=team!==side||!!u.out||!!f.result;
      b.classList.toggle('chosen',u.id===focus&&!f.result);
      group.append(b);
    }
    $('frontRoster').append(group);
  }
  const bar=$('orders');bar.replaceChildren();
  if(f.result || !selected){
    bar.textContent=f.result||'本村已无在场部队';
    return;
  }
  const name=document.createElement('b');name.textContent=selected.name;bar.append(name);
  for(const [cmd,title] of [[0,'北路'],[1,'中路'],[2,'南路'],['hold','原地驻守'],['guard','回防村门'],['withdraw','撤出战场']]){
    const b=button(title,()=>{issue(s,focus,cmd);drawFront(s);});
    b.classList.toggle('chosen',selected.order===cmd||(selected.order==='advance'&&selected.route===cmd));
    bar.append(b);
  }
}
export function openFront(s,setSpeed,getSpeed,save){
  if(!s.treaty.front) return;
  view=s;focus=null;rosterKey=null;
  const dialog=$('frontDialog');
  if(getSpeed()>2) setSpeed(1);
  const refresh=()=>{
    $('frontSpeed').replaceChildren(...[0,1,2,4].map(v=>{
      const b=button(v?v+'×':'暂停',()=>{setSpeed(v);refresh();});
      b.classList.toggle('chosen',v===getSpeed());
      return b;
    }));
  };
  refresh();
  $('frontSave').onclick=()=>{if(save()) $('frontSave').textContent='已保存';};
  $('frontSave').textContent='存档';
  $('frontBack').onclick=()=>dialog.close();
  dialog.showModal();
  drawFront(s);
}
