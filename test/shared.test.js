import test from 'node:test';
import assert from 'node:assert/strict';
import { setPace } from '../public/room.js';
import { present } from '../public/sharing.js';
import { create, open, CODE } from '../public/solo.js';

test('people sharing a device never see each other\'s cards, and can finish a game', async () => {
  setPace(0);
  const token = create('');
  let s;
  let wake = () => {};
  let latest;
  let holder = null;
  const hold = (seat) => { holder = seat; s = present(latest, holder); };
  const link = open(CODE, token, { views: (v) => {
    if (v[0].game?.handNo !== latest?.[0].game?.handNo) holder = null;
    latest = v; s = present(v, holder); wake();
  }, error: assert.fail, gone: assert.fail });
  link.start();
  assert.equal(s.shared, false);
  link.send({ type: 'person', value: 1, name: 'Bo' });
  link.send({ type: 'person', value: 2, name: 'Cy' });
  assert.deepEqual(s.players.map((p) => p.name), ['Player 1', 'Bo', 'Cy', 'Clove']);
  link.send({ type: 'start' });

  let passes = 0;
  let lastShown = null;
  while (s.game.phase !== 'gameOver') {
    const g = s.game;
    const active = ['bidding', 'trump', 'playing'].includes(g.phase);
    if (s.pass) {
      assert.deepEqual([g.hand, g.legal], [[], []]);
      assert.equal(g.seat, g.turn);
      hold(g.turn);
      passes++;
      lastShown = s.game.seat;
      assert.equal(s.pass, false);
      assert.ok(s.game.hand.length);
    } else if (g.phase === 'handOver') {
      link.send({ type: 'next', value: g.handNo });
      assert.deepEqual(s.game.hand, [], 'a new hand starts hidden');
    } else if (active && g.turn === g.seat && !s.players[g.turn].bot) {
      assert.equal(g.seat, lastShown);
      if (g.phase === 'bidding') link.send({ type: 'bid', value: g.mayPass ? 0 : g.minBid });
      else if (g.phase === 'trump') link.send({ type: 'trump', value: 'H' });
      else link.send({ type: 'play', value: g.legal[0] });
    } else await new Promise((r) => { wake = r; });
  }
  assert.ok(passes > 20);
  link.send({ type: 'lobby' });
  link.send({ type: 'remove', value: 0 });
  assert.deepEqual(s.players.map((p) => p.bot), [true, false, false, true]);
  link.send({ type: 'start' }); // still works without the first person
  assert.ok(s.game);
  link.close();
});
