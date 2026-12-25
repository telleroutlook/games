import { blocks, key } from './engine.mjs';

const faces = [
  { normal: [1,0,0], vertices: [[1,0,0],[1,0,1],[1,1,1],[1,1,0]], light: .73 },
  { normal: [-1,0,0], vertices: [[0,0,1],[0,0,0],[0,1,0],[0,1,1]], light: .83 },
  { normal: [0,1,0], vertices: [[0,1,0],[1,1,0],[1,1,1],[0,1,1]], light: 1.12 },
  { normal: [0,-1,0], vertices: [[0,0,1],[1,0,1],[1,0,0],[0,0,0]], light: .55 },
  { normal: [0,0,1], vertices: [[1,0,1],[0,0,1],[0,1,1],[1,1,1]], light: .77 },
  { normal: [0,0,-1], vertices: [[0,0,0],[1,0,0],[1,1,0],[0,1,0]], light: .94 },
];
const near = .075;
const far = 28;
const shade = (hex, light) => {
  const rgb = [1,3,5].map((offset) => Math.min(255, Math.round(parseInt(hex.slice(offset,offset+2),16)*light)));
  return `rgb(${rgb.join(' ')})`;
};
const materials = Object.fromEntries(Object.entries(blocks).map(([id, {color}]) =>
  [id, faces.map(({ light }) => [shade(color,light), shade(color,light*.57)])]));

function clip(vertices) {
  const result = [];
  let previous = vertices.at(-1);
  for (const point of vertices) {
    if ((previous[2] >= near) !== (point[2] >= near)) {
      const t = (near - previous[2])/(point[2]-previous[2]);
      result.push([previous[0]+(point[0]-previous[0])*t, previous[1]+(point[1]-previous[1])*t, near]);
    }
    if (point[2] >= near) result.push(point);
    previous = point;
  }
  return result;
}

export function createLiteView(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D unavailable');
  let surfaces = [];
  let lastDraw = -Infinity;
  let previousPose = '';
  let dirty = true;

  function populate(world) {
    surfaces = [];
    for (const [spot,id] of world.cells) {
      const [x,y,z] = spot.split(',').map(Number);
      for (const [index, face] of faces.entries()) {
        const [dx,dy,dz] = face.normal;
        if (world.cells.has(key(x+dx,y+dy,z+dz))) continue;
        const vertices = face.vertices.map(([vx,vy,vz]) => [x+vx,y+vy,z+vz]);
        surfaces.push({ vertices, normal: face.normal, at: [x+.5+dx*.5,y+.5+dy*.5,z+.5+dz*.5], colors: materials[id][index] });
      }
    }
    dirty = true;
  }

  function draw({ world, yaw, pitch, eye, marker, particles, weather, time, storm }) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const now = performance.now();
    const resolution = Math.min(1, 780/width, 660/height);
    const w = Math.max(1, Math.round(width*resolution));
    const h = Math.max(1, Math.round(height*resolution));
    const resized = canvas.width !== w || canvas.height !== h;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const animateResidents = world.npcs.some(({ at, moving, attackIn }) => {
      const dx = at[0] - eye[0], dz = at[2] - eye[2];
      return (moving || attackIn) && dx*dx + dz*dz < 14*14 && -dx*sy-dz*cy > 0;
    });
    const pose = [yaw,pitch,...eye,weather].map((n) => n.toFixed(3)).join()
      + `:${marker?.at ?? ''}:${marker?.color ?? ''}:${particles.length}`;
    if (!dirty && !resized && (now-lastDraw < 25
      || (!animateResidents && !particles.length && pose === previousPose && now-lastDraw < 125))) return;
    previousPose = pose;
    lastDraw = now;
    dirty = false;
    if (resized) { canvas.width = w; canvas.height = h; }
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const focal = h/2/Math.tan(35*Math.PI/180);
    const night = weather > .53;
    const horizon = Math.max(0, Math.min(h, h/2+Math.tan(pitch)*focal));
    const sky = ctx.createLinearGradient(0,0,0,h);
    sky.addColorStop(0,night ? '#293b58' : '#74acb4');
    sky.addColorStop(1,night ? '#526580' : '#b5d4c8');
    ctx.fillStyle = sky;
    ctx.fillRect(0,0,w,h);
    ctx.fillStyle = night ? '#274353' : '#507e89';
    ctx.fillRect(0,horizon,w,h-horizon);

    function camera([x,y,z]) {
      const dx = x-eye[0], dy = y-eye[1], dz = z-eye[2];
      const ahead = -dx*sy-dz*cy;
      return [dx*cy-dz*sy,dy*cp-ahead*sp,ahead*cp+dy*sp];
    }
    function project([x,y,d]) {
      return [w/2+x*focal/d,h/2-y*focal/d];
    }
    const queue = [];
    for (const { at, vertices, normal, colors } of surfaces) {
      const dx = eye[0]-at[0], dy = eye[1]-at[1], dz = eye[2]-at[2];
      if (dx*dx+dy*dy+dz*dz > far*far || dx*normal[0]+dy*normal[1]+dz*normal[2] <= 0) continue;
      const [x,y,depth] = camera(at);
      if (depth < -.8 || Math.abs(x)*focal > (depth+1.6)*w/2+focal || Math.abs(y)*focal > (depth+1.6)*h/2+focal) continue;
      const corners = clip(vertices.map(camera)).map(project);
      if (corners.length) queue.push({ depth, corners, color: colors[Number(night)] });
    }

    function actor(at, color, name, size) {
      const point = camera(at);
      if (point[2] < .5 || point[2] > far) return;
      const [x,y] = project(point);
      if (x < -30 || x > w+30) return;
      queue.push({ depth: point[2], actor: [x,y,size*focal/point[2],color,name] });
    }
    for (const npc of world.npcs) {
      if (!npc.available) continue;
      const [x,y,z] = npc.at;
      const bob = npc.moving ? Math.abs(Math.sin(npc.stride)) * .07 : Math.sin(time*2.7) * .022;
      actor([x,y+.69+bob,z], npc.attackIn ? '#ffc28a' : npc.profile.color, npc.profile.name, .57);
    }
    if (storm && !world.lit) actor(world.wisp, '#d69bed', '风灵', .55);
    for (const peer of world.peers.values()) {
      actor([peer.at[0],peer.at[1]+.74,peer.at[2]], '#d29269', peer.name, .64);
    }
    for (const part of particles) {
      const point = camera(part.at);
      if (point[2] < .25) continue;
      const [x,y] = project(point);
      const size = part.size * Math.min(1, part.life * 8) * focal / point[2];
      queue.push({ depth: point[2], chip: [x,y,size], color: part.color });
    }
    queue.sort((a,b) => b.depth-a.depth);
    function path(points) {
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      for (const point of points.slice(1)) ctx.lineTo(...point);
      ctx.closePath();
    }
    for (const item of queue) {
      if (item.chip) {
        const [x,y,size] = item.chip;
        ctx.fillStyle = item.color;
        ctx.fillRect(x - size/2, y - size/2, size, size);
        continue;
      }
      if (!item.actor) {
        path(item.corners);
        ctx.fillStyle = ctx.strokeStyle = item.color;
        ctx.lineWidth = .8;
        ctx.fill();
        ctx.stroke();
        continue;
      }
      const [x,y,size,color,name] = item.actor;
      ctx.fillStyle = color;
      path([[x,y-size*1.1],[x+size*.68,y],[x,y+size],[x-size*.68,y]]);
      ctx.fill();
      ctx.fillStyle = '#1b383e';
      ctx.fillRect(x-size*.32,y-size*.51,size*.64,size*.18);
      if (size > 9) {
        ctx.font = 'bold 12px system-ui';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#183437';
        ctx.lineWidth = 3;
        ctx.strokeText(name,x,y-size*1.3);
        ctx.fillStyle = '#f6e9ba';
        ctx.fillText(name,x,y-size*1.3);
      }
    }
    function outline([x,y,z],color) {
      for (const {vertices} of faces) {
        const projected = clip(vertices.map(([vx,vy,vz]) => camera([x+vx,y+vy,z+vz]))).map(project);
        if (!projected.length) continue;
        path(projected);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
    for (const socket of world.map.sockets) {
      const [x,y,z] = socket;
      if (world.cells.get(key(...socket)) !== 'lamp' && Math.hypot(x-eye[0],z-eye[2]) < 8) outline(socket,'#ffdb8588');
    }
    if (marker) {
      const [x,y,z] = marker.at;
      const corners = [[x,y,z],[x+1,y,z],[x+1,y,z+1],[x,y,z+1]];
      const projected = clip(corners.map(camera)).map(project);
      if (projected.length) {
        path(projected);
        ctx.strokeStyle = marker.color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  }
  return { populate, draw };
}
