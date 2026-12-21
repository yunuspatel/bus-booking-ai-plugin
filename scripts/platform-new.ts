// Scaffold a new platform: npm run platform:new -- --id gsrtc --name "GSRTC" --url https://gsrtc.in/site/ [--granularity station]
// Deterministic (no AI). Creates platforms/<id>/{platform.json,adapter.ts,NOTES.md}; never overwrites an existing platform.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ID_PATTERN, manifestSchema, platformsDir } from '../src/manifest.js';

const { values: a } = parseArgs({
  options: {
    id: { type: 'string' }, name: { type: 'string' }, url: { type: 'string' },
    granularity: { type: 'string', default: 'city' },
    from: { type: 'string' }, to: { type: 'string' }, time: { type: 'string' }, seat: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
  },
});
const usage = 'Usage: npm run platform:new -- --id <id> --name "<Name>" --url <https://site/> [--granularity city|station] [--from X --to Y --time "10:00 AM" --seat 1]';
if (a.help) { console.log(usage); process.exit(0); }
const fail = (msg: string): never => { console.error(`${msg}\n${usage}`); process.exit(1); };

if (!a.id || !a.name || !a.url) fail('--id, --name and --url are required.');
const id = a.id!;
if (!ID_PATTERN.test(id)) fail(`Invalid id "${id}": use 2-24 lowercase letters/digits, starting with a letter (e.g. gsrtc).`);
if (a.id!.startsWith('_')) fail('ids starting with "_" are reserved.');
if (a.granularity !== 'city' && a.granularity !== 'station') fail('--granularity must be "city" or "station".');
const dir = `${platformsDir}${id}`;
if (existsSync(dir)) fail(`platforms/${id} already exists. Refusing to overwrite; edit it in place.`);

const from = a.from ?? 'Origin', to = a.to ?? 'Destination';
const manifest = manifestSchema.parse({
  id, name: a.name, status: 'draft', baseUrl: a.url,
  places: { granularity: a.granularity },
  examples: { from, to, time: a.time ?? '10:00 AM', seat: a.seat ?? '1' },
  passengerForm: { hasAgeField: false, genders: ['Male', 'Female', 'Other'] },
  humanCheckpoints: [], notes: [], siteMap: [], limits: [],
  implemented: { search: false, seats: false, points: false, passenger: false, payment: false },
  smoke: { from, to, daysAhead: 4 },
});

const host = new URL(manifest.baseUrl).host;
const fill = (t: string) => t
  .replaceAll('{{id}}', id).replaceAll('{{name}}', manifest.name).replaceAll('{{url}}', manifest.baseUrl)
  .replaceAll('{{host}}', host).replaceAll('{{Class}}', id[0]!.toUpperCase() + id.slice(1));
const tmpl = (f: string) => fill(readFileSync(`${platformsDir}_template/${f}`, 'utf8'));

mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}/platform.json`, `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(`${dir}/adapter.ts`, tmpl('adapter.ts.tmpl'));
writeFileSync(`${dir}/NOTES.md`, tmpl('NOTES.md.tmpl'));

console.log(`Created platforms/${id}/ (platform.json, adapter.ts, NOTES.md). Status: draft, nothing automated yet.\n`);
console.log('Next:');
console.log(`  1. npm run platform:probe -- --url ${manifest.baseUrl}      (read-only look at the page)`);
console.log(`  2. Follow .claude/skills/onboard-platform/SKILL.md to implement the stages one by one`);
console.log(`  3. npm run smoke -- --platform ${id} --upto search          (after each stage)`);
console.log('  4. npm run sync-platforms && npm run verify                 (regenerate skills, Copilot, Codex, CLI, MCP config)');
