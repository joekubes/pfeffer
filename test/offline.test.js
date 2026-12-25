import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('every site file is kept for offline use', () => {
  const dir = new URL('../public/', import.meta.url);
  const sw = readFileSync(new URL('sw.js', dir), 'utf8');
  const skip = ['sw.js', 'index.html', 'slab-LICENSE.txt', '_headers'];
  for (const f of readdirSync(dir)) {
    if (!skip.includes(f)) assert.ok(sw.includes(`'/${f}'`), `add /${f} to the list in public/sw.js`);
  }
});
