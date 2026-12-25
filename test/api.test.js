import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newRoom, loadRoom, join, act, tick, view, AWAY_AFTER } from '../public/room.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('away players: host stands in, a bot plays, and they get their seat back', () => {
  const room = newRoom('BCDF');
  join(room, 'Ann', 0);
  join(room, 'Bo', 0);
  let now = AWAY_AFTER + 1;
  assert.ok(tick(room, 1, now));
  let v = view(room, 1, now);
  assert.deepEqual([v.players[0].away, v.players[0].host, v.players[1].host], [true, false, true]);
  act(room, 1, { type: 'start' }, now);
  room.game.deal(3); // Ann bids first
  now += 5000;
  tick(room, 1, now);
  assert.notEqual(room.game.bids[0], null, 'a bot bid for Ann');
  tick(room, 0, now + 1);
  v = view(room, 0, now + 1);
  assert.deepEqual([v.players[0].away, v.players[0].host], [false, true]);
});

test('a full table refuses newcomers until someone has been away a while', () => {
  const room = newRoom('BCDF');
  for (const n of ['A', 'B', 'C', 'D']) join(room, n, 0);
  assert.throws(() => join(room, 'E', 1000), /full/);
  join(room, 'E', 100_000);
  assert.equal(room.seats[0].name, 'E');
});

test('saving as JSON loses nothing, and views hide tokens and hands', () => {
  const room = newRoom('BCDF');
  const token = join(room, 'Ann', 0);
  join(room, 'Bo', 0);
  act(room, 0, { type: 'start' }, 0);
  const copy = loadRoom(JSON.parse(JSON.stringify(room)));
  assert.deepEqual(view(copy, 1, 0), view(room, 1, 0));
  const seen = JSON.stringify(view(copy, 1, 0));
  assert.ok(!seen.includes(token));
  for (const c of room.game.hands[0]) assert.ok(!seen.includes(c));
});

test('a full game over HTTP, with polling, clashes and a player leaving', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pfeffer-'));
  const proc = spawn(process.execPath, ['test/dev-server.js'], {
    env: { ...process.env, PORT: '8907', PACE: '0', BLOBS_DIR: dir },
  });
  t.after(() => { proc.kill(); rmSync(dir, { recursive: true, force: true }); });
  let out = '';
  proc.stderr.on('data', (d) => { out += d; });
  await new Promise((r, no) => { proc.stdout.once('data', r); proc.once('exit', () => no(new Error(out))); });

  const url = 'http://localhost:8907/api/game';
  const post = async (body) => (await fetch(url, { method: 'POST', body: JSON.stringify(body) })).json();
  const poll = async (p, rev = '') =>
    (await fetch(`${url}?code=${p.code}&rev=${rev}`, { headers: { 'x-token': p.token } })).json();

  const made = await post({ type: 'create', name: 'Ann' });
  const a = { code: made.state.code, token: made.token };
  const b = { code: a.code, token: (await post({ type: 'join', code: a.code.toLowerCase(), name: 'Bo' })).token };

  assert.ok((await post({ type: 'join', code: 'AAAA', name: 'X' })).gone);
  assert.ok((await poll({ code: a.code, token: 'wrong' })).gone);
  assert.match((await post({ type: 'start', ...b })).error, /Only the host/);
  assert.match((await post({ type: 'pfeffer', value: 11, ...a })).error, /valid/);
  assert.ok((await post({ type: 'sit', value: '__proto__', ...b })).error);

  // Two changes at once: neither may be lost.
  await Promise.all([post({ type: 'pfeffer', value: 10, ...a }), post({ type: 'sit', value: 2, ...b })]);
  let { state } = await poll(b);
  assert.deepEqual([state.pfeffer, state.seat], [10, 2]);
  assert.equal((await poll(b, state.rev)).state, undefined, 'nothing new, so no state is sent');

  await post({ type: 'start', ...a });
  let left = false;
  for (let i = 0; ; i++) {
    assert.ok(i < 5000, 'the game stalled');
    const views = await Promise.all([a, ...(left ? [] : [b])].map(async (p) => [p, (await poll(p)).state]));
    state = views[0][1];
    if (state.game.phase === 'gameOver') break;
    const [p, s] = views.find(([, v]) => v.game.phase === 'handOver'
      || (v.game.turn === v.seat && ['bidding', 'trump', 'playing'].includes(v.game.phase))) ?? [];
    if (!p) { await sleep(1); continue; }
    const g = s.game;
    if (!left && g.handNo === 2) { await post({ type: 'leave', ...b }); left = true; continue; }
    if (g.phase === 'handOver') await post({ type: 'next', value: g.handNo, ...p });
    else if (g.phase === 'bidding') await post({ type: 'bid', value: g.mayPass ? 0 : g.minBid, ...p });
    else if (g.phase === 'trump') await post({ type: 'trump', value: 'NT', ...p });
    else await post({ type: 'play', value: g.legal[0], ...p });
  }
  assert.ok(left);
  assert.ok([0, 1].includes(state.game.winner));
  assert.equal((await post({ type: 'lobby', ...a })).state.game, null);
  assert.equal(out, '');
});
