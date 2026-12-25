// Runs the real server in Cloudflare's local runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = 8907;
const base = `http://localhost:${PORT}`;
const waitFor = async (fn, what) => {
  for (let i = 0; i < 2000; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 5));
  }
  return assert.fail(`Timed out waiting for ${what}`);
};
const post = async (p, body) => (await fetch(base + p, { method: 'POST', body: JSON.stringify(body) })).json();

async function sit({ code, token }) {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws?code=${code}`);
  const c = { ws, code, token, errors: [], pongs: 0, send: (type, value) => ws.send(JSON.stringify({ type, value })) };
  ws.onmessage = (e) => {
    if (e.data === 'pong') { c.pongs++; return; }
    const m = JSON.parse(e.data);
    if (m.state) c.state = m.state;
    if (m.error) c.errors.push(m.error);
    if (m.gone) c.gone = m.gone;
  };
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.send(JSON.stringify({ token }));
  await waitFor(() => c.state || c.gone, 'first answer');
  return c;
}

test('a full online game on the Cloudflare runtime', { timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'pfeffer-'));
  const proc = spawn('node_modules/.bin/wrangler',
    ['dev', '--port', String(PORT), '--var', 'PACE:0', '--persist-to', dir, '--show-interactive-dev-session=false'],
    { detached: true, stdio: 'ignore', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  t.after(() => { process.kill(-proc.pid); rmSync(dir, { recursive: true, force: true }); });
  await waitFor(() => fetch(`${base}/cards.js`).then((r) => r.ok, () => new Promise((r) => setTimeout(r, 200, false))), 'the server');

  const a = await sit(await post('/api/create', { name: 'Ann' }));
  let b = await sit(await post('/api/join', { code: a.code.toLowerCase(), name: 'Bo' }));
  await waitFor(() => a.state.players[1].name === 'Bo', 'Ann to see Bo');

  assert.match((await post('/api/join', { code: 'AAAA', name: 'X' })).error, /No table/);
  assert.match((await sit({ code: a.code, token: 'wrong' })).gone, /no longer have a seat/);
  assert.match((await sit({ code: 'AAAA', token: a.token })).gone, /No table/);

  a.ws.send('ping');
  await waitFor(() => a.pongs, 'pong');
  b.send('start');
  await waitFor(() => b.errors.length, 'host-only error');
  assert.match(b.errors[0], /Only the host/);
  b.ws.send('not json'); b.ws.send('null'); b.send('sit', '__proto__');
  a.send('pfeffer', 10); b.send('sit', 2); // at the same moment
  await waitFor(() => a.state.pfeffer === 10 && a.state.players[2].name === 'Bo', 'both changes');

  // Bo drops and comes straight back to the same seat.
  b.ws.close();
  b = await sit(b);
  assert.equal(b.state.seat, 2);

  a.send('start');
  await waitFor(() => a.state.game && b.state.game, 'start');
  let left = false;
  const done = new Set();
  for (;;) {
    const next = await waitFor(() => {
      if (a.state.game.phase === 'gameOver') return 'over';
      return (left ? [a] : [a, b]).find((c) => {
        const g = c.state.game;
        const mine = g.turn === g.seat && ['bidding', 'trump', 'playing'].includes(g.phase);
        const key = [g.handNo, g.phase, g.seat, g.played.length].join();
        if (!(mine || (c === a && g.phase === 'handOver')) || done.has(key)) return false;
        done.add(key);
        return true;
      });
    }, 'the next move');
    if (next === 'over') break;
    const g = next.state.game;
    if (next === b && g.handNo === 2) { b.send('leave'); left = true; }
    else if (g.phase === 'handOver') next.send('next', g.handNo);
    else if (g.phase === 'bidding') next.send('bid', g.mayPass ? 0 : g.minBid);
    else if (g.phase === 'trump') next.send('trump', 'NT');
    else next.send('play', g.legal[0]);
  }
  assert.ok(left);
  assert.deepEqual(a.errors, []);
  assert.ok([0, 1].includes(a.state.game.winner));
  a.send('lobby');
  await waitFor(() => !a.state.game, 'back to the lobby');
});
