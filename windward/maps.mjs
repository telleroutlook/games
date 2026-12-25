function resident(name, position, color, greeting, line) {
  return { name, position, color, greeting, lines: [line] };
}

function guard(name, position) {
  return { name, position, color: '#c65d57', hostile: true };
}

export const MAPS = [
  {
    id: 'fern-sill', name: '蕨脊断屿', size: [72, 60],
    description: '两段断开的山脊隔着潮雾，旧码头仍指向北岸的信风台，沿东岸栈道可到苇湾和晒木场。',
    spawn: [16.5, 5, 29.5], yaw: 0,
    core: [16, 5, 11], sockets: [[14, 5, 11], [18, 5, 11], [16, 5, 9]],
    npcs: [{ name: '织风者·松鸢', position: [16.5, 5, 27.5], color: '#63b4a8',
      greeting: '新来的？你看，北岸的灯又熄了。', lines: [
      '采下云杉木，做成栈木。风苇和潮珀能做风灯。断桥那头有三个灯位。',
      '蹲着走到断桥边缘，低头就能看见下一块栈木的落点。',
      '风暴里别在暗处久留。沿途插一盏风灯，风灵就不敢靠近。',
    ] },
      resident('渡工·云桨', [19.5,5,25.5], '#d39a61', '要搭桥？我刚去看过旧码头。', '从营地往北走。码头断口比两侧的礁石近。'),
      resident('采苇人·青篁', [12.5,5,32.5], '#9ab56a', '这里的风苇还没被吹倒。', '苇湾的风苇更多。走营地东边的栈道就能到。'),
      resident('护台人·照岚', [18.5,5,13.5], '#b58cc0', '你从南岸过来的？', '信风台南侧的空地可以先插一盏灯，再去填三个灯位。'),
      resident('木匠·柏舟', [33.5,5,31.5], '#d39a61', '这条栈道是我们刚修好的。', '往东还有一段栈道通向晒木场；缺栈木就去那边找云杉。'),
      resident('巡岸人·苇渡', [39.5,5,36.5], '#63b4a8', '涨潮前我会再绕苇湾一圈。', '湾里浅滩低了一格，回到栈道时记得跳上来。'),
      resident('拾珀人·栖石', [48.5,5,44.5], '#b58cc0', '刚磨掉一块潮珀上的盐霜。', '晒木场东边有雾盗守着。要过去的话，记得带风灯。'),
      resident('木匠·杉弦', [57.5,5,39.5], '#9ab56a', '风小一些我就把木料送回营地。', '沿东边木栈道往北能去高礁，那里看得见外海。'),
      guard('雾盗·砾牙', [54.5,5,39.5]),
      guard('雾盗·枯帆', [61.5,5,33.5]),
    ],
    wisp: [19.5, 7, 17.5],
    islands: [[17, 29, 9, 7, 4], [16, 11, 10, 6, 4], [30, 7, 5, 4, 6], [6, 20, 4, 5, 5],
      [35, 33, 10, 9, 4], [51, 42, 12, 10, 4], [62, 24, 7, 9, 5]],
    docks: [[14, 23, 19, 26], [14, 15, 19, 17], [23, 29, 30, 32],
      [40, 37, 46, 40], [59, 29, 62, 39]],
    glade: [12, 8, 20, 14],
    trees: [[13,28],[21,29],[22,26],[11,31],[23,32],[13,9],[19,13],[32,34],[37,29],[41,35],[47,38],[53,46],[57,43],[62,22]],
    reeds: [[14,29],[14,30],[17,26],[19,27],[20,31],[18,32],[22,13],[34,30],[37,35],[40,38],[46,42],[56,40]],
    amber: [[12,26],[13,26],[21,27],[21,26],[19,32],[20,33],[11,12],[34,37],[47,44],[50,45],[56,45],[62,24]],
  },
  {
    id: 'tide-eye', name: '潮眼环礁', size: [70, 64],
    description: '穿过登陆台西侧的缺口，沿内湾绕到北角。临海的捷径需要自己搭。南边还有商埠与采珀滩。',
    spawn: [27.5, 5, 25.5], yaw: Math.PI / 2,
    core: [12, 5, 10], sockets: [[10, 5, 10], [14, 5, 10], [12, 5, 8]],
    npcs: [{ name: '织风者·芦歌', position: [25.5, 5, 25.5], color: '#63b4a8',
      greeting: '内湾的风在转。你想去北角，我知道一条路。', lines: [
      '西边是旧渡口。云杉木能制成栈木，一束风苇加一枚潮珀能制成风灯。',
      '到了对岸就沿内湾往北。想抄近路的话，可以在潮眼上方搭条栈道。',
      '把灯放进信风台周围的三个方框，再走到台前启动它。',
    ] },
      resident('渡工·汀舟', [24.5,5,27.5], '#d39a61', '船靠不了岸了，得补几块木板。', '旧渡口就在西边。沿码头走到头，对岸离得最近。'),
      resident('拾珀人·赤汐', [30.5,5,29.5], '#b58cc0', '我在湾口捡到了好几枚潮珀。', '从登陆台往南是商埠，再过一道栈桥就是采珀滩。'),
      resident('巡岸人·曲湾', [9.5,5,19.5], '#9ab56a', '北边的潮声小些。', '贴着内湾向北走，就能到信风台所在的空地。'),
      resident('护台人·留灯', [15.5,5,13.5], '#63b4a8', '三个灯位都空了。', '灯放好后，要走到台前启动它。'),
      resident('商人·白帆', [32.5,5,42.5], '#d39a61', '来商埠找补给的？', '南边栈桥附近长着云杉，风苇在商埠的东头。'),
      resident('采苇人·涟青', [40.5,5,45.5], '#9ab56a', '下午的风会把苇子都压弯。', '从商埠往东就是采珀滩。那边有雾盗，风灯能让他们退开。'),
      resident('拾珀人·云贝', [52.5,5,43.5], '#b58cc0', '退潮时总会多露出几块潮珀。', '采珀滩的东边有木栈道，上面能避开低处的礁石。'),
      guard('雾盗·锈索', [53.5,5,47.5]),
      guard('雾盗·灰鳍', [58.5,5,37.5]),
    ],
    wisp: [12.5, 7, 21.5],
    islands: [[28, 26, 6, 8, 4], [12, 26, 5, 6, 4], [10, 19, 4, 7, 4],
      [12, 11, 6, 6, 4], [20, 9, 6, 3, 5], [31, 11, 5, 5, 6],
      [34, 43, 11, 9, 4], [53, 46, 12, 10, 4], [60, 29, 7, 8, 5]],
    docks: [[22, 23, 25, 27], [14, 23, 17, 27], [27, 31, 30, 39],
      [42, 43, 47, 46], [57, 33, 60, 43]],
    glade: [8, 7, 16, 14],
    trees: [[29,23],[26,30],[29,29],[24,28],[31,26],[15,12],[9,21],[30,40],[35,39],[38,47],[47,42],[53,48],[57,41],[60,28]],
    reeds: [[26,24],[28,23],[29,27],[28,28],[28,30],[30,27],[10,14],[37,42],[39,46],[42,45],[48,46],[55,44]],
    amber: [[24,23],[25,23],[29,31],[30,30],[30,24],[31,24],[9,25],[32,46],[48,48],[51,44],[56,49],[61,29]],
  },
];

function inRect(x, z, [left, top, right, bottom]) {
  return left <= x && x <= right && top <= z && z <= bottom;
}

function islandHeight(x, z, [cx, cz, rx, rz, height]) {
  const round = ((x-cx)/rx)**2 + ((z-cz)/rz)**2;
  if (round > 1) return 0;
  return round > .75 ? height - 1 : height;
}

export function generateWorld(map) {
  const world = new Map();
  const floors = new Map();
  const [width, depth] = map.size;
  const [sx, , sz] = map.spawn;
  const add = (x, y, z, id) => world.set(`${x},${y},${z}`, id);
  for (let z = 0; z < depth; z += 1) {
    for (let x = 0; x < width; x += 1) {
      const dock = map.docks.some((rect) => inRect(x, z, rect));
      const camp = Math.abs(x+.5-sx) <= 2 && Math.abs(z+.5-sz) <= 2;
      const glade = inRect(x, z, map.glade);
      const height = dock || camp || glade ? 4 : Math.max(...map.islands.map((island) => islandHeight(x, z, island)));
      if (!height) continue;
      add(x, 1, z, 'bedrock');
      for (let y = 2; y < height; y += 1) add(x, y, z, 'shale');
      add(x, height, z, dock && (x+z)%5 !== 0 ? 'plank' : 'turf');
      floors.set(`${x},${z}`, height);
    }
  }
  for (const [x,z] of map.trees) {
    const floor = floors.get(`${x},${z}`);
    if (!floor) continue;
    add(x, floor+1, z, 'timber');
    add(x, floor+2, z, 'timber');
    add(x, floor+3, z, 'turf');
    for (const [dx, dz] of [[1,0],[-1,0],[0,1],[0,-1]]) add(x+dx, floor+3, z+dz, 'turf');
  }
  for (const [list, id] of [[map.reeds, 'reed'], [map.amber, 'amber']]) {
    for (const [x,z] of list) {
      const floor = floors.get(`${x},${z}`);
      if (floor) add(x, floor+1, z, id);
    }
  }
  add(...map.core, 'core');
  return world;
}
