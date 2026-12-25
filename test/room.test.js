import test from 'node:test';
import assert from 'node:assert/strict';
import { newRoom, loadRoom, join, connect, disconnect, act, step, nextStep, view } from '../public/room.js';

function table(...names) {
  const room = newRoom('BCDF');
  const tokens = names.map((n, i) => { const t = join(room, n, 0); connect(room, i); return t; });
  return { room, tokens };
}

test('away players: a bot plays, the host stands in, and they get their seat back', () => {
  const { room } = table('Ann', 'Bo');
  act(room, 0, { type: 'start' }, 0);
  room.game.deal(3); // Ann bids first
  assert.equal(nextStep(room), null, 'waiting for Ann');
  disconnect(room, 0, 1000);
  assert.equal(nextStep(room), 21_000);
  assert.equal(step(room, 20_999), false);
  step(room, 21_000);
  assert.deepEqual(view(room, 1).players.slice(0, 2).map((p) => [p.away, p.host]), [[true, false], [false, true]]);
  step(room, 22_000);
  assert.notEqual(room.game.bids[0], null, 'a bot bid for Ann');
  connect(room, 0);
  assert.deepEqual([view(room, 0).players[0].away, view(room, 0).players[0].host], [false, true]);
});

test('the game waits when everyone is gone', () => {
  const { room } = table('Ann');
  act(room, 0, { type: 'start' }, 0);
  disconnect(room, 0, 1000);
  assert.equal(nextStep(room), null);
  assert.equal(step(room, 1e9), false);
});

test('a full table refuses newcomers until someone has been gone a while', () => {
  const { room } = table('A', 'B', 'C', 'D');
  assert.throws(() => join(room, 'E', 1e9), /full/);
  disconnect(room, 2, 1000);
  assert.throws(() => join(room, 'E', 30_000), /full/);
  join(room, 'E', 62_000);
  assert.equal(room.seats[2].name, 'E');
});

test('saving as JSON loses nothing, and views hide tokens and hands', () => {
  const { room, tokens } = table('Ann', 'Bo');
  act(room, 0, { type: 'start' }, 0);
  const copy = loadRoom(JSON.parse(JSON.stringify(room)));
  assert.deepEqual(view(copy, 1), view(room, 1));
  const seen = JSON.stringify(view(copy, 1));
  for (const secret of [...tokens, ...room.game.hands[0]]) assert.ok(!seen.includes(secret));
});
