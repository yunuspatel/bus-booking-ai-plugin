#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createSession } from './platform-loader.js';
import { derive, loadAllManifests, loadManifest, TOOL_SUFFIX, type Manifest, type StageName } from './manifest.js';
import { pkgVersion } from './util.js';
import type { PlatformAdapter } from './session.js';

// `--platform <id>` serves one platform; `--platform all` (the default, or BUS_PLATFORM=all) serves every usable platform from one server.
// Tools are named <prefix>_*, so platforms do not collide. Only the stages a platform has implemented are registered.
// stdout is the MCP protocol channel: log to stderr only.
const { values: args } = parseArgs({ options: { platform: { type: 'string' } }, strict: false });
// Default is every platform, so published configs (registry, extension) need no arguments.
const platformId = (typeof args.platform === 'string' ? args.platform : undefined) ?? process.env.BUS_PLATFORM ?? 'all';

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

// How long one ask/await call blocks before it answers "waiting" (clients differ in their tool timeouts; the user's question stays on screen).
const ASK_WAIT_MS = Math.max(1, Number(process.env.BUS_ASK_WAIT_SECONDS) || 50) * 1000;

const INSTRUCTIONS = [
  'The booking happens in a browser window the user is watching. Ask EVERY question through the *_ask_user / *_ask_form tools, never in chat:',
  'the question appears in the browser, is read aloud, and the user answers by voice, typing or tapping.',
  'If a result says status "waiting", call *_await_answer (do not ask again). Write each question in the language returned as `language` by the previous answer (default English).',
  'Use *_ask_form for several fields at once (search inputs, passenger details + Terms), *_ask_user kind "choice" for lists, and kind "confirm_payment" for the final summary:',
  '*_proceed_to_payment only works after the user has tapped "Proceed to payment" in the browser. Never enter payment details.',
].join(' ');

const server = new McpServer({ name: manifests.length === 1 ? derive(manifests[0]!).serverName : 'bus-booking', version: pkgVersion() }, { instructions: INSTRUCTIONS });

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
  /** Runs one stage with a "working on it" pill in the browser (it also makes any open question click-through while the automation clicks). */
  const working = async <T>(text: string, fn: (s: PlatformAdapter) => Promise<T>): Promise<T> => {
    const s = await getSession(m.id);
    s.assistant.setWorking(text);
    try { return await fn(s); } finally { s.assistant.setWorking(null); }
  };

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
  }, async a => run(async () => ({ buses: await working(`Searching ${a.from} → ${a.to}…`, s => s.search(a)) })));

  if (m.implemented.seats) server.registerTool(tool('seats'), {
    title: 'View seats for a departure time and select seats',
    description: 'Opens the seat map for the bus departing at the given time and selects the given seats. If several buses leave at that time it fails and lists them (category, route, fare): ASK THE USER which one, then call again with busChoice. Returns the available pickup and drop points: ASK THE USER to choose them; never guess.',
    inputSchema: {
      departureTime: z.string().describe(`e.g. "${m.examples.time}" or "16:30"`),
      seats: z.array(z.string()).min(1).describe(`Seat labels exactly as on the seat map, e.g. ["${m.examples.seat}"]`),
      busChoice: z.string().optional().describe('Only when several buses leave at that time: the category the USER chose (e.g. "VOLVO") or "#<index>" from the error\'s option list. Never guess it.'),
    },
  }, async ({ departureTime, seats, busChoice }) => run(async () => working('Opening the seat map and selecting your seats…', s => s.selectBusAndSeats(departureTime, seats, busChoice))));

  if (m.implemented.points) server.registerTool(tool('points'), {
    title: 'Choose pickup and drop points, then click Continue',
    description: 'Selects the pickup and drop points the user chose (text can be a unique substring) and clicks CONTINUE, which opens the passenger form. Returns the journey summary.',
    inputSchema: { pickup: z.string(), drop: z.string() },
  }, async ({ pickup, drop }) => run(async () => working('Setting pickup and drop points…', s => s.setPointsAndContinue(pickup, drop))));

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
  }, async ({ passengers, mobile, email, agreeToTerms }) => run(async () => working('Filling in passenger details…', s => s.fillPassengerDetails(passengers, { mobile, email }, agreeToTerms))));

  if (m.implemented.payment) server.registerTool(tool('payment'), {
    title: 'Click "Proceed To Payment" and hand over to the user',
    description: 'Click "Proceed To Payment", then stop. The browser stays open so the USER enters payment details and pays manually. Call only after the final summary was confirmed with kind "confirm_payment" (the user taps the button in the browser); otherwise this fails.',
    inputSchema: {
      userConfirmed: z.literal(true).describe('Must be true: the user explicitly approved the summary and total'),
    },
  }, async () => run(async () => {
    const s = await getSession(m.id);
    // Once questions went through the browser, the user's tap on "Proceed to payment" there is what authorises this (checked here, not by the AI).
    s.assistant.requirePaymentConfirmation(`${P}_ask_user`);
    const res = await working('Going to the payment page…', x => x.proceedToPayment());
    s.releaseToUser(); // from here on every dialog on the payment page is the user's to answer
    await s.assistant.handover();
    return res;
  }));

  // ---- talk to the user in the browser window ----------------------------------------------------------
  const ask = async () => { const s = await getSession(m.id); await s.openBrowser(); return s; };
  const answerNote = ' Returns {status:"answered", answer, optionValue?, via, language} or {status:"waiting", askId}: then call ' + `${P}_await_answer.`;

  server.registerTool(`${P}_ask_user`, {
    title: 'Ask the user one question in the browser (read aloud; voice, typed or tap answer)',
    description: 'Opens/focuses the booking browser, shows the question, reads it aloud and waits for the user to answer by voice, typing or tapping. Use it for EVERY question instead of asking in chat.' +
      ' kind "text": free answer. "choice": give options (buses, pickup/drop points, stations); the user taps or says one and optionValue is returned. "confirm": yes/no.' +
      ' "confirm_payment": the final summary (route, date, times, seats, pickup/drop, passengers, total fare incl. GST) as the question; the user must TAP "Proceed to payment", which is required before ' + `${P}_proceed_to_payment.` +
      ' Write the question in the language of the previous answer (default English).' + answerNote,
    inputSchema: {
      kind: z.enum(['text', 'choice', 'confirm', 'confirm_payment']).default('text'),
      question: z.string().min(1).max(1500).describe('What to ask, in the user\'s language. For confirm_payment: the full summary.'),
      options: z.array(z.object({
        label: z.string().min(1).max(200),
        value: z.string().max(200).optional().describe('Returned as optionValue; defaults to the label'),
        detail: z.string().max(200).optional().describe('Second line, e.g. fare and seats left'),
      })).max(40).optional().describe('Required for kind "choice"'),
      hint: z.string().max(500).optional().describe('Small helper text under the question'),
    },
  }, async a => run(async () => {
    if (a.kind === 'choice' && !a.options?.length) throw new Error('kind "choice" needs options.');
    if (a.kind === 'confirm_payment') {
      const stage = (await getSession(m.id)).currentStage; // checked before any browser is opened
      if (stage !== 'passenger_filled') throw new Error(`confirm_payment is only for the final summary, after the passenger details are filled (current stage: ${stage}).`);
    }
    return (await ask()).assistant.ask(a, ASK_WAIT_MS);
  }));

  server.registerTool(`${P}_ask_form`, {
    title: 'Show a form in the browser (per-field mic) and wait for the user to fill it',
    description: 'Opens/focuses the booking browser and shows one form: groups of fields, each with its own microphone button. Use it for several values at once: the search inputs (from, to, date, time, seat) and passenger details (per passenger: name, gender, age; then mobile, email, and a required "terms" checkbox the user ticks themselves).' +
      ' Field types: text, select (with options), number, tel (10-digit Indian mobile), email, checkbox. Validation happens in the browser. Mark a field required:true only if the booking needs it (name, gender, mobile, email, the Terms checkbox).' +
      (m.passengerForm.hasAgeField ? ' Age is required on this site.' : ` This site has NO age field on the passenger form: still ask for age, but as an optional field (required false), and tell the user it cannot be entered.`) + answerNote.replace('answer, optionValue?, via,', 'groups:[{title, values:{fieldId: value}}], via,'),
    inputSchema: {
      title: z.string().min(1).max(500).describe('Heading/question, in the user\'s language'),
      groups: z.array(z.object({
        title: z.string().min(1).max(200),
        fields: z.array(z.object({
          id: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,40}$/),
          label: z.string().min(1).max(200),
          type: z.enum(['text', 'select', 'number', 'tel', 'email', 'checkbox']),
          options: z.array(z.string().max(100)).max(40).optional().describe('For select'),
          required: z.boolean().optional().describe('Default FALSE (optional). Set true only for what the booking truly needs; never mark optional things required.'),
          hint: z.string().max(300).optional(),
          value: z.string().max(200).optional().describe('Prefill with what the user ALREADY told you (their name, age, seat...). They can edit it. Never invent values.'),
          latin: z.boolean().optional().describe('Default true: voice is recognised as English so names/emails reach the site in Latin letters'),
        })).min(1).max(20),
      })).min(1).max(12),
    },
  }, async a => run(async () => {
    for (const g of a.groups) {
      const ids = new Set<string>();
      for (const f of g.fields) {
        if (ids.has(f.id)) throw new Error(`Duplicate field id "${f.id}" in group "${g.title}".`);
        ids.add(f.id);
        if (f.type === 'select' && !f.options?.length) throw new Error(`Field "${f.id}" is a select and needs options.`);
      }
    }
    return (await ask()).assistant.askForm(a.title, a.groups, ASK_WAIT_MS);
  }));

  server.registerTool(`${P}_await_answer`, {
    title: 'Get the answer to the question that is still open in the browser',
    description: 'Call this when ' + `${P}_ask_user / ${P}_ask_form` + ' returned status "waiting". Waits for the user again. Never re-ask the question.',
    inputSchema: { askId: z.string().optional().describe('The askId from the waiting result') },
  }, async ({ askId }) => run(async () => (await getSession(m.id)).assistant.wait(askId, ASK_WAIT_MS)));

  server.registerTool(`${P}_notify`, {
    title: 'Show a message in the browser (optionally read aloud), without waiting',
    description: 'Tells the user something (an error, a heads-up, "your seat was taken") in the booking browser instead of in chat. Set speak=true to read it aloud. It does not wait for a reply: to get an answer use ' + `${P}_ask_user.`,
    inputSchema: { message: z.string().min(1).max(1500), speak: z.boolean().default(false) },
  }, async ({ message, speak }) => run(async () => { await (await ask()).assistant.notify(message, speak); return { shown: true }; }));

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
