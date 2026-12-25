// One live table: holds the players' connections and saves the room after every change.
// It sleeps whenever nothing is happening, without dropping anyone, so every wake-up
// starts from the saved room.
import { DurableObject } from 'cloudflare:workers';
import { RuleError } from '../public/engine.js';
import {
  newRoom, loadRoom, seatsOf, join, connect, disconnect, act, step, nextStep, views, setPace,
} from '../public/room.js';

const CHECK_EVERY = 60_000; // look for connections that died without closing
const SILENT_AFTER = 100_000; // browsers ping every 20 seconds, or 60 in a hidden tab
const KEEP_FOR = 30 * 24 * 60 * 60_000; // forget a table nobody has opened for 30 days

export class Table extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    if (env.PACE !== undefined) setPace(Number(env.PACE)); // tests run the bots faster
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get('room');
      this.room = saved ? loadRoom(JSON.parse(saved)) : null;
    });
  }

  async create(code, name) {
    if (this.room) return null; // that code is taken
    this.room = newRoom(code);
    const token = join(this.room, name, Date.now());
    await this.changed();
    return token;
  }

  async join(name) {
    if (!this.room) return { error: 'No table has that code.' };
    try {
      const token = join(this.room, name, Date.now());
      await this.changed();
      return { token };
    } catch (e) {
      if (e instanceof RuleError) return { error: e.message };
      throw e;
    }
  }

  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ since: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > 1000) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;

    const info = ws.deserializeAttachment();
    const hello = !info.token;
    const token = hello ? m.token : info.token;
    if (!this.room || !seatsOf(this.room, token).length) {
      send(ws, { gone: this.room ? 'You no longer have a seat at that table.' : 'No table has that code.' });
      ws.close(1000, 'No seat');
      return;
    }
    try {
      if (hello) {
        ws.serializeAttachment({ ...info, token });
        connect(this.room, token);
      } else act(this.room, token, m, Date.now());
      await this.changed();
    } catch (e) {
      if (!(e instanceof RuleError)) console.error(e);
      send(ws, { error: e instanceof RuleError ? e.message : 'Something went wrong on the server. Try again.' });
    }
  }

  async webSocketClose(ws) { await this.dropped(ws); }
  async webSocketError(ws) { await this.dropped(ws); }

  /** A connection ended. Its people are only away if they have no other one open. */
  async dropped(ws) {
    const { token } = ws.deserializeAttachment() ?? {};
    if (!this.room || !seatsOf(this.room, token).length || this.sockets().some((s) => s !== ws && s.deserializeAttachment()?.token === token)) return;
    disconnect(this.room, token, Date.now());
    await this.changed();
  }

  sockets() { return this.ctx.getWebSockets().filter((ws) => ws.readyState === WebSocket.OPEN); }

  async alarm() {
    if (!this.room) return;
    const now = Date.now();
    for (const ws of this.sockets()) {
      const heard = Math.max(this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0, ws.deserializeAttachment().since);
      if (now - heard > SILENT_AFTER) {
        await this.dropped(ws);
        ws.close(1001, 'No answer');
      }
    }
    if (!this.sockets().length && now - this.room.at >= KEEP_FOR) {
      this.room = null;
      await this.ctx.storage.deleteAll();
      return;
    }
    if (step(this.room, now)) await this.changed();
    else await this.setAlarm();
  }

  async changed() {
    await this.ctx.storage.put('room', JSON.stringify(this.room));
    await this.setAlarm();
    for (const ws of this.sockets()) {
      const { token } = ws.deserializeAttachment();
      const [state, ...others] = views(this.room, token);
      if (state) send(ws, { state, others }); // others: more people sharing that device
    }
  }

  /** Wake up for the next bot move, connection check or clean-up, whichever is first. */
  async setAlarm() {
    const now = Date.now();
    const times = this.sockets().length ? [now + CHECK_EVERY] : [this.room.at + KEEP_FOR];
    const next = nextStep(this.room);
    if (next !== null) times.push(next);
    await this.ctx.storage.setAlarm(Math.max(now, Math.min(...times)));
  }
}

function send(ws, msg) {
  try { ws.send(JSON.stringify(msg)); } catch { /* it just closed */ }
}
