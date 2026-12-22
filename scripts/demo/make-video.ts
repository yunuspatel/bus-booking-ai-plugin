// Records the end-to-end demo video (docs/bus-booking-demo.webm).
//   npm run demo:video [-- --skip-checks] [-- --only tanna|gsrtc]
//
// What is REAL in the film: the MCP server (src/mcp-server.ts over stdio), the platform adapters (platforms/*/adapter.ts), the state machine,
// the payment gate and the in-browser assistant panel (questions, form, tap-to-confirm). What is SIMULATED, and said so on screen:
//   - the booking SITES: local copies of the page structure the adapters drive (scripts/demo/sites), served at the real hostnames inside the
//     recorded browser only; every other request is blocked, so nothing real is searched, held or paid;
//   - the AI model: a scripted MCP client that follows the playbook (playbook/core.md) call by call;
//   - the human: a script that taps/types in the panel like a user would.
// The checks listed on the last card are real assertions made during this run; a failed one makes the script exit non-zero.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chromium, type Browser, type CDPSession, type Locator, type Page } from 'playwright';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..', '..');
const { values: argv } = parseArgs({ options: { 'skip-checks': { type: 'boolean' }, only: { type: 'string' }, out: { type: 'string' } } });
const OUT = argv.out ?? join(root, 'docs', 'bus-booking-demo.webm');
const POSTER = OUT.replace(/\.webm$/, '-poster.jpg');
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const W = 1440, H = 810, FPS = 12;

// ---------------------------------------------------------------------------------------------------- checks (real assertions)
interface Check { platform: string; text: string; ok: boolean }
const checks: Check[] = [];
let currentPlatform = '';
function check(ok: boolean, text: string) {
  checks.push({ platform: currentPlatform, text, ok });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${text}`);
}

// ---------------------------------------------------------------------------------------------------- recorder
function findFfmpeg(): string {
  const base = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  const cands = [process.env.PLAYWRIGHT_BROWSERS_PATH, base, join(homedir(), '.cache', 'ms-playwright')].filter((x): x is string => !!x);
  for (const dir of cands) {
    if (!existsSync(dir)) continue;
    const found = spawnSync('sh', ['-c', `ls -d "${dir}"/ffmpeg-*/ffmpeg-* 2>/dev/null | grep -v -E '\\.(txt|md)$' | head -1`], { encoding: 'utf8' }).stdout.trim();
    if (found) return found;
  }
  throw new Error('Playwright ffmpeg not found. Run: npx playwright install ffmpeg');
}

class Recorder {
  private ff!: ChildProcess;
  private latest?: Buffer;
  private source: () => Promise<Buffer> = async () => { throw new Error('no source'); };
  private busy = false;
  private frames = 0;
  ok = 0;
  fail = 0;
  private t0 = 0;
  private timer?: NodeJS.Timeout;
  private done!: Promise<number>;
  constructor(private out: string) {}

  start() {
    this.ff = spawn(findFfmpeg(), ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0', '-an',
      '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '37', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-pix_fmt', 'yuv420p', '-f', 'webm', this.out],
      { stdio: ['pipe', 'inherit', 'inherit'] });
    this.done = new Promise(res => this.ff.on('close', c => res(c ?? 1)));
    this.ff.stdin!.on('error', () => undefined);
    this.t0 = Date.now();
    this.timer = setInterval(() => this.tick(), 1000 / FPS / 2);
  }
  /** Writes exactly as many frames as real time requires (repeating the newest one), so the film runs at true speed. */
  private tick() {
    if (!this.busy) {
      this.busy = true;
      const t = Date.now();
      Promise.race([this.source(), new Promise<Buffer>((_, rej) => setTimeout(() => rej(new Error('capture timeout')), 1500))]).then(b => { this.latest = b; this.ok++; if (process.env.DEMO_DEBUG && Date.now() - t > 400) console.log(`  [rec] slow capture ${Date.now() - t} ms`); },
        e => { this.fail++; if (process.env.DEMO_DEBUG && !/no page yet/.test(String(e))) console.log(`  [rec] capture failed after ${Date.now() - t} ms: ${String(e).split('\n')[0]}`); })
        .finally(() => { this.busy = false; });
    }
    const due = Math.floor(((Date.now() - this.t0) * FPS) / 1000);
    while (this.latest && this.frames < due) { this.ff.stdin!.write(this.latest); this.frames++; }
  }
  use(source: () => Promise<Buffer>) { this.source = source; }
  get frame(): Buffer | undefined { return this.latest; }
  async stop() {
    clearInterval(this.timer);
    this.ff.stdin!.end();
    const code = await this.done;
    if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
    if (process.env.DEMO_DEBUG) console.log(`  [rec] captures ok=${this.ok} failed=${this.fail} frames=${this.frames}`);
    return this.frames / FPS;
  }
}

// ---------------------------------------------------------------------------------------------------- title / chapter cards
let cardBrowser: Browser | undefined;
async function renderCard(body: string): Promise<Buffer> {
  cardBrowser ??= await chromium.launch({ channel: 'chrome', headless: true }).catch(() => chromium.launch({ headless: true }));
  const page = await cardBrowser.newPage({ viewport: { width: W, height: H } });
  await page.setContent(`<!doctype html><meta charset=utf-8><style>
    *{box-sizing:border-box}body{margin:0;width:${W}px;height:${H}px;background:radial-gradient(1200px 700px at 20% 10%,#16345f,#0b1220 70%);color:#e2e8f0;font:22px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;display:flex;flex-direction:column;justify-content:center;padding:0 110px}
    h1{font-size:56px;margin:0 0 10px;letter-spacing:-.5px;color:#fff}h2{font-size:34px;margin:0 0 10px;color:#fff}.sub{font-size:26px;color:#93c5fd;margin-bottom:30px}
    ul{margin:0;padding:0;list-style:none}li{margin:10px 0;padding-left:34px;position:relative}li:before{content:"";position:absolute;left:4px;top:11px;width:12px;height:12px;border-radius:50%;background:#38bdf8}
    .pill{display:inline-block;background:#38bdf8;color:#0b1220;font-weight:800;border-radius:999px;padding:4px 16px;font-size:20px;margin-bottom:18px;letter-spacing:.5px;align-self:flex-start}
    .ok{color:#4ade80}.bad{color:#f87171}.dim{color:#94a3b8}.foot{margin-top:28px;font-size:19px;color:#94a3b8}
    pre{background:#020617;border:1px solid #1e293b;border-radius:12px;padding:20px 24px;font:17px/1.5 ui-monospace,Menlo,monospace;color:#cbd5e1;white-space:pre-wrap;margin:0}
    .chk{display:grid;grid-template-columns:1fr 1fr;gap:4px 36px;font-size:16.5px;line-height:1.3}.chk h3{margin:4px 0 4px;color:#93c5fd;font-size:21px}.chk div{margin:3px 0}.chk .wide{grid-column:1/-1}
  </style>${body}`);
  const buf = await page.screenshot({ type: 'jpeg', quality: 92 });
  await page.close();
  return buf;
}
const esc = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));

// ---------------------------------------------------------------------------------------------------- one platform run
interface PlatformCfg { id: 'tanna' | 'gsrtc'; host: string; site: string; port: number }
interface HudState { chip: string; title: string; sub: string; call?: { name: string; args: string }; result?: { text: string; ok: boolean } }
type ToolResult = { isError: boolean; text: string; json: any };

/** The run whose booking window is currently being filmed (frames are screenshots of its page). */
let liveRun: Run | undefined;

class Run {
  client!: Client;
  transport!: StdioClientTransport;
  browser?: Browser;
  page?: Page;
  hud: HudState = { chip: '', title: '', sub: '' };
  stderr: string[] = [];
  private pending = 0;
  constructor(public cfg: PlatformCfg) {}

  async start() {
    const t = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', '--import', join(here, 'preload.mjs'), join(root, 'src', 'mcp-server.ts'), '--platform', this.cfg.id],
      cwd: root,
      env: {
        ...process.env as Record<string, string>,
        BUS_ASSISTANT_TEST: '1', // lets the harness (playing the user) reach into the panel; the product's panel is otherwise closed
        BUS_NO_FOCUS: '1',
        BUS_ASK_WAIT_SECONDS: '50',
        DEMO_SITE_FILE: join(here, 'sites', this.cfg.site), DEMO_SITE_HOST: this.cfg.host, DEMO_CDP_PORT: String(this.cfg.port), DEMO_OVERLAY: join(here, 'page-overlay.js'),
      },
      stderr: 'pipe',
    });
    t.stderr?.on('data', d => this.stderr.push(String(d)));
    this.transport = t;
    this.client = new Client({ name: 'demo-ai-agent', version: '1.0.0' });
    await this.client.connect(t);
  }

  /** Attaches (once) to the booking window the server opened, to film it and to act as the user. */
  async user(): Promise<Page> {
    if (this.page && !this.page.isClosed()) return this.page;
    for (let i = 0; i < 80; i++) {
      try {
        this.browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${this.cfg.port}`);
        const page = this.browser.contexts().flatMap(c => c.pages()).find(p => p.url().includes(this.cfg.host));
        if (page) {
          this.page = page;
          liveRun = this;
          page.on('dialog', () => { /* never auto-dismiss: the adapter (or the user) owns every dialog */ });
          page.on('load', () => void this.applyHud());
          await this.applyHud();
          return page;
        }
      } catch { this.browser = undefined; }
      await sleep(250);
    }
    throw new Error('could not attach to the booking window');
  }

  private cdp?: CDPSession;
  /** One frame of the booking window. Raw CDP, because Playwright's page.screenshot can stall mid-navigation (it waits on fonts in the page). */
  async shot(): Promise<Buffer> {
    const p = this.page;
    if (!p || p.isClosed()) throw new Error('no page yet');
    try {
      this.cdp ??= await p.context().newCDPSession(p);
      const r = await this.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 78 });
      return Buffer.from(r.data, 'base64');
    } catch (e) { this.cdp = undefined; throw e; }
  }

  async applyHud() {
    const p = this.page; if (!p || p.isClosed()) return;
    const h = this.hud;
    await p.evaluate(({ h }) => {
      const d = (window as any).__demo; if (!d) return;
      d.set(h.chip, h.title, h.sub);
      if (h.result) d.result(h.result.text, h.result.ok); else if (h.call) d.call(h.call.name, h.call.args); else d.clear();
    }, { h }).catch(() => undefined);
  }
  async step(chip: string, title: string, sub = '', hold = 1800) {
    this.hud = { ...this.hud, chip, title, sub };
    if (!this.pending) { this.hud.call = undefined; this.hud.result = undefined; } // no stale ticker line under a new caption
    await this.applyHud(); await sleep(hold);
  }

  /** One MCP tool call as the AI makes it; the HUD shows the call and a one-line summary of what came back. */
  async call(name: string, args: Record<string, unknown>, summarize: (r: ToolResult) => string = r => r.text.slice(0, 160)): Promise<ToolResult> {
    const short = JSON.stringify(args).replace(/"([a-zA-Z_]+)":/g, '$1:');
    this.hud.call = { name, args: short.length > 170 ? short.slice(0, 167) + '...' : short }; this.hud.result = undefined; await this.applyHud();
    this.pending++;
    const raw = await this.client.callTool({ name, arguments: args }).finally(() => { this.pending--; }) as { isError?: boolean; content: { text: string }[] };
    const text = raw.content[0]?.text ?? '';
    let json: any; try { json = JSON.parse(text); } catch { json = undefined; }
    const r: ToolResult = { isError: !!raw.isError, text, json };
    this.hud.result = { text: summarize(r).replace(/\s+/g, ' ').slice(0, 190), ok: !r.isError }; await this.applyHud();
    await sleep(1400);
    return r;
  }

  // ---- the human, acting in the panel -------------------------------------------------------------------------------
  private async glide(loc: Locator) {
    const page = this.page!;
    await loc.scrollIntoViewIfNeeded().catch(() => undefined);
    const b = await loc.boundingBox();
    if (b) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 16 });
    await sleep(220);
  }
  async tap(loc: Locator) { await loc.waitFor(); await this.glide(loc); await loc.click(); await sleep(350); }
  async type(loc: Locator, text: string, delay = 55) {
    await loc.waitFor(); await this.glide(loc); await loc.click(); await loc.fill(''); await loc.pressSequentially(text, { delay }); await sleep(250);
  }
  group(title: string): Locator { return this.page!.locator('fieldset').filter({ has: this.page!.locator('legend', { hasText: title }) }); }
  async tapOption(label: RegExp | string) { await this.tap(this.page!.getByRole('button', { name: label }).first()); }

  async stop() {
    if (liveRun === this) liveRun = undefined;
    try { await this.browser?.close(); } catch { /* already gone */ }
    await this.client.close().catch(() => undefined);
  }
}

const money = (n: number) => `Rs.${n.toLocaleString('en-IN')}`;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const prettyDate = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const daysAhead = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };

// ---------------------------------------------------------------------------------------------------- scenario 1: Tanna
async function tanna(rec: Recorder, cfg: PlatformCfg) {
  currentPlatform = 'Tanna Travels';
  const run = new Run(cfg);
  const day = daysAhead(4), date = ymd(day);
  await run.start();
  try {
    // 1. ask what is missing (the user already said from/to/date)
    const first = run.call('tanna_ask_form', {
      title: 'A few details to find your bus',
      groups: [{ title: 'Trip', fields: [
        { id: 'from', label: 'From', type: 'text', value: 'Ahmedabad', required: true },
        { id: 'to', label: 'To', type: 'text', value: 'Bhavnagar', required: true },
        { id: 'date', label: 'Date (YYYY-MM-DD)', type: 'text', value: date, required: true },
        { id: 'time', label: 'Departure time', type: 'text', required: true, hint: 'e.g. 4:30 PM' },
        { id: 'seats', label: 'Seat number(s)', type: 'text', required: true, hint: 'e.g. 11, 19' },
      ] }],
    }, r => `answered via ${r.json?.via}: ${JSON.stringify(r.json?.groups?.[0]?.values)}`);
    const page = await run.user();
    await run.step('USER', `"Book me a Tanna bus, Ahmedabad to Bhavnagar on ${prettyDate(day)}."`, 'Said once, in the AI chat. From here on everything happens in this browser window.', 2600);
    await run.step('STEP 1 / 7', 'The AI asks only what is missing, in the browser', 'Green ticks = already known. Each field has a microphone; here the user types.', 600);
    await run.type(run.group('Trip').getByLabel(/^Departure time/), '4:30 PM');
    await run.type(run.group('Trip').getByLabel(/^Seat number/), '11, 19');
    await page.waitForTimeout(500);
    await run.tap(page.getByRole('button', { name: 'Continue', exact: true }));
    const a1 = (await first).json.groups[0].values as Record<string, string>;
    check(a1.time === '4:30 PM' && a1.seats === '11, 19' && a1.from === 'Ahmedabad', 'Missing details collected in the browser form (known ones prefilled)');
    const seatsAsked = a1.seats!.split(',').map(s => s.trim());

    // 2. search
    await run.step('STEP 2 / 7', 'tanna_search_buses: the adapter drives the site (cities, calendar, Search)', 'Real Playwright adapter: autocomplete, month navigation, Search button.', 600);
    const s = await run.call('tanna_search_buses', { from: a1.from, to: a1.to, date: a1.date },
      r => r.isError ? r.text : `${r.json.buses.length} buses: ` + r.json.buses.map((b: any) => `${b.departureTime} Rs.${b.fromPrice} (${b.seatsAvailable} seats)`).join(' | '));
    await sleep(2500);
    const buses = (s.json?.buses ?? []) as { departureTime: string; fromPrice: number }[];
    check(!s.isError && buses.length === 4 && buses.some(b => b.departureTime === '04:30 PM' && b.fromPrice === 480), 'Search parsed 4 buses with times, fares and seats left');

    // 3. seats: seat 11 is taken -> the AI must ask, never substitute
    await run.step('STEP 3 / 7', 'Seat 11 is taken: the AI may not swap it silently, it asks the user', 'Errors stop the flow. The tool lists the free seats so the AI can offer them.', 600);
    const bad = await run.call('tanna_select_bus_and_seats', { departureTime: '4:30 PM', seats: seatsAsked }, r => r.text);
    check(bad.isError && /Seat "11" is not available\. Free seats: /.test(bad.text), 'Taken seat refused with the list of free seats (nothing substituted)');
    const q = run.call('tanna_ask_user', {
      kind: 'choice', question: 'Seat 11 is already taken. Which seat would you like instead of 11?',
      options: ['9', '10', '13', '14', '21', '22'].map(n => ({ label: `Seat ${n}`, value: n })),
    }, r => `user tapped ${r.json?.optionValue} (via ${r.json?.via})`);
    await run.tapOption(/Seat 21/);
    const alt = (await q).json?.optionValue as string;
    check(alt === '21', 'User picked the replacement seat by tapping an option');
    const seats = [seatsAsked[1]!, alt];
    await run.step('STEP 3 / 7', `Seats ${seats.join(' and ')} selected on the real seat map`, '', 400);
    const sel = await run.call('tanna_select_bus_and_seats', { departureTime: '4:30 PM', seats },
      r => r.isError ? r.text : `selected ${r.json.selectedSeats.join(', ')}; ${r.json.pickupPoints.length} pickup + ${r.json.dropPoints.length} drop points returned`);
    await sleep(1800);
    check(!sel.isError && sel.json.selectedSeats.join() === '19,21' && sel.json.pickupPoints.length === 3, 'Seats 19 and 21 selected; pickup and drop lists returned');

    // 4. pickup / drop chosen by the user from the site's own lists
    await run.step('STEP 4 / 7', 'Pickup and drop come from the site\'s lists, chosen by the user', 'The AI never guesses a boarding point.', 400);
    const pq = run.call('tanna_ask_user', { kind: 'choice', question: 'Which pickup point?', options: sel.json.pickupPoints.map((p: string) => ({ label: p, value: p })) }, r => `pickup: ${r.json?.optionValue}`);
    await run.tapOption(/Vastral/); const pick = (await pq).json.optionValue as string;
    const dq = run.call('tanna_ask_user', { kind: 'choice', question: 'Which drop point?', options: sel.json.dropPoints.map((p: string) => ({ label: p, value: p })) }, r => `drop: ${r.json?.optionValue}`);
    await run.tapOption(/Nilambaug/); const drop = (await dq).json.optionValue as string;
    const pts = await run.call('tanna_set_points_and_continue', { pickup: pick, drop }, r => r.isError ? r.text : 'passenger form opened');
    await sleep(2000);
    check(!pts.isError && /Customer Information/.test(pts.json?.journeySummary ?? pts.text), 'Pickup/drop set and the passenger form opened');

    // 5. passengers (one ask_form: a group per seat + contact + Terms the user ticks)
    await run.step('STEP 5 / 7', 'One form for all passengers: name, gender, age, contact, Terms', 'The user ticks the Terms box. That tick is the agreement.', 400);
    const pf = run.call('tanna_ask_form', {
      title: 'Passenger details',
      groups: [
        ...seats.map((n, i) => ({ title: `Passenger ${i + 1} (seat ${n})`, fields: [
          { id: 'name', label: 'Full name', type: 'text', required: true },
          { id: 'gender', label: 'Gender', type: 'select', options: ['Male', 'Female', 'Other'], required: true },
          { id: 'age', label: 'Age (this site has no age field)', type: 'number', hint: 'Optional: it cannot be entered on this site' },
        ] })),
        { title: 'Contact', fields: [
          { id: 'mobile', label: 'Mobile number', type: 'tel', required: true },
          { id: 'email', label: 'Email', type: 'email', required: true },
          { id: 'terms', label: 'I agree to the Terms & Conditions', type: 'checkbox', required: true },
        ] },
      ],
    }, r => `form answered: ${r.json?.groups?.length} groups, terms=${r.json?.groups?.[2]?.values?.terms}`);
    const people = [{ name: 'Asha Demo', gender: 'Female', age: '34' }, { name: 'Ravi Demo', gender: 'Male', age: '36' }];
    for (const [i, p] of people.entries()) {
      const g = run.group(`Passenger ${i + 1}`);
      await run.type(g.getByLabel(/^Full name/), p.name);
      await run.tap(g.getByRole('radio', { name: p.gender, exact: true }));
      await run.type(g.getByRole('textbox', { name: /^Age/ }), p.age);
    }
    await run.type(run.group('Contact').getByLabel(/^Mobile/), '9000012345');
    await run.type(run.group('Contact').getByLabel(/^Email/), 'asha.demo@example.com');
    await run.tap(run.group('Contact').getByLabel(/I agree to the Terms/));
    if (rec.frame) writeFileSync(POSTER, rec.frame); // poster = this frame: the passenger form being filled in
    await run.tap(page.getByRole('button', { name: 'Continue', exact: true }));
    const form = (await pf).json.groups as { values: Record<string, string | boolean> }[];
    const contact = form[2]!.values;
    check(contact.terms === true && form.length === 3, 'Passenger form returned every group; Terms ticked by the user, not the AI');

    const fill = await run.call('tanna_fill_passenger_details', {
      passengers: people.map((p, i) => ({ name: form[i]!.values.name, gender: form[i]!.values.gender, age: Number(form[i]!.values.age) })),
      mobile: contact.mobile, email: contact.email, agreeToTerms: contact.terms === true,
    }, r => r.isError ? r.text : `form filled. warnings: ${r.json.warnings.join(' ')}`);
    await sleep(2600);
    check(!fill.isError && /no age field/.test(fill.json.warnings.join(' ')), 'Passenger rows, contact and Terms filled; "no age field" disclosed');
    const total = Number(/Total payable: .\s*(\d+)/.exec(fill.json?.summary ?? '')?.[1] ?? 0);
    check(total === 1008, 'Fare total read from the site: 2 x Rs.480 + 5% GST = Rs.1,008');

    // 6. safety gate: the AI tries to skip the user -> refused by the server
    await run.step('SAFETY GATE', 'What if the AI tries to skip the user and pay? The server refuses', 'Proceed To Payment needs a real tap on the green button in the browser.', 500);
    const sneaky = await run.call('tanna_proceed_to_payment', { userConfirmed: true }, r => r.text);
    check(sneaky.isError && /not confirmed payment in the browser/.test(sneaky.text), 'Payment refused when the AI says "confirmed" but the user has not tapped');
    await sleep(1500);

    // 7. final summary -> the user taps -> hand over
    await run.step('STEP 6 / 7', 'Final summary: the user must TAP "Proceed to payment"', 'A spoken "yes" or the AI\'s say-so is not enough. The button is locked for its first 2 seconds.', 400);
    const summary = `Ahmedabad -> Bhavnagar, ${prettyDate(day)}\nDeparts 4:30 PM, Volvo AC Seater\nSeats ${seats.join(', ')}\nPickup: ${pick}\nDrop: ${drop}\n${people.map((p, i) => `${p.name} (${form[i]!.values.gender})`).join(', ')}\nMobile ${contact.mobile}, ${contact.email}\nTotal ${money(total)} incl. GST\n\nProceed to payment?`;
    const cq = run.call('tanna_ask_user', { kind: 'confirm_payment', question: summary }, r => `user answered: ${r.json?.optionValue} (via ${r.json?.via})`);
    await sleep(3500); // time to read the summary
    await run.tap(page.getByRole('button', { name: 'Proceed to payment', exact: true }));
    const conf = (await cq).json;
    check(conf?.optionValue === 'proceed' && conf?.via === 'tap', 'User confirmed with a real tap on the green button');

    await run.step('STEP 7 / 7', 'Hand-over: the AI clicks Proceed To Payment once, then stops', 'It never types card/UPI details and never touches the gateway.', 400);
    const pay = await run.call('tanna_proceed_to_payment', { userConfirmed: true }, r => r.isError ? r.text : 'reached the payment page, browser left open for the user');
    const st = await run.call('tanna_status', {}, r => `stage: ${r.json?.stage}, browserOpen: ${r.json?.browserOpen}`);
    check(!pay.isError && st.json?.stage === 'at_payment', 'Reached the payment page after the tap (stage: at_payment)');
    await run.step('YOUR TURN', 'The payment page is the user\'s: choose a method and pay yourself', 'The assistant is out of the way; the window stays open.', 7500);
  } finally {
    await run.stop();
  }
}

// ---------------------------------------------------------------------------------------------------- scenario 2: GSRTC
async function gsrtc(rec: Recorder, cfg: PlatformCfg) {
  currentPlatform = 'GSRTC';
  const run = new Run(cfg);
  const day = daysAhead(5), date = ymd(day);
  await run.start();
  try {
    const first = run.call('gsrtc_ask_form', {
      title: 'A few details to find your bus',
      groups: [{ title: 'Trip', fields: [
        { id: 'from', label: 'From station', type: 'text', value: 'Ahmedabad', required: true },
        { id: 'to', label: 'To station', type: 'text', value: 'Rajkot Busport', required: true },
        { id: 'date', label: 'Date (YYYY-MM-DD)', type: 'text', required: true },
        { id: 'time', label: 'Departure time', type: 'text', value: '06:00', required: true },
        { id: 'seats', label: 'Seat number(s)', type: 'text', value: '5, 6', required: true },
        { id: 'lady', label: 'Single Lady booking? (one woman travelling alone)', type: 'select', options: ['No', 'Yes'], required: true },
      ] }],
    }, r => `answered via ${r.json?.via}: ${JSON.stringify(r.json?.groups?.[0]?.values)}`);
    const page = await run.user();
    await run.step('USER', '"Book me a GSRTC bus to Rajkot at 6 AM, seats 5 and 6."', 'The GSRTC site wants STATIONS, a date and a Single Lady yes/no; the AI asks only for what it lacks.', 2800);
    await run.step('STEP 1 / 7', 'The AI asks what is missing: the date and Single Lady', 'Time and seats were already said, so they are prefilled.', 600);
    await run.type(run.group('Trip').getByLabel(/^Date/), date);
    await run.tap(run.group('Trip').getByRole('radio', { name: 'No', exact: true }));
    await run.tap(page.getByRole('button', { name: 'Continue', exact: true }));
    const a1 = (await first).json.groups[0].values as Record<string, string>;
    check(a1.date === date && a1.lady === 'No' && a1.seats === '5, 6', 'Missing details collected in the browser form');
    const seatsAsked = a1.seats!.split(',').map(s => s.trim());

    // 2. ambiguous station -> ask
    await run.step('STEP 2 / 7', '"Ahmedabad" matches several stations: the AI must ask, not pick', 'GSRTC place boxes autocomplete stations, not cities.', 500);
    const amb = await run.call('gsrtc_search_buses', { from: a1.from, to: a1.to, date: a1.date, singleLady: false }, r => r.text);
    check(amb.isError && /matches several from stations/.test(amb.text), 'Ambiguous station refused with the candidates (nothing guessed)');
    const stations = (/stations: (.*?)\. Ask the user/.exec(amb.text)?.[1] ?? '').split(' | ');
    const sq = run.call('gsrtc_ask_user', { kind: 'choice', question: 'Which Ahmedabad station are you leaving from?', options: stations.map(n => ({ label: n, value: n })) }, r => `user chose: ${r.json?.optionValue}`);
    await run.tapOption(/GITA MANDIR/); const from = (await sq).json.optionValue as string;
    check(/GITA MANDIR/.test(from), 'User chose the station by tapping');

    const s = await run.call('gsrtc_search_buses', { from, to: a1.to, date: a1.date, singleLady: false },
      r => r.isError ? r.text : `${r.json.buses.length} services: ` + r.json.buses.map((b: any) => `${b.departureTime} ${b.busType.split(':')[0]} Rs.${b.fromPrice}`).join(' | '));
    await sleep(2500);
    const buses = (s.json?.buses ?? []) as { departureTime: string }[];
    check(!s.isError && buses.length === 4 && buses.filter(b => b.departureTime === '06:00').length === 2, 'Search parsed 4 services; two leave at 06:00');

    // 3. two buses at the same time -> ask which category
    await run.step('STEP 3 / 7', 'Two buses leave at 06:00 with different fares: the user chooses', 'The AI re-searches for 2 passengers, then refuses to pick between VOLVO and EXPRESS.', 500);
    const two = await run.call('gsrtc_select_bus_and_seats', { departureTime: '06:00', seats: seatsAsked }, r => r.text);
    check(two.isError && /VOLVO/.test(two.text) && /EXPRESS/.test(two.text), 'Same-time buses refused with both options listed (no silent pick)');
    const opts = [...two.text.matchAll(/\[#(\d+)\] ([^,]+): [^,]*, Rs\.(\d+), (\d+) seats/g)].map(m => ({ label: `${m[2]} Rs.${m[3]}`, value: `#${m[1]}`, detail: `${m[4]} seats left` }));
    if (!opts.length) throw new Error(`could not parse the bus options from: ${two.text}`);
    const bq = run.call('gsrtc_ask_user', { kind: 'choice', question: 'Two buses leave at 06:00. Which one do you want?', options: opts }, r => `user chose ${r.json?.optionValue}`);
    await run.tapOption(/EXPRESS/); const choice = (await bq).json.optionValue as string;
    const sel = await run.call('gsrtc_select_bus_and_seats', { departureTime: '06:00', seats: seatsAsked, busChoice: choice },
      r => r.isError ? r.text : `selected ${r.json.selectedSeats.join(', ')}; ${r.json.pickupPoints.length} pickup + ${r.json.dropPoints.length} drop points`);
    await sleep(2200);
    check(!sel.isError && sel.json.selectedSeats.join() === '5,6', 'Chosen bus opened and seats 5 and 6 selected');

    // 4. points (GSRTC has no Continue step)
    await run.step('STEP 4 / 7', 'Pickup and drop are dropdowns in the seat panel; the user picks', 'GSRTC has no Continue step: the adapter just sets both selects.', 400);
    const pq = run.call('gsrtc_ask_user', { kind: 'choice', question: 'Which pickup point?', options: sel.json.pickupPoints.map((p: string) => ({ label: p, value: p })) }, r => `pickup: ${r.json?.optionValue}`);
    await run.tapOption(/Nehrunagar/); const pick = (await pq).json.optionValue as string;
    const dq = run.call('gsrtc_ask_user', { kind: 'choice', question: 'Which drop point?', options: sel.json.dropPoints.map((p: string) => ({ label: p, value: p })) }, r => `drop: ${r.json?.optionValue}`);
    await run.tapOption(/Rajkot Busport/); const drop = (await dq).json.optionValue as string;
    const pts = await run.call('gsrtc_set_points_and_continue', { pickup: pick, drop }, r => r.isError ? r.text : 'pickup and drop set');
    check(!pts.isError, 'Pickup and drop set in the seat panel');

    // 5. passengers: age is REQUIRED on this site; no Terms box before BOOK
    await run.step('STEP 5 / 7', 'Passenger form: GSRTC requires an age (and only Male/Female)', 'The AI marks age as required for this site; there is no Terms box before BOOK.', 400);
    const pf = run.call('gsrtc_ask_form', {
      title: 'Passenger details',
      groups: [
        ...seatsAsked.map(n => ({ title: `Passenger (seat ${n})`, fields: [
          { id: 'name', label: 'Full name', type: 'text', required: true },
          { id: 'gender', label: 'Gender', type: 'select', options: ['Male', 'Female'], required: true },
          { id: 'age', label: 'Age', type: 'number', required: true },
        ] })),
        { title: 'Contact', fields: [{ id: 'mobile', label: 'Mobile number', type: 'tel', required: true }, { id: 'email', label: 'Email', type: 'email', required: true }] },
      ],
    }, r => `form answered: ${r.json?.groups?.length} groups`);
    const people = [{ name: 'Meera Demo', gender: 'Female', age: '29' }, { name: 'Kabir Demo', gender: 'Male', age: '31' }];
    for (const [i, p] of people.entries()) {
      const g = run.group(`seat ${seatsAsked[i]}`);
      await run.type(g.getByLabel(/^Full name/), p.name);
      await run.tap(g.getByRole('radio', { name: p.gender, exact: true }));
      await run.type(g.getByLabel(/^Age/), p.age);
    }
    await run.type(run.group('Contact').getByLabel(/^Mobile/), '9000054321');
    await run.type(run.group('Contact').getByLabel(/^Email/), 'meera.demo@example.com');
    await run.tap(page.getByRole('button', { name: 'Continue', exact: true }));
    const form = (await pf).json.groups as { values: Record<string, string> }[];
    const fill = await run.call('gsrtc_fill_passenger_details', {
      passengers: people.map((_, i) => ({ name: form[i]!.values.name, gender: form[i]!.values.gender, age: Number(form[i]!.values.age) })),
      mobile: form[2]!.values.mobile, email: form[2]!.values.email, agreeToTerms: false,
    }, r => r.isError ? r.text : 'rows filled in the seat panel');
    await sleep(2400);
    check(!fill.isError && /Passenger 2 \(seat 6\)/.test(fill.json?.summary ?? ''), 'Both passenger rows, mobile and email filled');

    // 6. summary (+ the seat-hold warning the playbook requires) -> tap -> BOOK -> hand-over
    await run.step('STEP 6 / 7', 'Final summary says BOOK places a seat hold; the user taps to approve', 'GSRTC shows the exact total only after BOOK, so the AI states the per-seat fare and the ~15-minute hold.', 400);
    const summary = `Ahmedabad Gita Mandir -> Rajkot Busport, ${prettyDate(day)}\nEXPRESS, departs 06:00\nSeats 5, 6\nPickup: ${pick}\nDrop: ${drop}\n${people.map(p => `${p.name} (${p.gender}, ${p.age})`).join(', ')}\nFare Rs.270 per seat; exact total incl. GST appears after BOOK.\nBOOK holds the seats for about 15 minutes.\n\nProceed to payment?`;
    const cq = run.call('gsrtc_ask_user', { kind: 'confirm_payment', question: summary }, r => `user answered: ${r.json?.optionValue} (via ${r.json?.via})`);
    await sleep(3500);
    await run.tap(page.getByRole('button', { name: 'Proceed to payment', exact: true }));
    const conf = (await cq).json;
    check(conf?.optionValue === 'proceed' && conf?.via === 'tap', 'User confirmed with a real tap on the green button');

    await run.step('STEP 7 / 7', 'The AI clicks BOOK once, GSRTC opens its payment page, the AI stops', 'Consent tick, method and "Pay" are human steps and are never automated.', 400);
    const pay = await run.call('gsrtc_proceed_to_payment', { userConfirmed: true }, r => r.isError ? r.text : (r.json?.message ?? '').slice(0, 150));
    const st = await run.call('gsrtc_status', {}, r => `stage: ${r.json?.stage}, browserOpen: ${r.json?.browserOpen}`);
    check(!pay.isError && /total Rs\.607\.00/.test(pay.json?.message ?? '') && st.json?.stage === 'at_payment', 'BOOK reached the payment-selection page (total Rs.607.00); stage: at_payment');
    await run.step('YOUR TURN', 'Tick the consent, pick Card / UPI / Net Banking and press Pay yourself', 'Pay within 15 minutes or the seats are released. The assistant never does this.', 7500);
  } finally {
    await run.stop();
  }
}

// ---------------------------------------------------------------------------------------------------- main
function capture(cmd: string, args: string[]): { out: string; code: number } {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0' } });
  return { out: `${r.stdout ?? ''}${r.stderr ?? ''}`, code: r.status ?? 1 };
}

async function main() {
  mkdirSync(join(root, 'docs'), { recursive: true });
  const only = argv.only;
  const rec = new Recorder(OUT);
  rec.start();
  const hold = async (png: Buffer, ms: number) => { rec.use(async () => png); await sleep(ms); };
  const t0 = Date.now();
  const watchdog = setTimeout(() => { console.error('demo watchdog: aborting after 20 minutes'); process.exit(2); }, 20 * 60_000);

  try {
    // intro
    await hold(await renderCard(`<span class="pill">END-TO-END DEMO</span><h1>Bus Booking AI Plugin</h1>
      <div class="sub">An AI assistant books a bus by driving a real browser, then stops at the payment page. You pay.</div>
      <ul><li>Real: the MCP server, the platform adapters, the booking state machine, the payment gate and the in-browser assistant panel</li>
      <li>Simulated, and labelled on screen: the two booking sites (local look-alikes), the AI model (a script that follows the playbook) and the human (a script that taps and types)</li>
      <li>Nothing is booked, no seat is held and no payment is possible: every request to a real host is blocked</li></ul>
      <div class="foot">Part 1: Tanna Travels adapter &nbsp;&middot;&nbsp; Part 2: GSRTC adapter &nbsp;&middot;&nbsp; Final card: the checks made during this run</div>`), 9000);

    // preflight: real project checks
    let preflight = { verify: { out: 'skipped (--skip-checks)', code: 0 }, assistant: { out: 'skipped (--skip-checks)', code: 0 } };
    if (!argv['skip-checks'] && !only) {
      console.log('Running npm run verify and npm run test:assistant ...');
      preflight = { verify: capture('npm', ['run', 'verify']), assistant: capture('npm', ['run', 'test:assistant']) };
      const tail = (s: string, n: number) => s.trim().split('\n').slice(-n).join('\n');
      const verifyOk = preflight.verify.code === 0, assistOk = preflight.assistant.code === 0;
      check(verifyOk, 'npm run verify (typecheck, unit tests, generated files in sync, platform consistency)');
      check(assistOk, 'npm run test:assistant (real panel in headless Chrome: typing, forms, payment tap gate)');
      await hold(await renderCard(`<span class="pill">PRE-FLIGHT</span><h2>The project's own checks, run just before filming</h2>
        <pre>$ npm run verify    -&gt; <span class="${verifyOk ? 'ok' : 'bad'}">${verifyOk ? 'PASSED' : 'FAILED'}</span>\n${esc(tail(preflight.verify.out, 9))}\n\n$ npm run test:assistant    -&gt; <span class="${assistOk ? 'ok' : 'bad'}">${assistOk ? 'PASSED' : 'FAILED'}</span>\n${esc(tail(preflight.assistant.out, 9))}</pre>`), 9000);
    }

    const cfgs = { tanna: { id: 'tanna', host: 'tannabus.in', site: 'tanna.html', port: 9333 }, gsrtc: { id: 'gsrtc', host: 'gsrtc.in', site: 'gsrtc.html', port: 9334 } } as const;

    for (const id of ['tanna', 'gsrtc'] as const) {
      if (only && only !== id) continue;
      const cfg: PlatformCfg = { ...cfgs[id] };
      const title = id === 'tanna'
        ? ['PART 1', 'Tanna Travels', 'City-level places, calendar, seat map, boarding/dropping autocompletes, passenger modal with a Terms checkbox, no age field']
        : ['PART 2', 'GSRTC', 'Station-level places, same-time buses, seat panel with dropdowns, age required, BOOK places a seat hold, payment is a human step'];
      await hold(await renderCard(`<span class="pill">${title[0]}</span><h1>${title[1]}</h1><div class="sub">${title[2]}</div>`), 4500);
      // From here the frames come from the live booking window of this platform's run.
      rec.use(async () => { if (!liveRun) throw new Error('no page yet'); return liveRun.shot(); });
      await (id === 'tanna' ? tanna : gsrtc)(rec, cfg);
      await hold(await renderCard(`<span class="pill">${title[0]} DONE</span><h2>${title[1]}: handed over at the payment page</h2>`), 1500);
    }

    // outro: the real checks of this run
    const byPlatform = new Map<string, Check[]>();
    for (const c of checks) byPlatform.set(c.platform || 'Project', [...(byPlatform.get(c.platform || 'Project') ?? []), c]);
    const failed = checks.filter(c => !c.ok).length;
    const blocks = [...byPlatform.entries()].map(([p, list]) => `<div${p === 'Project' ? ' class="wide"' : ''}><h3>${esc(p)}</h3>${list.map(c => `<div class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '&#10004;' : '&#10008;'} <span style="color:#e2e8f0">${esc(c.text)}</span></div>`).join('')}</div>`).join('');
    await hold(await renderCard(`<span class="pill">${failed ? 'FAILED CHECKS' : 'ALL CHECKS PASSED'}</span><h2>${checks.length - failed} of ${checks.length} checks passed in this run</h2><div class="chk">${blocks}</div>
      <div class="foot">Reproduce: <b>npm run demo:video</b> &nbsp;&middot;&nbsp; Payment is always yours. Independent project, not affiliated with any operator.</div>`), 12000);
    clearTimeout(watchdog);
    const secs = await rec.stop();
    console.log(`\nWrote ${OUT} (${secs.toFixed(0)} s, ${(statSync(OUT).size / 1048576).toFixed(1)} MB) in ${((Date.now() - t0) / 1000).toFixed(0)} s. Checks: ${checks.length - failed}/${checks.length} passed.`);
    await cardBrowser?.close();
    process.exit(failed ? 1 : 0);
  } catch (e) {
    clearTimeout(watchdog);
    console.error('demo failed:', e);
    await rec.stop().catch(() => undefined);
    await cardBrowser?.close().catch(() => undefined);
    process.exit(1);
  }
}
await main();
