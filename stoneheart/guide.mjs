import { BUILD, BUILD_INFO, RESOURCE_NAMES, TILE } from './maps.mjs';

// 只标出一个建议位置，玩家仍可选择其他地块。坐标相对地图，不捕获鼠标与触摸。
export function suggest(s, renderer, stage, card, dig) {
  const {cam,TILE_PX}=renderer;
  const size=TILE_PX*cam.zoom;
  const width=stage.clientWidth,height=stage.clientHeight;
  const right=card.offsetLeft+card.offsetWidth+6,bottom=card.offsetTop+card.offsetHeight+8;
  let best, score=Infinity;
  const [cx,cy]=s.entrance;
  for(let y=1;y<s.h-1;y++) for(let x=1;x<s.w-1;x++){
    const i=y*s.w+x;
    if(s.build[i] || s.water[i]>=1) continue;
    if(dig) {
      if(![TILE.SOIL,TILE.SHALE].includes(s.terrain[i])) continue;
      if(![i-1,i+1,i-s.w,i+s.w].some(j=>s.terrain[j]===TILE.FLOOR)) continue;
    } else if(s.terrain[i]!==TILE.FLOOR) continue;
    const left=x*size-cam.x*cam.zoom,top=y*size-cam.y*cam.zoom;
    if(left<5||top<5||left+size>width-5||top+size>height-8) continue;
    if(left<right && top<bottom) continue;
    if(left+size>width-60 && top+size>height-104) continue;
    if(Math.abs(left+size/2-width/2)<112 && top+size>height-62) continue;
    const d=(x-cx)**2+(y-cy-2)**2;
    if(d>=score || s.residents.some(r=>Math.floor(r.x)===x && Math.floor(r.y)===y)) continue;
    best={left,top,size,x,y};score=d;
  }
  return best;
}

export function instruction(s) {
  if(s.mode!=='goal') return null;
  const goal=s.goals[s.goalIndex]?.def;
  if(!goal || goal.check(s)) return null;
  const id=goal.id;
  if(id==='dig') return {dig:true};
  const build={lamp:BUILD.LAMP,beds:BUILD.BED,harvest:BUILD.FARM,workshop:BUILD.WORKSHOP}[id];
  if(!build || (id==='workshop' && s.stats.workshop)) return null;
  if(id==='harvest' && s.stats.farms>=3) return null;
  const info=BUILD_INFO[build];
  const cost=Object.entries(info.cost);
  const missing=cost.filter(([k,n])=>s.res[k]<n).map(([k,n])=>(n-s.res[k])+' '+RESOURCE_NAMES[k]);
  return {build,name:info.name,cost:cost.map(([k,n])=>n+' '+RESOURCE_NAMES[k]).join(' + '),missing};
}
