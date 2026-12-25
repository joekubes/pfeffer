// Card helpers shared by the server and the browser.
// A card is a two-character string: rank then suit, e.g. "JS", "TH".
export const SUITS = ['S', 'H', 'C', 'D'];
export const RANKS = ['9', 'T', 'J', 'Q', 'K', 'A'];
export const NO_TRUMP = 'NT';
export const PFEFFER = 7; // bid value: all six tricks, alone. Ranks above a plain 6.

const SISTER = { S: 'C', C: 'S', H: 'D', D: 'H' };

export const teamOf = (seat) => seat % 2;
export const partnerOf = (seat) => (seat + 2) % 4;

export const isRight = (card, trump) => card === 'J' + trump;
export const isLeft = (card, trump) => trump in SISTER && card === 'J' + SISTER[trump];

/** The suit a card counts as; the left bower belongs to trump. */
export const suitOf = (card, trump) => (isLeft(card, trump) ? trump : card[1]);

/** Strength within a trick. Cards that can't win (off suit, not trump) are -1. */
export function power(card, led, trump) {
  if (isRight(card, trump)) return 21;
  if (isLeft(card, trump)) return 20;
  const suit = suitOf(card, trump);
  const rank = RANKS.indexOf(card[0]);
  if (suit === trump) return 10 + rank;
  return suit === led ? rank : -1;
}

/** Winning entry of a trick: [{ seat, card }, ...] with the leader first. */
export function trickWinner(trick, trump) {
  const led = suitOf(trick[0].card, trump);
  return trick.reduce((best, p) =>
    power(p.card, led, trump) > power(best.card, led, trump) ? p : best);
}

/** Cards that may be played: follow the led suit if you can. */
export function legalCards(hand, trick, trump) {
  if (!trick.length) return [...hand];
  const led = suitOf(trick[0].card, trump);
  const follow = hand.filter((c) => suitOf(c, trump) === led);
  return follow.length ? follow : [...hand];
}

/** Sort a hand for display: trump first, then by suit, high to low. */
export function sortHand(hand, trump) {
  const key = (c) => {
    const s = suitOf(c, trump);
    return (s === trump ? 1000 : 100 * (4 - SUITS.indexOf(s))) + power(c, s, trump);
  };
  return [...hand].sort((a, b) => key(b) - key(a));
}
