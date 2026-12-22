// Try the browser assistant by hand, with NO AI tool: opens the real booking site in Chrome and asks you one question of each kind.
// Use it to check the microphone, read-aloud and languages on your machine.
//   npm run voice:demo -- [--platform tanna|gsrtc]
// It only opens the site's home page and shows the assistant panel. It books nothing and never clicks anything on the site.
import { parseArgs } from 'node:util';
import { createSession } from '../src/platform-loader.js';
import type { AskOutcome } from '../src/types.js';

const { values: a } = parseArgs({ options: { platform: { type: 'string', short: 'p' } } });
const id = a.platform ?? 'tanna';
const WAIT = 10 * 60_000;

const session = await createSession(id);
const show = (label: string, o: AskOutcome) => console.log(`${label}: ${JSON.stringify(o)}`);

try {
  console.log(`Opening ${id} in Chrome. Answer in the browser window (mic, typing or tapping). Ctrl+C to stop.\n`);
  await session.openBrowser();
  const A = session.assistant;

  show('1. text  ', await A.ask({ kind: 'text', question: 'Which city are you leaving from?', hint: 'Try the mic: say "Ahmedabad".' }, WAIT));
  show('2. choice', await A.ask({
    kind: 'choice', question: 'Several buses leave at 6 AM. Which one do you want?',
    options: [{ label: 'VOLVO AC Seater', value: '#0', detail: 'Rs.450, 12 seats left' }, { label: 'EXPRESS Non-AC', value: '#1', detail: 'Rs.300, 20 seats left' }],
  }, WAIT));
  show('3. form  ', await A.askForm('Passenger details', [
    { title: 'Passenger 1 (seat 19)', fields: [
      { id: 'name', label: 'Full name', type: 'text', required: true },
      { id: 'gender', label: 'Gender', type: 'select', options: ['Male', 'Female', 'Other'], required: true },
      { id: 'age', label: 'Age', type: 'number' },
    ] },
    { title: 'Contact', fields: [
      { id: 'mobile', label: 'Mobile number', type: 'tel', required: true, hint: 'Try: "nine eight double seven ..."' },
      { id: 'email', label: 'Email', type: 'email', required: true, hint: 'Try: "john dot smith at the rate gmail dot com"' },
      { id: 'terms', label: 'I agree to the Terms & Conditions', type: 'checkbox', required: true },
    ] },
  ], WAIT));
  show('4. payment', await A.ask({ kind: 'confirm_payment', question: 'DEMO ONLY: nothing will be booked.\nAhmedabad -> Rajkot, 6:00 AM, seat 19, Rs.450 incl. GST.\nProceed to payment?' }, WAIT));
  await A.handover();
  console.log('\nDone. The handover message was shown. Close the browser window to exit.');
  await new Promise<void>(resolve => session.onClose(resolve));
} finally {
  await session.close();
}
