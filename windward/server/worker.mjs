import { DurableObject } from 'cloudflare:workers';
import { WindwardWorlds, windwardJoin, windwardPath } from './room.mjs';

const sessionLength = 30 * 60_000;
const seatLimit = 8;
const dailyLimit = { join: 120, action: 12_000 };
const frameBurst = 5;
const frameInterval = 200;

export default {
  fetch(request, _env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== windwardPath) return new Response('Not found', { status: 404 });
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }
    if (request.headers.get('Origin') !== url.origin) return new Response('Forbidden', { status: 403 });
    if (!windwardJoin(request)) return new Response('Invalid map or name', { status: 400 });
    return ctx.exports.WindwardRoom.getByName('windward-v1').fetch(request);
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
    this.ctx.acceptWebSocket(server, [`wind:${join.mapId}`]);
    if (seats.length >= seatLimit || !this.consume('join', now)) {
      this.end(server, seats.length >= seatLimit ? '试玩席位已满。' : '今日入场次数已用完。');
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
    const tokens = Math.min(frameBurst, session.tokens + (now - session.receivedAt) / frameInterval);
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
    if (!this.consume('action', now)) return this.end(socket, '今日动作额度已用完。');
    return this.windward.act(socket, session, action, now);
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
    this.windward.leave(session, socket);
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
