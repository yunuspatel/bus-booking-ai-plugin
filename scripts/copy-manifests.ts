// Build step: copies each platforms/<id>/platform.json next to its compiled adapter in dist/platforms/<id>/.
// Folders starting with "_" (the template) are skipped, like at runtime.
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';

const src = new URL('../platforms/', import.meta.url);
const out = new URL('../dist/platforms/', import.meta.url);
let n = 0;
for (const d of readdirSync(src, { withFileTypes: true })) {
  if (!d.isDirectory() || d.name.startsWith('_')) continue;
  const file = new URL(`${d.name}/platform.json`, src);
  if (!existsSync(file)) continue;
  mkdirSync(new URL(`${d.name}/`, out), { recursive: true });
  cpSync(file, new URL(`${d.name}/platform.json`, out));
  n++;
}
console.log(`copied ${n} platform manifest(s) to dist/platforms/`);
