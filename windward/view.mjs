import {
  BoxGeometry, CanvasTexture, Color, DirectionalLight, EdgesGeometry, Fog, Group, HemisphereLight,
  InstancedMesh, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, OctahedronGeometry, PlaneGeometry, PointLight, RepeatWrapping, SRGBColorSpace,
  Sprite, SpriteMaterial, Vector3, WebGPURenderer,
} from 'three/webgpu';
import { createEngine } from 'threedog';
import { blocks, key, litCount } from './engine.mjs';

const day = new Color('#85b9ba');
const night = new Color('#253856');
const seaDay = new Color('#386e79');
const seaNight = new Color('#1f424f');
const neighbors = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];

function texture(id) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#d9d9d9';
  ctx.fillRect(0, 0, 32, 32);
  let seed = id.length * 55 + id.charCodeAt(0);
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let i = 0; i < 80; i += 1) {
    ctx.fillStyle = i % 2 === 0 ? '#ffffff48' : '#414a5350';
    const x = Math.floor(random() * 32);
    const y = Math.floor(random() * 32);
    ctx.fillRect(x, y, 2 + Math.floor(random() * 4), id === 'timber' ? 12 : 2);
  }
  if (['plank', 'shale', 'bedrock'].includes(id)) {
    ctx.fillStyle = '#40484a6b';
    for (const y of [0, 10, 22]) ctx.fillRect(0, y, 32, 1);
  }
  if (id === 'water') {
    ctx.fillStyle = '#f6ffff72';
    for (let j = 0; j < 14; j += 1) ctx.fillRect(random() * 32, random() * 32, 4 + random() * 8, 0.5);
  }
  const result = new CanvasTexture(canvas);
  result.colorSpace = SRGBColorSpace;
  result.wrapS = result.wrapT = RepeatWrapping;
  result.anisotropy = 4;
  return result;
}

function skyHaze() {
  const surface = document.createElement('canvas');
  surface.width = 128;
  surface.height = 32;
  const context = surface.getContext('2d');
  context.scale(4, 1);
  for (const [x,y,rad] of [[8,16,8],[15,13,11],[24,16,8]]) {
    const haze = context.createRadialGradient(x,y,0,x,y,rad);
    haze.addColorStop(0,'#ffffff9a');
    haze.addColorStop(1,'#ffffff00');
    context.fillStyle = haze;
    context.fillRect(x-rad,y-rad,rad*2,rad*2);
  }
  const map = new CanvasTexture(surface);
  map.colorSpace = SRGBColorSpace;
  return map;
}

export async function createView(canvas, context, onFrame) {
  const renderer = new WebGPURenderer({ canvas, context, forceWebGL: true, antialias: true });
  const engine = createEngine({
    canvas, renderer, picture: false, adaptiveResolution: false, pauseOnBlur: false,
    fov: 70, near: .065, headless: false, blockBrowserKeys: false, joystick: false,
    ui: { loading: false, toast: false },
    threads: false, saveKey: 'windward-threedog',
  });
  const { scene, camera } = engine;
  let quality = 'high';
  scene.background = day.clone();
  scene.fog = new Fog(day, 19, 58);
  engine.view.manual('far');
  camera.far = 100;
  camera.updateProjectionMatrix();
  camera.rotation.order = 'YXZ';
  const ambient = new HemisphereLight('#f4fbff', '#a4b2a6', 2.1);
  const sun = new DirectionalLight('#ffd9a6', 2.0);
  sun.position.set(-9, 14, -5);
  scene.add(ambient, sun);

  const waterMap = texture('water');
  waterMap.repeat.set(36, 36);
  const water = new Mesh(new PlaneGeometry(180, 180), new MeshStandardMaterial({
    color: seaDay, map: waterMap, roughness: .74,
  }));
  water.position.set(20, 0.12, 20);
  water.rotation.x = -Math.PI / 2;
  scene.add(water);

  const box = new BoxGeometry(1, 1, 1);
  const gem = new OctahedronGeometry(.53);
  const outlines = new EdgesGeometry(box);
  const matter = Object.fromEntries(Object.entries(blocks).map(([id, info]) => {
    const map = texture(id);
    if (id === 'lamp') return [id, new MeshStandardMaterial({ color: '#ffe7a3', emissive: '#ffad39', emissiveIntensity: .95 })];
    if (id === 'core') return [id, new MeshStandardMaterial({ color: '#58aaa3', emissive: '#206966', emissiveIntensity: .4 })];
    return [id, new MeshStandardMaterial({ color: info.color, map, roughness: 0.92 })];
  }));
  const terrain = new Group();
  const fixtures = new Group();
  const creatures = new Group();
  scene.add(terrain, fixtures, creatures);
  const lampLight = new PointLight('#ffc377', 9, 7, 1.5);
  const coreLight = new PointLight('#98ffc9', 14, 10, 1.5);
  const beam = new Mesh(new BoxGeometry(.14, 16, .14), new MeshBasicMaterial({
    color: '#aaf8cf', transparent: true, opacity: .36, depthWrite: false,
  }));
  scene.add(lampLight, coreLight, beam);
  const stamp = new Object3D();
  const selected = new LineSegments(outlines, new LineBasicMaterial({ color: '#fbf6cd' }));
  selected.scale.setScalar(1.005);
  const preview = new LineSegments(outlines, new LineBasicMaterial({
    color: '#a5f7d5', transparent: true, opacity: .68, depthWrite: false,
  }));
  preview.scale.setScalar(1.009);
  const chips = new InstancedMesh(box, new MeshBasicMaterial(), 80);
  chips.count = 0;
  chips.frustumCulled = false;
  const chipColor = new Color();
  const chipStamp = new Object3D();
  scene.add(selected, preview, chips);
  const socketMaterial = new LineBasicMaterial({ color: '#ffe89e', transparent: true, opacity: .62 });
  const distant = new Group();
  const distantMat = new MeshBasicMaterial({color:'#5e858b', fog:true});
  scene.add(distant);
  const hazeMap = skyHaze();
  const hazeMaterial = new SpriteMaterial({ map: hazeMap, color: '#d7ede1', depthWrite: false, fog: false });
  for (const [i, angle] of [0.6,1.4,2.6,3.9,4.8,5.7].entries()) {
    const cloud = new Sprite(hazeMaterial);
    cloud.position.set(20 + Math.cos(angle)*40, 12+i%3*2, 20+Math.sin(angle)*40);
    cloud.scale.set(20+i%3*4, 4+i%2, 1);
    scene.add(cloud);
  }

  function piece(group, geometry, color, at, size, emissive) {
    const material = new MeshStandardMaterial({ color, emissive: emissive ?? 0, emissiveIntensity: emissive ? .8 : 0 });
    const mesh = new Mesh(geometry, material);
    mesh.position.set(...at);
    mesh.scale.set(...size);
    group.add(mesh);
    return mesh;
  }

  const guides = new Map();
  let guideWorld;
  function nameTag(name, color = '#f7e8bb') {
    const label = document.createElement('canvas');
    label.width = 256;
    label.height = 64;
    const ctx = label.getContext('2d');
    ctx.fillStyle = '#172b2beb';
    ctx.fillRect(5, 5, 246, 54);
    ctx.fillStyle = color;
    ctx.font = 'bold 28px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(name, 128, 42, 228);
    const map = new CanvasTexture(label);
    map.colorSpace = SRGBColorSpace;
    const tag = new Sprite(new SpriteMaterial({ map }));
    tag.position.y = 1.93;
    tag.scale.set(1.54, .385, 1);
    return tag;
  }

  function createGuide({ name, color, hostile }) {
    const guide = new Group();
    const rig = new Group();
    const tag = nameTag(name, hostile ? '#ffb28b' : undefined);
    guide.add(rig, tag);
    tag.position.y = 1.67;
    const boots = [];
    const mantle = piece(rig, gem, '#265b69', [0, .63, 0], [1, 1.05, .73]);
    mantle.rotation.z = .1;
    piece(rig, gem, color, [0, 1.13, .012], [.65, .68, .69]);
    const visor = piece(rig, box, '#18373e', [0, 1.14, .205], [.40, .16, .11]);
    visor.rotation.z = -.035;
    for (const side of [-1, 1]) {
      const wing = piece(rig, gem, color, [side*.33, .63, .025], [.39, .84, .46]);
      wing.rotation.z = -side * .46;
      piece(rig, box, '#e4b665', [side*.111, 1.148, .268], [.10, .055, .022], '#e4b665');
      boots.push(piece(rig, box, '#27434c', [side*.12, .13, 0], [.10, .24, .15]));
    }
    piece(rig, box, '#d69c61', [0, .96, 0], [.38, .08, .38]);
    const scarf = piece(rig, box, '#d69c61', [.23, .88, -.04], [.09, .23, .08]);
    scarf.rotation.z = .3;
    creatures.add(guide);
    return { guide, rig, tag, boots };
  }

  function drawGuides(world, eye, time) {
    if (guideWorld !== world) {
      for (const { guide, rig, tag } of guides.values()) {
        guide.removeFromParent();
        tag.material.map.dispose();
        tag.material.dispose();
        for (const part of rig.children) part.material.dispose();
      }
      guides.clear();
      guideWorld = world;
    }
    for (const npc of world.npcs) {
      const { at, profile, moving, stride } = npc;
      if (!guides.has(npc)) guides.set(npc, createGuide(profile));
      const { guide, tag, rig, boots } = guides.get(npc);
      const range = Math.hypot(at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]);
      guide.visible = npc.available && range < scene.fog.far;
      if (!guide.visible) continue;
      guide.position.set(...at);
      guide.rotation.y = npc.yaw;
      tag.visible = range < 13;
      rig.position.y = moving ? Math.abs(Math.sin(stride)) * .07 : Math.sin(time * 2.7) * .022;
      rig.rotation.x = npc.attackIn ? .23 + .09 * Math.sin(time * 20) : 0;
      for (const [index, boot] of boots.entries()) {
        boot.position.z = moving ? Math.sin(stride) * .12 * (index ? 1 : -1) : 0;
      }
    }
  }
  const wisp = new Group();
  const heart = piece(wisp, gem, '#ddadfc', [0, 0, 0], [.62, .76, .62], '#964bb9');
  const teeth = [-1, 1].map((sign) => {
    const shard = piece(wisp, gem, '#663b87', [sign*.43, .17, 0], [.26, .66, .31], '#462365');
    shard.rotation.z = -sign*.44;
    return shard;
  });
  creatures.add(wisp);
  const pilots = new Map();
  let lamps = [];
  const nextPilot = new Vector3();
  const pilotSuit = new MeshStandardMaterial({ color: '#c9825d', roughness: .85 });
  const pilotHelmet = new MeshStandardMaterial({ color: '#e7c48f', roughness: .66 });

  function drawPilots(seen) {
    for (const [id, pilot] of pilots) {
      if (seen.has(id)) continue;
      pilot.tag.material.map.dispose();
      pilot.tag.material.dispose();
      pilot.removeFromParent();
      pilots.delete(id);
    }
    for (const peer of seen.values()) {
      let pilot = pilots.get(peer.id);
      if (!pilot) {
        pilot = new Group();
        const suit = new Mesh(box, pilotSuit);
        suit.position.y = .64;
        suit.scale.set(.57, .89, .38);
        const helmet = new Mesh(gem, pilotHelmet);
        helmet.position.y = 1.32;
        helmet.scale.set(.60, .55, .58);
        pilot.tag = nameTag(peer.name);
        pilot.add(suit, helmet, pilot.tag);
        pilot.position.set(...peer.at);
        creatures.add(pilot);
        pilots.set(peer.id, pilot);
      }
      pilot.position.lerp(nextPilot.set(...peer.at), .16);
      pilot.rotation.y = peer.yaw + Math.PI;
    }
  }

  function populate(world) {
    for (const mesh of terrain.children) mesh.dispose();
    terrain.clear();
    fixtures.clear();
    distant.clear();
    const [mapWidth, mapDepth] = world.map.size;
    water.position.set(mapWidth / 2, .12, mapDepth / 2);
    const reefRing = Math.max(mapWidth, mapDepth) / 2 + 11;
    const exposed = new Map();
    for (const [spot, id] of world.cells) {
      const at = spot.split(',').map(Number);
      const [x, y, z] = at;
      if (id !== 'lamp' && id !== 'core'
        && neighbors.every(([dx, dy, dz]) => world.cells.has(key(x+dx, y+dy, z+dz)))) continue;
      if (!exposed.has(id)) exposed.set(id, []);
      exposed.get(id).push(at);
    }
    for (const [id, positions] of exposed) {
      const geometry = id === 'amber' || id === 'core' ? gem : box;
      const mesh = new InstancedMesh(geometry, matter[id], positions.length);
      positions.forEach(([x,y,z], index) => {
        stamp.position.set(x+.5, y+.5, z+.5);
        const seed = ((x * 151 + y * 31 + z * 37) & 7) / 7;
        stamp.rotation.set(0, id === 'amber' ? seed : 0, 0);
        if (id === 'reed') stamp.scale.set(.49, .86, .62);
        else if (id === 'lamp') stamp.scale.set(.57, .66, .57);
        else if (id === 'core') stamp.scale.set(.89, 1.25, .89);
        else if (id === 'amber') stamp.scale.set(.89, 1.08, .89);
        else stamp.scale.set(1,1,1);
        stamp.updateMatrix();
        mesh.setMatrixAt(index, stamp.matrix);
        mesh.setColorAt(index, new Color().setScalar(0.82 + seed * .18));
      });
      terrain.add(mesh);
    }
    lamps = exposed.get('lamp') ?? [];
    const [x, y, z] = world.map.core;
    beam.position.set(x + .5, y + 8.7, z + .5);
    coreLight.position.set(x + .5, y + 1.25, z + .5);
    for (const at of world.map.sockets) {
      if (world.cells.get(key(...at)) === 'lamp') continue;
      const marker = new LineSegments(outlines, socketMaterial);
      marker.position.set(...at.map((n) => n + .5));
      marker.scale.setScalar(.89);
      fixtures.add(marker);
    }
    for (let i = 0; i < 9; i += 1) {
      const angle = i * 2.399;
      const rock = new Mesh(gem, distantMat);
      rock.position.set(mapWidth/2 + Math.cos(angle)*reefRing, 2.3 + i%4, mapDepth/2 + Math.sin(angle)*reefRing);
      rock.scale.set(5 + i%4, 8 + i%3, 4);
      rock.rotation.z = .23;
      distant.add(rock);
    }
  }

  function draw({ world, yaw, pitch, eye, target, ghost, progress, particles, weather, time, storm }) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const low = quality === 'low';
    const ratio = Math.min(window.devicePixelRatio || 1, low ? 1 : 1.75,
      Math.sqrt((low ? 800_000 : 2_750_000) / (width * height)));
    if (renderer.getPixelRatio() !== ratio) engine.view.setPixelRatio(ratio);
    camera.position.set(...eye);
    camera.rotation.set(pitch, yaw, 0);
    const shade = storm ? weather : Math.min(.34, weather);
    scene.background.copy(day).lerp(night, shade);
    scene.fog.color.copy(scene.background);
    scene.fog.far = 59 - 18 * shade;
    ambient.intensity = 2.05 - 1.28 * shade;
    sun.intensity = 2.0 - 1.62 * shade;
    hazeMaterial.opacity = .61 - shade * .4;
    water.material.color.copy(seaDay).lerp(seaNight, shade);
    waterMap.offset.set(time * .018, time * .009);
    let nearest;
    let closeness = 11 ** 2;
    for (const at of lamps) {
      const radius = (at[0]+.5-eye[0])**2 + (at[1]+.8-eye[1])**2 + (at[2]+.5-eye[2])**2;
      if (radius < closeness) {
        nearest = at;
        closeness = radius;
      }
    }
    lampLight.intensity = nearest ? 6 + 7 * shade : 0;
    if (nearest) lampLight.position.set(nearest[0]+.5, nearest[1]+.82, nearest[2]+.5);
    coreLight.intensity = world.lit ? 14 : 0;
    beam.visible = world.lit;
    selected.visible = Boolean(target);
    selected.material.color.set(progress ? '#ffb570' : '#fbf6cd');
    if (target) selected.position.set(...target.at.map((n) => n + .5));
    preview.visible = Boolean(ghost);
    if (ghost) preview.position.set(...ghost.map((n) => n + .5));
    chips.count = particles.length;
    particles.forEach((part, i) => {
      chipStamp.position.set(...part.at);
      chipStamp.scale.setScalar(part.size * Math.min(1, part.life * 8));
      chipStamp.rotation.set(part.life * 5, part.life * 3, 0);
      chipStamp.updateMatrix();
      chips.setMatrixAt(i, chipStamp.matrix);
      chips.setColorAt(i, chipColor.set(part.color));
    });
    if (chips.count) {
      chips.instanceMatrix.needsUpdate = true;
      chips.instanceColor.needsUpdate = true;
    }
    socketMaterial.opacity = .46 + .24 * Math.sin(time * 2.5);
    drawGuides(world, eye, time);
    drawPilots(world.peers);
    wisp.visible = storm && !world.lit;
    if (wisp.visible) {
      wisp.position.set(world.wisp[0], world.wisp[1] + Math.sin(time*4)*.18, world.wisp[2]);
      heart.rotation.y = time * 2;
      teeth.forEach((tooth,i) => { tooth.position.x = (i ? 1 : -1) * (.43 + Math.sin(time * 3) * .07); });
    }
    matter.core.emissiveIntensity = world.lit ? 1.7 + .35*Math.sin(time*3) : .36 + litCount(world)*.22;
  }

  try {
    engine.onFrame(onFrame);
    await engine.start();
  } catch (error) {
    engine.dispose({ keepContext: true });
    throw error;
  }

  let suspension;
  return {
    populate,
    draw,
    dispose() { engine.dispose({ keepContext: true }); },
    setQuality(mode) { quality = mode; },
    setActive(active) {
      if (active) {
        suspension?.remove();
        suspension = undefined;
      } else {
        suspension ??= engine.dev.halt('Canvas compatibility');
      }
    },
  };
}
