// A table that lives in this browser: same rules and bots, no server.
// Answers the same requests as netlify/functions/game.js.
import { newRoom, loadRoom, seatOf, join, act, tick, view, waitTime } from './room.js';

export const CODE = 'SOLO'; // server codes have no vowels, so this can't clash
const KEY = 'pfeffer.solo';

let room = null;
try { room = loadRoom(JSON.parse(localStorage.getItem(KEY))); } catch { /* nothing saved, or unreadable */ }

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(room)); } catch { /* storage is full or blocked */ }
}

/** Is there a game to go back to? */
export const saved = () => Boolean(room?.game);

export async function api({ type, token, name, ...m }) {
  const now = Date.now();
  if (type === 'create') {
    room = newRoom(CODE);
    token = join(room, name || 'You', now);
    save();
    return { token, state: view(room, 0, now) };
  }
  const seat = room ? seatOf(room, token) : -1;
  if (seat < 0) throw Object.assign(new Error('That solo game is no longer saved.'), { server: true, gone: true });
  if (type) {
    try { act(room, seat, { type, ...m }, now); } catch (e) { e.server = true; throw e; }
    save();
  } else if (tick(room, seat, now)) save();
  return { state: view(room, seatOf(room, token), now), wait: waitTime(room, now) };
}
