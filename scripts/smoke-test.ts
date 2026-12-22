// Drives a platform's MCP server over stdio against the LIVE site with DUMMY data, headless.
//   npm run smoke -- --platform tanna [--upto search|seats|points|passenger]
// Stops after filling the form. There is deliberately no code path that calls the payment tool.
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { derive, loadManifest, STAGES, TOOL_SUFFIX, type StageName } from '../src/manifest.js';

const { values: a } = parseArgs({ options: { platform: { type: 'string' }, upto: { type: 'string' } } });
if (!a.platform) { console.error('Usage: npm run smoke -- --platform <id> [--upto search|seats|points|passenger]'); process.exit(1); }
if (a.upto === 'payment') { console.error('Smoke tests never click Proceed To Payment.'); process.exit(1); }
const m = loadManifest(a.platform);
const d = derive(m);
const upto = (a.upto ?? 'passenger') as StageName;
if (!STAGES.includes(upto)) { console.error(`--upto must be one of: ${STAGES.filter(s => s !== 'payment').join(', ')}`); process.exit(1); }
const want = (s: StageName) => m.implemented[s] && STAGES.indexOf(s) <= STAGES.indexOf(upto);
const tool = (s: StageName) => `${d.toolPrefix}_${TOOL_SUFFIX[s]}`;

const transport = new StdioClientTransport({
  command: 'npx', args: ['tsx', 'src/mcp-server.ts', '--platform', m.id],
  env: { ...process.env as Record<string, string>, BUS_HEADLESS: '1' },
});
const client = new Client({ name: 'smoke', version: '0' });
await client.connect(transport);

let failures = 0;
const check = (cond: boolean, msg: string) => { if (!cond) { failures++; console.log(`  FAIL: ${msg}`); } };
const call = async (name: string, args: Record<string, unknown> = {}, expectError = false) => {
  const r = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] };
  const text = r.content[0]!.text;
  console.log(`\n# ${name}${r.isError ? ' (ERROR)' : ''}\n${text.slice(0, 700)}`);
  check(!!r.isError === expectError, `${name} ${expectError ? 'should have failed' : 'failed unexpectedly'}`);
  return { isError: !!r.isError, text };
};

try {
  const names = (await client.listTools()).tools.map(t => t.name);
  console.log('tools:', names.join(', '));
  for (const s of STAGES) check(names.includes(tool(s)) === m.implemented[s], `${tool(s)} should ${m.implemented[s] ? '' : 'not '}be registered`);

  const day = new Date(); day.setDate(day.getDate() + m.smoke.daysAhead);
  const date = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
  const s = await call(tool('search'), { from: m.smoke.from, to: m.smoke.to, date });
  const buses = s.isError ? [] : (JSON.parse(s.text).buses as { departureTime: string; busType: string; fromPrice: number | null }[]);
  // A passing run with wrong data is the worst outcome: sanity-check what the adapter parsed.
  const parsed = buses;
  check(parsed.every(b => /^\d{1,2}:\d{2}(\s?[AP]M)?$/i.test(b.departureTime)), 'every bus needs a parseable departureTime');
  check(parsed.some(b => b.fromPrice !== null), 'no bus has a price: the fare selector is probably wrong');
  check(parsed.every(b => b.fromPrice === null || b.fromPrice >= 10), 'a fare below Rs.10 looks like a mis-parsed field (duration? seat count?)');
  check(buses.length > 0, `no buses for ${m.smoke.from} -> ${m.smoke.to} on ${date} (pick a busier smoke route in platform.json)`);

  if (buses.length && want('seats')) {
    // error paths
    await call(tool('seats'), { departureTime: '3:07 AM', seats: ['1'] }, true);
    if (m.implemented.passenger) await call(tool('passenger'), { passengers: [{ name: 'x', gender: 'Male' }], mobile: '1', email: 'x', agreeToTerms: true }, true); // wrong stage

    // Convention: a seat error ends with "Free seats: a, b, c." so the caller can offer alternatives.
    const bus = buses[0]!;
    const probe = await call(tool('seats'), { departureTime: bus.departureTime, seats: ['ZZ'] }, true);
    const free = /Free seats: ([^.]*)\./.exec(probe.text)?.[1]?.split(',')[0]?.trim();
    check(!!free, 'seat error must list free seats as "Free seats: a, b, c."');
    if (free) {
      const picked = await call(tool('seats'), { departureTime: bus.departureTime, seats: [free] });
      const sel = (picked.isError ? { pickupPoints: [], dropPoints: [] } : JSON.parse(picked.text)) as { pickupPoints: string[]; dropPoints: string[] };
      if (picked.isError) { /* already reported as FAIL above; stop here instead of crashing on the error text */ }
      else if (want('points')) {
        const clean = (t: string) => t.replace(/^(?:[\d-]+\w*\s+)?\d{1,2}:\d{2}\s?[AP]M\s*/i, '').trim().slice(0, 12);
        await call(tool('points'), { pickup: clean(sel.pickupPoints[0]!), drop: clean(sel.dropPoints[0]!) });
      }
      if (!picked.isError && want('passenger')) {
        await call(tool('passenger'), { passengers: [{ name: 'Test Passenger', gender: 'Female', age: 30 }], mobile: '9999999999', email: 'test@example.com', agreeToTerms: true });
      }
    }
  }
  // Single Lady (platforms that have it): 1 seat only. Search with the flag, then expect a 2-seat request to be refused.
  if (m.features.singleLady && want('seats')) {
    const lady = await call(tool('search'), { from: m.smoke.from, to: m.smoke.to, date, singleLady: true });
    check(!lady.isError && JSON.parse(lady.text).buses.length > 0, 'single-lady search returned no buses');
    const b = (JSON.parse(lady.text).buses as { departureTime: string }[])[0];
    if (b) await call(tool('seats'), { departureTime: b.departureTime, seats: ['1', '2'] }, true);
  }
  await call(`${d.toolPrefix}_status`);
  await call(`${d.toolPrefix}_cancel`);
} finally {
  await client.close();
}
console.log(failures ? `\nSMOKE TEST FAILED (${failures} check(s)). Payment was never clicked.` : '\nSMOKE TEST PASSED (payment never clicked)');
process.exit(failures ? 1 : 0);
