import { parseArgs } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createSession } from './platform-loader.js';
import { derive, loadManifest, TOOL_SUFFIX, type StageName } from './manifest.js';
import type { PlatformAdapter } from './session.js';

// One MCP server per platform: `--platform <id>` (or BUS_PLATFORM). Tools are named <prefix>_*.
// Only the stages the platform has implemented are registered.
// stdout is the MCP protocol channel: log to stderr only.
const { values: args } = parseArgs({ options: { platform: { type: 'string' } }, strict: false });
const platformId = (typeof args.platform === 'string' ? args.platform : undefined) ?? process.env.BUS_PLATFORM;
if (!platformId) { console.error('Usage: mcp-server.ts --platform <id>  (or set BUS_PLATFORM)'); process.exit(2); }

const m = loadManifest(platformId);
const d = derive(m);
if (!d.usable) { console.error(`${m.name} has no automated steps yet; nothing to serve.`); process.exit(2); }
const P = d.toolPrefix;
const tool = (s: StageName) => `${P}_${TOOL_SUFFIX[s]}`;

let session: PlatformAdapter | undefined;
const getSession = async () => (session ??= await createSession(m.id, { headless: process.env.BUS_HEADLESS === '1' }));

const server = new McpServer({ name: d.serverName, version: '0.1.0' });

const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });
const run = async (fn: () => Promise<unknown>) => {
  try { return ok(await fn()); }
  catch (e) { return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] }; }
};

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
}, async a => run(async () => ({ buses: await (await getSession()).search(a) })));

if (m.implemented.seats) server.registerTool(tool('seats'), {
  title: 'View seats for a departure time and select seats',
  description: 'Opens the seat map for the bus departing at the given time and selects the given seats. If several buses leave at that time it fails and lists them (category, route, fare): ASK THE USER which one, then call again with busChoice. Returns the available pickup and drop points: ASK THE USER to choose them; never guess.',
  inputSchema: {
    departureTime: z.string().describe(`e.g. "${m.examples.time}" or "16:30"`),
    seats: z.array(z.string()).min(1).describe(`Seat labels exactly as on the seat map, e.g. ["${m.examples.seat}"]`),
    busChoice: z.string().optional().describe('Only when several buses leave at that time: the category the USER chose (e.g. "VOLVO") or "#<index>" from the error\'s option list. Never guess it.'),
  },
}, async ({ departureTime, seats, busChoice }) => run(async () => (await getSession()).selectBusAndSeats(departureTime, seats, busChoice)));

if (m.implemented.points) server.registerTool(tool('points'), {
  title: 'Choose pickup and drop points, then click Continue',
  description: 'Selects the pickup and drop points the user chose (text can be a unique substring) and clicks CONTINUE, which opens the passenger form. Returns the journey summary.',
  inputSchema: { pickup: z.string(), drop: z.string() },
}, async ({ pickup, drop }) => run(async () => (await getSession()).setPointsAndContinue(pickup, drop)));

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
}, async ({ passengers, mobile, email, agreeToTerms }) => run(async () => (await getSession()).fillPassengerDetails(passengers, { mobile, email }, agreeToTerms)));

if (m.implemented.payment) server.registerTool(tool('payment'), {
  title: 'Click "Proceed To Payment" and hand over to the user',
  description: 'Click "Proceed To Payment", then stop. The browser stays open so the USER enters payment details and pays manually. Call only after showing the user the final summary and total and getting an explicit yes.',
  inputSchema: {
    userConfirmed: z.literal(true).describe('Must be true: the user explicitly approved the summary and total in chat'),
  },
}, async () => run(async () => (await getSession()).proceedToPayment()));

server.registerTool(`${P}_status`, {
  title: 'Booking flow status',
  description: 'Returns the current stage of the booking flow and whether the browser is open.',
  inputSchema: {},
}, async () => run(async () => { const s = await getSession(); return { stage: s.currentStage, browserOpen: s.isOpen }; }));

server.registerTool(`${P}_cancel`, {
  title: 'Abort and close the browser',
  description: `Closes the browser and resets the flow. Do not call after a payment hand-over unless the user asks: the user may be paying.`,
  inputSchema: {},
}, async () => run(async () => { await session?.close(); session = undefined; return { closed: true }; }));

// When the client goes away, close the browser we opened, unless the user is mid-payment
// (then the window is theirs: leave it open and let this process end with their window).
process.stdin.on('close', () => {
  if (session && session.currentStage === 'at_payment' && session.isOpen) { session.onClose(() => process.exit(0)); return; }
  void (session?.close() ?? Promise.resolve()).finally(() => process.exit(0));
});

await server.connect(new StdioServerTransport());
console.error(`${d.serverName} MCP server ready (${d.stages.join(', ')})`);
