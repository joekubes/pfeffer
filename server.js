import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room, send } from './src/room.js';
import { RuleError } from './src/engine.js';

const PORT = process.env.PORT ?? 3000;
const MAX_ROOMS = 500;
const IDLE_ROOM_MS = 60 * 60 * 1000; // drop a table an hour after everyone leaves
const HEARTBEAT_MS = 10_000;
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so codes don't spell words

const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/cards.js': ['cards.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/slab.woff2': ['slab.woff2', 'font/woff2'],
};

const server = http.createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/healthz') return res.end('ok');
  const file = Object.hasOwn(FILES, path) ? FILES[path] : null;
  if (!file) return res.writeHead(404).end('Not found');
  try {
    const body = await readFile(fileURLToPath(new URL(`./public/${file[0]}`, import.meta.url)));
    res.writeHead(200, {
      'Content-Type': file[1].startsWith('text/') ? `${file[1]}; charset=utf-8` : file[1],
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    }).end(body);
  } catch (err) {
    console.error(err);
    res.writeHead(500).end('Server error');
  }
});

const rooms = new Map();

function createRoom() {
  if (rooms.size >= MAX_ROOMS) throw new RuleError('The server is full. Try again later.');
  let code;
  do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  while (rooms.has(code));
  const room = new Room(code);
  rooms.set(code, room);
  return room;
}

const clean = (s, max) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');

function onMessage(ws, data) {
  let m;
  try { m = JSON.parse(data); } catch { return; }
  if (!m || typeof m !== 'object') return;
  try {
    if (m.t === 'create' || m.t === 'join') {
      if (ws.room) return;
      const room = m.t === 'create' ? createRoom() : rooms.get(clean(m.code, 8).toUpperCase());
      if (!room) return send(ws, { t: 'closed', msg: 'No table has that code. It may have closed.' });
      try {
        room.join(ws, clean(m.name, 14), clean(m.token, 64));
      } catch (err) {
        if (!(err instanceof RuleError)) throw err;
        send(ws, { t: 'closed', msg: err.message });
      }
    } else {
      ws.room?.handle(ws, m);
    }
  } catch (err) {
    if (!(err instanceof RuleError)) console.error(err);
    send(ws, { t: 'error', msg: err instanceof RuleError ? err.message : 'Something went wrong on the server.' });
  }
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 2048 });
wss.on('connection', (ws) => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (data) => onMessage(ws, data));
  ws.on('error', () => {}); // 'close' always follows
  ws.on('close', () => ws.room?.disconnect(ws));
});

// Phones drop off without closing the socket, so check that each one still answers.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
  for (const [code, room] of rooms) {
    if (room.empty && Date.now() - room.touched > IDLE_ROOM_MS) {
      room.destroy();
      rooms.delete(code);
    }
  }
}, HEARTBEAT_MS).unref();

server.listen(PORT, () => console.log(`Pfeffer is running at http://localhost:${server.address().port}`));
