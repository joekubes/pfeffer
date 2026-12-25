// A table on the server: a live connection that reconnects by itself.
const PING_EVERY = 20_000;
const PONG_WITHIN = 8000;

async function post(path, body) {
  const r = await fetch(path, { method: 'POST', body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw Object.assign(new Error(j.error), { server: true });
  return j;
}
/** Both answer { code, token }. */
export const create = (name) => post('/api/create', { name });
export const join = (name, code) => post('/api/join', { name, code });

export function open(code, token, on) {
  let ws = null;
  let closed = false;
  let tries = 0;
  let retryTimer, pongTimer;

  function connect() {
    clearTimeout(retryTimer);
    if (closed || ws) return;
    const sock = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws?code=${code}`);
    ws = sock;
    // Also covers a connection that never opens.
    pongTimer = setTimeout(lost, PONG_WITHIN, sock);
    sock.onopen = () => sock.send(JSON.stringify({ token }));
    sock.onmessage = (e) => {
      clearTimeout(pongTimer);
      if (closed || sock !== ws || e.data === 'pong') return;
      const m = JSON.parse(e.data);
      if (m.state) { tries = 0; on.views([m.state, ...(m.others ?? [])]); }
      else if (m.error) on.error(m.error);
      else if (m.gone) on.gone(m.gone);
    };
    sock.onclose = () => lost(sock);
  }

  function lost(sock) {
    if (sock !== ws) return;
    clearTimeout(pongTimer);
    ws = null;
    sock.close();
    if (closed) return;
    on.offline();
    retryTimer = setTimeout(connect, Math.min(400 * 2 ** tries++, 10_000) * (0.7 + Math.random() * 0.6));
  }

  /** Make sure the connection still works, and replace it if there's no answer. */
  function check() {
    if (!ws) { connect(); return; }
    if (ws.readyState !== WebSocket.OPEN) return;
    clearTimeout(pongTimer);
    pongTimer = setTimeout(lost, PONG_WITHIN, ws);
    ws.send('ping');
  }
  const pinger = setInterval(() => { if (ws) check(); }, PING_EVERY);
  // Phones cut the connection in the background, so check as soon as we're back.
  const seen = () => { if (!document.hidden) check(); };
  document.addEventListener('visibilitychange', seen);
  addEventListener('online', check);

  return {
    code,
    start: connect,
    send(msg) {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      else on.offline();
    },
    close() {
      closed = true;
      clearInterval(pinger);
      clearTimeout(retryTimer);
      clearTimeout(pongTimer);
      document.removeEventListener('visibilitychange', seen);
      removeEventListener('online', check);
      ws?.close();
    },
  };
}
