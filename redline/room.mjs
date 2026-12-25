import { DurableObject } from 'cloudflare:workers';
import {
  MAPS, IDLE, STEP, createDriver, createTraffic, readInput, resolveContacts, stepDriver, stepTraffic,
} from './rules.mjs';

export const redlinePath = '/api/sandbox/redline';

export function redlineJoin(request) {
  const { searchParams } = new URL(request.url);
  const map = searchParams.get('map');
  const name = searchParams.get('name')?.trim();
  const code = searchParams.get('room') ?? '';
  if (!Object.hasOwn(MAPS, map) || !/^[\p{L}\p{N} _-]{1,12}$/u.test(name ?? '')
    || !/^[A-Z0-9]{0,10}$/.test(code)) return null;
  return { map, name, code };
}

function send(socket, payload) {
  if (socket.readyState === WebSocket.OPEN) socket.send(payload);
}

export class RedlineRoom extends DurableObject {
  players = new Map();
  elapsed = 0;
  lastTick = 0;
  lastPublish = 0;
  finishedAt = 0;
  phase = 'waiting';
  round = 0;

  constructor(ctx, env) {
    super(ctx, env);
    // The race is transient. A Durable Object restart invalidates old sockets.
    for (const socket of ctx.getWebSockets()) socket.close(1012, 'Room restarted');
  }

  fetch(request) {
    const join = redlineJoin(request);
    if (!join) return new Response('Invalid room', { status: 400 });
    if (this.players.size >= 8) return new Response('Room full', { status: 409 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const id = crypto.randomUUID();
    const slots = new Set([...this.players.values()].map((player) => player.slot));
    const slot = Array.from({ length: 8 }, (_, index) => index).find((index) => !slots.has(index));
    this.map = MAPS[join.map];
    const now = Date.now();
    this.players.set(server, { id, name: join.name, slot, ready: this.phase === 'waiting',
      car: null, input: IDLE, heard: now, tokens: 16, charged: now });
    send(server, JSON.stringify({ type: 'welcome', id }));
    this.maybeStart(now);
    this.publish(now);
    return new Response(null, { status: 101, webSocket: client });
  }

  maybeStart(now) {
    if (this.phase === 'running' || (this.phase === 'finished' && now - this.finishedAt < 1600)) return;
    const ready = [...this.players.values()].filter((player) => player.ready);
    if (ready.length < 2) return;
    this.round += 1;
    this.elapsed = 0;
    this.lastTick = now;
    this.winner = null;
    this.traffic = createTraffic(this.map);
    for (const player of this.players.values()) {
      player.car = player.ready ? createDriver(player.id, player.name, this.map, player.slot) : null;
      player.ready = false;
      player.input = IDLE;
    }
    this.phase = 'running';
  }

  advance(now) {
    if (this.phase !== 'running') return;
    // Ignore long stalls and integrate at the same fixed step as the solo simulation.
    this.lastTick = Math.max(this.lastTick, now - 200);
    while (now - this.lastTick >= STEP * 1000 && this.phase === 'running') {
      this.lastTick += STEP * 1000;
      this.elapsed += STEP;
      const drivers = [];
      for (const player of this.players.values()) {
        if (!player.car) continue;
        drivers.push(player.car);
        stepDriver(player.car, now - player.heard < 450 ? player.input : IDLE, this.map, this.elapsed);
      }
      stepTraffic(this.traffic, this.map, this.elapsed);
      resolveContacts(drivers, this.traffic, this.elapsed);
      this.finishIfDecided(now);
    }
  }

  finishIfDecided(now) {
    if (this.phase !== 'running') return;
    const survivors = [...this.players.values()].filter(({ car }) => car && !car.out);
    if (survivors.length > 1) return;
    this.winner = survivors[0]?.id ?? null;
    this.phase = 'finished';
    this.finishedAt = now;
    for (const { car } of this.players.values()) if (car) car.speed = 0;
  }

  publish(now) {
    this.lastPublish = now;
    const message = JSON.stringify({
      type: 'state', phase: this.phase, round: this.round, seconds: this.elapsed, winner: this.winner,
      players: [...this.players.values()].map(({ id, name, slot, ready, car }) => ({
        id, name, slot, ready, car: car && {
          x: car.x, z: car.z, yaw: car.yaw, speed: car.speed, points: car.points, distance: car.distance,
          out: car.out, event: car.event,
        },
      })),
      traffic: this.phase === 'running' ? this.traffic.map(({ id, slot, x, z, yaw, speed }) =>
        ({ id, slot, x, z, yaw, speed })) : [],
    });
    for (const socket of this.players.keys()) send(socket, message);
  }

  webSocketMessage(socket, message) {
    const player = this.players.get(socket);
    if (!player) return socket.close(1012, 'Room restarted');
    const now = Date.now();
    player.tokens = Math.min(16, player.tokens + Math.max(0, now - player.charged) * .025);
    player.charged = now;
    if (typeof message !== 'string' || message.length > 350 || player.tokens < 1) {
      socket.close(1008, 'Invalid or excessive messages');
      return this.remove(socket);
    }
    player.tokens -= 1;
    let action;
    try { action = JSON.parse(message); } catch { return; }
    const input = action?.type === 'input' ? readInput(action) : null;
    if (!input && action?.type !== 'ready') return;
    for (const [peer, state] of this.players) {
      if (peer !== socket && now - state.heard > 20_000) {
        this.players.delete(peer);
        peer.close(1001, 'Inactive');
      }
    }
    this.finishIfDecided(now);
    this.advance(now);
    player.heard = now;
    if (input) player.input = input;
    if (action.type === 'ready' && (this.phase !== 'running' || player.car?.out || !player.car)) {
      player.ready = true;
    }
    const priorRound = this.round;
    this.maybeStart(now);
    if (action.type === 'ready' || this.round !== priorRound || now - this.lastPublish >= 75) this.publish(now);
  }

  remove(socket) {
    if (!this.players.delete(socket)) return;
    const now = Date.now();
    this.finishIfDecided(now);
    if (!this.players.size) {
      this.elapsed = 0;
      this.phase = 'waiting';
      this.winner = null;
    } else {
      this.publish(now);
    }
  }

  webSocketClose(socket) { this.remove(socket); }
  webSocketError(socket) { this.remove(socket); }
}
