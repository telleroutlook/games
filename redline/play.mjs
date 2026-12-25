import { createGameAudio } from '../shared/game-audio.mjs';
import * as THREE from 'three/webgpu';
import { createEngine } from 'threedog';
import { createCar } from './coupe.mjs';
import { buildCity } from './streets.mjs';
import {
  ALLEY_HALF, IDLE, LIMIT, MAPS, POINT_LIMIT, ROAD_HALF, SPEED_LIMIT, STEP, createDriver, createTraffic,
  nearestRoad, onStreet,
  resolveContacts, signalPhase, stepDriver, stepTraffic,
} from './rules.mjs';

const el = (id) => document.getElementById(id);
const canvas = el('world');
for (const label of document.querySelectorAll('[data-point-limit]')) label.textContent = POINT_LIMIT;
const audio = createGameAudio(import.meta.glob('./audio/*.{mp3,wav}', { eager: true, query: '?url&no-inline', import: 'default' }),
  el('mute'), '3we-redline-muted');
const garage = el('garage');
const hud = el('hud');
const tryAgain = el('again');
const panel = el('panel');
const join = el('join');
const form = el('join-form');
const mini = el('minimap').getContext('2d');
const carColors = ['#ed5e40', '#46add0', '#e1b44c', '#68ba9d', '#b496ed', '#d6d9e1', '#366dc8', '#d46796'];
const trafficColors = ['#536d80', '#b0aa96', '#687363', '#a77870'];
const keys = new Set();
const touch = new Map();
const cars = new Map();
const cityCache = new Map();
const eye = new THREE.Vector3();
const target = new THREE.Vector3();
const aim = new THREE.Vector3();

let engine, renderer, city, mapId = 'harbor', map = MAPS.harbor;
let mode = 'garage', viewIndex = 0, phase = 'waiting', socket, sessionId, roomLabel;
let driver, preview, traffic = [], elapsed = 0, lastMini = 0;
let onlineState, receivedAt = 0, networkClock, noticeAt = 0, lastEvent = 0, resetCamera = true;
let wasSkidding = false;
let panelKind = '', padView = false, padMenu = false;

function clearInputs() {
  keys.clear();
  touch.clear();
}

const pressed = (...codes) => codes.some((code) => keys.has(code));
const touching = (control) => [...touch.values()].includes(control);

function readControls() {
  const pad = Array.from(navigator.getGamepads?.() ?? []).find((item) => item?.mapping === 'standard');
  const axis = pad?.axes[0] ?? 0;
  const padSteer = Math.abs(axis) > .14 ? axis : 0;
  if (pad?.buttons[3]?.pressed && !padView && mode !== 'garage') cycleCamera();
  if (pad?.buttons[9]?.pressed && !padMenu && mode !== 'garage') togglePause();
  padView = Boolean(pad?.buttons[3]?.pressed);
  padMenu = Boolean(pad?.buttons[9]?.pressed);
  if (panel.open || document.hidden || mode === 'garage') return IDLE;
  const left = pressed('KeyA', 'ArrowLeft') || touching('left') || pad?.buttons[14]?.pressed;
  const right = pressed('KeyD', 'ArrowRight') || touching('right') || pad?.buttons[15]?.pressed;
  return {
    throttle: pressed('KeyW', 'ArrowUp') || touching('throttle') ? 1 : (pad?.buttons[7]?.value ?? 0),
    brake: pressed('KeyS', 'ArrowDown') || touching('brake') ? 1 : (pad?.buttons[6]?.value ?? 0),
    steer: left || right ? Number(Boolean(right)) - Number(Boolean(left)) : padSteer,
    handbrake: pressed('Space') || touching('handbrake') || Boolean(pad?.buttons[0]?.pressed),
  };
}

function selectMap(id) {
  if (!engine || !Object.hasOwn(MAPS, id)) return;
  if (city) engine.scene.remove(city.group);
  mapId = id;
  map = MAPS[id];
  if (!cityCache.has(id)) {
    const environment = new THREE.Scene();
    const logic = buildCity(THREE, environment, id);
    const group = new THREE.Group();
    group.add(...environment.children.slice());
    cityCache.set(id, { group, background: environment.background, fog: environment.fog, logic });
  }
  city = cityCache.get(id);
  engine.scene.add(city.group);
  engine.scene.background = city.background;
  engine.scene.fog = city.fog;
  renderer.toneMappingExposure = id === 'harbor' ? 1.12 : 1.05;
  preview = createDriver('preview', '', map);
  elapsed = 0;
  resetCamera = true;
}

function clearCars() {
  for (const { mesh } of cars.values()) {
    engine.scene.remove(mesh.root);
    const geometries = new Set();
    const materials = new Set();
    mesh.root.traverse((node) => {
      if (node.geometry) geometries.add(node.geometry);
      for (const material of [node.material].flat()) if (material) materials.add(material);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }
  cars.clear();
}

function enter(nextMode) {
  audio.stopLoops();
  wasSkidding = false;
  clearInputs();
  clearCars();
  closePanel();
  mode = nextMode;
  garage.hidden = nextMode !== 'garage';
  hud.hidden = nextMode === 'garage';
  document.body.classList.toggle('driving', nextMode !== 'garage');
  el('district').textContent = map.name;
  el('notice').textContent = '';
  viewIndex = 0;
  lastEvent = 0;
  resetCamera = true;
}

function startSolo() {
  enter('solo');
  driver = createDriver('solo', '车手', map);
  traffic = createTraffic(map);
  elapsed = 0;
  el('mode').textContent = '单人自由驾驶';
}

function exitToGarage() {
  const current = socket;
  socket = null;
  current?.close();
  clearInterval(networkClock);
  join.close();
  enter('garage');
  driver = sessionId = onlineState = null;
}

function showPanel(kind, title, detail, action, disabled = false) {
  if (panelKind !== kind) clearInputs();
  panelKind = kind;
  el('panel-title').textContent = title;
  el('panel-detail').textContent = detail;
  tryAgain.textContent = action;
  tryAgain.disabled = disabled;
  if (!panel.open) {
    audio.stopLoops();
    panel.showModal();
  }
}

function closePanel() {
  panelKind = '';
  if (panel.open) panel.close();
}

function togglePause() {
  if (panelKind === 'pause') return closePanel();
  if (panel.open || mode === 'garage') return;
  showPanel('pause', mode === 'solo' ? '驾驶已暂停' : '联机菜单',
    mode === 'solo' ? '休息一下，随时回到街道。' : '打开菜单期间，比赛照常进行。', '继续驾驶');
}

function showOnlinePanel(state, player) {
  if (!player) return;
  const count = state.players.length;
  el('mode').textContent = `联机 · ${roomLabel} · ${count} 人`;
  if (state.phase === 'running' && player.car && !player.car.out) {
    if (panelKind !== 'pause') closePanel();
    return;
  }
  if (state.phase === 'waiting') {
    showPanel('waiting', '等待其他车手', `${map.name} · ${roomLabel} · ${count}/8 人。至少两位车手入场后开始。`, '已就绪', true);
    return;
  }
  const finished = state.phase === 'finished';
  const champion = state.players.find(({ id }) => id === state.winner);
  const title = finished && champion?.id === sessionId ? '你赢了' : player.car?.out ? '你已出局'
    : finished ? '本轮结束' : '本轮已经开始';
  const detail = finished ? (champion ? `${champion.name} 赢得本轮。至少两位车手就绪后开下一局。`
    : '本轮平局。至少两位车手就绪后开下一局。')
    : player.car?.out ? `${player.car.event?.reason ?? `扣满 ${POINT_LIMIT} 分`}。可以提前准备下一轮。` : '可以提前准备下一轮。';
  showPanel('round', title, detail, player.ready ? '已就绪' : '重新开始', player.ready);
}

function startOnline(event) {
  event.preventDefault();
  const name = el('driver').value.trim();
  const code = el('room').value.trim().toUpperCase();
  const status = el('join-status');
  if (!/^[\p{L}\p{N} _-]{1,12}$/u.test(name) || !/^[A-Z0-9]{0,10}$/.test(code)) {
    status.textContent = '车手名用 1–12 个字母、汉字、数字、空格或短横线。房间代码仅用英文字母和数字。';
    return;
  }
  socket?.close();
  clearInterval(networkClock);
  status.textContent = '正在连接房间…';
  const params = new URLSearchParams({ map: mapId, name, room: code });
  const url = new URL(`/api/sandbox/redline?${params}`, location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const connection = new WebSocket(url);
  socket = connection;
  roomLabel = code || '公开房间';
  connection.addEventListener('message', (message) => {
    if (socket !== connection) return;
    const state = JSON.parse(message.data);
    if (state.type === 'welcome') {
      sessionId = state.id;
      phase = 'waiting';
      join.close();
      enter('online');
      networkClock = setInterval(() => {
        if (connection.readyState === WebSocket.OPEN) {
          connection.send(JSON.stringify({ type: 'input', ...readControls() }));
        }
      }, 54);
      return;
    }
    if (state.type === 'state') {
      const player = state.players.find(({ id }) => id === sessionId);
      if (!player) return;
      if (state.round !== onlineState?.round) {
        clearInputs();
        resetCamera = true;
        driver = null;
        lastEvent = 0;
      }
      if (state.phase !== phase && (state.phase === 'running' || phase === 'running')) {
        audio.play('round', .42, state.phase === 'running' ? 1 : .8);
      }
      onlineState = state;
      receivedAt = performance.now();
      phase = state.phase;
      const snapshot = player.car;
      if (snapshot && (!driver || driver.out !== snapshot.out
        || Math.hypot(driver.x - snapshot.x, driver.z - snapshot.z) > 9)) {
        driver = { ...createDriver(player.id, player.name, map, player.slot), ...snapshot };
        resetCamera = true;
      }
      if (!snapshot) driver = null;
      showOnlinePanel(state, player);
    }
  });
  connection.addEventListener('close', () => {
    if (socket !== connection) return;
    socket = null;
    clearInterval(networkClock);
    if (mode === 'online') {
      phase = 'disconnected';
      showPanel('offline', '连接已断开', '可以重新连接同一个房间。', '重新连接');
    } else {
      status.textContent = '无法进入房间。房间可能已满，或服务器未响应。';
    }
  });
}

function cycleCamera() {
  viewIndex = (viewIndex + 1) % 3;
  resetCamera = true;
}

function refreshHud(car, now) {
  const points = car?.points ?? 0;
  const speed = Math.round(Math.abs(car?.speed ?? 0) * 3.6);
  el('points').textContent = points;
  el('points-bar').style.setProperty('--deduction', `${points / POINT_LIMIT * 100}%`);
  el('speed').textContent = String(speed).padStart(3, '0');
  el('speed-bar').style.width = `${Math.min(100, speed / 122 * 100)}%`;
  el('speed').closest('.speed').classList.toggle('overspeed', speed > SPEED_LIMIT);
  el('distance').textContent = `${((car?.distance ?? 0) / 1000).toFixed(2)} KM`;
  const event = car?.event;
  if (event && event.id !== lastEvent) {
    lastEvent = event.id;
    const collision = event.kind === 'crash' || event.kind === 'rear';
    audio.play(collision ? 'crash' : 'penalty', collision ? .66 : .39);
    noticeAt = now + 2600;
    el('notice').textContent = `${event.reason} · 扣 ${event.added} 分`;
  } else if (now >= noticeAt && el('notice').textContent) {
    el('notice').textContent = '';
  }
}

function drawSignal(car) {
  const display = el('next-signal');
  display.hidden = true;
  if (!car || car.out) return;
  const x = Math.sin(car.yaw);
  const z = Math.cos(car.yaw);
  const ns = Math.abs(z) > Math.abs(x);
  const cross = ns ? car.x : car.z;
  const coordinate = ns ? car.z : car.x;
  const avenue = nearestRoad(ns ? map.x : map.z, cross);
  if (Math.abs(avenue - cross) >= ROAD_HALF) return;
  const streets = ns ? map.z : map.x;
  const ahead = (ns ? z : x) > 0;
  const street = ahead ? streets.find((center) => center >= coordinate + ROAD_HALF)
    : streets.findLast((center) => center <= coordinate - ROAD_HALF);
  if (street === undefined) return;
  const distance = Math.abs(street - coordinate) - ROAD_HALF;
  if (distance > 32) return;
  const green = signalPhase(elapsed, ns ? avenue : street, ns ? street : avenue) === (ns ? 'ns' : 'ew');
  display.textContent = `前方${green ? '绿灯' : '红灯'} · ${Math.round(distance)} M`;
  display.classList.toggle('stop', !green);
  display.hidden = false;
}

function drawMap(car, others) {
  const edge = 156;
  const scale = edge / (LIMIT * 2 + 14);
  const px = (x) => edge / 2 - x * scale;
  const py = (z) => edge / 2 - z * scale;
  mini.fillStyle = mapId === 'harbor' ? '#13222d' : '#2b2120';
  mini.fillRect(0, 0, edge, edge);
  mini.fillStyle = mapId === 'harbor' ? '#425863' : '#756254';
  const road = ROAD_HALF * scale;
  for (const x of map.x) mini.fillRect(px(x) - road, py(LIMIT), road * 2, scale * LIMIT * 2);
  for (const z of map.z) mini.fillRect(px(LIMIT), py(z) - road, scale * LIMIT * 2, road * 2);
  for (const [x, from, to] of map.alleys) {
    mini.fillRect(px(x) - ALLEY_HALF * scale, py(to), 2 * ALLEY_HALF * scale, (to - from) * scale);
  }
  for (const other of others) {
    if (other.out) continue;
    mini.fillStyle = '#b9eff0';
    mini.beginPath();
    mini.arc(px(other.x), py(other.z), 2.2, 0, Math.PI * 2);
    mini.fill();
  }
  if (!car) return;
  mini.save();
  mini.translate(px(car.x), py(car.z));
  mini.rotate(-car.yaw);
  mini.fillStyle = '#ffac83';
  mini.beginPath();
  mini.moveTo(0, -5.5);
  mini.lineTo(4, 5);
  mini.lineTo(0, 3);
  mini.lineTo(-4, 5);
  mini.closePath();
  mini.fill();
  mini.restore();
}

function drawVehicles(list, local, dt, input) {
  const active = new Set();
  for (const car of list) {
    active.add(car.id);
    if (!cars.has(car.id)) {
      const palette = car.traffic ? trafficColors : carColors;
      const mesh = createCar(THREE, palette[car.slot % palette.length]);
      cars.set(car.id, { mesh });
      engine.scene.add(mesh.root);
    }
    const { mesh } = cars.get(car.id);
    mesh.root.visible = !car.out && (car !== local || viewIndex !== 2 || mode === 'garage');
    mesh.root.position.set(car.x, 0, car.z);
    mesh.root.rotation.y = car.yaw;
    mesh.update(car.speed, car === local ? input.steer : 0, car === local ? input.brake : car.speed < 1, dt);
  }
  for (const [id, { mesh }] of cars) if (!active.has(id)) mesh.root.visible = false;
}

function drawCamera(car, dt) {
  const garageView = mode === 'garage';
  const presets = [[7.3, 3.45, 9], [12, 6.35, 10], [-1.2, 1.18, 18]];
  const [back, height, look] = garageView ? [6.9, 2.85, 10] : presets[viewIndex];
  const side = garageView ? 1.8 : 0;
  const x = Math.sin(car.yaw);
  const z = Math.cos(car.yaw);
  let cameraX = car.x - x * back + z * side;
  let cameraZ = car.z - z * back - x * side;
  let cameraY = height;
  if (!garageView && viewIndex !== 2) {
    // Keep the chase camera out of the buildings at tight street corners.
    for (let factor = 1; factor >= .2; factor -= .2) {
      const px = car.x - x * back * factor;
      const pz = car.z - z * back * factor;
      if (!onStreet(map, px, pz, -1)) continue;
      cameraX = px;
      cameraZ = pz;
      cameraY = height + (1 - factor);
      break;
    }
  }
  eye.set(cameraX, cameraY, cameraZ);
  const offset = garageView ? 5.4 : 0;
  aim.set(car.x + look * x + offset * z, garageView ? 1.95 : 1.05, car.z + look * z - offset * x);
  const damping = resetCamera ? 1 : 1 - Math.exp(-dt * 9.5);
  engine.camera.position.lerp(eye, damping);
  target.lerp(aim, damping);
  engine.camera.lookAt(target);
  const baseFov = garageView ? 65 : viewIndex === 2 ? 72 : 65;
  const desiredFov = baseFov + (garageView ? 0 : Math.abs(car.speed) * .22);
  engine.camera.fov += (desiredFov - engine.camera.fov) * damping;
  engine.camera.updateProjectionMatrix();
  resetCamera = false;
}

function stepSolo(dt) {
  if (mode !== 'solo' || panel.open || document.hidden) return;
  elapsed += dt;
  stepDriver(driver, readControls(), map, elapsed, dt);
  stepTraffic(traffic, map, elapsed, dt, driver);
  resolveContacts([driver], traffic, elapsed);
  if (driver.out) showPanel('solo-out', '你已出局', `${driver.event.reason}，本局已扣满 ${POINT_LIMIT} 分。`, '重新开始');
}

function frame(delta) {
  if (!city) return;
  const now = performance.now();
  const dt = Math.min(.075, delta);
  const input = readControls();
  let others = [];
  let local = mode === 'garage' ? preview : driver;
  let drawn = mode === 'solo' ? traffic : [];
  if (mode === 'online' && onlineState) {
    const factor = Math.min(.13, Math.max(0, (now - receivedAt) / 1000));
    const extrapolate = (car) => ({ ...car,
      x: car.x + Math.sin(car.yaw) * car.speed * factor,
      z: car.z + Math.cos(car.yaw) * car.speed * factor,
    });
    elapsed = onlineState.seconds + (phase === 'running' ? factor : 0);
    others = onlineState.players.filter((item) => item.id !== sessionId && item.car)
      .map((item) => ({ ...extrapolate(item.car), id: item.id, slot: item.slot }));
    drawn = [...others, ...onlineState.traffic.map((car) => ({ ...extrapolate(car), traffic: true }))];
    const snapshot = onlineState.players.find(({ id }) => id === sessionId)?.car;
    if (driver && snapshot) {
      const goal = extrapolate(snapshot);
      if (phase === 'running') stepDriver(driver, input, map, elapsed, dt || STEP);
      const weight = 1 - Math.exp(-dt * 11);
      driver.x += (goal.x - driver.x) * weight;
      driver.z += (goal.z - driver.z) * weight;
      driver.yaw += Math.atan2(Math.sin(goal.yaw - driver.yaw), Math.cos(goal.yaw - driver.yaw)) * weight;
      driver.speed += (snapshot.speed - driver.speed) * weight;
      driver.out = snapshot.out;
      driver.points = snapshot.points;
      driver.event = snapshot.event;
      driver.distance = snapshot.distance;
    }
  }
  const driving = local && !local.out && !panel.open && !document.hidden
    && (mode === 'solo' || (mode === 'online' && phase === 'running'));
  const speed = Math.abs(local?.speed ?? 0);
  const load = local?.speed < 0 ? input.brake : input.throttle;
  audio.loop('engine', driving ? .22 + speed * .004 + load * .17 : 0, .85 + speed * .045 + load * .25);
  const skidding = driving && speed > 8 && (input.handbrake || (input.brake > .8 && Math.abs(input.steer) > .45));
  if (skidding && !wasSkidding) audio.play('skid', .47);
  wasSkidding = skidding;
  drawVehicles(local ? [local, ...drawn] : drawn, local, dt, input);
  drawCamera(local ?? preview, dt);
  city.logic.update(elapsed, now / 1000, engine.camera);
  if (mode !== 'garage') {
    refreshHud(local, now);
    if (now - lastMini > 85) {
      drawMap(local, others);
      drawSignal(local);
      lastMini = now;
    }
  }
}

for (const radio of document.querySelectorAll('input[name=map]')) {
  radio.addEventListener('change', () => selectMap(radio.value));
}
el('solo').onclick = startSolo;
el('multiplayer').onclick = () => {
  el('join-status').textContent = '';
  join.showModal();
  el('driver').focus();
};
el('cancel-join').onclick = () => join.close();
join.addEventListener('close', () => { if (mode === 'garage' && socket) { socket.close(); socket = null; } });
form.onsubmit = startOnline;
el('pause').onclick = togglePause;
el('camera').onclick = cycleCamera;
el('exit').onclick = exitToGarage;
tryAgain.onclick = () => {
  if (panelKind === 'pause') closePanel();
  else if (mode === 'solo') startSolo();
  else if (panelKind === 'offline') {
    exitToGarage();
    el('multiplayer').click();
    form.requestSubmit();
  } else if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ready' }));
};
panel.addEventListener('cancel', (event) => { event.preventDefault(); if (panelKind === 'pause') closePanel(); });

const drivingKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'Space']);
window.addEventListener('keydown', (event) => {
  if (mode === 'garage') return;
  if (drivingKeys.has(event.code) && !panel.open) {
    event.preventDefault();
    keys.add(event.code);
  }
  if (event.repeat) return;
  if (event.code === 'KeyC' && !panel.open) cycleCamera();
  if (event.code === 'Escape' && !panel.open) {
    event.preventDefault();
    togglePause();
  }
  if (event.code === 'KeyR') {
    if (mode === 'solo') startSolo();
    else if (panelKind === 'round' && !tryAgain.disabled) tryAgain.click();
  }
});
window.addEventListener('keyup', (event) => keys.delete(event.code));
window.addEventListener('blur', clearInputs);
document.addEventListener('visibilitychange', clearInputs);
for (const button of document.querySelectorAll('[data-drive]')) {
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    touch.set(event.pointerId, button.dataset.drive);
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(event, ({ pointerId }) => touch.delete(pointerId));
  }
}

try {
  const context = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true });
  if (!context) throw new Error('WebGL 2 unavailable');
  renderer = new THREE.WebGPURenderer({ canvas, context, forceWebGL: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.55));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  engine = createEngine({
    canvas, renderer, picture: false, adaptiveResolution: false, pauseOnBlur: false, fov: 66, near: .12,
    blockBrowserKeys: false, joystick: false, ui: { loading: false, toast: false }, threads: false,
    saveKey: '3we-redline-threedog',
  });
  engine.view.manual('far');
  engine.view.manual('fov');
  engine.view.manual('pixelRatio');
  engine.camera.far = 520;
  engine.camera.updateProjectionMatrix();
  selectMap(document.querySelector('input[name=map]:checked').value);
  engine.onFixed(stepSolo);
  engine.onFrame(frame);
  await engine.start();
  el('solo').disabled = el('multiplayer').disabled = false;
  el('load-status').textContent = '';
} catch (error) {
  console.error(error);
  el('load-status').textContent = '无法启动 3D 画面。请确认浏览器支持 WebGL 2，再重新加载。';
}
