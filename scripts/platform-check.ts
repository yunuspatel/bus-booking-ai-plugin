// Validates every platform: manifest schema, adapter loads, implemented flags match the adapter's real overrides, notes exist.
// Exit 1 on any error. No browser is opened.
import { existsSync } from 'node:fs';
import { derive, listPlatformIds, loadManifest, platformsDir, STAGES } from '../src/manifest.js';
import { createSession } from '../src/platform-loader.js';
import { BaseSession, STAGE_METHOD } from '../src/session.js';

let errors = 0;
const rows: string[][] = [['id', 'status', 'stages', 'result']];

for (const id of listPlatformIds()) {
  const problems: string[] = [];
  const warnings: string[] = [];
  let status = '?', stages = '?';
  try {
    const m = loadManifest(id);
    const d = derive(m);
    status = m.status;
    stages = d.stages.join('>') || 'none';
    if (!existsSync(`${platformsDir}${id}/NOTES.md`)) problems.push('NOTES.md is missing');
    const session = await createSession(id) as unknown as Record<string, unknown>;
    for (const s of STAGES) {
      const method = STAGE_METHOD[s];
      const overridden = session[method] !== (BaseSession.prototype as unknown as Record<string, unknown>)[method];
      if (m.implemented[s] && !overridden) problems.push(`"${s}" is flagged implemented but adapter.ts does not override ${method}()`);
      if (!m.implemented[s] && overridden) warnings.push(`adapter overrides ${method}() but "${s}" is not flagged implemented`);
    }
    if (m.status === 'stable' && m.siteMap.length === 0) warnings.push('stable platform has no siteMap (generic-browser fallback will be empty)');
    if (!m.humanCheckpoints.length && !m.notes.length && m.status === 'stable') warnings.push('no notes or human checkpoints recorded: is that really true?');
  } catch (e) {
    problems.push((e as Error).message.split('\n').join(' '));
  }
  errors += problems.length;
  rows.push([id, status, stages, problems.length ? `ERROR: ${problems.join('; ')}` : warnings.length ? `ok (warn: ${warnings.join('; ')})` : 'ok']);
}

const widths = rows[0]!.map((_, c) => Math.max(...rows.map(r => r[c]!.length)));
for (const r of rows) console.log(r.map((cell, c) => (c === rows[0]!.length - 1 ? cell : cell.padEnd(widths[c]!))).join('  '));
if (rows.length === 1) console.log('No platforms found in platforms/.');
if (errors) { console.error(`\n${errors} problem(s).`); process.exit(1); }
