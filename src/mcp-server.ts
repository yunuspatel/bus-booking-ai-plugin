import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BookingSession } from './booker.js';

// stdout is the MCP protocol channel: log to stderr only.
let session: BookingSession | undefined;
const getSession = () => (session ??= new BookingSession({ headless: process.env.BUS_HEADLESS === '1' }));

const server = new McpServer({ name: 'tanna-bus-booking', version: '0.1.0' });

const ok = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });
const run = async (fn: () => Promise<unknown>) => {
  try { return ok(await fn()); }
  catch (e) { return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] }; }
};

server.registerTool('tanna_search_buses', {
  title: 'Search buses on tannabus.in',
  description: 'Opens a visible browser, searches buses and returns the list (departure time, type, price, seats left). Starts a fresh booking flow.',
  inputSchema: {
    from: z.string().describe('Origin city, e.g. "Ahmedabad"'),
    to: z.string().describe('Destination city, e.g. "Bhavnagar"'),
    date: z.string().describe('Travel date, YYYY-MM-DD or DD-MM-YYYY'),
  },
}, args => run(async () => ({ buses: await getSession().search(args) })));

server.registerTool('tanna_select_bus_and_seats', {
  title: 'View seats for a departure time and select seats',
  description: 'Clicks "View Seats" for the bus departing at the given time and selects the given seats. Returns the available pickup and drop points: ASK THE USER to choose them; never guess.',
  inputSchema: {
    departureTime: z.string().describe('e.g. "4:30 PM" or "16:30"'),
    seats: z.array(z.string()).min(1).describe('Seat labels exactly as on the seat map, e.g. ["19"] or ["A","B"]'),
  },
}, ({ departureTime, seats }) => run(() => getSession().selectBusAndSeats(departureTime, seats)));

server.registerTool('tanna_set_points_and_continue', {
  title: 'Choose pickup and drop points, then click Continue',
  description: 'Selects the pickup and drop points the user chose (text can be a unique substring) and clicks CONTINUE, which opens the passenger form. Returns the journey summary.',
  inputSchema: {
    pickup: z.string(),
    drop: z.string(),
  },
}, ({ pickup, drop }) => run(() => getSession().setPointsAndContinue(pickup, drop)));

server.registerTool('tanna_fill_passenger_details', {
  title: 'Fill passenger + contact details and tick Terms',
  description: 'Fills one passenger per selected seat, plus mobile and email, and ticks the Terms checkbox only if agreeToTerms is true. Does NOT proceed to payment. Ask the user for every value first.',
  inputSchema: {
    passengers: z.array(z.object({
      name: z.string(),
      gender: z.enum(['Male', 'Female', 'Other']),
      age: z.number().int().min(1).max(120).optional().describe('Collected for the record; the site currently has no age field'),
    })).min(1),
    mobile: z.string().describe('10-digit Indian mobile number'),
    email: z.string(),
    agreeToTerms: z.boolean().describe('true only if the user said they agree to the Terms & Conditions'),
  },
}, ({ passengers, mobile, email, agreeToTerms }) => run(() => getSession().fillPassengerDetails(passengers, { mobile, email }, agreeToTerms)));

server.registerTool('tanna_proceed_to_payment', {
  title: 'Click "Proceed To Payment" and hand over to the user',
  description: 'Click "Proceed To Payment", then stop. The browser stays open so the USER enters payment details and pays manually. Call only after showing the user the final summary and total and getting an explicit yes.',
  inputSchema: {
    userConfirmed: z.literal(true).describe('Must be true: the user explicitly approved the summary and total in chat'),
  },
}, () => run(() => getSession().proceedToPayment()));

server.registerTool('tanna_status', {
  title: 'Booking flow status',
  description: 'Returns the current stage of the booking flow and whether the browser is open.',
  inputSchema: {},
}, () => run(async () => ({ stage: getSession().currentStage, browserOpen: getSession().isOpen })));

server.registerTool('tanna_cancel', {
  title: 'Abort and close the browser',
  description: 'Closes the browser and resets the flow. Do not call after tanna_proceed_to_payment unless the user asks: the user may be paying.',
  inputSchema: {},
}, () => run(async () => { await session?.close(); session = undefined; return { closed: true }; }));

// When the client goes away, close the browser we opened, unless the user is mid-payment
// (then the window is theirs: leave it open and let this process end with their window).
process.stdin.on('close', () => {
  if (session && session.currentStage === 'at_payment' && session.isOpen) { session.onClose(() => process.exit(0)); return; }
  void (session?.close() ?? Promise.resolve()).finally(() => process.exit(0));
});

await server.connect(new StdioServerTransport());
console.error('tanna-bus-booking MCP server ready');
