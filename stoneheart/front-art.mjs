// stoneheart/front-art.mjs
// 独立战场 · 俯视地下峡谷静态地形（960×480，canvas 2D，无依赖，确定性绘制）
// 布局：左门(80,240)青蓝 / 右门(880,240)赤金；交叉口(240,240)(720,240)；
// 北线(320,104)(640,104)、中线、南线(320,376)(640,376)，各宽46px；
// (480,104)(480,240)(480,376) 留空作旗点；不画人物与文字。

export function paintPass(ctx) {
  const W = 960, H = 480;
  let seed = 0x51ed270b;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;

  const FLAGC = [[480, 104], [480, 240], [480, 376]];
  const SEGS = [
    [[80, 240], [240, 240]],
    [[880, 240], [720, 240]],
    [[240, 240], [320, 104], [640, 104], [720, 240]],
    [[240, 240], [720, 240]],
    [[240, 240], [320, 376], [640, 376], [720, 240]],
  ];
  const RIV = [[160, 0.3], [800, 2.1]];
  const rivX = (y, b, p) => b + 10 * Math.sin(y / 40 + p);

  const distSeg = (px, py, [x1, y1], [x2, y2]) => {
    const dx = x2 - x1, dy = y2 - y1;
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
  };
  const nearRoad = (x, y, m) => SEGS.some(s => s.some((p, i) => i && distSeg(x, y, s[i - 1], p) < m));
  const nearRiver = (x, y, m) => RIV.some(([b, p]) => Math.abs(x - rivX(y, b, p)) < m);

  // 1) 背景
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0a0f1e'); bg.addColorStop(0.5, '#0d1426'); bg.addColorStop(1, '#080c18');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  // 2) 地下河（先于岩壁，两端隐入壁后）
  for (const [b, p] of RIV) {
    ctx.beginPath();
    for (let y = -4; y <= H + 4; y += 12) {
      const x = rivX(y, b, p);
      y === -4 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(64,180,200,0.10)'; ctx.lineWidth = 36; ctx.stroke();
    ctx.strokeStyle = '#0d2733'; ctx.lineWidth = 26; ctx.stroke();
    ctx.strokeStyle = 'rgba(110,220,235,0.30)'; ctx.lineWidth = 3; ctx.stroke();
  }

  // 3) 岩壁（上壁 + 镜像下壁，三层）
  const WALLS = [[60, 14, '#0f1729', '#1e2c4e'], [42, 12, '#141f38', '#26375c'], [26, 10, '#1a2846', '#31456e']];
  const wallLayer = (base, amp, fill, edge) => {
    ctx.beginPath();
    ctx.moveTo(0, base + (rnd() - 0.5) * 2 * amp);
    for (let x = 40; x <= W; x += 40) ctx.lineTo(x, base + (rnd() - 0.5) * 2 * amp);
    ctx.strokeStyle = edge; ctx.lineWidth = 2; ctx.stroke();
    ctx.lineTo(W, 0); ctx.lineTo(0, 0); ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
  };
  for (const L of WALLS) wallLayer(...L);
  ctx.save(); ctx.translate(0, H); ctx.scale(1, -1);
  for (const L of WALLS) wallLayer(...L);
  ctx.restore();

  // 4) 晶矿
  const CRY = [[70, 34], [210, 44], [430, 30], [660, 42], [890, 34], [90, 446], [300, 438], [560, 448], [780, 440], [26, 120], [26, 362], [934, 120], [934, 362]];
  for (const [cx, cy] of CRY) {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, 20);
    g.addColorStop(0, 'rgba(86,206,235,0.16)'); g.addColorStop(1, 'rgba(86,206,235,0)');
    ctx.fillStyle = g; ctx.fillRect(cx - 20, cy - 20, 40, 40);
    for (let i = 0; i < 4; i++) {
      const a = rnd() * 6.283, r = 3 + rnd() * 9;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r * 0.7;
      const h = 5 + rnd() * 7;
      ctx.beginPath();
      ctx.moveTo(x, y - h); ctx.lineTo(x + 2.6, y + 1); ctx.lineTo(x, y + 3); ctx.lineTo(x - 2.6, y + 1);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? '#3fb6d8' : '#79e2f4'; ctx.fill();
    }
  }

  // 5) 碎石与岩块（避开路网/旗点/河道/要塞）
  const scatter = (n, minRoad, minFlag, draw) => {
    let placed = 0, guard = 0;
    while (placed < n && guard++ < n * 40) {
      const x = 24 + rnd() * 912, y = 78 + rnd() * 324;
      if (nearRoad(x, y, minRoad)) continue;
      if (FLAGC.some(f => Math.hypot(x - f[0], y - f[1]) < minFlag)) continue;
      if (nearRiver(x, y, 24)) continue;
      if ((x < 96 || x > 864) && y > 160 && y < 320) continue;
      draw(x, y); placed++;
    }
  };
  scatter(70, 32, 46, (x, y) => {
    ctx.fillStyle = ['#232c40', '#2a3450', '#1d2536'][Math.floor(rnd() * 3)];
    ctx.fillRect(x, y, 2 + rnd() * 2, 2 + rnd() * 2);
  });
  scatter(6, 60, 70, (x, y) => {
    const r = 8 + rnd() * 7;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 6.283 + rnd() * 0.5, rr = r * (0.7 + rnd() * 0.5);
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#182136'; ctx.fill();
    ctx.strokeStyle = '#2b3854'; ctx.lineWidth = 1.5; ctx.stroke();
  });

  const strokeAll = (w, color) => {
    ctx.strokeStyle = color; ctx.lineWidth = w;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const p of SEGS) {
      ctx.beginPath();
      ctx.moveTo(p[0][0], p[0][1]);
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1]);
      ctx.stroke();
    }
  };
  strokeAll(46, '#131a2a');
  strokeAll(38, '#3a4258');
  strokeAll(20, '#48516c');
  for(let n=0;n<3000;n++){
    const x=Math.floor(rnd()*960), y=Math.floor(rnd()*480);
    if(!nearRoad(x,y,18)) continue;
    ctx.fillStyle=rnd()>.5?'#5f6b81':'#333b52';
    ctx.fillRect(x,y,3+rnd()*6,2);
  }
  for(const [b,p] of RIV){
    const x=Math.round(rivX(240,b,p));
    ctx.fillStyle='#291d21';ctx.fillRect(x-30,214,60,52);
    for(let i=-27;i<30;i+=7){
      ctx.fillStyle=rnd()>.5?'#926040':'#805032';ctx.fillRect(x+i,217,6,46);
    }
    for(const y of [213,262]){
      ctx.fillStyle='#d4a460';ctx.fillRect(x-30,y,60,4);
    }
  }
  for(const side of [0,1]){
    ctx.save();
    if(side){ctx.translate(W,0);ctx.scale(-1,1);}
    const tint=side?'#f58c52':'#4bdbd1';
    ctx.fillStyle='#0a101d';ctx.fillRect(0,182,87,122);
    ctx.fillStyle='#384359';ctx.fillRect(8,189,60,101);
    ctx.fillStyle='#171f30';ctx.fillRect(27,212,46,56);
    for(const cy of [193,286]){
      ctx.fillStyle='#101720';ctx.fillRect(37,cy-16,60,45);
      ctx.fillStyle='#62708b';ctx.fillRect(40,cy-16,54,38);
      for(let i=0;i<4;i++){
        ctx.fillStyle='#283549';ctx.fillRect(40,cy-10+i*8,54,2);
        for(let k=0;k<3;k++)ctx.fillRect(40+k*18+(i%2)*9,cy-9+i*8,2,8);
      }
      ctx.fillStyle=tint;ctx.fillRect(60,cy-12,14,23);
      ctx.fillStyle='#ffe1a6';ctx.fillRect(65,cy-6,4,10);
      for(let x=40;x<93;x+=14){
        ctx.fillStyle='#8e99ad';ctx.fillRect(x,cy-22,10,9);
      }
    }
    ctx.restore();
  }
  for(const x of [112,244,716,848,368,592]){
    for(const y of (x===368||x===592?[147,333]:[201,279])){
      const g=ctx.createRadialGradient(x,y,0,x,y,45);
      g.addColorStop(0,'#ff913089');g.addColorStop(1,'#ff842000');
      ctx.fillStyle=g;ctx.fillRect(x-45,y-45,90,90);
      ctx.fillStyle='#2c202a';ctx.fillRect(x-6,y,12,7);
      ctx.fillStyle='#ff8a2c';ctx.fillRect(x-4,y-7,8,9);
      ctx.fillStyle='#ffeb96';ctx.fillRect(x-2,y-11,4,11);
    }
  }
}
