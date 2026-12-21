// Drives the MCP server over stdio against the live site with DUMMY data, headless.
// Stops after filling the form. It never calls tanna_proceed_to_payment.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const transport = new StdioClientTransport({ command: 'npx', args: ['tsx', 'src/mcp-server.ts'], env: { ...process.env as Record<string, string>, BUS_HEADLESS: '1' } });
const client = new Client({ name: 'smoke', version: '0' });
await client.connect(transport);

const call = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] };
  const text = r.content[0]!.text;
  console.log(`\n# ${name} ${r.isError ? '(ERROR)' : ''}\n${text.slice(0, 700)}`);
  return { isError: !!r.isError, text };
};

console.log('tools:', (await client.listTools()).tools.map(t => t.name).join(', '));
const d = new Date(); d.setDate(d.getDate() + 4);
const date = d.toISOString().slice(0, 10);

const s = await call('tanna_search_buses', { from: 'Ahmedabad', to: 'Bhavnagar', date });
const buses = JSON.parse(s.text).buses as { departureTime: string; busType: string }[];
if (!buses.length) throw new Error('no buses');

// error paths
await call('tanna_select_bus_and_seats', { departureTime: '3:07 AM', seats: ['1'] });
await call('tanna_fill_passenger_details', { passengers: [{ name: 'x', gender: 'Male' }], mobile: '1', email: 'x', agreeToTerms: true }); // wrong stage

// happy path: first bus that is a seater, first free seat
const bus = buses[0]!;
const probe = await call('tanna_select_bus_and_seats', { departureTime: bus.departureTime, seats: ['ZZ'] });
const free = /Free seats: ([^.]*)\./.exec(probe.text)?.[1]?.split(',')[0]?.trim();
if (!free) throw new Error('could not find a free seat');
const sel = JSON.parse((await call('tanna_select_bus_and_seats', { departureTime: bus.departureTime, seats: [free] })).text);
await call('tanna_set_points_and_continue', { pickup: sel.pickupPoints[0].replace(/^\d+:\d+ [AP]M/, '').trim().slice(0, 12), drop: sel.dropPoints[0].replace(/^[\d-]+\w* \d+:\d+ [AP]M/, '').trim().slice(0, 12) });
await call('tanna_fill_passenger_details', { passengers: [{ name: 'Test Passenger', gender: 'Female', age: 30 }], mobile: '9999999999', email: 'test@example.com', agreeToTerms: true });
await call('tanna_status');
await call('tanna_cancel');
await client.close();
console.log('\nSMOKE TEST DONE (payment never clicked)');
