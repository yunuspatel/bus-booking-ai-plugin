// Release check: one version everywhere. Compares package.json with every release manifest that exists
// (plugin.json, manifest.json for the .mcpb, server.json for the MCP Registry) and, if given, a git tag.
//   tsx scripts/check-version.ts            -> files only
//   tsx scripts/check-version.ts v0.2.0     -> files + tag (leading "v" ignored)
import { existsSync, readFileSync } from 'node:fs';

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const read = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Record<string, any>;

const pkg = read('package.json');
const found: Array<[string, string]> = [['package.json', pkg.version]];
const add = (f: string, v: unknown) => found.push([f, String(v)]);

for (const f of ['plugins/bus-booking/.claude-plugin/plugin.json', 'mcpb/manifest.json', 'server.json']) {
  if (!existsSync(f)) continue;
  const j = read(f);
  add(f, j.version);
  // server.json also repeats the version on each npm package entry
  for (const p of (j.packages ?? []) as Array<{ version?: string }>) if (p.version) add(`${f} (packages[])`, p.version);
}
// marketplace.json lists the plugin version too, when it has one
if (existsSync('.claude-plugin/marketplace.json')) {
  for (const p of (read('.claude-plugin/marketplace.json').plugins ?? []) as Array<{ version?: string }>) if (p.version) add('.claude-plugin/marketplace.json', p.version);
}
const tag = process.argv[2];
if (tag) add(`git tag ${tag}`, tag.replace(/^v/, ''));

const problems = found.filter(([, v]) => v !== pkg.version).map(([f, v]) => `${f} is "${v}", expected "${pkg.version}"`);
if (!SEMVER.test(pkg.version)) problems.unshift(`package.json version "${pkg.version}" is not semver (x.y.z)`);
if (problems.length) { console.error('Version check failed:\n  - ' + problems.join('\n  - ')); process.exit(1); }
console.log(`version ${pkg.version} is consistent across: ${found.map(([f]) => f).join(', ')}`);
