// Computer player. It works only from Game.view(seat), so it can't see other hands.
import {
  SUITS, RANKS, NO_TRUMP, PFEFFER, teamOf, partnerOf, suitOf, power, trickWinner,
} from './cards.js';

const TRUMP_VALUE = { 21: 1, 20: 0.95, 15: 0.85, 14: 0.7, 13: 0.6, 11: 0.5, 10: 0.45 };
const TOP_TRUMPS = [21, 20, 15, 14, 13, 11, 10];
const LONG_TRUMPS = 0.15; // each, with four or more: the others run out first
const NO_TRUMP_RISK = 0.8; // an opponent leads, and there are no trumps to stop a long suit
const PARTNER_HELP = 1.2; // tricks we expect partner to add

/** Roughly how many tricks this hand takes by itself with the given trump. */
function estimate(hand, trump) {
  let total = 0;
  for (const suit of SUITS) {
    const cards = hand.filter((c) => suitOf(c, trump) === suit);
    if (suit === trump) {
      // Trumps with nothing above them left to lose to are sure tricks.
      const held = cards.map((c) => power(c, suit, trump)).sort((x, y) => y - x);
      const sure = held.findIndex((v, i) => v !== TOP_TRUMPS[i]);
      const count = sure < 0 ? held.length : sure;
      held.forEach((v, i) => { total += i < count ? 1 : TRUMP_VALUE[v] + (held.length > 3 ? LONG_TRUMPS : 0); });
      if (cards.length < 2) total -= 0.4;
      continue;
    }
    const has = (r) => cards.some((c) => c[0] === r);
    if (trump === NO_TRUMP) {
      if (has('A')) total += 1 + (has('K') ? 0.9 + Math.max(0, cards.length - 2) * 0.7 : 0);
      else if (has('K') && cards.length > 1) total += 0.4;
    } else if (has('A')) total += 0.7 + (has('K') ? 0.3 : 0);
    else if (has('K') && cards.length > 1) total += 0.2;
  }
  return trump === NO_TRUMP ? total - NO_TRUMP_RISK : total;
}

function bestTrump(hand) {
  return [...SUITS, NO_TRUMP]
    .map((trump) => ({ trump, value: estimate(hand, trump) }))
    .reduce((a, b) => (b.value > a.value ? b : a));
}

function chooseBid(v) {
  const { value } = bestTrump(v.hand);
  if (value >= 4.9) return PFEFFER;
  let want = Math.min(6, Math.floor(value + PARTNER_HELP));
  // Partner already has the bid: only take it away with a clearly better hand.
  if (v.contract && v.contract.seat === partnerOf(v.seat) && want < v.contract.bid + 2) want = 0;
  if (want >= v.minBid) return v.seat === v.dealer ? v.minBid : want;
  return v.mayPass ? 0 : v.minBid;
}

function choosePlay(v) {
  const { legal, trump, trick, hand, seat } = v;
  if (legal.length === 1) return legal[0];
  const unseen = SUITS.flatMap((s) => RANKS.map((r) => r + s))
    .filter((c) => !hand.includes(c) && !v.played.includes(c));
  const strength = (c) => power(c, suitOf(c, trump), trump);
  const lowest = (cs) => cs.reduce((a, b) => (strength(b) < strength(a) ? b : a));
  const isTrump = (c) => suitOf(c, trump) === trump;
  const isBoss = (c) => !unseen.some((u) =>
    suitOf(u, trump) === suitOf(c, trump) && strength(u) > strength(c));

  if (!trick.length) {
    const attacking = teamOf(v.contract.seat) === teamOf(seat);
    const trumpsOut = unseen.some(isTrump);
    const trumps = legal.filter(isTrump);
    const bossTrump = trumps.find(isBoss);
    if (attacking && bossTrump && trumpsOut) return bossTrump;
    const bossSide = legal.find((c) => !isTrump(c) && isBoss(c));
    if (bossSide) return bossSide;
    if (v.contract.seat === seat && trumps.length >= 3 && trumpsOut) return lowest(trumps);
    if (bossTrump && !trumpsOut) return bossTrump;
    return lowest(legal);
  }

  const led = suitOf(trick[0].card, trump);
  const winning = trickWinner(trick, trump);
  const last = trick.length === (v.sittingOut === null ? 3 : 2);
  const partnerWinning = winning.seat === partnerOf(seat);
  if (partnerWinning && (last || isBoss(winning.card))) return lowest(legal);
  const winners = legal.filter((c) => power(c, led, trump) > power(winning.card, led, trump));
  if (!winners.length || (partnerWinning && !winners.some(isBoss))) return lowest(legal);
  if (last) return lowest(winners);
  // Ruffing, or can't be sure: win cheaply. Otherwise use a card that will hold.
  return winners.find((c) => isBoss(c) && !isTrump(c)) ?? lowest(winners);
}

/** Take the current turn in `game` for `seat`. */
export function botAct(game, seat) {
  const v = game.view(seat);
  if (v.phase === 'bidding') game.bid(seat, chooseBid(v));
  else if (v.phase === 'trump') game.chooseTrump(seat, bestTrump(v.hand).trump);
  else if (v.phase === 'playing') game.play(seat, choosePlay(v));
}
