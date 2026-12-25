// The server. Files in public/ are sent by Cloudflare without running this.
//   POST /api/create  { name }        start a table, get { code, token }
//   POST /api/join    { code, name }  take a seat, get { code, token }
//   GET  /ws?code=ABCD                live connection; the first message is { token }
import { Table } from './table.js';

export { Table };

const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so codes don't spell words
const newCode = () => [...crypto.getRandomValues(new Uint32Array(4))].map((n) => LETTERS[n % LETTERS.length]).join('');
const cleanCode = (c) => { c = String(c ?? '').toUpperCase(); return /^[A-Z]{4}$/.test(c) ? c : null; };
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const NO_TABLE = { error: 'No table has that code.' };

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const table = (code) => env.TABLES.get(env.TABLES.idFromName(code));

    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return json({ error: 'Not allowed.' }, 426);
      const code = cleanCode(url.searchParams.get('code'));
      return code ? table(code).fetch(req) : json(NO_TABLE, 404);
    }
    if (url.pathname === '/api/create' || url.pathname === '/api/join') {
      if (req.method !== 'POST') return json({ error: 'Not allowed.' }, 405);
      const body = await req.json().catch(() => null);
      if (!body || typeof body !== 'object') return json({ error: 'Bad request.' }, 400);
      const name = typeof body.name === 'string' ? body.name.slice(0, 100) : '';
      try {
        if (url.pathname === '/api/join') {
          const code = cleanCode(body.code);
          const r = code ? await table(code).join(name) : NO_TABLE;
          return r.error ? json(r, 409) : json({ code, ...r });
        }
        for (let i = 0; i < 6; i++) {
          const code = newCode();
          const token = await table(code).create(code, name);
          if (token) return json({ code, token });
        }
        return json({ error: "Couldn't start a table. Try again." }, 503);
      } catch (e) {
        console.error(e);
        return json({ error: 'Something went wrong on the server. Try again.' }, 500);
      }
    }
    return new Response('Not found', { status: 404 });
  },
};
