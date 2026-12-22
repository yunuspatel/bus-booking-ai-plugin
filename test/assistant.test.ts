// Drives the REAL overlay in headless Chrome against a tiny local page: typed answers, long-poll, reload, form, payment gate, host allow-list.
// Speech cannot be automated (no microphone), so voice is covered by unit tests of the normaliser and by the manual checklist in the README.
//   npm run test:assistant
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { Assistant } from '../src/assistant/bridge.js';
import { BaseSession } from '../src/session.js';

let server: Server;
let browser: Browser | undefined;
let port = 0;
let launchError = '';

// Top-level await: the `skip` option of each test is evaluated when it is registered, so the browser must exist by then.
// `/?trap` imitates a Bootstrap-style modal: it pulls keyboard focus back to itself whenever something outside it gets focus (Tanna's passenger modal does this).
const TRAP = '<div id="modal" tabindex="-1">Customer Information</div><script>document.addEventListener("focusin",function(e){var m=document.getElementById("modal");if(!m.contains(e.target))m.focus();});</script>';
server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><meta charset=utf-8><title>site</title><body><h1>Booking site</h1><button id="underneath">underneath</button>${req.url?.includes('trap') ? TRAP : ''}</body>`); });
await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
port = (server.address() as AddressInfo).port;
try { browser = await chromium.launch({ channel: 'chrome', headless: true }); }
catch { try { browser = await chromium.launch({ headless: true }); } catch (e) { launchError = (e as Error).message.split('\n')[0]!; } }
after(async () => { await browser?.close(); server.close(); });

let mutation = 0;
async function setup(path = '/'): Promise<{ a: Assistant; page: Page; ctx: BrowserContext }> {
  const ctx = await browser!.newContext({ viewport: { width: 1000, height: 700 } });
  const a = new Assistant({ allowedHost: '127.0.0.1', getMutation: () => mutation, openShadow: true });
  await a.attach(ctx);
  const page = await ctx.newPage();
  a.bindPage(page);
  await page.goto(`http://127.0.0.1:${port}${path}`);
  return { a, page, ctx };
}
const skipIfNoBrowser = () => (browser ? false : `no browser: ${launchError}`);

test('typed answer comes back with the language', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const p = a.ask({ kind: 'text', question: 'Which city are you leaving from?' }, 10_000);
  await page.getByText('Which city are you leaving from?').waitFor();
  await page.getByPlaceholder('Or type your answer here').fill('Surat');
  await page.getByRole('button', { name: 'Send' }).click();
  assert.deepEqual(await p, { status: 'answered', answer: 'Surat', optionValue: undefined, via: 'typed', language: 'en-IN' });
  await ctx.close();
});

test('typing works even when the site traps keyboard focus in its own modal', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup('/?trap');
  const p = a.askForm('Passenger details', [{ title: 'Seat 6', fields: [
    { id: 'name', label: 'Full name', type: 'text', required: true },
    { id: 'age', label: 'Age', type: 'number' },
  ] }], 10_000);
  await page.getByText('Seat 6').waitFor();
  await page.getByLabel('Full name *').click();
  await page.keyboard.type('Asha Shah'); // a stolen focus would lose every key after the first
  await page.getByRole('textbox', { name: 'Age', exact: true }).click();
  await page.keyboard.type('28');
  assert.equal(await page.getByLabel('Full name *').inputValue(), 'Asha Shah');
  assert.equal(await page.getByRole('textbox', { name: 'Age', exact: true }).inputValue(), '28');
  await page.getByRole('button', { name: 'Continue' }).click();
  const r = await p;
  assert.deepEqual(r.status === 'answered' && r.groups, [{ title: 'Seat 6', values: { name: 'Asha Shah', age: '28' } }]);
  await ctx.close();
});

test('long-poll: waiting, then await_answer; a second question is refused while one is open', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const first = await a.ask({ kind: 'text', question: 'Name?' }, 200);
  assert.equal(first.status, 'waiting');
  const askId = first.status === 'waiting' ? first.askId : '';
  await assert.rejects(a.ask({ kind: 'text', question: 'Another?' }, 100), /still open/);
  const again = a.wait(askId, 10_000);
  await page.getByPlaceholder('Or type your answer here').fill('Asha');
  await page.keyboard.press('Enter');
  const done = await again;
  assert.equal(done.status, 'answered');
  assert.equal(done.status === 'answered' && done.answer, 'Asha');
  await ctx.close();
});

test('choice: tapping an option returns its value', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const p = a.ask({ kind: 'choice', question: 'Which bus?', options: [{ label: 'VOLVO 06:00', value: '#0', detail: 'Rs.450' }, { label: 'EXPRESS 06:00', value: '#1', detail: 'Rs.300' }] }, 10_000);
  await page.getByRole('button', { name: /EXPRESS 06:00/ }).click();
  const r = await p;
  assert.equal(r.status === 'answered' && r.optionValue, '#1');
  assert.equal(r.status === 'answered' && r.via, 'tap');
  await ctx.close();
});

test('choice: a typed label is matched to its option, an ambiguous one is not', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const opts = [{ label: 'Ahmedabad Gita Mandir' }, { label: 'Ahmedabad Paldi' }, { label: 'Rajkot Busport' }];
  let p = a.ask({ kind: 'choice', question: 'Pickup?', options: opts }, 10_000);
  await page.getByPlaceholder('Or type your answer here').fill('rajkot');
  await page.keyboard.press('Enter');
  let r = await p;
  assert.equal(r.status === 'answered' && r.optionValue, 'Rajkot Busport');
  p = a.ask({ kind: 'choice', question: 'Pickup again?', options: opts }, 10_000);
  await page.getByText('Pickup again?').waitFor();
  await page.getByPlaceholder('Or type your answer here').fill('ahmedabad');
  await page.keyboard.press('Enter');
  r = await p;
  assert.equal(r.status === 'answered' && r.optionValue, undefined); // two matches: the AI must ask again, nothing is guessed
  assert.equal(r.status === 'answered' && r.answer, 'ahmedabad');
  await ctx.close();
});

test('the open question survives a page reload', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const p = a.ask({ kind: 'text', question: 'Seat number?' }, 10_000);
  await page.getByText('Seat number?').waitFor();
  await page.reload();
  await page.getByText('Seat number?').waitFor();
  await page.getByPlaceholder('Or type your answer here').fill('19');
  await page.getByRole('button', { name: 'Send' }).click();
  const r = await p;
  assert.equal(r.status === 'answered' && r.answer, '19');
  await ctx.close();
});

test('form: validates, then returns every group', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const p = a.askForm('Passenger details', [
    { title: 'Passenger 1 (seat 19)', fields: [
      { id: 'name', label: 'Full name', type: 'text', required: true },
      { id: 'gender', label: 'Gender', type: 'select', options: ['Male', 'Female'], required: true },
      { id: 'age', label: 'Age', type: 'number', required: true },
    ] },
    { title: 'Contact', fields: [
      { id: 'mobile', label: 'Mobile', type: 'tel', required: true },
      { id: 'email', label: 'Email', type: 'email', required: true },
      { id: 'terms', label: 'I agree to the Terms', type: 'checkbox', required: true },
    ] },
  ], 10_000);
  await page.getByText('Passenger 1 (seat 19)').waitFor();
  await page.getByRole('button', { name: 'Continue' }).click(); // empty: must not submit
  await page.getByText('Please fix the highlighted fields.').waitFor();
  await page.getByLabel('Full name *').fill('Asha Shah');
  await page.getByRole('radio', { name: 'Female' }).click(); // few options: tap-chips, not a native dropdown
  await page.getByLabel('Age *').fill('34');
  await page.getByLabel('Mobile *').fill('12345'); // invalid
  await page.getByLabel('Email *').fill('asha@example.com');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('Enter a 10-digit mobile number').waitFor();
  await page.getByLabel('Mobile *').fill('9876543210');
  await page.getByRole('button', { name: 'Continue' }).click(); // Terms still unticked
  await page.getByText('Required').first().waitFor();
  await page.getByLabel('I agree to the Terms').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  const r = await p;
  assert.equal(r.status, 'answered');
  assert.deepEqual(r.status === 'answered' && r.groups, [
    { title: 'Passenger 1 (seat 19)', values: { name: 'Asha Shah', gender: 'Female', age: '34' } },
    { title: 'Contact', values: { mobile: '9876543210', email: 'asha@example.com', terms: true } },
  ]);
  await ctx.close();
});

test('form: values the AI already knew are prefilled (and editable), so the user only completes the rest', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const p = a.askForm('Passenger details', [
    { title: 'Seat 8 passenger', fields: [
      { id: 'name', label: 'Full name', type: 'text', value: 'Asha Shah', required: true },
      { id: 'gender', label: 'Gender', type: 'select', options: ['Male', 'Female'], value: 'Male', required: true },
      { id: 'age', label: 'Age', type: 'number' },
    ] },
  ], 10_000);
  await page.getByText('Seat 8 passenger').waitFor();
  assert.equal(await page.getByLabel('Full name *').inputValue(), 'Asha Shah');
  assert.equal(await page.getByRole('radio', { name: 'Male', exact: true }).getAttribute('aria-checked'), 'true');
  assert.equal(await page.locator('.field.pre').count(), 2); // both known fields are marked
  await page.getByRole('textbox', { name: 'Age', exact: true }).fill('28'); // the only thing left to type
  await page.getByRole('button', { name: 'Continue' }).click();
  const r = await p;
  assert.deepEqual(r.status === 'answered' && r.groups, [{ title: 'Seat 8 passenger', values: { name: 'Asha Shah', gender: 'Male', age: '28' } }]);
  await ctx.close();
});

test('form: the Continue button stays visible in a short window and a long form scrolls inside the panel', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  await page.setViewportSize({ width: 1000, height: 420 });
  void a.askForm('Long form', [1, 2, 3].map(n => ({ title: `Passenger ${n}`, fields: [
    { id: 'name', label: 'Full name', type: 'text' }, { id: 'age', label: 'Age', type: 'number' },
  ] })), 10_000).catch(() => undefined);
  await page.getByText('Passenger 3').waitFor({ state: 'attached' });
  const box = await page.getByRole('button', { name: 'Continue' }).boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= 420, `Continue must be inside the 420px window (was at y=${box?.y})`);
  const panel = await page.locator('.panel').boundingBox();
  assert.ok(panel && panel.y >= 0 && panel.y + panel.height <= 420, 'the panel must fit inside the window');
  a.reset();
  await ctx.close();
});

test('optional fields (the default) can stay empty; a wrong value in an optional field is still caught', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const p = a.askForm('Details', [{ title: 'Seat 6', fields: [
    { id: 'name', label: 'Full name', type: 'text', required: true },
    { id: 'age', label: 'Age (not needed on this site)', type: 'number' },
    { id: 'alt', label: 'Alternate mobile', type: 'tel' },
  ] }], 10_000);
  await page.getByText('Seat 6').waitFor();
  assert.equal(await page.getByText('Full name *').count(), 1);
  assert.equal(await page.getByText('Age (not needed on this site) *').count(), 0, 'optional fields must not show a required star');
  await page.getByRole('textbox', { name: 'Alternate mobile', exact: true }).fill('123');
  await page.getByLabel('Full name *').fill('Asha');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('Enter a 10-digit mobile number').waitFor(); // filled-in optional value is still validated
  await page.getByRole('textbox', { name: 'Alternate mobile', exact: true }).fill('');
  await page.getByRole('button', { name: 'Continue' }).click(); // empty optional fields do not block
  const r = await p;
  assert.deepEqual(r.status === 'answered' && r.groups, [{ title: 'Seat 6', values: { name: 'Asha', age: '', alt: '' } }]);
  await ctx.close();
});

test('read-aloud stops as soon as the user types, taps or sends', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  await page.evaluate(() => { // count cancel() calls: that is what "stop talking" does
    const w = window as unknown as { __cancels: number };
    w.__cancels = 0;
    const orig = speechSynthesis.cancel.bind(speechSynthesis);
    speechSynthesis.cancel = () => { w.__cancels++; orig(); };
  });
  const cancels = () => page.evaluate(() => (window as unknown as { __cancels: number }).__cancels);
  const p = a.ask({ kind: 'text', question: 'A long question that is being read aloud?' }, 10_000);
  await page.getByText('A long question').waitFor();
  const afterShow = await cancels();
  await page.getByPlaceholder('Or type your answer here').click();
  await page.keyboard.type('S');
  assert.ok(await cancels() > afterShow, 'typing must stop the voice');
  const beforeSend = await cancels();
  await page.keyboard.press('Enter');
  await p;
  await page.waitForFunction(n => (window as unknown as { __cancels: number }).__cancels > n, beforeSend);
  await ctx.close();
});

test('payment button ignores a stray tap right after it appears, then works', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  mutation = 11;
  let settled = false;
  const p = a.ask({ kind: 'confirm_payment', question: 'Rs.380. Proceed?' }, 10_000).then(r => { settled = true; return r; });
  const btn = page.getByRole('button', { name: /Proceed to payment/ });
  await btn.waitFor();
  assert.equal(await btn.isDisabled(), true, 'locked at first');
  await btn.click({ force: true }); // a tap during the lock does nothing
  await page.waitForTimeout(300);
  assert.equal(settled, false);
  await page.getByRole('button', { name: 'Proceed to payment', exact: true }).click(); // auto-waits until it unlocks
  const r = await p;
  assert.equal(r.status === 'answered' && r.optionValue, 'proceed');
  await ctx.close();
});

test('language switch is remembered and reported with the answer', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const p = a.ask({ kind: 'text', question: 'Name?' }, 10_000);
  await page.getByText('Name?').waitFor();
  await page.getByLabel('Language').selectOption('hi-IN');
  await page.getByPlaceholder('या यहाँ टाइप करें').fill('आशा');
  await page.getByRole('button', { name: 'भेजें' }).click();
  const r = await p;
  assert.equal(r.status === 'answered' && r.language, 'hi-IN');
  assert.equal(a.language, 'hi-IN');
  await ctx.close();
});

test('payment gate: only a real tap on "Proceed to payment" authorises, once, for this booking state', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  mutation = 5;
  // not used yet: the older chat-based confirmation still applies
  a.requirePaymentConfirmation('x_ask_user');
  const p = a.ask({ kind: 'confirm_payment', question: 'Ahmedabad -> Rajkot, seat 19, Rs.450. Proceed?' }, 10_000);
  await page.getByText('Rs.450').waitFor();
  const askId = await page.evaluate(() => 0).then(() => (a as unknown as { pending: { id: string } }).pending.id);

  // A script (or a spoken yes) cannot authorise: untrusted taps and voice are ignored, the question stays open.
  const spoof = (extra: Record<string, unknown>) => page.evaluate(
    m => (window as unknown as { __busCall: (m: unknown) => Promise<unknown> }).__busCall(m),
    { t: 'answer', askId, answer: 'proceed', optionValue: 'proceed', lang: 'en-IN', ...extra });
  assert.deepEqual(await spoof({ via: 'tap', trusted: false }), { ok: false });
  assert.deepEqual(await spoof({ via: 'voice', trusted: true }), { ok: false });
  assert.throws(() => a.requirePaymentConfirmation('x_ask_user'), /not confirmed payment in the browser/);

  await page.getByRole('button', { name: 'Proceed to payment' }).click(); // a real, trusted click
  const r = await p;
  assert.equal(r.status === 'answered' && r.optionValue, 'proceed');
  a.requirePaymentConfirmation('x_ask_user'); // passes once...
  assert.throws(() => a.requirePaymentConfirmation('x_ask_user'), /not confirmed payment in the browser/); // ...and is consumed

  // a change to the booking after the tap invalidates it
  const p2 = a.ask({ kind: 'confirm_payment', question: 'Again?' }, 10_000);
  await page.getByText('Again?').waitFor();
  await page.getByRole('button', { name: 'Proceed to payment' }).click();
  await p2;
  mutation++;
  assert.throws(() => a.requirePaymentConfirmation('x_ask_user'), /not confirmed payment in the browser/);
  await ctx.close();
});

test('"Not yet" on the payment summary is an ordinary answer and confirms nothing', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const p = a.ask({ kind: 'confirm_payment', question: 'Proceed?' }, 10_000);
  await page.getByRole('button', { name: 'Not yet' }).click();
  const r = await p;
  assert.equal(r.status === 'answered' && r.optionValue, 'no');
  assert.throws(() => a.requirePaymentConfirmation('x_ask_user'), /not confirmed payment in the browser/);
  await ctx.close();
});

test('overlay and bridge do nothing on any other host (e.g. a payment gateway)', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  void a.ask({ kind: 'text', question: 'Secret question?' }, 10_000).catch(() => undefined);
  await page.getByText('Secret question?').waitFor();
  await page.goto(`http://localhost:${port}/`); // same server, different hostname
  assert.equal(await page.locator('#__bus_assistant').count(), 0);
  const hello = await page.evaluate(() => (window as unknown as { __busCall: (m: unknown) => Promise<unknown> }).__busCall({ t: 'hello' }));
  assert.equal(hello, null, 'the binding must refuse pages outside the booking host');
  const answer = await page.evaluate(() => (window as unknown as { __busCall: (m: unknown) => Promise<unknown> }).__busCall({ t: 'answer', askId: 'x', answer: 'hi', via: 'typed' }));
  assert.equal(answer, null);
  a.reset();
  await ctx.close();
});

test('the overlay never blocks the automation: while "working" an open question is click-through', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  void a.ask({ kind: 'text', question: 'Pending?' }, 10_000).catch(() => undefined);
  await page.getByText('Pending?').waitFor();
  a.setWorking('Opening the seat map…');
  await page.getByText('Opening the seat map…').waitFor();
  const pe = await page.locator('.panel').evaluate(e => getComputedStyle(e).pointerEvents);
  assert.equal(pe, 'none');
  a.setWorking(null);
  a.reset();
  await ctx.close();
});

test('handover shows a final message and then removes the overlay', { skip: skipIfNoBrowser() }, async () => {
  const { a, page, ctx } = await setup();
  const p = a.ask({ kind: 'text', question: 'x?' }, 10_000);
  await page.getByPlaceholder('Or type your answer here').fill('y');
  await page.keyboard.press('Enter');
  await p;
  await a.handover();
  await page.getByText('✅ Payment page is ready').waitFor();
  await a.disable();
  await page.waitForFunction(() => !document.getElementById('__bus_assistant'));
  await ctx.close();
});

test('after the hand-over to payment a dialog stays open for the user instead of being dismissed', { skip: skipIfNoBrowser() }, async () => {
  // A confirm() that gets dismissed is "Cancel": the user's own click on Pay would silently do nothing.
  class Probe extends BaseSession { constructor() { super('tanna', { headless: true }); } async page_() { return this.ensurePage(); } }
  const s = new Probe();
  try {
    const page = await s.page_();
    await page.goto(`http://127.0.0.1:${port}/`);
    const trigger = () => page.evaluate(() => { const w = window as unknown as { __r?: unknown }; w.__r = 'pending'; setTimeout(() => { w.__r = confirm('Proceed?'); }, 0); });
    const read = () => Promise.race([page.evaluate(() => (window as unknown as { __r?: unknown }).__r), new Promise(r => setTimeout(() => r('BLOCKED'), 1200))]);
    await trigger();
    assert.equal(await read(), false, 'during the booking, with nobody listening, dialogs are dismissed (known Playwright behaviour)');
    s.releaseToUser();
    await trigger();
    assert.equal(await read(), 'BLOCKED', 'after release the dialog must stay open so the person can answer it');
  } finally { await s.close(); }
});
