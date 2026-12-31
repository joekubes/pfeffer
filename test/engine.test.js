import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, RuleError } from '../public/engine.js';
import { botAct } from '../public/bot.js';
import { PFEFFER, legalCards, trickWinner, suitOf } from '../public/cards.js';

const DECK = [
  'JS', 'JC', 'AS', 'KS', 'QS', 'TS', // seat 0: unbeatable in spades
  '9S', '9H', 'TH', '9D', 'TD', '9C',
  'JH', 'QH', 'KH', 'AH', 'JD', 'QD',
  'KD', 'AD', 'TC', 'QC', 'KC', 'AC',
];
function fixed(dealer = 3) {
  const g = new Game({ dealer });
  g.deal(dealer, DECK);
  return g;
}
const trick = (...cards) => cards.map((card, seat) => ({ seat, card }));

test('bowers rank above the ace, and the left bower is trump', () => {
  assert.equal(suitOf('JC', 'S'), 'S');
  assert.equal(trickWinner(trick('AS', 'JC', 'JS', 'KS'), 'S').seat, 2);
  assert.equal(trickWinner(trick('AS', 'JC', 'QS', 'KS'), 'S').seat, 1);
  assert.deepEqual(legalCards(['JC', '9H'], trick('9S'), 'S'), ['JC']);
  assert.deepEqual(legalCards(['JC', '9H'], trick('9C'), 'S'), ['JC', '9H']);
});

test('no trump: jacks are ordinary and off-suit cards cannot win', () => {
  assert.equal(suitOf('JC', 'NT'), 'C');
  assert.equal(trickWinner(trick('TS', 'JS', 'QS', 'AH'), 'NT').seat, 2);
});

test('bids must go up, and a stuck dealer cannot pass', () => {
  const g = fixed();
  assert.throws(() => g.bid(0, 3), /starts at 4/);
  g.bid(0, 4);
  assert.throws(() => g.bid(1, 4), /higher/);
  assert.throws(() => g.bid(2, 5), RuleError);
  assert.throws(() => g.bid(1, 4.5), RuleError);
  const h = fixed();
  h.bid(0, 0); h.bid(1, 0); h.bid(2, 0);
  assert.throws(() => h.bid(3, 0), /dealer must bid/);
  assert.throws(() => h.bid(3, 3), /starts at 4/);
  h.bid(3, 4);
  assert.equal(h.phase, 'trump');
  assert.equal(h.turn, 3);
});

test('Pfeffer ends the bidding, sits partner out and scores 12', () => {
  const g = fixed();
  g.bid(0, PFEFFER);
  assert.equal(g.phase, 'trump');
  g.chooseTrump(0, 'S');
  assert.equal(g.sittingOut, 2);
  while (g.phase !== 'handOver') g.phase === 'trickDone' ? g.finishTrick() : botAct(g, g.turn);
  assert.deepEqual(g.tricks, [6, 0]);
  assert.deepEqual(g.scores, [12, -5]);
});

test('left of the dealer leads, or the next player if they are sitting out', () => {
  const g = fixed(3); // seat 0 is left of the dealer
  g.bid(0, 0); g.bid(1, 4); g.bid(2, 5); g.bid(3, 0);
  g.chooseTrump(2, 'H');
  assert.equal(g.turn, 0);
  const h = fixed(3);
  h.bid(0, 0); h.bid(1, 0); h.bid(2, PFEFFER);
  h.chooseTrump(2, 'H');
  assert.equal(h.sittingOut, 0);
  assert.equal(h.turn, 1);
});

test('with no trump, right of the bidder leads and the bidder plays second', () => {
  for (const bid of [5, PFEFFER]) {
    const g = fixed(3);
    g.bid(0, 0); g.bid(1, 0); g.bid(2, bid);
    if (bid === 5) g.bid(3, 0);
    g.chooseTrump(2, 'NT');
    assert.equal(g.turn, 1);
    g.play(1, g.hands[1][0]);
    assert.equal(g.turn, 2);
  }
});

function scored(bid, tricks, scores = [0, 0], pfeffer = 12) {
  const g = fixed();
  g.pfeffer = pfeffer;
  g.contract = { seat: 0, bid };
  g.tricks = tricks;
  g.scores = scores;
  g.score();
  return g;
}
test('scoring: made, set, failed Pfeffer, and bidder wins a tie at the target', () => {
  assert.deepEqual(scored(3, [4, 2]).scores, [4, 2]);
  assert.deepEqual(scored(5, [4, 2]).scores, [-5, 2]);
  assert.deepEqual(scored(6, [6, 0]).scores, [6, -5]);
  assert.deepEqual(scored(PFEFFER, [5, 1]).scores, [-12, 1]);
  assert.deepEqual(scored(PFEFFER, [5, 1], [0, 0], 10).scores, [-10, 1]);
  assert.deepEqual(scored(PFEFFER, [0, 6]).scores, [-12, 6]);
  assert.deepEqual(scored(2, [1, 5]).scores, [-5, 5]);
  assert.deepEqual(scored(PFEFFER, [6, 0]).scores, [12, -5]);
  assert.deepEqual(scored(PFEFFER, [6, 0], [0, 0], 10).scores, [10, -5]);
  assert.deepEqual(scored(4, [6, 0]).scores, [6, -5]);
  assert.deepEqual(scored(4, [0, 6]).scores, [-5, 6], 'only 5 back, not 10');
  assert.equal(scored(3, [4, 2], [30, 31]).winner, 0);
  assert.equal(scored(5, [4, 2], [30, 31]).winner, 1);
});

test('views never leak another hand', () => {
  const g = fixed();
  const json = JSON.stringify(g.view(1));
  for (const c of [...DECK.slice(0, 6), ...DECK.slice(12)]) assert.ok(!json.includes(c), c);
});

test('300 bot games finish legally and bots bid sensibly', () => {
  let made = 0, hands = 0;
  for (let i = 0; i < 300; i++) {
    const g = new Game();
    while (g.phase !== 'gameOver') {
      if (g.phase === 'trickDone') g.finishTrick();
      else if (g.phase === 'handOver') g.nextHand();
      else botAct(g, g.turn);
      if (g.result && ['handOver', 'gameOver'].includes(g.phase)) { hands++; made += g.result.made; }
      assert.ok(g.handNo < 500);
    }
  }
  const rate = made / hands;
  assert.ok(rate > 0.55 && rate < 0.95, `make rate ${rate}`);
});

test('a bot calls Pfeffer on a hand that cannot lose', () => {
  const g = fixed(3);
  botAct(g, 0);
  assert.equal(g.bids[0], PFEFFER);
  botAct(g, 0);
  assert.equal(g.trump, 'S');
});

test('the score sheet records every finished hand', () => {
  const g = new Game();
  while (g.phase !== 'gameOver') {
    if (g.phase === 'trickDone') g.finishTrick();
    else if (g.phase === 'handOver') g.nextHand();
    else botAct(g, g.turn);
  }
  assert.equal(g.history.length, g.handNo);
  const sum = g.history.reduce((t, h) => t.map((n, i) => n + h.points[i]), [0, 0]);
  assert.deepEqual(sum, g.scores);
  assert.deepEqual(g.history.at(-1).scores, g.scores);
  const old = JSON.parse(JSON.stringify(g));
  delete old.history;
  assert.deepEqual(Game.from(old).history, []); // games saved before the sheet existed
});
