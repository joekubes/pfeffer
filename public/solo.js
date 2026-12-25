// A table that lives in this browser: same rules and bots, no server.
// One person can play alone, or up to four can pass the device around.
import {
  newRoom, loadRoom, seatOf, addPerson, act, step, nextStep, view,
} from './room.js';

export const CODE = 'SOLO'; // server codes have no vowels, so this can't clash
const KEY = 'pfeffer.solo';

let room = null;
try { room = loadRoom(JSON.parse(localStorage.getItem(KEY))); } catch { /* nothing saved, or unreadable */ }
// Games saved before sharing was added have no device token of their own.
if (room) room.device ??= room.seats.find((p) => p)?.token;

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(room)); } catch { /* storage is full or blocked */ }
}

const people = () => [0, 1, 2, 3].filter((i) => room.seats[i]);

/** Is there a game to go back to? */
export const saved = () => Boolean(room?.game);

/** Set up a fresh game, keeping the people from last time. Answers with this device's token. */
export function create(name) {
  if (room) room.game = null;
  else {
    room = newRoom(CODE);
    room.device = crypto.randomUUID();
    addPerson(room, 0, name || 'You');
  }
  save();
  return room.device;
}

export function open(code, token, on) {
  let timer;
  let holder = null; // seat of whoever last tapped to show their cards

  /** The room as it may be shown now: with several people, only the holder's cards. */
  function screen() {
    const seats = people();
    if (seats.length === 1) return { ...view(room, seats[0]), shared: false, pass: false };
    const g = room.game;
    const turn = g && ['bidding', 'trump', 'playing'].includes(g.phase) && room.seats[g.turn] ? g.turn : null;
    const pass = turn !== null && turn !== holder;
    const v = view(room, pass ? turn : holder ?? seats[0]);
    if (v.game && (pass || holder === null)) v.game = { ...v.game, hand: [], legal: [] };
    return { ...v, shared: true, pass };
  }

  function show() {
    save();
    on.state(screen());
    const next = nextStep(room);
    clearTimeout(timer);
    if (next !== null) timer = setTimeout(tick, Math.max(0, next - Date.now()));
  }
  function tick() {
    step(room, Date.now());
    show();
  }

  function handle({ type, value, name }) {
    const seats = people();
    if (type === 'show') { holder = room.game?.turn ?? null; return; }
    if (type === 'person' && !room.game) {
      if (room.seats[value]) room.seats[value].name = name;
      else {
        if (seats.length === 1 && room.seats[seats[0]].name === 'You') room.seats[seats[0]].name = 'Player 1';
        addPerson(room, value, name);
      }
      return;
    }
    if (type === 'remove' && !room.game) {
      if (seats.length > 1) room.seats[value] = null;
      return;
    }
    if (['start', 'next', 'lobby'].includes(type)) holder = null; // nobody sees the new hand until it's their turn
    const seat = room.game && seats.length > 1 ? holder ?? seats[0] : seats[0];
    room.owner = room.seats[seat].token; // whoever has the device is the host
    act(room, seat, { type, value }, Date.now());
  }

  return {
    code,
    start() {
      if (!room || (token !== room.device && seatOf(room, token) < 0)) { on.gone('That game is no longer saved.'); return; }
      for (const i of people()) Object.assign(room.seats[i], { left: null, away: false });
      show();
    },
    send(msg) {
      try { handle(msg); } catch (e) { on.error(e.message); return; }
      show();
    },
    close() { clearTimeout(timer); },
  };
}
