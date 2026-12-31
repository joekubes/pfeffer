// Pure Pfeffer rules: no networking and no timers.
// Runs on the server for online tables and in the browser for solo ones.
import {
  SUITS, RANKS, NO_TRUMP, PFEFFER, teamOf, partnerOf, trickWinner, legalCards,
} from './cards.js';

export const RULES = {
  targets: [21, 32, 42],
  defaultTarget: 32,
  pfefferOptions: [10, 12], // points for making Pfeffer
  defaultPfeffer: 12,
  openingBid: 4, // lowest bid allowed, even for a stuck dealer
  missPenalty: 5, // lost for missing a bid; a missed Pfeffer loses what it would have scored
  sweptPenalty: 5, // lost by the other team for taking no tricks
};

export class RuleError extends Error {}
const must = (ok, msg) => { if (!ok) throw new RuleError(msg); };

/** Fair whole number from 0 up to (not including) n. */
function randomInt(n) {
  const limit = Math.floor(2 ** 32 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}

function shuffledDeck() {
  const deck = SUITS.flatMap((s) => RANKS.map((r) => r + s));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

export class Game {
  constructor({ target = RULES.defaultTarget, pfeffer = RULES.defaultPfeffer, dealer = randomInt(4) } = {}) {
    this.target = target;
    this.pfeffer = pfeffer;
    this.scores = [0, 0];
    this.handNo = 0;
    this.winner = null;
    this.history = []; // one entry per finished hand, for the score sheet
    this.deal(dealer);
  }

  /** Rebuild a game that was saved as JSON. */
  static from(data) { return Object.assign(Object.create(Game.prototype), { history: [] }, data); }

  deal(dealer, deck = shuffledDeck()) {
    this.handNo++;
    this.dealer = dealer;
    this.hands = [0, 1, 2, 3].map((i) => deck.slice(i * 6, i * 6 + 6));
    this.phase = 'bidding'; // bidding > trump > playing <> trickDone > handOver | gameOver
    this.turn = (dealer + 1) % 4;
    this.bids = [null, null, null, null]; // null = not yet, 0 = pass
    this.contract = null; // { seat, bid }
    this.trump = null;
    this.sittingOut = null;
    this.trick = [];
    this.played = [];
    this.tricks = [0, 0];
    this.result = null;
  }

  minBid() { return this.contract ? this.contract.bid + 1 : RULES.openingBid; }
  mayPass(seat) { return !(seat === this.dealer && !this.contract); }

  bid(seat, value) {
    must(this.phase === 'bidding' && this.turn === seat, "It isn't your turn to bid.");
    if (value === 0) {
      must(this.mayPass(seat), 'Everyone passed, so the dealer must bid.');
    } else {
      must(Number.isInteger(value) && value >= this.minBid() && value <= PFEFFER,
        this.contract ? 'You must bid higher than the current bid.' : `The bidding starts at ${RULES.openingBid}.`);
      this.contract = { seat, bid: value };
    }
    this.bids[seat] = value;
    if (seat === this.dealer || value === PFEFFER) {
      this.phase = 'trump';
      this.turn = this.contract.seat;
    } else {
      this.turn = (seat + 1) % 4;
    }
  }

  chooseTrump(seat, trump) {
    must(this.phase === 'trump' && this.turn === seat, "It isn't your turn to name trump.");
    must(SUITS.includes(trump) || trump === NO_TRUMP, "That isn't a valid trump.");
    this.trump = trump;
    if (this.contract.bid === PFEFFER) this.sittingOut = partnerOf(seat);
    this.phase = 'playing';
    // Left of the dealer leads, whoever won the bid. With no trump, it's right of the
    // bidder, so the bidder plays second.
    this.turn = trump === NO_TRUMP ? (seat + 3) % 4 : this.next(this.dealer);
  }

  play(seat, card) {
    must(this.phase === 'playing' && this.turn === seat, "It isn't your turn to play.");
    const hand = this.hands[seat];
    must(hand.includes(card), "You don't have that card.");
    must(legalCards(hand, this.trick, this.trump).includes(card), 'You must follow suit.');
    hand.splice(hand.indexOf(card), 1);
    this.trick.push({ seat, card });
    this.played.push(card);
    if (this.trick.length === (this.sittingOut === null ? 4 : 3)) {
      const { seat: won } = trickWinner(this.trick, this.trump);
      this.tricks[teamOf(won)]++;
      this.turn = won;
      this.phase = 'trickDone';
    } else {
      this.turn = this.next(seat);
    }
  }

  next(seat) {
    const n = (seat + 1) % 4;
    return n === this.sittingOut ? (n + 1) % 4 : n;
  }

  /** Clear a completed trick, and score the hand if it was the last one. */
  finishTrick() {
    must(this.phase === 'trickDone', 'The trick is still being played.');
    this.trick = [];
    if (this.tricks[0] + this.tricks[1] < 6) this.phase = 'playing';
    else this.score();
  }

  score() {
    const { seat, bid } = this.contract;
    const team = teamOf(seat);
    const made = this.tricks[team] >= Math.min(bid, 6);
    // The other team scores its tricks, or goes back if it took none.
    const points = this.tricks.map((n) => n || -RULES.sweptPenalty);
    if (bid === PFEFFER) points[team] = made ? this.pfeffer : -this.pfeffer;
    else if (!made) points[team] = -RULES.missPenalty;
    this.scores = this.scores.map((s, i) => s + points[i]);
    this.result = { team, made, points };
    this.history.push({ seat, bid, trump: this.trump, made, points, scores: this.scores });
    // If both teams get there on the same hand, the bidding team wins.
    if (this.scores[team] >= this.target) this.winner = team;
    else if (this.scores[1 - team] >= this.target) this.winner = 1 - team;
    this.phase = this.winner === null ? 'handOver' : 'gameOver';
  }

  nextHand() {
    must(this.phase === 'handOver', "The hand isn't over yet.");
    this.deal((this.dealer + 1) % 4);
  }

  /** Everything one seat is allowed to know. Other hands are never included. */
  view(seat) {
    const myTurn = this.turn === seat;
    return {
      seat,
      phase: this.phase,
      turn: this.turn,
      target: this.target,
      pfeffer: this.pfeffer,
      scores: this.scores,
      handNo: this.handNo,
      dealer: this.dealer,
      bids: this.bids,
      contract: this.contract,
      trump: this.trump,
      sittingOut: this.sittingOut,
      trick: this.trick,
      played: this.played,
      tricks: this.tricks,
      result: this.result,
      winner: this.winner,
      history: this.history,
      counts: this.hands.map((h) => h.length),
      hand: this.hands[seat],
      minBid: this.minBid(),
      mayPass: this.mayPass(seat),
      legal: this.phase === 'playing' && myTurn
        ? legalCards(this.hands[seat], this.trick, this.trump) : [],
    };
  }
}
