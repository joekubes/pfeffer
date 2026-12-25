import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const waitFor = async (fn, what) => {
  for (let i = 0; i < 400; i++) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`Timed out waiting for ${what}`);
};

async function client(port, hello) {
  const ws = new WebSocket(`ws://localhost:${port}/ws`);
  const c = { ws, errors: [], send: (m) => ws.send(JSON.stringify(m)) };
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.t === 'state') c.state = m;
    else if (m.t === 'joined') Object.assign(c, { code: m.code, token: m.token });
    else c.errors.push(m);
  });
  await new Promise((r) => ws.once('open', r));
  c.send(hello);
  await waitFor(() => c.state || c.errors.length, 'reply');
  return c;
}

test('rooms, permissions, reconnecting and a full game with bots', async (t) => {
  const proc = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: '0', PACE: '0.002' } });
  t.after(() => proc.kill());
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  const port = (await waitFor(() => out.match(/localhost:(\d+)/), 'server start'))[1];

  let a = await client(port, { t: 'create', name: 'Ann' });
  let b = await client(port, { t: 'join', code: a.code.toLowerCase(), name: 'Bo' });
  assert.equal(b.state.seat, 1);
  assert.ok(!JSON.stringify(b.state).includes(a.token), 'tokens stay private');

  const lost = await client(port, { t: 'join', code: 'AAAA', name: 'X' });
  assert.equal(lost.errors[0].t, 'closed');

  b.send({ t: 'start' });
  await waitFor(() => b.errors.length, 'host-only error');
  b.ws.send('not json'); b.ws.send('null'); b.send({ t: 'sit', seat: '__proto__' });
  b.send({ t: 'sit', seat: 2 });
  await waitFor(() => b.state.seat === 2, 'seat change');

  // Bo drops and returns to the same seat.
  b.ws.terminate();
  await waitFor(() => a.state.players[2].away, 'away');
  b = await client(port, { t: 'join', code: a.code, token: b.token });
  assert.equal(b.state.seat, 2);
  assert.equal(b.state.players[2].name, 'Bo');

  // The owner gets hosting back after a refresh.
  a.ws.terminate();
  await waitFor(() => b.state.players[2].host, 'stand-in host');
  a = await client(port, { t: 'join', code: a.code, token: a.token });
  await waitFor(() => b.state.players[0].host, 'owner hosting again');

  b.send({ t: 'pfeffer', value: 10 }); // ignored: not the host
  a.send({ t: 'pfeffer', value: 11 }); // ignored: not an option
  await waitFor(() => a.errors.length, 'invalid option error');
  assert.equal(a.state.pfeffer, 12);
  a.send({ t: 'pfeffer', value: 10 });
  await waitFor(() => b.state.pfeffer === 10, 'Pfeffer option');

  a.send({ t: 'start' });
  await waitFor(() => a.state.game && b.state.game, 'game start');

  assert.equal(a.state.game.pfeffer, 10);

  // Bo leaves partway, so a bot must finish the game for that seat.
  const acted = new Set();
  let left = false;
  for (;;) {
    const s = await waitFor(() => {
      const g = a.state.game;
      if (g.phase === 'gameOver') return a.state;
      const c = [a, ...(left ? [] : [b])].find(({ state: { game: x } }) =>
        x.phase === 'handOver' || (x.turn === x.seat && ['bidding', 'trump', 'playing'].includes(x.phase)));
      if (!c) return null;
      const x = c.state.game;
      const key = [x.handNo, x.phase, x.seat, x.played.length].join();
      if (acted.has(key)) return null;
      acted.add(key);
      return { c, x };
    }, 'next move');
    if (s.game) break;
    const { c, x } = s;
    if (x.phase === 'handOver') c.send({ t: 'next', handNo: x.handNo });
    else if (x.phase === 'bidding') c.send({ t: 'bid', value: x.mayPass ? 0 : x.minBid });
    else if (x.phase === 'trump') c.send({ t: 'trump', value: 'NT' });
    else c.send({ t: 'play', card: x.legal[0] });
    if (!left && x.handNo === 2) { b.send({ t: 'leave' }); left = true; }
  }
  assert.ok(left);
  assert.ok([0, 1].includes(a.state.game.winner));
  a.send({ t: 'lobby' });
  await waitFor(() => !a.state.game, 'back to lobby');
  assert.ok(!/Error/.test(out), out);
});
