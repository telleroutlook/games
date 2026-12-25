import { MAPS } from '../maps.mjs';
import { campFloor, canIgnite, createWorld, craft, dig, key, place, recipes } from '../engine.mjs';

const maps = new Map(MAPS.map((map) => [map.id, map]));
const path = '/api/sandbox/windward';
const directions = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const maximumEdits = 1600;

export function windwardJoin(request) {
  const url = new URL(request.url);
  if (url.pathname !== path) return null;
  const mapId = url.searchParams.get('map');
  const name = url.searchParams.get('name')?.trim();
  const mode = url.searchParams.get('mode') ?? 'explore';
  return maps.has(mapId) && ['explore', 'battle'].includes(mode) && name && /^[\p{L}\p{N} _-]{1,12}$/u.test(name)
    ? { mapId, name, mode } : null;
}

export const windwardPath = path;

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}
const range = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));
const center = (at) => at.map((v) => v + .5);
const triplet = (at) => Array.isArray(at) && at.length === 3 && at.every(Number.isFinite);
const tag = (mapId) => `wind:${mapId}`;

export class WindwardWorlds {
  worlds = new Map();

  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS windward_edits (map_id TEXT NOT NULL, spot TEXT NOT NULL, block TEXT, PRIMARY KEY (map_id, spot))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS windward_signals (map_id TEXT PRIMARY KEY)');
  }

  world(mapId) {
    if (this.worlds.has(mapId)) return this.worlds.get(mapId);
    const entries = this.sql.exec('SELECT spot, block FROM windward_edits WHERE map_id = ?', mapId);
    const edits = Object.fromEntries([...entries].map(({ spot, block }) => [spot, block]));
    const lit = [...this.sql.exec('SELECT map_id FROM windward_signals WHERE map_id = ?', mapId)].length !== 0;
    const world = createWorld(maps.get(mapId), { version: 1, edits, lit });
    this.worlds.set(mapId, world);
    return world;
  }

  notice(socket, text) {
    send(socket, { type: 'notice', text });
  }

  publish(mapId, message, except) {
    for (const socket of this.ctx.getWebSockets(tag(mapId))) {
      const session = socket.deserializeAttachment();
      if (socket !== except && session?.expiresAt > Date.now()) send(socket, message);
    }
  }

  join(socket, join, now, sessionLength) {
    const { mapId, name } = join;
    const world = this.world(mapId);
    const player = { id: crypto.randomUUID(), name, at: [...world.map.spawn], yaw: world.map.yaw };
    const session = {
      game: 'windward', id: player.id, mapId, player, inventory: { ...world.inventory },
      expiresAt: now + sessionLength, tokens: 5, receivedAt: now, movedAt: now, chatAt: 0,
    };
    const peers = this.ctx.getWebSockets(tag(mapId))
      .map((peer) => peer.deserializeAttachment()).filter((other) => other?.expiresAt > now)
      .map((other) => other.player);
    socket.serializeAttachment(session);
    send(socket, { type: 'welcome', id: player.id, sessionMs: sessionLength, peers, edits: Object.fromEntries(world.changes),
      inventory: session.inventory, lit: world.lit });
    this.publish(mapId, { type: 'peer', peer: player }, socket);
  }

  leave(session, socket) {
    this.publish(session.mapId, { type: 'leave', id: session.id }, socket);
  }

  acceptPose(world, session, pose, now) {
    const { at, yaw } = pose;
    if (!triplet(at) || at[0] < -2 || at[2] < -2 || at[0] > world.map.size[0] + 2
      || at[2] > world.map.size[1] + 2 || at[1] < 0 || at[1] > 25
      || !Number.isFinite(yaw) || Math.abs(yaw) > 3.15
      || range(at, session.player.at) > 2 + 18 * Math.max(.82, (now - session.movedAt) / 1000)) return false;
    session.player.at = at;
    session.player.yaw = yaw;
    session.movedAt = now;
    return true;
  }

  act(socket, session, action, now) {
    const { mapId, player } = session;
    const world = this.world(mapId);
    if (action?.kind === 'pose' || action?.kind === 'respawn') {
      if (action.kind === 'respawn') {
        if (now - (session.respawnAt ?? 0) < 1200) return;
        session.respawnAt = now;
        player.at = [...world.map.spawn];
        session.movedAt = now;
      } else if (!this.acceptPose(world, session, action, now)) return;
      socket.serializeAttachment(session);
      this.publish(mapId, { type: 'peer', peer: player }, socket);
      return;
    }
    if (action?.kind === 'chat') {
      const text = typeof action.text === 'string' ? action.text.trim() : '';
      if (!text || [...text].length > 160 || /[\p{Cc}\p{Bidi_Control}]/u.test(text)) return;
      if (now - session.chatAt < 2000) return this.notice(socket, '请间隔两秒再发言。');
      session.chatAt = now;
      socket.serializeAttachment(session);
      this.publish(mapId, { type: 'chat', name: player.name, text });
      return;
    }
    if (action?.kind === 'activate') {
      if (!canIgnite(world, player.at, 4)) return;
      this.sql.exec('INSERT OR IGNORE INTO windward_signals (map_id) VALUES (?)', mapId);
      world.lit = true;
      this.publish(mapId, { type: 'terrain', lit: true });
      this.publish(mapId, { type: 'notice', text: '信风台重新发出信号。风灵离开了这座群岛。' });
      return;
    }

    const working = { ...world, player, inventory: session.inventory };
    if (action?.kind === 'craft') {
      if (typeof action.id === 'string' && Object.hasOwn(recipes, action.id) && craft(working, action.id)) {
        socket.serializeAttachment(session);
        send(socket, { type: 'inventory', inventory: session.inventory, crafted: action.id });
      }
      return;
    }
    if (!['dig', 'place'].includes(action?.kind)) return;
    const { at } = action;
    if (!triplet(at) || !at.every(Number.isInteger)) return;
    if (action.pose && !this.acceptPose(world, session, action.pose, now)) return;
    if (range([player.at[0], player.at[1]+1.45, player.at[2]], center(at)) > 6.9) return;
    if (action.kind === 'dig' && campFloor(world.map, at)) {
      return this.notice(socket, '公共营地的地基受保护。');
    }
    const spot = key(...at);
    if (world.changes.size >= maximumEdits && !world.changes.has(spot)) {
      return this.notice(socket, '这片公共群岛的改造已达上限。');
    }
    if (action.kind === 'place') {
      if (typeof action.id !== 'string' || !Object.hasOwn(session.inventory, action.id)
        || !directions.some(([x,y,z]) => world.cells.has(key(at[0]+x,at[1]+y,at[2]+z)))) return;
    }
    const changed = action.kind === 'dig' ? dig(working, at) : place(working, at, action.id);
    if (!changed) return;
    const id = world.changes.get(spot);
    this.sql.exec(`INSERT INTO windward_edits (map_id, spot, block) VALUES (?, ?, ?)
      ON CONFLICT(map_id, spot) DO UPDATE SET block = excluded.block`, mapId, spot, id);
    if (world.lit && !working.lit) this.sql.exec('DELETE FROM windward_signals WHERE map_id = ?', mapId);
    world.lit = working.lit;
    socket.serializeAttachment(session);
    send(socket, { type: 'inventory', inventory: session.inventory });
    this.publish(mapId, { type: 'terrain', spot, id, lit: world.lit, by: player.id });
  }
}
