// One table, as plain data that can be saved as JSON.
// It has no timers: nextStep() says when something is due to happen by itself, such as
// a bot's move, and step() does it. The server runs online tables; solo.js runs its own.
import { Game, RULES, RuleError } from './engine.js';
import { botAct } from './bot.js';

const AWAY_AFTER = 20_000; // disconnected this long: a bot plays for them
const SEAT_HOLD = 60_000; // and then someone new may take the seat
const BOT_NAMES = ['Dill', 'Sage', 'Basil', 'Clove'];

let pace = 1;
export const setPace = (n) => { pace = n; }; // tests set this near 0

const cleanName = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 14) : '') || 'Player';

export function newRoom(code) {
  return {
    code,
    rev: 0,
    at: 0, // when the game last changed; paces the bots
    seats: [null, null, null, null], // { name, token, left, away }; people sharing a device share its token
    owner: null, // token of whoever created the table
    target: RULES.defaultTarget,
    pfeffer: RULES.defaultPfeffer,
    game: null,
  };
}

/** Turn saved JSON back into a room. */
export function loadRoom(data) {
  return { ...data, game: data.game && Game.from(data.game) };
}

/** Seats of everyone on the device with this token. */
export const seatsOf = (room, token) => (token ? [0, 1, 2, 3].filter((i) => room.seats[i]?.token === token) : []);

/** Token of whoever can start the game: the owner, or a stand-in while they're away. */
function hostToken(room) {
  const owner = room.seats.find((p) => p?.token === room.owner);
  return (owner && !owner.away ? owner : room.seats.find((p) => p && !p.away) ?? owner)?.token;
}

function changed(room, now) {
  room.rev++;
  room.at = now;
}

export function join(room, name, now) {
  let seat = room.seats.findIndex((p) => !p);
  if (seat < 0) seat = room.seats.findIndex((p) => p.left != null && now - p.left > SEAT_HOLD);
  if (seat < 0) throw new RuleError('That table is full.');
  const token = crypto.randomUUID();
  room.seats[seat] = { name: cleanName(name), token, left: now, away: false };
  if (!seatsOf(room, room.owner).length) room.owner = token;
  changed(room, now);
  return token;
}

/** Put someone in a particular seat, on a device that's already here. */
export function addPerson(room, seat, name, token) {
  room.seats[seat] = { name: cleanName(name), token, left: null, away: false };
  room.rev++;
}

export function connect(room, token) {
  for (const i of seatsOf(room, token)) Object.assign(room.seats[i], { left: null, away: false });
  room.rev++;
}

export function disconnect(room, token, now) {
  for (const i of seatsOf(room, token)) room.seats[i].left = now;
  room.rev++;
}

/** When the game is due to move by itself, or null if it's waiting for a person. */
function gameDue(room) {
  const g = room.game;
  if (g?.phase === 'trickDone') return room.at + 1700 * pace;
  if (!g || !['bidding', 'trump', 'playing'].includes(g.phase)) return null;
  const p = room.seats[g.turn];
  return !p || p.away ? room.at + 900 * pace : null;
}

/** When step() next has something to do, or null. The game waits if nobody is connected. */
export function nextStep(room) {
  if (!room.seats.some((p) => p && p.left == null)) return null;
  const times = room.seats.filter((p) => p && p.left != null && !p.away).map((p) => p.left + AWAY_AFTER);
  const due = gameDue(room);
  if (due !== null) times.push(due);
  return times.length ? Math.min(...times) : null;
}

/** Do whatever is due, at most one move at a time. True if anything changed. */
export function step(room, now) {
  if ((nextStep(room) ?? Infinity) > now) return false;
  for (const p of room.seats) {
    if (p && p.left != null && !p.away && now - p.left >= AWAY_AFTER) { p.away = true; room.rev++; }
  }
  const due = gameDue(room);
  if (due !== null && now >= due) {
    const g = room.game;
    if (g.phase === 'trickDone') g.finishTrick();
    else botAct(g, g.turn);
    changed(room, now);
  }
  return true;
}

/** Something asked for by the device with this token. Throws RuleError if it isn't allowed. */
export function act(room, token, m, now) {
  const mine = seatsOf(room, token);
  // Moves are for whichever of this device's people has the turn.
  const seat = mine.includes(room.game?.turn) ? room.game.turn : mine[0];
  const hostOnly = () => {
    if (token !== hostToken(room)) throw new RuleError('Only the host can do that.');
  };
  const inGame = () => { if (!room.game) throw new RuleError("The game hasn't started."); };
  const inLobby = () => { if (room.game) throw new RuleError('The game has already started.'); };
  const freeSeat = (i) => {
    if (![0, 1, 2, 3].includes(i) || room.seats[i]) throw new RuleError('That seat is taken.');
  };

  switch (m.type) {
    case 'leave':
      for (const i of mine) room.seats[i] = null;
      if (room.owner === token) room.owner = hostToken(room) ?? null;
      break;
    case 'sit': { // move one of this device's people
      inLobby(); freeSeat(m.value);
      const from = mine.includes(m.from) ? m.from : mine[0];
      room.seats[m.value] = room.seats[from];
      room.seats[from] = null;
      break;
    }
    case 'person': // add someone on this device, or rename them
      inLobby();
      if (mine.includes(m.value)) room.seats[m.value].name = cleanName(m.name);
      else {
        freeSeat(m.value);
        if (room.seats[mine[0]].name === 'You') room.seats[mine[0]].name = 'Player 1';
        addPerson(room, m.value, m.name, token);
      }
      break;
    case 'remove':
      inLobby();
      if (!mine.includes(m.value) || mine.length < 2) throw new RuleError("You can't remove that person.");
      room.seats[m.value] = null;
      break;
    case 'target':
      inLobby(); hostOnly();
      if (!RULES.targets.includes(m.value)) throw new RuleError("That isn't a valid winning score.");
      room.target = m.value;
      break;
    case 'pfeffer':
      inLobby(); hostOnly();
      if (!RULES.pfefferOptions.includes(m.value)) throw new RuleError("That isn't a valid Pfeffer score.");
      room.pfeffer = m.value;
      break;
    case 'start':
      inLobby(); hostOnly();
      room.game = new Game({ target: room.target, pfeffer: room.pfeffer });
      break;
    case 'bid': inGame(); room.game.bid(seat, m.value); break;
    case 'trump': inGame(); room.game.chooseTrump(seat, m.value); break;
    case 'play': inGame(); room.game.play(seat, m.value); break;
    case 'next':
      inGame();
      // Two people often press this together; the second press is not an error.
      if (room.game.phase !== 'handOver' || m.value !== room.game.handNo) return;
      room.game.nextHand();
      break;
    case 'lobby':
      inGame();
      if (room.game.phase !== 'gameOver') throw new RuleError("The game isn't over yet.");
      room.game = null;
      break;
    default: throw new RuleError("The server didn't understand that.");
  }
  changed(room, now);
}

/** Everything one player may see. Tokens and other hands are never included. */
export function view(room, seat) {
  const host = hostToken(room);
  return {
    code: room.code,
    rev: room.rev,
    seat,
    players: room.seats.map((p, i) => ({
      name: p?.name ?? BOT_NAMES[i],
      bot: !p,
      away: Boolean(p?.away),
      host: Boolean(p && p.token === host),
    })),
    target: room.target,
    targets: RULES.targets,
    pfeffer: room.pfeffer,
    pfefferOptions: RULES.pfefferOptions,
    game: room.game?.view(seat) ?? null,
  };
}

/** What each person on a device may see, one view per person. */
export const views = (room, token) => seatsOf(room, token).map((seat) => view(room, seat));
