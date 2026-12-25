// Runs the whole game on this computer: npm run dev, then open http://localhost:8888
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { BlobsServer } from '@netlify/blobs/server';
import { setEnvironmentContext } from '@netlify/blobs';
import handler from '../netlify/functions/game.js';

const root = path.resolve(import.meta.dirname, '../public');
const blobs = new BlobsServer({ directory: process.env.BLOBS_DIR || path.resolve(import.meta.dirname, '../.blobs'), token: 'dev' });
// The library's local server sends no ETag on reads, and checks and writes in two steps.
// Make it behave like the real store: ETags on reads, one request at a time.
let queue = Promise.resolve();
const oneAtATime = (fn) => (queue = queue.then(fn, fn));
const put = blobs.put.bind(blobs), get = blobs.get.bind(blobs);
blobs.put = (req) => oneAtATime(() => put(req));
blobs.get = (req) => oneAtATime(async () => {
  const res = await get(req);
  const { dataPath, key } = blobs.getLocalPaths(new URL(req.url, blobs.address));
  if (res.status === 200 && key) res.headers.set('etag', await BlobsServer.generateETag(dataPath));
  return res;
});
const { port } = await blobs.start();
const url = `http://localhost:${port}`;
setEnvironmentContext({ siteID: 'dev', token: 'dev', edgeURL: url, uncachedEdgeURL: url });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const PORT = process.env.PORT || 8888;
http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${PORT}`);
  if (u.pathname === '/api/game') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await handler(new Request(u, { method: req.method, headers: req.headers['x-token'] ? { 'x-token': req.headers['x-token'] } : {}, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(await r.text());
  }
  const file = path.join(root, u.pathname === '/' ? 'index.html' : path.normalize(u.pathname));
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('Not found'); }
}).listen(PORT, () => console.log(`Pfeffer is at http://localhost:${PORT}`));
