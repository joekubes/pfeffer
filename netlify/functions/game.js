// GET  /api/game?code=ABCD&rev=12  check in, with the player's token in x-token
// POST /api/game  { type, code, token, value }  create, join, or make a move
import { getStore } from '@netlify/blobs';
import { randomInt, randomUUID } from 'node:crypto';
import { RuleError } from '../../public/engine.js';
import { newRoom, loadRoom, seatOf, join, act, tick, view, waitTime } from '../../public/room.js';

const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so codes don't spell words
const newCode = () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
const cleanCode = (c) => { c = String(c ?? '').toUpperCase(); return /^[A-Z]{4}$/.test(c) ? c : null; };
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const gone = (error) => json({ error, gone: true }, 404);
const NO_TABLE = 'No table has that code.';
const NOT_SEATED = 'You no longer have a seat at that table.';

// Save a table; true only if it was stored and nobody else's move was overwritten.
async function save(store, room, condition) {
  room.saveId = randomUUID();
  const r = await store.setJSON(room.code, room, condition);
  if (!r.modified) return false;
  if (r.etag) return true;
  return (await store.get(room.code, { type: 'json' }))?.saveId === room.saveId;
}

/** Read, change and save, starting over if somebody else saved in between. */
async function update(store, code, change) {
  for (let i = 0; i < 12; i++) {
    const found = await store.getWithMetadata(code, { type: 'json' });
    if (!found) return gone(NO_TABLE);
    const room = loadRoom(found.data);
    const { reply, write } = change(room, Date.now());
    if (!write || await save(store, room, { onlyIfMatch: found.etag })) return reply();
    await new Promise((r) => setTimeout(r, 30 + randomInt(100)));
  }
  return json({ error: 'The table is busy. Try again.' }, 503);
}

export default async (req) => {
  const store = getStore({ name: 'pfeffer', consistency: 'strong' });
  try {
    if (req.method === 'GET') {
      const q = new URL(req.url).searchParams;
      const code = cleanCode(q.get('code'));
      if (!code) return gone(NO_TABLE);
      return await update(store, code, (room, now) => {
        const seat = seatOf(room, req.headers.get('x-token'));
        if (seat < 0) return { reply: () => gone(NOT_SEATED) };
        const write = tick(room, seat, now);
        return {
          write,
          reply: () => json(q.get('rev') === String(room.rev)
            ? { rev: room.rev, wait: waitTime(room, now) } : { state: view(room, seat, now) }),
        };
      });
    }
    if (req.method !== 'POST') return json({ error: 'Not allowed.' }, 405);

    const m = await req.json().catch(() => null);
    if (!m || typeof m !== 'object') return json({ error: 'Bad request.' }, 400);

    if (m.type === 'create') {
      for (let i = 0; i < 6; i++) {
        const now = Date.now();
        const room = newRoom(newCode());
        const token = join(room, m.name, now);
        if (await save(store, room, { onlyIfNew: true })) {
          return json({ token, state: view(room, seatOf(room, token), now) });
        }
      }
      return json({ error: "Couldn't start a table. Try again." }, 503);
    }

    const code = cleanCode(m.code);
    if (!code) return gone(NO_TABLE);
    return await update(store, code, (room, now) => {
      if (m.type === 'join') {
        const token = join(room, m.name, now);
        return { write: true, reply: () => json({ token, state: view(room, seatOf(room, token), now) }) };
      }
      const seat = seatOf(room, m.token);
      if (seat < 0) return { reply: () => gone(NOT_SEATED) };
      act(room, seat, m, now);
      if (m.type === 'leave') return { write: true, reply: () => json({ left: true }) };
      return { write: true, reply: () => json({ state: view(room, seatOf(room, m.token), now) }) };
    });
  } catch (e) {
    if (e instanceof RuleError) return json({ error: e.message }, 409);
    console.error(e);
    return json({ error: 'Something went wrong on the server. Try again.' }, 500);
  }
};

export const config = { path: '/api/game' };
