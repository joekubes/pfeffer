// A table that lives in this browser: same rules and bots, no server.
import { newRoom, loadRoom, seatOf, join, connect, act, step, nextStep, view } from './room.js';

export const CODE = 'SOLO'; // server codes have no vowels, so this can't clash
const KEY = 'pfeffer.solo';

let room = null;
try { room = loadRoom(JSON.parse(localStorage.getItem(KEY))); } catch { /* nothing saved, or unreadable */ }

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(room)); } catch { /* storage is full or blocked */ }
}

/** Is there a game to go back to? */
export const saved = () => Boolean(room?.game);

/** Start a fresh table and answer with the player's token. */
export function create(name) {
  room = newRoom(CODE);
  const token = join(room, name || 'You', Date.now());
  save();
  return token;
}

export function open(code, token, on) {
  let timer;
  const seat = () => (room ? seatOf(room, token) : -1);

  function show() {
    save();
    on.state(view(room, seat()));
    const next = nextStep(room);
    clearTimeout(timer);
    if (next !== null) timer = setTimeout(tick, Math.max(0, next - Date.now()));
  }
  function tick() {
    step(room, Date.now());
    show();
  }

  return {
    code,
    start() {
      if (seat() < 0) { on.gone('That solo game is no longer saved.'); return; }
      connect(room, seat());
      show();
    },
    send(msg) {
      try { act(room, seat(), msg, Date.now()); } catch (e) { on.error(e.message); return; }
      show();
    },
    close() { clearTimeout(timer); },
  };
}
