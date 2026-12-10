// Inliner, not a build system: reads src/index.html, replaces each local <link rel=stylesheet> and
// <script src> with the file's contents, writes dist/assay-copilot.html. No dependencies.
// Usage: node build.mjs
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, 'src');
let html = readFileSync(join(src, 'index.html'), 'utf8');

const read = (rel) => {
  const p = join(src, rel);
  if (!existsSync(p)) { console.warn('  missing, skipped:', rel); return null; }
  return readFileSync(p, 'utf8');
};

html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, rel) => {
  const css = read(rel);
  return css === null ? '' : `<style>/* ${rel} */\n${css}</style>`;
});
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, rel) => {
  const js = read(rel);
  return js === null ? '' : `<script>/* ${rel} */\n${js.replace(/<\/script/gi, '<\\/script')}</script>`;
});
html = html.replace(/<!-- Dev entry:[^>]*-->\n/, '');

if (/\b(src|href)="https?:/i.test(html)) console.warn('  WARNING: external URL found in output');
mkdirSync(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist', 'assay-copilot.html');
writeFileSync(out, html);
console.log(`wrote ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
