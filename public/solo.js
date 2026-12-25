// A table that lives in this browser: same rules and bots, no server.
// One person can play alone, or up to four can pass the device around.
import {
  newRoom, loadRoom, seatsOf, addPerson, act, step, nextStep, views,
} from './room.js';

export const CODE = 'SOLO'; // server codes have no vowels, so this can't clash
const KEY = 'pfeffer.solo';

let room = null;
try { room = loadRoom(JSON.parse(localStorage.getItem(KEY))); } catch { /* nothing saved, or unreadable */ }
if (room) { // older saves gave each person their own token
  room.device ??= room.seats.find((p) => p)?.token;
  room.owner = room.device;
  for (const p of room.seats) if (p) Object.assign(p, { token: room.device, left: null, away: false });
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(room)); } catch { /* storage is full or blocked */ }
}

/** Is there a game to go back to? */
export const saved = () => Boolean(room?.game);

/** Set up a fresh game, keeping the people from last time. Answers with this device's token. */
export function create(name) {
  if (room) room.game = null;
  else {
    room = newRoom(CODE);
    room.device = room.owner = crypto.randomUUID();
    addPerson(room, 0, name || 'You', room.device);
  }
  save();
  return room.device;
}

export function open(code, token, on) {
  let timer;

  function show() {
    save();
    on.views(views(room, token));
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
      if (!room || !seatsOf(room, token).length) { on.gone('That game is no longer saved.'); return; }
      show();
    },
    send(msg) {
      try { act(room, token, msg, Date.now()); } catch (e) { on.error(e.message); return; }
      show();
    },
    close() { clearTimeout(timer); },
  };
}
