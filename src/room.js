// One table: seats, connections, reconnects, and the timers that drive bots.
import { randomBytes } from 'node:crypto';
import { Game, RULES, RuleError } from './engine.js';
import { botAct } from './bot.js';

const PACE = Number(process.env.PACE ?? 1); // tests set this near 0
const BOT_DELAY = 900 * PACE;
const TRICK_PAUSE = 1700 * PACE;
const AWAY_GRACE = 20_000 * PACE; // then a bot plays for a dropped player
const SEAT_HOLD = 60_000 * PACE; // then someone new may take their seat
const BOT_NAMES = ['Dill', 'Sage', 'Basil', 'Clove'];

export class Room {
  constructor(code) {
    this.code = code;
    this.seats = [null, null, null, null]; // { name, token, ws, awaySince }
    this.owner = null; // token of whoever created the table
    this.host = null; // token of whoever can start the game right now
    this.target = RULES.defaultTarget;
    this.pfeffer = RULES.defaultPfeffer;
    this.game = null;
    this.timer = null;
    this.touched = Date.now();
  }

  name(seat) { return this.seats[seat]?.name ?? BOT_NAMES[seat]; }
  get empty() { return !this.seats.some((p) => p?.ws); }
  seatOfToken(token) { return token ? this.seats.findIndex((p) => p?.token === token) : -1; }

  /** Seat a socket: back in its old seat if the token matches, otherwise a free one. */
  join(ws, name, token) {
    let seat = this.seatOfToken(token);
    if (seat >= 0) {
      const p = this.seats[seat];
      if (p.ws && p.ws !== ws) {
        send(p.ws, { t: 'closed', msg: 'You opened this game somewhere else.' });
        p.ws.room = null;
        p.ws.close();
      }
      p.ws = ws;
      p.awaySince = null;
      if (name) p.name = name;
    } else {
      seat = [0, 1, 2, 3].find((i) => !this.seats[i]) ?? this.seats.findIndex((p) =>
        !p.ws && Date.now() - p.awaySince > SEAT_HOLD);
      if (seat === -1) throw new RuleError('That table is full.');
      this.seats[seat] = {
        name: name || 'Player', token: randomBytes(16).toString('hex'), ws, awaySince: null,
      };
    }
    ws.room = this;
    ws.token = this.seats[seat].token;
    this.fixHost();
    send(ws, { t: 'joined', code: this.code, token: ws.token });
    this.update();
  }

  disconnect(ws) {
    const p = this.seats[this.seatOfToken(ws.token)];
    if (!p || p.ws !== ws) return;
    p.ws = null;
    p.awaySince = Date.now();
    this.fixHost();
    this.update();
  }

  leave(ws) {
    const seat = this.seatOfToken(ws.token);
    if (seat >= 0) this.seats[seat] = null;
    ws.room = null;
    this.fixHost();
    this.update();
  }

  /** The owner hosts while connected; otherwise the first connected player stands in. */
  fixHost() {
    const owner = this.seats.find((p) => p && p.token === this.owner);
    const standIn = this.seats.find((p) => p?.ws);
    if (!owner) this.owner = standIn?.token ?? null;
    this.host = (owner?.ws ? owner : standIn)?.token ?? this.owner;
  }

  handle(ws, m) {
    const seat = this.seatOfToken(ws.token);
    if (seat < 0) return;
    const hostOnly = () => {
      if (ws.token !== this.host) throw new RuleError('Only the host can do that.');
    };
    const inGame = () => { if (!this.game) throw new RuleError("The game hasn't started."); };
    const inLobby = () => { if (this.game) throw new RuleError('The game has already started.'); };

    switch (m.t) {
      case 'leave': return this.leave(ws);
      case 'sit':
        inLobby();
        if (![0, 1, 2, 3].includes(m.seat) || this.seats[m.seat]) throw new RuleError('That seat is taken.');
        this.seats[m.seat] = this.seats[seat];
        this.seats[seat] = null;
        break;
      case 'target':
        inLobby(); hostOnly();
        if (!RULES.targets.includes(m.value)) throw new RuleError("That isn't a valid winning score.");
        this.target = m.value;
        break;
      case 'pfeffer':
        inLobby(); hostOnly();
        if (!RULES.pfefferOptions.includes(m.value)) throw new RuleError("That isn't a valid Pfeffer score.");
        this.pfeffer = m.value;
        break;
      case 'start':
        inLobby(); hostOnly();
        this.game = new Game({ target: this.target, pfeffer: this.pfeffer });
        break;
      case 'bid': inGame(); this.game.bid(seat, m.value); break;
      case 'trump': inGame(); this.game.chooseTrump(seat, m.value); break;
      case 'play': inGame(); this.game.play(seat, m.card); break;
      case 'next':
        inGame();
        // Two people often press this together; the second press is not an error.
        if (this.game.phase !== 'handOver' || m.handNo !== this.game.handNo) return;
        this.game.nextHand();
        break;
      case 'lobby':
        inGame();
        if (this.game.phase !== 'gameOver') throw new RuleError("The game isn't over yet.");
        this.game = null;
        break;
      default: return;
    }
    this.update();
  }

  update() {
    this.touched = Date.now();
    this.broadcast();
    this.schedule();
  }

  broadcast() {
    const players = this.seats.map((p, i) => ({
      name: this.name(i),
      bot: !p,
      away: Boolean(p && !p.ws),
      host: Boolean(p && p.token === this.host),
    }));
    this.seats.forEach((p, seat) => {
      if (!p?.ws) return;
      send(p.ws, {
        t: 'state', code: this.code, seat, players, target: this.target,
        targets: RULES.targets, pfeffer: this.pfeffer, pfefferOptions: RULES.pfefferOptions,
        game: this.game?.view(seat) ?? null,
      });
    });
  }

  /** Queue whatever should happen without a human: bot turns and clearing tricks. */
  schedule() {
    clearTimeout(this.timer);
    const g = this.game;
    if (!g || this.empty) return; // paused until somebody comes back
    let delay, action;
    if (g.phase === 'trickDone') {
      delay = TRICK_PAUSE;
      action = () => g.finishTrick();
    } else if (['bidding', 'trump', 'playing'].includes(g.phase)) {
      const p = this.seats[g.turn];
      if (p?.ws) return;
      delay = p ? Math.max(BOT_DELAY, AWAY_GRACE - (Date.now() - p.awaySince)) : BOT_DELAY;
      action = () => botAct(g, g.turn);
    } else return;
    this.timer = setTimeout(() => { action(); this.update(); }, delay);
  }

  destroy() { clearTimeout(this.timer); }
}

export function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}
