import { createGameAudio } from '../shared/game-audio.mjs';
import { MAPS } from './maps.mjs';
import {
  belt, blocks, bridgeCell, campFloor, canCraft, canDig, canIgnite, canPlace, craft, createWorld, dig, key, litCount, place,
  nearestResident, recipes, serialize, stepPlayer, stepResidents, stepWisp, trace,
} from './engine.mjs';
import { createLiteView } from './lite-view.mjs';
import { createGamepad } from './gamepad.mjs';
import { createBlockFeedback } from './block-feedback.mjs';
import { aimedCombatant, Battle, battleMap } from './battle.mjs';
import { combatRules } from './combat.mjs';

const $ = (id) => document.getElementById(id);
const canvas = $('field');
const liteCanvas = $('field-lite');
const primaryTouch = matchMedia('(pointer: coarse)');
const touches = new Map();
const digSources = new Set();
const placeSources = new Set();
const audio = createGameAudio(import.meta.glob('./audio/*.mp3', { eager: true, query: '?url&no-inline', import: 'default' }),
  $('mute'), '3we-windward-muted');
const feedback = createBlockFeedback(audio);
const footstep = { turf: 'step-grass', timber: 'step-wood', plank: 'step-wood' };
let stepDistance = 0;
let input = primaryTouch.matches ? 'touch' : 'keyboard';
let touchSneak = false;
let padSneak = false;
let touchSprintId = null;
let lastForwardTap = -Infinity;
let lastKeyboardForward = -Infinity;
let keyboardSprint = false;
let webgl, lite, graphicsRequest, graphicsLost = false;
function text(id, value) {
  const element = $(id);
  if (element.textContent !== value) element.textContent = value;
}
const controls = new Set();
const movement = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight',
  'ControlLeft', 'ControlRight', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
const modals = ['pause', 'crafting', 'chat', 'online'].map($);
let view, world, target, ghost, socket, ownId, positionTimer, sessionTimer, lastPose;
let bridgePreview = false;
let eyeHeight = 1.59;
let yaw = 0;
let pitch = 0;
let aim = [0, 0, -1];
let slot = 2;
let progress = 0;
let mined = '';
let nextHit = 0;
let nextPlace = 0;
let nextTerrainAction = 0;
let jumpUntil = 0;
const pendingEdits = new Map();
let elapsed = 0;
let liteFrameId;
let previousLiteTime;
let playing = false;
let messageUntil = 0;
let wispHits = 0;
let wispAway = 0;
let drag = null;
let pendingPause = false;
let battle, soloBattle, battleDialog = false, attackQueued = false, jumped = false;
let battleMotion = { dx: 0, dz: 0 };

const hints = {
  keyboard: 'WASD 移动 · 左键挖掘 · 右键放置 · 滚轮换物品',
  touch: '拖动画面转向 · 按住采集',
  gamepad: '双摇杆移动与转向 · RT 采集 · LT 放置 · Y 制作',
};
const help = {
  keyboard: 'WASD 移动，空格跳。鼠标或方向键转向。按住左键或 Q 挖掘，按住右键或 R 连续放置。滚轮或 1–7 换物品，中键选择准星对准的已有物品。Shift 蹲行防坠，Ctrl 或连按两次 W 疾跑，E 制作，F 交互，T 聊天。',
  touch: '左侧方向键移动，拖动画面转向。连点两次前进并按住可疾跑。按住「采集」或「放置」连续操作，点快捷栏换物品。「蹲行」可切换并防止走出边缘。',
  gamepad: '左摇杆移动，右摇杆转向。A 跳，按住 RT 挖掘、LT 放置。LB 与 RB 切换物品。X 交互，Y 制作，按下右摇杆蹲行，按住左摇杆疾跑。',
};

function setInput(value) {
  if (document.body.dataset.input === value) return;
  input = value;
  if (value !== 'keyboard' && document.pointerLockElement === canvas) {
    document.exitPointerLock();
  }
  document.body.dataset.input = value;
  showControls();
}

function showControls() {
  const attackKey = { keyboard: '左键或 Q', touch: '攻击', gamepad: 'RT' }[input];
  text('controls-hint', battle ? `${attackKey} · 对准目标攻击` : hints[input]);
  text('pause-help', battle ? `${attackKey}攻击。移动、转向、跳跃和蹲行操作与探索相同。` : help[input]);
}

function pressed(code) {
  return controls.has(code) || [...touches.values()].includes(code);
}

function sneaking() {
  return pressed('ShiftLeft') || pressed('ShiftRight') || touchSneak || padSneak;
}

function mapChoice() {
  return MAPS.find(({ id }) => id === $('map-choice').value) ?? MAPS[0];
}

function storageKey(map) {
  return `windward-v1:${map.id}`;
}

function load(map) {
  try { return JSON.parse(localStorage.getItem(storageKey(map))); }
  catch { return null; }
}

function save() {
  if (!socket) {
    try { localStorage.setItem(storageKey(world.map), JSON.stringify(serialize(world))); }
    catch { say('此浏览器无法写入本地存档。'); }
  }
}

function say(text, duration = 6) {
  $('message').textContent = text;
  messageUntil = elapsed + duration;
}

function setupWorld(map, saved, battleMode = false) {
  battle = battleMode ? { winners: null, players: [], remaining: combatRules.roundMs } : null;
  soloBattle = null;
  attackQueued = false;
  jumped = false;
  battleMotion = { dx: 0, dz: 0 };
  world = createWorld(map, saved);
  world.peers = new Map();
  yaw = map.yaw;
  pitch = -0.11;
  elapsed = 0;
  wispHits = 0;
  wispAway = 0;
  target = null;
  ghost = null;
  eyeHeight = 1.59;
  lastPose = null;
  pendingEdits.clear();
  feedback.particles.length = 0;
  stepDistance = 0;
  nextTerrainAction = 0;
  progress = 0;
  const stocked = belt.findIndex((id) => world.inventory[id] > 0);
  slot = world.inventory.timber || stocked < 0 ? 2 : stocked;
  $('map-name').textContent = map.name;
  document.body.classList.toggle('battle-mode', battleMode);
  $('battle-scores').hidden = !battleMode;
  $('battle-scores').textContent = '';
  $('resume').textContent = battleMode ? '继续对战' : '继续探索';
  document.querySelector('[data-act="dig"]').textContent = battleMode ? '攻击' : '采集';
  showControls();
  view.populate(world);
  syncHud();
}

function previewMap() {
  const map = mapChoice();
  $('map-description').textContent = map.description;
  $('start').firstChild.textContent = load(map) ? '继续探索 ' : '踏上群岛 ';
  if (view) setupWorld(map);
}

function syncHud() {
  const count = litCount(world);
  if (!battle) $('objective').textContent = world.lit ? '信风台已亮' : `信风台 ${count} / ${world.map.sockets.length}`;
  $('hearts').textContent = '◆'.repeat(world.player.hp) + '◇'.repeat(5 - world.player.hp);
  $('hearts').setAttribute('aria-label', `生命 ${world.player.hp} / 5`);
  const hideEquipment = Boolean(battle) || belt.every((id) => !world.inventory[id]);
  $('belt').hidden = hideEquipment;
  $('item').hidden = hideEquipment;
  $('item').textContent = blocks[belt[slot]].name;
  [...$('belt').children].forEach((button, i) => {
    button.classList.toggle('empty', !world.inventory[belt[i]]);
    button.setAttribute('aria-pressed', String(i === slot));
    button.lastChild.textContent = world.inventory[belt[i]] || '';
  });
}

function releaseInput() {
  controls.clear();
  touches.clear();
  touchSneak = false;
  padSneak = false;
  touchSprintId = null;
  lastForwardTap = -Infinity;
  lastKeyboardForward = -Infinity;
  keyboardSprint = false;
  jumpUntil = 0;
  attackQueued = false;
  jumped = false;
  battleMotion = { dx: 0, dz: 0 };
  document.querySelector('[data-act=sneak]').setAttribute('aria-pressed', 'false');
  digSources.clear();
  placeSources.clear();
  nextPlace = 0;
  progress = 0;
  mined = '';
  drag = null;
}

function lock() {
  canvas.focus({ preventScroll: true });
  if (input !== 'keyboard' || document.pointerLockElement === canvas || !canvas.requestPointerLock) return;
  try {
    const request = canvas.requestPointerLock();
    request?.catch(() => {});
  } catch {
    // Drag and arrow keys remain available without pointer lock.
  }
}

function openDialog(dialog) {
  audio.stopLoops();
  releaseInput();
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  if (!dialog.open) dialog.showModal();
}

function closeDialog(dialog) {
  if (dialog.open) dialog.close();
  if (playing) lock();
}

function play() {
  playing = true;
  releaseInput();
  $('lobby').hidden = true;
  $('hud').hidden = false;
  $('open-chat').hidden = !socket;
  $('pause-chat').hidden = !socket;
  $('message').textContent = '';
  lock();
  const tip = soloBattle ? '对准雾盗攻击。在倒计时结束前拿到 10 分。'
    : battle ? '对准玩家或雾盗攻击。先到 10 分，或倒计时结束时分数最高者获胜。'
    : input === 'touch' ? '拖动画面转向。长按「采集」可收集材料，靠近织风者可对话。'
    : socket && input === 'keyboard' ? '点击画面锁定鼠标，也可以拖动转向。找织风者问路，或先采木。'
    : '找织风者问路，或先采集附近的云杉木。';
  say(tip, 4);
}

function leave() {
  audio.stopLoops();
  if (!socket && !battle) save();
  playing = false;
  releaseInput();
  if (document.pointerLockElement === canvas) document.exitPointerLock();
  if (socket) {
    const connected = socket;
    socket = null;
    connected.close();
  }
  clearInterval(positionTimer);
  clearTimeout(sessionTimer);
  modals.forEach((dialog) => { if (dialog.open) dialog.close(); });
  $('lobby').hidden = false;
  $('hud').hidden = true;
  $('chat-log').replaceChildren();
  previewMap();
}

function select(index) {
  slot = (index + belt.length) % belt.length;
  syncHud();
}

const distance = (a, b) => Math.hypot(...a.map((coordinate, i) => coordinate - b[i]));
const center = (at) => at.map((v) => v + 0.5);

function interaction(eye) {
  const npc = nearestResident(world, eye, 3, aim) ?? nearestResident(world, eye);
  const coreRange = distance(world.player.at, center(world.map.core));
  const core = coreRange < 3.4 && (!npc || coreRange < distance(world.player.at, npc.at));
  return { npc: core ? null : npc, core };
}

function interact() {
  if (battle) return;
  const { npc, core } = interaction(playerEye());
  if (npc) {
    const { name, lines } = npc.profile;
    npc.greeted = true;
    say(`${name} · ${lines[npc.linesRead++ % lines.length]}`, 10);
  } else if (core) {
    if (litCount(world) < world.map.sockets.length) {
      say('在三个发光方框内各放一盏风灯，再启动信风台。');
    } else if (canIgnite(world)) {
      if (socket) transmit({ kind: 'activate' });
      else {
        audio.play('beacon', .45);
        world.lit = true;
        changed(false);
        say('信风台重新发出信号。风灵离开了这座群岛。', 10);
      }
    } else say('信风台正在引导远方的船只。你可以继续开路和搭建。');
  }
}

function showRecipes() {
  const items = Object.entries(recipes).map(([id, recipe]) => {
    const button = document.createElement('button');
    const ingredients = Object.entries(recipe.cost).map(([type, count]) => `${blocks[type].name} ×${count}`).join(' + ');
    button.textContent = `${blocks[id].name} ×${recipe.count} · ${ingredients}`;
    button.dataset.recipe = id;
    button.disabled = !canCraft(world, id);
    button.onclick = () => {
      if (socket) transmit({ kind: 'craft', id });
      else if (craft(world, id)) {
        audio.play('craft', .43);
        changed(false);
      }
      showRecipes();
    };
    return button;
  });
  $('recipes').replaceChildren(...items);
}

function openCrafting() {
  if (battle) return;
  showRecipes();
  openDialog($('crafting'));
}

function changed(rebuild = true) {
  if (rebuild) view.populate(world);
  syncHud();
  save();
}

function aimAt(eye) {
  aim = [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
  if (battle) return;
  target = trace(world.cells, eye, aim);
  const id = belt[slot];
  const face = target?.face;
  const bridge = sneaking() && bridgeCell(world, aim);
  bridgePreview = Boolean(bridge && canPlace(world, bridge, id));
  ghost = bridgePreview ? bridge : face && canPlace(world, face, id) ? face : null;
}

function playerEye() {
  const [x, y, z] = world.player.at;
  return [x, y + eyeHeight, z];
}

function chooseCollected(id, wasEmpty) {
  if (wasEmpty && world.inventory[id] > 0) slot = belt.indexOf(id);
}

function editOnline(kind, at, id) {
  const spot = key(...at);
  if (elapsed < nextTerrainAction || (pendingEdits.get(spot) ?? 0) > elapsed
    || socket.readyState !== WebSocket.OPEN) return false;
  nextTerrainAction = elapsed + .28;
  pendingEdits.set(spot, elapsed + 1);
  transmit({ kind, at, id, pose: { at: world.player.at, yaw } });
  return true;
}

function placeBlock(report = false) {
  if (elapsed < nextPlace) return;
  nextPlace = elapsed + .17;
  const id = belt[slot];
  if (!ghost) {
    if (report) say(!world.inventory[id] ? `快捷栏没有${blocks[id].name}。`
      : target?.face ? '这个位置放不下方块。' : '对准附近方块的一个面再放置。', 2);
    return;
  }
  if (socket) editOnline('place', ghost, id);
  else if (place(world, ghost, id)) {
    feedback.burst('place', id, ghost);
    changed();
  }
  aimAt(playerEye());
}

function startPlace(source) {
  if (battle) return;
  if (!playing || modals.some((dialog) => dialog.open) || placeSources.has(source)) return;
  if (!placeSources.size) nextPlace = 0;
  placeSources.add(source);
  aimAt(playerEye());
  placeBlock(true);
}

function pickBlock() {
  if (battle) return;
  aimAt(playerEye());
  const id = target?.id;
  if (id && world.inventory[id]) select(belt.indexOf(id));
  else if (id && belt.includes(id)) say(`快捷栏没有${blocks[id].name}。`, 2);
}

function updateMining(dt, eye) {
  const spot = target && key(...target.at);
  if (!digSources.size || !target || !canDig(world, target.at, target.id)
    || (pendingEdits.get(spot) ?? 0) > elapsed) {
    mined = '';
    progress = 0;
    return;
  }
  const { id, at, near } = target;
  const current = `${spot}:${id}`;
  if (mined !== current) {
    mined = current;
    progress = 0;
    nextHit = elapsed;
  }
  progress = Math.min(1, progress + dt / blocks[id].time);
  if (progress >= 1) {
    const wasEmpty = belt.every((item) => !world.inventory[item]);
    if (socket) {
      if (!editOnline('dig', at, id)) return;
    } else if (dig(world, at)) {
      feedback.burst('break', id, at);
      chooseCollected(id, wasEmpty);
      changed();
      aimAt(eye);
    }
    mined = '';
    progress = 0;
  } else if (elapsed >= nextHit) {
    nextHit = elapsed + .115;
    const hit = eye.map((n, axis) => n + Math.max(0, near - .04) * aim[axis]);
    feedback.burst('hit', id, at, hit);
  }
}

function windCycle() {
  const t = elapsed % 100;
  return Math.min(1, Math.max(0, (t - 35) / 12)) * Math.min(1, (100 - t) / 12);
}

function moveWisp(dt, storm) {
  if (!storm || wispAway > elapsed) return;
  const outcome = stepWisp(world, dt);
  if (!outcome) return;
  audio.play('hurt', .55);
  if (outcome === 'knocked-out') {
    lastPose = null;
    transmit({ kind: 'respawn' });
    say('风灵把你赶回了起点。风灯附近可以躲避它。');
  } else say('遭到风灵袭击。靠近风灯，或对准风灵按左键驱散。');
  syncHud();
}

function reportResidentEvent(event) {
  if (!event) return;
  const name = event.npc.profile.name;
  switch (event.kind) {
    case 'warning':
      say(`${name}发现了你。离开这片海岸，或靠近风灯。`, 4);
      break;
    case 'windup':
      say(`${name}准备攻击，快退开！`, 2);
      break;
    case 'hit':
      audio.play('hurt', .55);
      say(`遭到${name}袭击。`, 3);
      syncHud();
      break;
    case 'knocked-out':
      audio.play('hurt', .6, .8);
      lastPose = null;
      transmit({ kind: 'respawn' });
      say(`${name}把你赶回了营地。风灯附近可以躲避雾盗。`);
      syncHud();
      break;
  }
}

function attackWisp(eye, storm) {
  if (!storm || world.lit || wispAway > elapsed) return false;
  const relative = world.wisp.map((n,i) => n - eye[i]);
  const range = Math.hypot(...relative);
  if (range > 3.3 || range < .01 || (target && target.near < range - .3)) return false;
  if (relative.reduce((sum, n, i) => sum + n * aim[i], 0) / range < .94) return false;
  audio.play('hurt', .38, 1.2);
  wispHits += 1;
  world.wisp = world.wisp.map((n,i) => i === 1 ? n : n + 1.7 * relative[i] / range);
  if (wispHits >= 3) {
    wispAway = elapsed + 20;
    wispHits = 0;
    world.wisp = [...world.map.wisp];
    say('风灵散开了。趁现在继续搭桥。');
  }
  return true;
}

function battleControls() {
  const active = playing && !document.hidden && !modals.some((dialog) => dialog.open);
  const motion = active ? battleMotion : { dx: 0, dz: 0 };
  const action = { ...motion, jump: active && (motion.jump || jumped),
    kind: 'input', yaw, pitch, attack: active && attackQueued };
  if (active) {
    attackQueued = false;
    jumped = false;
  }
  return action;
}

function receiveBattle(message) {
  const self = message.players.find(({ id }) => id === ownId);
  if (!self) return;
  const player = world.player;
  const reset = self.spawn !== player.spawn || self.hp === 0 || player.hp === 0 || message.winners
    || distance(player.at, self.at) > .33;
  if (reset) Object.assign(player, { at: [...self.at], vy: self.vy, grounded: self.grounded, spawn: self.spawn });
  if (player.hp !== self.hp) {
    player.hp = self.hp;
    syncHud();
  }
  world.peers = new Map(message.players.filter((other) => other !== self && other.hp)
    .map((other) => [other.id, other]));
  message.npcs.forEach((npc, i) => Object.assign(world.npcs[i], npc));
  const seconds = Math.ceil(message.remaining / 1000);
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const winner = message.winners?.length === 1 ? message.winners[0] : null;
  const result = soloBattle ? (winner ? '挑战成功' : '挑战失败')
    : winner ? (winner.id === ownId ? '你获胜' : `${winner.name}获胜`) : '平局';
  text('objective', message.winners ? `${result} · 下局 ${time}` : `对战 · ${time}`);
  const scores = [...message.players].sort((a, b) => b.score - a.score);
  text('battle-scores', scores.map(({ id, name, score }) => `${id === ownId ? '你' : name} ${score} 分`).join(' · '));
  if (message.winners && battle?.self && !battle.winners) audio.play('beacon', .32);
  for (const event of message.events) {
    if (event.to === ownId) audio.play('hurt', .55, event.result === 'hit' ? 1 : .8);
    else if (event.from === ownId) audio.play('hurt', .4, 1.15);
    if (event.result === 'fall' && event.to === ownId) say('落入潮雾，等待复活。', 2);
    else if (event.to === ownId) say(event.result === 'knockout' ? `被${event.attacker}击倒` : `受到${event.attacker}攻击`, 2);
    else if (event.from === ownId) say(event.result === 'knockout' ? `击倒${event.victim}` : `命中${event.victim}`, 2);
  }
  battle = { ...message, self };
}

function frame(delta) {
  const dt = Math.min(.12, Math.max(0, delta));
  if (!world || document.hidden) return;
  const pad = pollGamepad();
  const active = playing && !modals.some((dialog) => dialog.open);
  if (active || !playing) elapsed += dt;
  const breeze = playing ? windCycle() : .13;
  audio.loop('wind', active ? .13 + .35 * breeze : 0);
  const storm = !battle && breeze > .53;
  const forecast = battle ? (soloBattle ? '单人挑战' : '联机自由对战')
    : world.lit ? '信号恢复' : storm ? '风暴 · 风灵出没' : '微风';
  text('wind', socket && playing ? `${forecast} · ${world.peers.size + 1} 人` : forecast);
  const p = world.player;
  if (active) {
    const forward = Number(pressed('KeyW')) - Number(pressed('KeyS')) - pad.z;
    const side = Number(pressed('KeyD')) - Number(pressed('KeyA')) + pad.x;
    const horizontal = Number(pressed('ArrowRight')) - Number(pressed('ArrowLeft'));
    const vertical = Number(pressed('ArrowDown')) - Number(pressed('ArrowUp'));
    turn((horizontal + pad.lookX)*dt*670, (vertical + pad.lookY)*dt*535);
    const normalize = Math.max(1, Math.hypot(forward, side));
    const dx = (side * Math.cos(yaw) - forward * Math.sin(yaw)) / normalize;
    const dz = (-side * Math.sin(yaw) - forward * Math.cos(yaw)) / normalize;
    const motion = { dx, dz, jump: pressed('Space') || pad.jump || (jumpUntil > elapsed && p.grounded), sneak: sneaking(),
      sprint: pressed('ControlLeft') || pressed('ControlRight') || keyboardSprint || touchSprintId !== null || pad.sprint };
    if (motion.jump && p.grounded) jumpUntil = 0;
    const [beforeX, , beforeZ] = p.at;
    const wasGrounded = p.grounded;
    const substeps = Math.max(1, Math.ceil(dt / .015));
    if (battle) {
      battleMotion = motion;
      jumped ||= motion.jump;
      if (soloBattle) {
        const now = elapsed * 1000;
        soloBattle.input(ownId, battleControls(), now);
        soloBattle.step(now);
        receiveBattle(soloBattle.snapshot(now));
        const self = battle.self;
        Object.assign(p, { at: [...self.at], vy: self.vy, grounded: self.grounded });
      } else if (p.hp && !battle.winners && p.at[1] >= .5) {
        for (let k = 0; k < substeps; k += 1) {
          const before = { ...p, at: [...p.at] };
          if (stepPlayer(world, dt / substeps, motion) !== 'fell') continue;
          Object.assign(p, before);
          break;
        }
      }
    } else {
      for (let k = 0; k < substeps; k += 1) {
        if (stepPlayer(world, dt / substeps, motion) !== 'fell') continue;
        lastPose = null;
        transmit({ kind: 'respawn' });
        audio.play('hurt', .42, .8);
        say('跌进了潮雾，回到出发地。下次可以蹲行到桥边，防止踏空。');
        syncHud();
        break;
      }
      moveWisp(dt, storm);
    }
    const moved = Math.hypot(p.at[0] - beforeX, p.at[2] - beforeZ);
    if (!p.grounded || moved > 1) stepDistance = 0;
    else if (wasGrounded) stepDistance += moved;
    if (p.grounded && stepDistance >= (motion.sneak ? 1.25 : 1.65)) {
      stepDistance = 0;
      const underfoot = world.cells.get(key(Math.floor(p.at[0]), Math.floor(p.at[1] - .05), Math.floor(p.at[2])));
      audio.play(footstep[underfoot] ?? 'step-stone', motion.sneak ? .22 : .4, .9 + Math.random() * .2);
    }
  }
  if (active) eyeHeight += ((sneaking() ? 1.34 : 1.59) - eyeHeight) * (1 - Math.exp(-22 * dt));
  let eye = playerEye();
  let look = pitch;
  if (!playing) {
    eye = [world.map.spawn[0] + 3.5 * Math.sin(yaw), world.map.spawn[1] + 5.6,
      world.map.spawn[2] + 3.5 * Math.cos(yaw)];
    look = -.32;
  }
  if (active && !battle) {
    aimAt(eye);
    updateMining(dt, eye);
    if (placeSources.size) placeBlock();
    const event = stepResidents(world, dt, eye, aim);
    reportResidentEvent(event);
    if (event?.kind === 'knocked-out') {
      eye = playerEye();
      aimAt(eye);
    }
    feedback.step(dt);
  } else {
    target = null;
    ghost = null;
    bridgePreview = false;
    progress = 0;
    mined = '';
  }
  if (playing && battle) {
    aimAt(eye);
    const victim = active && p.hp && !battle.winners
      ? aimedCombatant(world, eye, aim, [...world.peers.values(), ...world.npcs]) : null;
    text('aim', victim ? `${victim.name ?? victim.profile.name} · ${victim.hp} 生命` : '');
    text('prompt', !p.hp ? `复活 · ${Math.ceil((battle.self?.respawn ?? 0) / 1000)} 秒`
      : battle.self?.shield ? '复活保护' : '');
    $('mining').hidden = true;
    if (elapsed > messageUntil && $('message').textContent) $('message').textContent = '';
  } else if (playing) {
    const { npc, core } = active ? interaction(eye) : {};
    if (active && elapsed > messageUntil) {
      const greeter = nearestResident(world, eye, 3.6, aim);
      if (greeter && !greeter.greeted) {
        greeter.greeted = true;
        say(`${greeter.profile.name} · ${greeter.profile.greeting}`);
      }
    }
    const interactKey = { touch: '交互', keyboard: 'F', gamepad: 'X' }[input];
    const placeKey = { touch: '放置', keyboard: '右键', gamepad: 'LT' }[input];
    text('prompt', bridgePreview ? `${placeKey} · 延伸栈道` : npc
      ? `${interactKey} · 与${npc.profile.name}对话` : core ? `${interactKey} · 查看信风台` : '');
    text('aim', target
      ? campFloor(world.map, target.at) ? '营地地基' : blocks[target.id].name
      : '');
    const meter = $('mining');
    if (meter.value !== progress) {
      meter.hidden = !progress;
      meter.value = progress;
      meter.style.setProperty('--mined', `${progress * 360}deg`);
    }
    if (elapsed > messageUntil && $('message').textContent) $('message').textContent = '';
  }
  const marker = ghost && !progress ? { at: ghost, color: '#a5f7d5' }
    : target ? { at: [target.at[0], target.at[1] + 1, target.at[2]], color: progress ? '#ffb570' : '#fbf6cd' }
      : null;
  view.draw({ world, yaw, pitch: look, eye, marker, particles: feedback.particles,
    weather: breeze, storm: storm && wispAway <= elapsed, time: elapsed });
}

function transmit(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function appendChat(name, text) {
  const row = document.createElement('li');
  row.textContent = `${name} · ${text}`;
  const log = $('chat-log');
  log.append(row);
  if (log.children.length > 32) log.firstElementChild.remove();
  log.scrollTop = log.scrollHeight;
  if (!$('chat').open) say(row.textContent);
}

function connect(name, battleMode) {
  if (socket || !view) return;
  const url = new URL('/api/sandbox/windward', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('map', mapChoice().id);
  url.searchParams.set('name', name);
  if (battleMode) url.searchParams.set('mode', 'battle');
  const ws = new WebSocket(url);
  socket = ws;
  $('online-status').textContent = '正在接入…';
  ws.onmessage = ({ data }) => {
    if (socket !== ws) return;
    const message = JSON.parse(data);
    switch (message.type) {
      case 'welcome':
        setupWorld(message.battle ? battleMap(mapChoice()) : mapChoice(),
          { version: 1, edits: message.edits, inventory: message.inventory, lit: message.lit }, message.battle === true);
        ownId = message.id;
        for (const peer of message.peers ?? []) world.peers.set(peer.id, peer);
        $('online').close();
        play();
        sessionTimer = setTimeout(() => {
          $('lobby-status').textContent = '本次联机会话已结束。';
          leave();
        }, message.sessionMs);
        clearInterval(positionTimer);
        if (message.battle) {
          positionTimer = setInterval(() => transmit(battleControls()), 100);
          break;
        }
        positionTimer = setInterval(() => {
          if (!playing || document.hidden || modals.some((dialog) => dialog.open)) return;
          const at = world.player.at.map((n) => Number(n.toFixed(2)));
          if (lastPose && distance(at, lastPose) < .20) return;
          lastPose = at;
          transmit({ kind: 'pose', at, yaw: Math.round(yaw * 100) / 100 });
        }, 820);
        break;
      case 'battle':
        if (battle) receiveBattle(message);
        break;
      case 'terrain':
        if (message.spot) {
          const oldId = world.cells.get(message.spot);
          pendingEdits.delete(message.spot);
          if (message.id) world.cells.set(message.spot, message.id);
          else world.cells.delete(message.spot);
          if (message.by === ownId && (message.id || oldId)) {
            feedback.burst(message.id ? 'place' : 'break', message.id ?? oldId, message.spot.split(',').map(Number));
          }
        }
        if (message.lit && !world.lit) audio.play('beacon', .45);
        world.lit = message.lit;
        view.populate(world);
        syncHud();
        break;
      case 'inventory': {
        if (message.crafted) audio.play('craft', .43);
        const first = belt.find((id) => message.inventory[id] > 0);
        const wasEmpty = belt.every((id) => !world.inventory[id]);
        world.inventory = message.inventory;
        if (first) chooseCollected(first, wasEmpty);
        syncHud();
        if ($('crafting').open) showRecipes();
        break;
      }
      case 'peer':
        if (message.peer.id !== ownId) world.peers.set(message.peer.id, message.peer);
        break;
      case 'leave':
        world.peers.delete(message.id);
        break;
      case 'chat':
        appendChat(message.name, message.text);
        break;
      case 'notice':
        say(message.text);
        break;
      case 'error':
        $('online-status').textContent = message.text;
        $('lobby-status').textContent = message.text;
        break;
    }
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    clearInterval(positionTimer);
    if (playing) {
      leave();
      $('lobby-status').textContent ||= '联机已结束。';
    } else {
      socket = null;
      if ($('online-status').textContent === '正在接入…') $('online-status').textContent = '暂时无法接入群岛。';
    }
  };
}

function turn(dx, dy) {
  yaw -= dx * .0023;
  yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  pitch = Math.max(-1.53, Math.min(1.53, pitch - dy * .0023));
}

function startDig(source) {
  if (!playing || modals.some((dialog) => dialog.open)) return;
  if (battle) {
    if (world.player.hp && !battle.winners) attackQueued = true;
    return;
  }
  const eye = playerEye();
  aimAt(eye);
  if (attackWisp(eye, windCycle() > .53)) return;
  if (target && campFloor(world.map, target.at)) {
    say('营地地基受保护。可以挖掘附近的木材、风苇和潮珀。', 2);
  }
  const first = !digSources.size;
  digSources.add(source);
  if (first) updateMining(0, eye);
}

function stopDig(source) {
  if (digSources.delete(source) && !digSources.size) {
    mined = '';
    progress = 0;
  }
}

for (const map of MAPS) $('map-choice').append(new Option(map.name, map.id));
for (const [i,id] of belt.entries()) {
  const button = document.createElement('button');
  const number = document.createElement('span');
  const swatch = document.createElement('i');
  const count = document.createElement('span');
  number.className = 'slot-number';
  number.textContent = i + 1;
  swatch.className = 'swatch';
  swatch.style.setProperty('--swatch', blocks[id].color);
  count.className = 'slot-count';
  button.title = blocks[id].name;
  button.setAttribute('aria-label', blocks[id].name);
  button.append(number, swatch, count);
  button.onclick = () => {
    select(i);
    if (input === 'keyboard') canvas.focus({ preventScroll: true });
  };
  $('belt').append(button);
}

$('map-choice').onchange = previewMap;
$('start').onclick = () => {
  if (view && !socket) {
    const map = mapChoice();
    setupWorld(map, load(map));
    play();
  }
};
function openOnlineDialog(battleMode) {
  battleDialog = battleMode;
  $('online-title').textContent = battleMode ? '群岛对战' : '联机探索';
  $('online-submit').textContent = battleMode ? '加入联机对战' : '进入公共群岛';
  $('battle-rules').hidden = !battleMode;
  $('solo-battle').hidden = !battleMode;
  $('online-status').textContent = '';
  openDialog($('online'));
}

$('join-online').onclick = () => openOnlineDialog(false);
$('open-battle').onclick = () => openOnlineDialog(true);
$('solo-battle').onclick = () => {
  if (socket) return;
  const map = mapChoice();
  setupWorld(battleMap(map), null, true);
  soloBattle = new Battle(map, { solo: true });
  ownId = 'solo';
  soloBattle.join(ownId, '你', 0);
  receiveBattle(soloBattle.snapshot(0));
  $('online').close();
  play();
};
$('close-online').onclick = () => { if (!playing && socket) { socket.close(); socket = null; } $('online').close(); };
$('online-form').onsubmit = (event) => { event.preventDefault(); connect($('call-sign').value.trim(), battleDialog); };
$('menu').onclick = () => openDialog($('pause'));
$('open-chat').onclick = () => { if (playing && socket) openDialog($('chat')); };
$('pause-chat').onclick = () => {
  if (!socket) return;
  $('pause').close();
  openDialog($('chat'));
};
$('resume').onclick = () => closeDialog($('pause'));
$('leave').onclick = leave;
$('close-crafting').onclick = () => closeDialog($('crafting'));
$('close-chat').onclick = () => closeDialog($('chat'));
$('chat-form').onsubmit = (event) => {
  event.preventDefault();
  transmit({ kind: 'chat', text: $('chat-input').value });
  $('chat-input').value = '';
};
for (const dialog of modals) dialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  if (dialog.id === 'online') $('close-online').click();
  else closeDialog(dialog);
});

document.addEventListener('pointerlockchange', () => {
  if (input !== 'keyboard' || document.pointerLockElement === canvas || !playing
    || modals.some((dialog) => dialog.open)) return;
  releaseInput();
  if (!pendingPause) {
    pendingPause = true;
    requestAnimationFrame(() => {
      pendingPause = false;
      if (playing && !document.pointerLockElement && !modals.some((dialog) => dialog.open)) openDialog($('pause'));
    });
  }
});
document.addEventListener('keydown', (event) => {
  if (!playing || modals.some((dialog) => dialog.open)) return;
  const { code } = event;
  if (event.metaKey || event.altKey || event.target.closest?.('button, input, textarea, select, a')) return;
  if (movement.includes(code)) {
    setInput('keyboard');
    event.preventDefault();
    if (!controls.has(code) && !event.repeat) {
      if (code === 'KeyW') {
        const now = performance.now();
        keyboardSprint = now - lastKeyboardForward < 280;
        lastKeyboardForward = now;
      }
      if (code === 'Space') jumpUntil = elapsed + .11;
    }
    controls.add(code);
  }
  if (!/^(Digit[1-7]|Key[EFQRT]|Escape)$/.test(code)) return;
  event.preventDefault();
  if (event.repeat) return;
  setInput('keyboard');
  if (/^Digit[1-7]$/.test(code)) select(Number(code.at(-1)) - 1);
  if (code === 'KeyQ') startDig('keyboard');
  if (code === 'KeyR') startPlace('keyboard');
  if (code === 'KeyF') interact();
  if (code === 'KeyE') openCrafting();
  if (code === 'KeyT') {
    event.preventDefault();
    if (socket) openDialog($('chat'));
    else say('进入联机群岛后可使用聊天。');
  }
  if (code === 'Escape') {
    event.preventDefault();
    openDialog($('pause'));
  }
});
document.addEventListener('keyup', (event) => {
  controls.delete(event.code);
  if (event.code === 'KeyW') keyboardSprint = false;
  if (event.code === 'KeyQ') stopDig('keyboard');
  if (event.code === 'KeyR') placeSources.delete('keyboard');
});
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseInput(); });
document.addEventListener('mousemove', (event) => {
  if (document.pointerLockElement === canvas) turn(event.movementX, event.movementY);
});
canvas.addEventListener('pointerdown', (event) => {
  if (!playing || modals.some((dialog) => dialog.open)) return;
  const direct = event.pointerType === 'touch' || event.pointerType === 'pen';
  setInput(direct ? 'touch' : 'keyboard');
  if (event.button !== 0) return;
  if (document.pointerLockElement !== canvas && !drag) {
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
      originX: event.clientX, originY: event.clientY, moved: false };
    canvas.setPointerCapture(event.pointerId);
  }
});
// Mouse events fire for each button even while another button is held.
canvas.addEventListener('mousedown', (event) => {
  if (!playing || modals.some((dialog) => dialog.open) || input === 'touch') return;
  setInput('keyboard');
  event.preventDefault();
  if (event.button === 0) {
    lock();
    startDig('mouse');
  }
  if (event.button === 1) pickBlock();
  if (event.button === 2) startPlace('mouse');
});
window.addEventListener('mouseup', (event) => {
  if (event.button === 0) stopDig('mouse');
  if (event.button === 2) placeSources.delete('mouse');
});
canvas.addEventListener('pointermove', (event) => {
  if (drag?.id !== event.pointerId || document.pointerLockElement === canvas) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.moved && Math.hypot(event.clientX - drag.originX, event.clientY - drag.originY) > 4) {
    drag.moved = true;
    if (event.pointerType === 'mouse') stopDig('mouse');
  }
  const gain = event.pointerType === 'touch' || event.pointerType === 'pen' ? 1.85 : 1;
  turn(dx*gain, dy*gain);
  Object.assign(drag, { x: event.clientX, y: event.clientY });
});
canvas.addEventListener('contextmenu', (event) => event.preventDefault());
function finishPointer(event) {
  touches.delete(event.pointerId);
  stopDig(event.pointerId);
  placeSources.delete(event.pointerId);
  if (touchSprintId === event.pointerId) touchSprintId = null;
  if (drag?.id === event.pointerId) {
    if (event.type === 'pointercancel' && event.pointerType === 'mouse') stopDig('mouse');
    drag = null;
  }
}
window.addEventListener('pointerup', finishPointer);
window.addEventListener('pointercancel', finishPointer);
window.addEventListener('lostpointercapture', finishPointer);
window.addEventListener('blur', releaseInput);
window.addEventListener('wheel', (event) => {
  if (playing && !event.ctrlKey && event.deltaY && !modals.some((dialog) => dialog.open)) {
    event.preventDefault();
    select(slot + Math.sign(event.deltaY));
  }
}, { passive: false });
document.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'touch' || event.pointerType === 'pen') setInput('touch');
  else if (event.target.closest?.('#lobby')) setInput('keyboard');
}, true);
primaryTouch.addEventListener?.('change', () => {
  if (!playing && input !== 'gamepad') setInput(primaryTouch.matches ? 'touch' : 'keyboard');
});
for (const button of document.querySelectorAll('[data-move], [data-act]')) {
  const code = button.dataset.move || (button.dataset.act === 'jump' ? 'Space' : '');
  button.addEventListener('pointerdown', (event) => {
    button.setPointerCapture(event.pointerId);
    if (code) touches.set(event.pointerId, code);
    if (code === 'Space') jumpUntil = elapsed + .11;
    if (code === 'KeyW') {
      const now = performance.now();
      if (now - lastForwardTap < 280) touchSprintId = event.pointerId;
      lastForwardTap = now;
    }
    if (button.dataset.act === 'dig') startDig(event.pointerId);
    if (button.dataset.act === 'place') startPlace(event.pointerId);
    if (button.dataset.act === 'talk') interact();
    if (button.dataset.act === 'craft') openCrafting();
    if (button.dataset.act === 'sneak') {
      touchSneak = !touchSneak;
      button.setAttribute('aria-pressed', String(touchSneak));
    }
  });
}

function gamepadPress(button) {
  const panel = modals.find((dialog) => dialog.open);
  if (!playing || panel) {
    if (button === 1 && panel) {
      if (panel.id === 'online') $('close-online').click();
      else closeDialog(panel);
      return;
    }
    const actions = [...(panel ?? $('lobby')).querySelectorAll('button:not(:disabled), select, input')];
    const at = actions.indexOf(document.activeElement);
    if (button === 12 || button === 13) {
      actions[at < 0 ? 0 : (at + (button === 13 ? 1 : actions.length - 1)) % actions.length]?.focus();
    } else if ([14,15].includes(button) && document.activeElement instanceof HTMLSelectElement) {
      const field = document.activeElement;
      field.selectedIndex = Math.max(0, Math.min(field.options.length - 1, field.selectedIndex + (button === 14 ? -1 : 1)));
      field.dispatchEvent(new Event('change'));
    } else if (button === 0) {
      if (document.activeElement instanceof HTMLButtonElement && at >= 0) document.activeElement.click();
      else if (at < 0 && !panel) $('start').click();
    }
    return;
  }
  if (button === 1 || button === 9) openDialog($('pause'));
  if (button === 2) interact();
  if (button === 3) openCrafting();
  if (button === 4) select(slot - 1);
  if (button === 5) select(slot + 1);
  if (button === 0) jumpUntil = elapsed + .11;
  if (button === 11) padSneak = !padSneak;
}

const pollGamepad = createGamepad(() => setInput('gamepad'), gamepadPress, (active) => {
  if (active) startDig('gamepad');
  else stopDig('gamepad');
}, (active) => {
  if (active) startPlace('gamepad');
  else placeSources.delete('gamepad');
});

function drawCanvasFrame(now) {
  const dt = (now - (previousLiteTime ?? now)) / 1000;
  previousLiteTime = now;
  frame(dt);
  liteFrameId = requestAnimationFrame(drawCanvasFrame);
}

async function applyGraphics() {
  if (!webgl && !graphicsLost && $('quality').value !== 'lite') {
    let context;
    try { context = canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' }); }
    catch {}
    if (context) {
      graphicsRequest ??= import('./view.mjs').then(async ({ createView }) => {
        if (!graphicsLost) {
          webgl = await createView(canvas, context, (dt) => {
            if (webgl && view === webgl) frame(dt);
          });
        }
      }).catch((error) => {
        console.warn('Windward switched to Canvas compatibility mode.', error);
        graphicsLost = true;
      }).finally(() => { graphicsRequest = null; });
      await graphicsRequest;
    } else graphicsLost = true;
  }
  const setting = $('quality').value;
  const low = setting === 'low' || (setting === 'auto'
    && (primaryTouch.matches || navigator.hardwareConcurrency <= 4 || navigator.deviceMemory <= 4));
  let nextView;
  if (!webgl || graphicsLost || setting === 'lite') {
    lite ??= createLiteView(liteCanvas);
    nextView = lite;
    liteCanvas.hidden = false;
    text('quality-status', graphicsLost ? '正在使用兼容画面。' : '');
  } else {
    nextView = webgl;
    webgl.setQuality(low ? 'low' : 'high');
    liteCanvas.hidden = true;
    text('quality-status', setting === 'auto' ? (low ? '当前使用流畅画质。' : '当前使用高清画质。') : '');
  }
  if (world && view !== nextView) nextView.populate(world);
  view = nextView;
  webgl?.setActive(view === webgl);
  if (view === lite) {
    liteFrameId ??= requestAnimationFrame(drawCanvasFrame);
  } else {
    cancelAnimationFrame(liteFrameId);
    liteFrameId = undefined;
    previousLiteTime = undefined;
  }
}

canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  graphicsLost = true;
  applyGraphics();
  if (playing) say('图形暂时不可用，已切换至兼容画面。');
});
canvas.addEventListener('webglcontextrestored', () => {
  webgl?.dispose();
  webgl = undefined;
  graphicsLost = false;
  requestAnimationFrame(applyGraphics);
});
$('quality').onchange = () => {
  try { localStorage.setItem('windward-quality', $('quality').value); } catch {}
  applyGraphics();
};
primaryTouch.addEventListener?.('change', applyGraphics);

function updateViewport() {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  root.style.setProperty('--visible-height', `${viewport.height}px`);
  root.style.setProperty('--visible-top', `${viewport.offsetTop}px`);
  document.body.toggleAttribute('data-keyboard-open', window.innerHeight - viewport.height > 90 && viewport.scale < 1.05);
}
window.visualViewport?.addEventListener('resize', updateViewport);
window.visualViewport?.addEventListener('scroll', updateViewport);
updateViewport();
setInput(input);
try {
  const chosen = localStorage.getItem('windward-quality');
  if (['auto','high','low','lite'].includes(chosen)) $('quality').value = chosen;
} catch {}
const entryButtons = [$('start'), $('join-online'), $('open-battle')];
entryButtons.forEach((button) => { button.disabled = true; });
applyGraphics().then(() => {
  previewMap();
  entryButtons.forEach((button) => { button.disabled = false; });
}).catch(() => {
  text('lobby-status', '当前浏览器无法绘制游戏画面。');
});
