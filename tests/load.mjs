// Shared loader: runs the engine's core scripts (in index.html order) in a node:vm context,
// as a browser would. Only scripts under js/core/ are loaded.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function coreScripts(exclude = []) {
  const html = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8');
  return [...html.matchAll(/<script src="(js\/core\/[^"]+)"/g)].map((m) => m[1]).filter((f) => !exclude.some((x) => f.endsWith(x)));
}
export function loadAC(exclude = []) {
  const ctx = { console, Math, Float64Array, Array, Object, JSON, performance };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of coreScripts(exclude)) vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', f), 'utf8'), ctx, { filename: f });
  return ctx.AC;
}
