#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createSession } from './platform-loader.js';
import { derive, loadAllManifests, loadManifest, TOOL_SUFFIX, type Manifest, type StageName } from './manifest.js';
import { pkgVersion } from './util.js';
import type { PlatformAdapter } from './session.js';

// `--platform <id>` serves one platform; `--platform all` (or BUS_PLATFORM=all) serves every usable platform from one server.
// Tools are named <prefix>_*, so platforms do not collide. Only the stages a platform has implemented are registered.
// stdout is the MCP protocol channel: log to stderr only.
const { values: args } = parseArgs({ options: { platform: { type: 'string' } }, strict: false });
const platformId = (typeof args.platform === 'string' ? args.platform : undefined) ?? process.env.BUS_PLATFORM;
if (!platformId) { console.error('Usage: mcp-server --platform <id|all>  (or set BUS_PLATFORM)'); process.exit(2); }

const manifests = platformId === 'all'
  ? loadAllManifests().filter(m => derive(m).usable)
  : [loadManifest(platformId)];
for (const m of manifests) if (!derive(m).usable) { console.error(`${m.name} has no automated steps yet; nothing to serve.`); process.exit(2); }
if (!manifests.length) { console.error('No usable platforms found.'); process.exit(2); }

const sessions = new Map<string, PlatformAdapter>();
const headless = process.env.BUS_HEADLESS === '1';
const getSession = async (id: string) => {
  let s = sessions.get(id);
  if (!s) { s = await createSession(id, { headless }); sessions.set(id, s); }
  return s;
};

const server = new McpServer({ name: manifests.length === 1 ? derive(manifests[0]!).serverName : 'bus-booking', version: pkgVersion() });

const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });
const run = async (fn: () => Promise<unknown>) => {
  try { return ok(await fn()); }
  catch (e) { return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] }; }
};

function registerPlatform(m: Manifest) {
  const d = derive(m);
  const P = d.toolPrefix;
  const tool = (s: StageName) => `${P}_${TOOL_SUFFIX[s]}`;
  const placeWord = m.places.granularity === 'station' ? 'station' : 'city';

  if (m.implemented.search) server.registerTool(tool('search'), {
    title: `Search buses on ${d.host}`,
    description: `Opens a visible browser, searches buses on ${m.name} and returns the list (departure time, type, price, seats left). Starts a fresh booking flow.` +
      (m.places.granularity === 'station' ? ' Place boxes autocomplete STATIONS: if the text matches several, the tool errors with the candidates; ask the user which one.' : ''),
    inputSchema: {
      from: z.string().describe(`Origin ${placeWord}, e.g. "${m.examples.from}"`),
      to: z.string().describe(`Destination ${placeWord}, e.g. "${m.examples.to}"`),
      date: z.string().describe('Travel date, YYYY-MM-DD or DD-MM-YYYY'),
      ...(m.features.singleLady ? { singleLady: z.boolean().optional().describe('true only if the USER says this is a single-lady booking (one woman travelling alone: 1 seat, passenger must be Female)') } : {}),
    },
  }, async a => run(async () => ({ buses: await (await getSession(m.id)).search(a) })));

  if (m.implemented.seats) server.registerTool(tool('seats'), {
    title: 'View seats for a departure time and select seats',
    description: 'Opens the seat map for the bus departing at the given time and selects the given seats. If several buses leave at that time it fails and lists them (category, route, fare): ASK THE USER which one, then call again with busChoice. Returns the available pickup and drop points: ASK THE USER to choose them; never guess.',
    inputSchema: {
      departureTime: z.string().describe(`e.g. "${m.examples.time}" or "16:30"`),
      seats: z.array(z.string()).min(1).describe(`Seat labels exactly as on the seat map, e.g. ["${m.examples.seat}"]`),
      busChoice: z.string().optional().describe('Only when several buses leave at that time: the category the USER chose (e.g. "VOLVO") or "#<index>" from the error\'s option list. Never guess it.'),
    },
  }, async ({ departureTime, seats, busChoice }) => run(async () => (await getSession(m.id)).selectBusAndSeats(departureTime, seats, busChoice)));

  if (m.implemented.points) server.registerTool(tool('points'), {
    title: 'Choose pickup and drop points, then click Continue',
    description: 'Selects the pickup and drop points the user chose (text can be a unique substring) and clicks CONTINUE, which opens the passenger form. Returns the journey summary.',
    inputSchema: { pickup: z.string(), drop: z.string() },
  }, async ({ pickup, drop }) => run(async () => (await getSession(m.id)).setPointsAndContinue(pickup, drop)));

  if (m.implemented.passenger) server.registerTool(tool('passenger'), {
    title: 'Fill passenger + contact details and tick Terms',
    description: 'Fills one passenger per selected seat, plus mobile and email, and ticks the Terms checkbox only if agreeToTerms is true. Does NOT proceed to payment. Ask the user for every value first.',
    inputSchema: {
      passengers: z.array(z.object({
        name: z.string(),
        gender: z.enum(['Male', 'Female', 'Other']),
        age: z.number().int().min(1).max(120).optional().describe(m.passengerForm.hasAgeField ? 'Passenger age' : 'Collected for the record; the site currently has no age field'),
      })).min(1),
      mobile: z.string().describe('10-digit Indian mobile number'),
      email: z.string(),
      agreeToTerms: z.boolean().describe('true only if the user said they agree to the Terms & Conditions'),
    },
  }, async ({ passengers, mobile, email, agreeToTerms }) => run(async () => (await getSession(m.id)).fillPassengerDetails(passengers, { mobile, email }, agreeToTerms)));

  if (m.implemented.payment) server.registerTool(tool('payment'), {
    title: 'Click "Proceed To Payment" and hand over to the user',
    description: 'Click "Proceed To Payment", then stop. The browser stays open so the USER enters payment details and pays manually. Call only after showing the user the final summary and total and getting an explicit yes.',
    inputSchema: {
      userConfirmed: z.literal(true).describe('Must be true: the user explicitly approved the summary and total in chat'),
    },
  }, async () => run(async () => (await getSession(m.id)).proceedToPayment()));

  server.registerTool(`${P}_status`, {
    title: 'Booking flow status',
    description: 'Returns the current stage of the booking flow and whether the browser is open.',
    inputSchema: {},
  }, async () => run(async () => { const s = await getSession(m.id); return { stage: s.currentStage, browserOpen: s.isOpen }; }));

  server.registerTool(`${P}_cancel`, {
    title: 'Abort and close the browser',
    description: `Closes the browser and resets the flow. Do not call after a payment hand-over unless the user asks: the user may be paying.`,
    inputSchema: {},
  }, async () => run(async () => { await sessions.get(m.id)?.close(); sessions.delete(m.id); return { closed: true }; }));
}

for (const m of manifests) registerPlatform(m);

// When the client goes away, close the browser we opened, unless the user is mid-payment
// (then the window is theirs: leave it open and let this process end with their window).
process.stdin.on('close', () => {
  const all = [...sessions.values()];
  const paying = all.filter(s => s.currentStage === 'at_payment' && s.isOpen);
  for (const s of all) if (!paying.includes(s)) void s.close();
  if (!paying.length) { process.exit(0); return; }
  let open = paying.length;
  for (const s of paying) s.onClose(() => { if (--open === 0) process.exit(0); });
});

await server.connect(new StdioServerTransport());
console.error(`bus-booking MCP server ready: ${manifests.map(m => `${m.id} (${derive(m).stages.join(', ')})`).join('; ')}`);
