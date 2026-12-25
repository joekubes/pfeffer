import test from 'node:test';
import assert from 'node:assert/strict';
import { newRoom, loadRoom, join, connect, disconnect, act, step, nextStep, view, views } from '../public/room.js';

function table(...names) {
  const room = newRoom('BCDF');
  const tokens = names.map((n) => { const t = join(room, n, 0); connect(room, t); return t; });
  return { room, tokens };
}

test('away players: a bot plays, the host stands in, and they get their seat back', () => {
  const { room, tokens } = table('Ann', 'Bo');
  act(room, tokens[0], { type: 'start' }, 0);
  room.game.deal(3); // Ann bids first
  assert.equal(nextStep(room), null, 'waiting for Ann');
  disconnect(room, tokens[0], 1000);
  assert.equal(nextStep(room), 21_000);
  assert.equal(step(room, 20_999), false);
  step(room, 21_000);
  assert.deepEqual(view(room, 1).players.slice(0, 2).map((p) => [p.away, p.host]), [[true, false], [false, true]]);
  step(room, 22_000);
  assert.notEqual(room.game.bids[0], null, 'a bot bid for Ann');
  connect(room, tokens[0]);
  assert.deepEqual([view(room, 0).players[0].away, view(room, 0).players[0].host], [false, true]);
});

test('the game waits when everyone is gone', () => {
  const { room, tokens } = table('Ann');
  act(room, tokens[0], { type: 'start' }, 0);
  disconnect(room, tokens[0], 1000);
  assert.equal(nextStep(room), null);
  assert.equal(step(room, 1e9), false);
});

test('a full table refuses newcomers until someone has been gone a while', () => {
  const { room, tokens } = table('A', 'B', 'C', 'D');
  assert.throws(() => join(room, 'E', 1e9), /full/);
  disconnect(room, tokens[2], 1000);
  assert.throws(() => join(room, 'E', 30_000), /full/);
  join(room, 'E', 62_000);
  assert.equal(room.seats[2].name, 'E');
});

test('saving as JSON loses nothing, and views hide tokens and hands', () => {
  const { room, tokens } = table('Ann', 'Bo');
  act(room, tokens[0], { type: 'start' }, 0);
  const copy = loadRoom(JSON.parse(JSON.stringify(room)));
  assert.deepEqual(view(copy, 1), view(room, 1));
  const seen = JSON.stringify(view(copy, 1));
  for (const secret of [...tokens, ...room.game.hands[0]]) assert.ok(!seen.includes(secret));
});

test('people sharing a device: seats, turns, and leaving together', () => {
  const { room, tokens: [phone, other] } = table('Ann', 'Bo');
  act(room, phone, { type: 'person', value: 2, name: 'Cy' }, 0);
  assert.deepEqual(views(room, phone).map((v) => v.seat), [0, 2]);
  assert.throws(() => act(room, other, { type: 'person', value: 2, name: 'Mine' }, 0), /taken/);
  assert.throws(() => act(room, other, { type: 'remove', value: 2 }, 0), /can't remove/);
  act(room, phone, { type: 'sit', value: 3, from: 2 }, 0);
  act(room, phone, { type: 'sit', value: 2, from: 3 }, 0);
  act(room, phone, { type: 'start' }, 0);
  room.game.deal(3);
  assert.throws(() => act(room, other, { type: 'bid', value: 4 }, 0), /turn/);
  act(room, phone, { type: 'bid', value: 4 }, 0); // Ann
  act(room, other, { type: 'bid', value: 0 }, 0);
  act(room, phone, { type: 'bid', value: 5 }, 0); // Cy, same device
  assert.deepEqual(room.game.bids, [4, 0, 5, null]);
  const seen = JSON.stringify(views(room, other));
  for (const c of [...room.game.hands[0], ...room.game.hands[2]]) assert.ok(!seen.includes(c));
  disconnect(room, phone, 1000);
  assert.deepEqual(room.seats.map((p) => p?.left ?? null), [1000, null, 1000, null]);
  act(room, phone, { type: 'leave' }, 2000);
  assert.deepEqual(room.seats.map((p) => p?.name), [undefined, 'Bo', undefined, undefined]);
});
