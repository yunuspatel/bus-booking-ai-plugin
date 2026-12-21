// Builds the Claude Desktop extension: build/bus-booking-mcp-<version>.mcpb
// Stages dist/ + production node_modules + mcpb/manifest.json in build/mcpb/, then runs `mcpb pack`.
// Chromium is NOT bundled: the extension drives the user's installed Google Chrome.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';

const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
const stage = 'build/mcpb';
const out = `build/bus-booking-mcp-${version}.mcpb`;
const run = (cmd: string, args: string[], cwd?: string) => execFileSync(cmd, args, { stdio: 'inherit', cwd });

if (!existsSync('mcpb/manifest.json')) throw new Error('mcpb/manifest.json is missing: run `npm run sync-platforms`.');
const manifestVersion = (JSON.parse(readFileSync('mcpb/manifest.json', 'utf8')) as { version: string }).version;
if (manifestVersion !== version) throw new Error(`mcpb/manifest.json is ${manifestVersion}, package.json is ${version}: run \`npm run sync-platforms\`.`);

run('npm', ['run', 'build']);
rmSync('build', { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync('dist', `${stage}/dist`, { recursive: true });
cpSync('mcpb/manifest.json', `${stage}/manifest.json`);
for (const f of ['package.json', 'package-lock.json', 'LICENSE', 'NOTICE', 'DISCLAIMER.md', 'README.md']) cpSync(f, `${stage}/${f}`);
run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], stage);
run('npx', ['-y', '@anthropic-ai/mcpb', 'validate', `${stage}/manifest.json`]);
run('npx', ['-y', '@anthropic-ai/mcpb', 'pack', stage, out]);
console.log(`\nBuilt ${out}`);
