import { DurableObject } from 'cloudflare:workers';
import { WindwardWorlds, windwardJoin, windwardPath } from './room.mjs';
import { Battle, battleInput } from '../battle.mjs';
import { MAPS } from '../maps.mjs';
import { redlineJoin, redlinePath } from '../../redline/room.mjs';
export { RedlineRoom } from '../../redline/room.mjs';

const sessionLength = 30 * 60_000;
const seatLimit = 8;
const dailyLimit = { join: 120, action: 12_000, battle: 500_000 };
const frameBurst = 5;
const frameInterval = 200;

export default {
  fetch(request, _env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== windwardPath && url.pathname !== redlinePath) return new Response('Not found', { status: 404 });
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }
    if (request.headers.get('Origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    if (url.pathname === redlinePath) {
      const join = redlineJoin(request);
      if (!join) return new Response('Invalid map, name or room', { status: 400 });
      return ctx.exports.RedlineRoom.getByName(`redline-v1:${join.map}:${join.code}`).fetch(request);
    }
    const join = windwardJoin(request);
    if (!join) return new Response('Invalid map or name', { status: 400 });
    const room = join.mode === 'battle' ? `windward-battle-v1:${join.mapId}` : 'windward-v1';
    return ctx.exports.WindwardRoom.getByName(room).fetch(request);
  },
};

function send(socket, message) {
  if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

export class WindwardRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.windward = new WindwardWorlds(ctx);
    this.sql.exec('CREATE TABLE IF NOT EXISTS limits (kind TEXT PRIMARY KEY, day TEXT NOT NULL, used INTEGER NOT NULL)');
  }

  consume(kind, now) {
    const day = new Date(now).toISOString().slice(0, 10);
    const rows = this.sql.exec(`
      INSERT INTO limits (kind, day, used) VALUES (?, ?, 1)
      ON CONFLICT(kind) DO UPDATE SET
        used = CASE WHEN day = excluded.day THEN used + 1 ELSE 1 END,
        day = excluded.day
      WHERE day != excluded.day OR used < ?
      RETURNING used
    `, kind, day, dailyLimit[kind]);
    return [...rows].length !== 0;
  }

  fetch(request) {
    const join = windwardJoin(request);
    if (!join) return new Response('Invalid map or name', { status: 400 });
    const now = Date.now();
    this.expireSessions(now);
    const { 0: client, 1: server } = new WebSocketPair();
    const seats = this.ctx.getWebSockets().filter((socket) =>
      socket.readyState === WebSocket.OPEN && socket.deserializeAttachment());
    this.ctx.acceptWebSocket(server, [join.mode === 'battle' ? 'battle' : `wind:${join.mapId}`]);
    if (seats.length >= seatLimit || !this.consume('join', now)) {
      this.end(server, seats.length >= seatLimit ? '试玩席位已满。' : '今日入场次数已用完。');
    } else if (join.mode === 'battle') {
      this.joinBattle(server, join, now);
    } else {
      this.windward.join(server, join, now, sessionLength);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, message) {
    const now = Date.now();
    this.expireSessions(now);
    const session = socket.deserializeAttachment();
    if (!session) return;
    const battle = session.mode === 'battle';
    const tokens = Math.min(frameBurst, session.tokens + (now - session.receivedAt) / (battle ? 67 : frameInterval));
    if (tokens < 1) return this.end(socket, '发送动作过快。');
    session.tokens = tokens - 1;
    session.receivedAt = now;
    socket.serializeAttachment(session);

    if (typeof message !== 'string' || new TextEncoder().encode(message).length > 1024) {
      return this.end(socket, '动作消息过长或格式不正确。', 1008);
    }
    let action;
    try { action = JSON.parse(message); } catch {
      return this.end(socket, '动作消息格式不正确。', 1008);
    }
    if (battle) return this.battleAction(socket, session, action, now);
    if (!this.consume('action', now)) return this.end(socket, '今日动作额度已用完。');
    return this.windward.act(socket, session, action, now);
  }

  publishBattle(message) {
    for (const socket of this.ctx.getWebSockets('battle')) {
      const session = socket.deserializeAttachment();
      if (this.battle?.players.has(session?.id)) send(socket, message);
    }
  }

  joinBattle(socket, { mapId, name }, now) {
    if (!this.battle) {
      this.battle = new Battle(MAPS.find((map) => map.id === mapId));
      for (const peer of this.ctx.getWebSockets('battle')) {
        if (peer !== socket) this.end(peer, '对战房间已重启，请重新加入。');
      }
    }
    const id = crypto.randomUUID();
    this.battle.join(id, name, now);
    socket.serializeAttachment({ mode: 'battle', id, name, expiresAt: now + sessionLength,
      tokens: frameBurst, receivedAt: now, chatAt: 0 });
    send(socket, { type: 'welcome', id, sessionMs: sessionLength, battle: true });
    this.publishBattle(this.battle.snapshot(now, []));
  }

  battleAction(socket, session, action, now) {
    if (!this.battle?.players.has(session.id)) return this.end(socket, '对战房间已重启，请重新加入。');
    if (action?.kind === 'chat') {
      const text = typeof action.text === 'string' ? action.text.trim() : '';
      if (!text || [...text].length > 160 || /[\p{Cc}\p{Bidi_Control}]/u.test(text)) return;
      if (now - session.chatAt < 2000) return;
      session.chatAt = now;
      socket.serializeAttachment(session);
      this.publishBattle({ type: 'chat', name: session.name, text });
      return;
    }
    if (action?.kind !== 'input') return;
    const input = battleInput(action);
    if (!input) return;
    this.battle.input(session.id, input, now);
    if (now - (this.battlePublishedAt ?? 0) < 85) return;
    if (!this.consume('battle', now)) return this.end(socket, '今日对战额度已用完。');
    this.battlePublishedAt = now;
    this.battle.step(now);
    this.publishBattle(this.battle.snapshot(now));
  }

  expireSessions(now) {
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.deserializeAttachment()?.expiresAt <= now) this.end(socket, '试玩会话已到期。');
    }
  }

  remove(socket) {
    const session = socket.deserializeAttachment();
    if (!session) return;
    socket.serializeAttachment(null);
    if (session.mode === 'battle') {
      this.battle?.leave(session.id);
    } else {
      this.windward.leave(session, socket);
    }
  }

  end(socket, reason, code = 1008) {
    send(socket, { type: 'error', text: reason });
    this.remove(socket);
    if (socket.readyState === WebSocket.OPEN) socket.close(code);
  }

  webSocketClose(socket, code) {
    this.remove(socket);
    if (socket.readyState === WebSocket.CLOSING) socket.close(code === 1006 ? 1000 : code);
  }

  webSocketError(socket) {
    this.remove(socket);
    if (socket.readyState === WebSocket.OPEN) socket.close(1011);
  }
}
