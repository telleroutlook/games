export const MAPS = [
  {
    id: 'fern-sill', name: '蕨脊断屿', size: [40, 37],
    description: '两段断开的山脊隔着潮雾，旧码头仍指向北岸的信风台。',
    spawn: [16.5, 5, 29.5], yaw: 0,
    core: [16, 5, 11], sockets: [[14, 5, 11], [18, 5, 11], [16, 5, 9]],
    npc: { name: '织风者·松鸢', position: [18.35, 5, 28.45],
      greeting: '新来的？你看，北岸的灯又熄了。', lines: [
      '采下云杉木，做成栈木。风苇和潮珀能做风灯。断桥那头有三个灯位。',
      '蹲着走到断桥边缘，低头就能看见下一块栈木的落点。',
      '风暴里别在暗处久留。沿途插一盏风灯，风灵就不敢靠近。',
    ] },
    wisp: [19.5, 7, 17.5],
    islands: [[17, 29, 9, 7, 4], [16, 11, 10, 6, 4], [30, 7, 5, 4, 6], [6, 20, 4, 5, 5]],
    docks: [[14, 23, 19, 26], [14, 15, 19, 17]],
    glade: [12, 8, 20, 14],
    trees: [[13,28],[21,29],[22,26],[11,31],[23,32],[13,9],[19,13]],
    reeds: [[14,29],[14,30],[17,26],[19,27],[20,31],[18,32],[22,13]],
    amber: [[12,26],[13,26],[21,27],[21,26],[19,32],[20,33],[11,12]],
  },
  {
    id: 'tide-eye', name: '潮眼环礁', size: [40, 38],
    description: '穿过登陆台西侧的缺口，沿内湾绕到北角。临海的捷径需要自己搭。',
    spawn: [27.5, 5, 25.5], yaw: Math.PI / 2,
    core: [12, 5, 10], sockets: [[10, 5, 10], [14, 5, 10], [12, 5, 8]],
    npc: { name: '织风者·芦歌', position: [27.3, 5, 27.5],
      greeting: '内湾的风在转。你想去北角，我知道一条路。', lines: [
      '西边是旧渡口。云杉木能制成栈木，一束风苇加一枚潮珀能制成风灯。',
      '到了对岸就沿内湾往北。想抄近路的话，可以在潮眼上方搭条栈道。',
      '把灯放进信风台周围的三个方框，再走到台前启动它。',
    ] },
    wisp: [12.5, 7, 21.5],
    islands: [[28, 26, 6, 8, 4], [12, 26, 5, 6, 4], [10, 19, 4, 7, 4],
      [12, 11, 6, 6, 4], [20, 9, 6, 3, 5], [31, 11, 5, 5, 6]],
    docks: [[22, 23, 25, 27], [14, 23, 17, 27]],
    glade: [8, 7, 16, 14],
    trees: [[29,23],[26,30],[29,29],[24,28],[31,26],[15,12],[9,21]],
    reeds: [[26,24],[28,23],[29,27],[28,28],[28,30],[30,27],[10,14]],
    amber: [[24,23],[25,23],[29,31],[30,30],[30,24],[31,24],[9,25]],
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
