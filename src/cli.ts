#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { existsSync, readFileSync } from 'node:fs';
import { createSession } from './platform-loader.js';
import { derive, loadAllManifests, loadManifest } from './manifest.js';
import type { Passenger } from './types.js';

const { values: a } = parseArgs({
  options: {
    platform: { type: 'string', short: 'p' },
    from: { type: 'string' }, to: { type: 'string' }, date: { type: 'string' },
    time: { type: 'string' }, seat: { type: 'string', multiple: true }, bus: { type: 'string' },
    'single-lady': { type: 'boolean' }, list: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  },
});

const usable = loadAllManifests().filter(m => derive(m).usable);
const describe = (m: (typeof usable)[number]) =>
  `${m.id.padEnd(8)} ${m.name} (${derive(m).host}) [${m.status}: ${derive(m).stages.join(' > ')}]`;

if (a.help || a.list) {
  if (a.help) {
    console.log('Usage: npm run cli -- --platform <id> --from <place> --to <place> --date <YYYY-MM-DD> --time "4:30 PM" --seat 19 [--seat 20] [--bus VOLVO] [--single-lady]');
    console.log('       npm run book:<id> -- --from ... (same, platform preselected)\nMissing values are asked interactively. Stops at the payment page; you pay manually.\n');
  }
  console.log('Platforms:\n' + usable.map(m => '  ' + describe(m)).join('\n'));
  process.exit(0);
}

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q: string, def?: string) => ((await rl.question(def ? `${q} [${def}]: ` : `${q}: `)).trim() || def || '');
const pickIndex = async (label: string, options: string[]) => {
  options.forEach((o, i) => console.log(`  ${i + 1}. ${o}`));
  for (;;) {
    const n = Number(await ask(`${label} (number)`));
    if (Number.isInteger(n) && n >= 1 && n <= options.length) return n - 1;
  }
};
const pickFrom = async (label: string, options: string[]) => options[await pickIndex(label, options)]!;

// optional, git-ignored convenience defaults (see profile.example.json)
const profile = existsSync('profile.json') ? JSON.parse(readFileSync('profile.json', 'utf8')) as Record<string, string> : {};

let session: Awaited<ReturnType<typeof createSession>> | undefined;
try {
  if (usable.length === 0) throw new Error('No platform is ready yet. Onboard one with the onboard-platform skill (see README).');
  let id = a.platform;
  if (!id) {
    if (usable.length === 1) id = usable[0]!.id;
    else { console.log('Which platform?'); id = usable[await pickIndex('Platform', usable.map(describe))]!.id; }
  }
  const m = loadManifest(id);
  const d = derive(m);
  if (!d.usable) throw new Error(`${m.name} has no automated steps yet.`);
  const place = m.places.granularity; // "city" | "station"
  session = await createSession(id);
  const s = session;

  /** Draft platforms end early. Keep the window open so the user can carry on by hand. */
  const handOff = async (lastStage: string) => {
    console.log(`\nAutomation for ${m.name} ends after "${lastStage}" (draft platform; still to automate: ${d.missing.join(', ')}).`);
    console.log(`The browser window is yours: continue manually at ${m.baseUrl}. Close the window when you are done.`);
    rl.close();
    await new Promise<void>(resolve => s.onClose(resolve));
  };

  console.log(`\n${m.name}${m.status === 'draft' ? ' (DRAFT: partly automated)' : ''}`);
  const from = a.from ?? await ask(`From ${place}`, undefined);
  const to = a.to ?? await ask(`To ${place}`);
  const date = a.date ?? await ask('Date (YYYY-MM-DD)');
  const singleLady = m.features.singleLady
    ? (a['single-lady'] ?? /^y/i.test(await ask('Single lady (one woman travelling alone, 1 seat)? (y/n)', 'n')))
    : undefined;
  const wantsSeats = m.implemented.seats;
  const time = wantsSeats ? (a.time ?? await ask(`Departure time (e.g. ${m.examples.time})`)) : '';
  const seats = wantsSeats ? (a.seat ?? (await ask(`Seat(s), comma separated (e.g. ${m.examples.seat})`)).split(',').map(x => x.trim()).filter(Boolean)) : [];

  console.log('\nSearching...');
  const buses = await s.search({ from, to, date, singleLady });
  if (!buses.length) throw new Error('No buses found for that search.');
  buses.forEach(b => console.log(`  ${b.departureTime} -> ${b.arrivalTime}  ${b.busType}  from Rs.${b.fromPrice ?? '?'}  ${b.seatsAvailable ?? '?'} seats`));
  if (!m.implemented.seats) { await handOff('search'); process.exit(0); }

  // Several buses can leave at the same time: show them and let the USER choose; never pick for them.
  const pts = await s.selectBusAndSeats(time, seats, a.bus).catch(async (e: Error) => {
    if (!/^Several buses/.test(e.message)) throw e;
    console.log(`\n${e.message}`);
    return s.selectBusAndSeats(time, seats, await ask('Which bus? (category such as VOLVO, or #index)'));
  });
  console.log(`\nSeat(s) ${pts.selectedSeats.join(', ')} selected.`);
  if (!m.implemented.points) { await handOff('seats'); process.exit(0); }
  console.log('Pickup points:');
  const pickup = await pickFrom('Pickup', pts.pickupPoints);
  console.log('Drop points:');
  const drop = await pickFrom('Drop', pts.dropPoints);
  await s.setPointsAndContinue(pickup, drop);
  if (!m.implemented.passenger) { await handOff('points'); process.exit(0); }

  console.log('\nPassenger details');
  const passengers: Passenger[] = [];
  for (const [i, seat] of seats.entries()) {
    const name = await ask(`Passenger ${i + 1} name (seat ${seat})`, i === 0 ? profile.name : undefined);
    const g = (await ask(`Gender (${m.passengerForm.genders.join('/')})`, i === 0 ? profile.gender : undefined)).toLowerCase();
    const gender = g.startsWith('f') ? 'Female' : g.startsWith('o') ? 'Other' : 'Male';
    const age = Number(await ask(m.passengerForm.hasAgeField ? 'Age' : 'Age (the site has no age field; recorded only)', '')) || undefined;
    passengers.push({ name, gender, age });
  }
  const mobile = await ask('Mobile (10 digits)', profile.mobile);
  const email = await ask('Email', profile.email);
  const agree = /^y/i.test(await ask('Agree to Terms & Conditions? (y/n)', 'n'));

  const { summary, warnings } = await s.fillPassengerDetails(passengers, { mobile, email }, agree);
  warnings.forEach(w => console.log(`! ${w}`));
  console.log(`\n${summary}\n`);
  if (!agree) throw new Error('Terms not accepted: stopping before payment.');
  if (!m.implemented.payment) { await handOff('passenger details'); process.exit(0); }
  if (!/^y/i.test(await ask('Proceed to payment? (y/n)', 'n'))) throw new Error('Cancelled by user.');

  const res = await s.proceedToPayment();
  s.releaseToUser();
  console.log(`\n${res.message}\nClose the browser window when you are done.`);
  rl.close();
  await new Promise<void>(resolve => s.onClose(resolve)); // keep the browser alive for manual payment
} catch (e) {
  console.error(`\n${(e as Error).message}`);
  rl.close();
  await session?.close();
  process.exitCode = 1;
}
