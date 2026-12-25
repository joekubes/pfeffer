// One table, as plain data that can be saved as JSON between requests.
// Nothing runs between requests, so bots move when somebody's browser checks in:
// tick() takes the next automatic step if enough time has passed.
// Solo tables use the same code, saved in the browser instead of on the server.
import { Game, RULES, RuleError } from './engine.js';
import { botAct } from './bot.js';

const PACE = Number(globalThis.process?.env?.PACE ?? 1); // tests set this near 0
const BOT_DELAY = 900 * PACE;
const TRICK_PAUSE = 2200 * PACE;
export const AWAY_AFTER = 45_000; // no check-in for this long: a bot plays for them
const SEAT_HOLD = 90_000; // and then someone new may take the seat
const SEEN_EVERY = 12_000; // how often a check-in is worth saving
const BOT_NAMES = ['Dill', 'Sage', 'Basil', 'Clove'];

const cleanName = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 14) : '') || 'Player';

export function newRoom(code) {
  return {
    code,
    rev: 0,
    at: 0, // when the game last changed; paces the bots
    seats: [null, null, null, null], // { name, token, seen, away }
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

export const seatOf = (room, token) => (token ? room.seats.findIndex((p) => p?.token === token) : -1);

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
  if (seat < 0) seat = room.seats.findIndex((p) => now - p.seen > SEAT_HOLD);
  if (seat < 0) throw new RuleError('That table is full.');
  const token = crypto.randomUUID();
  room.seats[seat] = { name: cleanName(name), token, seen: now, away: false };
  if (seatOf(room, room.owner) < 0) room.owner = token;
  changed(room, now);
  return token;
}

/** When the next automatic step is due, or null if the table is waiting for a person. */
function due(room) {
  const g = room.game;
  if (g?.phase === 'trickDone') return room.at + TRICK_PAUSE;
  if (!g || !['bidding', 'trump', 'playing'].includes(g.phase)) return null;
  const p = room.seats[g.turn];
  return !p || p.away ? room.at + BOT_DELAY : null;
}

/** Record a check-in from `seat` and take at most one automatic step. True if worth saving. */
export function tick(room, seat, now) {
  let save = false;
  const me = room.seats[seat];
  if (me.away || now - me.seen > SEEN_EVERY) {
    me.seen = now;
    save = true;
  }
  let shift = false;
  for (const p of room.seats) {
    if (!p) continue;
    const away = now - p.seen > AWAY_AFTER;
    if (away !== p.away) { p.away = away; shift = true; }
  }
  if (shift) { room.rev++; save = true; }

  const when = due(room);
  if (when !== null && now >= when) {
    const g = room.game;
    if (g.phase === 'trickDone') g.finishTrick();
    else botAct(g, g.turn);
    changed(room, now);
    save = true;
  }
  return save;
}

/** Something a player asked for. Throws RuleError if it isn't allowed. */
export function act(room, seat, m, now) {
  const me = room.seats[seat];
  me.seen = now;
  me.away = false;
  const hostOnly = () => {
    if (me.token !== hostToken(room)) throw new RuleError('Only the host can do that.');
  };
  const inGame = () => { if (!room.game) throw new RuleError("The game hasn't started."); };
  const inLobby = () => { if (room.game) throw new RuleError('The game has already started.'); };

  switch (m.type) {
    case 'leave':
      room.seats[seat] = null;
      if (room.owner === me.token) room.owner = hostToken(room) ?? null;
      break;
    case 'sit':
      inLobby();
      if (![0, 1, 2, 3].includes(m.value) || room.seats[m.value]) throw new RuleError('That seat is taken.');
      room.seats[m.value] = me;
      room.seats[seat] = null;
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

/** Milliseconds until it's worth checking in for a bot's move, or null. */
export function waitTime(room, now) {
  const when = due(room);
  return when === null ? null : Math.max(0, when - now);
}

/** Everything one player may see. Tokens and other hands are never included. */
export function view(room, seat, now) {
  const host = hostToken(room);
  return {
    code: room.code,
    rev: room.rev,
    seat,
    wait: waitTime(room, now),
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
