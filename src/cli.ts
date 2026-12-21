import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { existsSync, readFileSync } from 'node:fs';
import { BookingSession } from './booker.js';
import type { Passenger } from './types.js';

const { values: a } = parseArgs({
  options: {
    from: { type: 'string' }, to: { type: 'string' }, date: { type: 'string' },
    time: { type: 'string' }, seat: { type: 'string', multiple: true },
    help: { type: 'boolean', short: 'h' },
  },
});
if (a.help) {
  console.log('Usage: npm run cli -- --from <city> --to <city> --date <YYYY-MM-DD> --time "4:30 PM" --seat 19 [--seat 20]\nMissing values are asked interactively. Stops at the payment page; you pay manually.');
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q: string, def?: string) => ((await rl.question(def ? `${q} [${def}]: ` : `${q}: `)).trim() || def || '');
const pickFrom = async (label: string, options: string[]) => {
  options.forEach((o, i) => console.log(`  ${i + 1}. ${o}`));
  for (;;) {
    const n = Number(await ask(`${label} (number)`));
    if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1]!;
  }
};

// optional, git-ignored convenience defaults (see profile.example.json)
const profile = existsSync('profile.json') ? JSON.parse(readFileSync('profile.json', 'utf8')) as Record<string, string> : {};

const s = new BookingSession();
try {
  const from = a.from ?? await ask('From city');
  const to = a.to ?? await ask('To city');
  const date = a.date ?? await ask('Date (YYYY-MM-DD)');
  const time = a.time ?? await ask('Departure time (e.g. 4:30 PM)');
  const seats = a.seat ?? (await ask('Seat(s), comma separated')).split(',').map(x => x.trim()).filter(Boolean);

  console.log('\nSearching...');
  const buses = await s.search({ from, to, date });
  if (!buses.length) throw new Error('No buses found for that search.');
  buses.forEach(b => console.log(`  ${b.departureTime} -> ${b.arrivalTime}  ${b.busType}  from Rs.${b.fromPrice ?? '?'}  ${b.seatsAvailable ?? '?'} seats`));

  const pts = await s.selectBusAndSeats(time, seats);
  console.log(`\nSeat(s) ${pts.selectedSeats.join(', ')} selected.\nPickup points:`);
  const pickup = await pickFrom('Pickup', pts.pickupPoints);
  console.log('Drop points:');
  const drop = await pickFrom('Drop', pts.dropPoints);
  await s.setPointsAndContinue(pickup, drop);

  console.log('\nPassenger details');
  const passengers: Passenger[] = [];
  for (const [i, seat] of seats.entries()) {
    const name = await ask(`Passenger ${i + 1} name (seat ${seat})`, i === 0 ? profile.name : undefined);
    const g = (await ask('Gender (Male/Female/Other)', i === 0 ? profile.gender : undefined)).toLowerCase();
    const gender = g.startsWith('f') ? 'Female' : g.startsWith('o') ? 'Other' : 'Male';
    const age = Number(await ask('Age (the site has no age field; recorded only)', '')) || undefined;
    passengers.push({ name, gender, age });
  }
  const mobile = await ask('Mobile (10 digits)', profile.mobile);
  const email = await ask('Email', profile.email);
  const agree = /^y/i.test(await ask('Agree to Terms & Conditions? (y/n)', 'n'));

  const { summary, warnings } = await s.fillPassengerDetails(passengers, { mobile, email }, agree);
  warnings.forEach(w => console.log(`! ${w}`));
  console.log(`\n${summary}\n`);
  if (!agree) throw new Error('Terms not accepted: stopping before payment.');
  if (!/^y/i.test(await ask('Proceed to payment? (y/n)', 'n'))) throw new Error('Cancelled by user.');

  const res = await s.proceedToPayment();
  console.log(`\n${res.message}\nClose the browser window when you are done.`);
  rl.close();
  await new Promise<void>(resolve => s.onClose(resolve)); // keep the browser alive for manual payment
} catch (e) {
  console.error(`\n${(e as Error).message}`);
  rl.close();
  await s.close();
  process.exitCode = 1;
}
