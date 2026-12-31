// Puts all the code and styling inside dist/index.html.
// With one file, nobody can load half of an old version and half of a new one.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = new URL('./public/', import.meta.url);
const out = new URL('./dist/', import.meta.url);
const read = (f) => readFileSync(new URL(f, src), 'utf8');

const { outputFiles: [js] } = await build({
  entryPoints: [fileURLToPath(new URL('app.js', src))],
  bundle: true, minify: true, format: 'esm', target: 'es2022', charset: 'utf8', write: false,
});

let html = read('index.html');
const swap = (from, to) => {
  if (html.split(from).length !== 2) throw new Error(`index.html should contain this once: ${from}`);
  html = html.replace(from, () => to);
};
swap('<link rel="stylesheet" href="/style.css">', `<style>${read('style.css')}</style>`);
swap('<script type="module" src="/app.js"></script>',
  `<script type="module">${js.text.replaceAll('</script', '<\\/script')}</script>`);

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
writeFileSync(new URL('index.html', out), html);
for (const f of ['sw.js', 'manifest.webmanifest', '_headers', 'lora.woff2', 'lora-bold.woff2', 'hand.woff2', 'fonts-LICENSE.txt', 'wood.webp',
  'icon-180.png', 'icon-192.png', 'icon-512.png']) cpSync(new URL(f, src), new URL(f, out));
