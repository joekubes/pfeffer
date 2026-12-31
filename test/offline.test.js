import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';

test('the built page is one self-contained file, and everything else is kept for offline use', () => {
  execFileSync(process.execPath, ['build.js']);
  const dir = new URL('../dist/', import.meta.url);
  const html = readFileSync(new URL('index.html', dir), 'utf8');
  assert.ok(!/<script[^>]*\ssrc=|rel="stylesheet"/.test(html));
  const sw = readFileSync(new URL('sw.js', dir), 'utf8');
  for (const f of readdirSync(dir)) {
    if (['index.html', 'sw.js', '_headers', 'fonts-LICENSE.txt'].includes(f)) continue;
    assert.ok(sw.includes(`'/${f}'`), `add /${f} to the list in public/sw.js`);
  }
});
