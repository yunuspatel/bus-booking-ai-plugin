// Captures raw footage of the REAL gsrtc.in / tannabus.in for the Instagram reel (scripts/demo/reel-compose.ts turns it into the video).
//   npm run reel:capture -- --scout                       read-only: searches, lists buses and free seats, books nothing
//   npm run reel:capture -- --record --time 08:30 --seat 14   films the real flow; GSRTC's BOOK places a real ~15 minute seat hold
// Uses the real MCP server and adapters. Passenger details are obvious dummies (see DUMMY below). Payment is never touched.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { chromium, type Browser, type CDPSession, type Page } from 'playwright';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..', '..');
const { values: a } = parseArgs({ options: { scout: { type: 'boolean' }, record: { type: 'boolean' }, time: { type: 'string' }, seat: { type: 'string' }, out: { type: 'string' }, days: { type: 'string' } } });
const OUT = a.out ?? join(root, 'artifacts', 'reel-raw');
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const ymd = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const DUMMY = { name: 'Demo Traveller', gender: 'Male' as const, age: 30, mobile: process.env.REEL_MOBILE ?? '', email: 'demo.traveller@example.com' };

type R = { isError: boolean; text: string; json: any };
class Live {
  client!: Client; browser?: Browser; page?: Page; cdp?: CDPSession;
  markers: { name: string; t: number }[] = [];
  t0 = Date.now(); frames = 0; filming = false; dir = '';
  constructor(public id: 'gsrtc' | 'tanna', public host: string, public port: number) {}
  async start() {
    const t = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', '--import', join(here, 'preload.mjs'), join(root, 'src', 'mcp-server.ts'), '--platform', this.id],
      cwd: root,
      env: { ...process.env as Record<string, string>, DEMO_LIVE: '1', DEMO_VIEWPORT: '1280x720', DEMO_CDP_PORT: String(this.port), BUS_NO_FOCUS: '1' },
      stderr: 'pipe',
    });
    t.stderr?.on('data', d => process.stderr.write(String(d)));
    this.client = new Client({ name: 'reel-capture', version: '1.0.0' });
    await this.client.connect(t);
  }
  mark(name: string) { this.markers.push({ name, t: Date.now() - this.t0 }); }
  async call(name: string, args: Record<string, unknown>): Promise<R> {
    this.mark(`${name}:start`);
    const raw = await this.client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] };
    this.mark(`${name}:end`);
    const text = raw.content[0]?.text ?? ''; let json: any; try { json = JSON.parse(text); } catch { json = undefined; }
    console.log(`# ${name}${raw.isError ? ' (ERROR)' : ''}: ${text.slice(0, 300).replace(/\s+/g, ' ')}`);
    return { isError: !!raw.isError, text, json };
  }
  /** Attaches to the window the server opened and, if `dir` is set, saves a JPEG of it ~10 times a second. */
  async attachAndFilm(dir?: string) {
    for (let i = 0; i < 120 && !this.page; i++) {
      try {
        this.browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${this.port}`);
        this.page = this.browser.contexts().flatMap(c => c.pages()).find(p => p.url().includes(this.host));
        if (this.page) { this.page.on('dialog', () => undefined); this.cdp = await this.page.context().newCDPSession(this.page); }
      } catch { this.browser = undefined; }
      if (!this.page) await sleep(250);
    }
    if (!this.page || !dir) return;
    this.dir = dir; mkdirSync(dir, { recursive: true }); this.filming = true; this.t0 = Date.now();
    void (async () => {
      while (this.filming) {
        const t = Date.now() - this.t0;
        try {
          const r = await Promise.race([this.cdp!.send('Page.captureScreenshot', { format: 'jpeg', quality: 85 }), sleep(2000).then(() => { throw new Error('timeout'); })]) as { data: string };
          writeFileSync(join(dir, `${String(t).padStart(8, '0')}.jpg`), Buffer.from(r.data, 'base64')); this.frames++;
        } catch { await sleep(100); }
        await sleep(40);
      }
    })();
  }
  async stop() {
    this.filming = false; await sleep(300);
    if (this.dir) writeFileSync(join(this.dir, 'markers.json'), JSON.stringify(this.markers, null, 1));
    try { await this.browser?.close(); } catch { /* gone */ }
    await this.client.close().catch(() => undefined);
  }
}

async function gsrtc(): Promise<void> {
  const g = new Live('gsrtc', 'gsrtc.in', 9335);
  const date = ymd(Number(a.days ?? 5));
  await g.start();
  try {
    if (a.record) { g.t0 = Date.now(); }
    const filming = a.record ? join(OUT, 'gsrtc') : undefined;
    // the window only exists after the first tool call starts; film from then on
    const s = g.call('gsrtc_search_buses', { from: 'Ahmedabad Gita Mandir', to: 'Rajkot Busport', date });
    await g.attachAndFilm(filming);
    const search = await s;
    if (search.isError) throw new Error('search failed');
    const buses = search.json.buses as { departureTime: string; busType: string; fromPrice: number; seatsAvailable: number }[];
    if (a.scout) {
      for (const b of buses) console.log(`${b.departureTime}  ${b.busType.split(':')[0]}  Rs.${b.fromPrice}  ${b.seatsAvailable} seats  (same-time: ${buses.filter(x => x.departureTime === b.departureTime).length})`);
      const first = buses.find(b => buses.filter(x => x.departureTime === b.departureTime).length === 1 && b.seatsAvailable >= 8);
      if (first) await g.call('gsrtc_select_bus_and_seats', { departureTime: first.departureTime, seats: ['ZZ'] }); // error lists the free seats
      return;
    }
    if (!a.time || !a.seat) throw new Error('--record needs --time and --seat');
    if (!DUMMY.mobile) throw new Error('set REEL_MOBILE to the dummy mobile number to type in');
    await sleep(1500);
    const sel = await g.call('gsrtc_select_bus_and_seats', { departureTime: a.time, seats: [a.seat] });
    if (sel.isError) throw new Error('seat selection failed');
    await sleep(1200);
    const pickup = sel.json.pickupPoints[0] as string, drop = sel.json.dropPoints[0] as string;
    await g.call('gsrtc_set_points_and_continue', { pickup, drop });
    await sleep(800);
    const fill = await g.call('gsrtc_fill_passenger_details', { passengers: [{ name: DUMMY.name, gender: DUMMY.gender, age: DUMMY.age }], mobile: DUMMY.mobile, email: DUMMY.email, agreeToTerms: false });
    if (fill.isError) throw new Error('passenger form failed');
    await sleep(1500);
    // The user asked for exactly this run, to the payment page. BOOK places one real ~15 minute hold; nothing is ever paid.
    const pay = await g.call('gsrtc_proceed_to_payment', { userConfirmed: true });
    if (pay.isError) throw new Error('did not reach the payment page');
    await sleep(3000);
    writeFileSync(join(OUT, 'gsrtc-meta.json'), JSON.stringify({ date, time: a.time, seat: a.seat, pickup, drop, message: pay.json?.message, fare: buses.find(b => b.departureTime === a.time)?.fromPrice }, null, 1));
  } finally { await g.stop(); }
}

async function tanna(): Promise<void> {
  const t = new Live('tanna', 'tannabus.in', 9336);
  await t.start();
  try {
    const filming = a.record ? join(OUT, 'tanna') : undefined;
    const s = t.call('tanna_search_buses', { from: 'Ahmedabad', to: 'Bhavnagar', date: ymd(4) });
    await t.attachAndFilm(filming);
    const r = await s;
    if (a.scout) for (const b of r.json?.buses ?? []) console.log(`${b.departureTime} ${b.busType} Rs.${b.fromPrice} ${b.seatsAvailable} seats`);
    await sleep(2500); // read-only: nothing is selected or submitted
  } finally { await t.stop(); }
}

mkdirSync(OUT, { recursive: true });
if (!a.scout && !a.record) { console.error('Usage: --scout | --record --time HH:MM --seat N'); process.exit(1); }
console.log(`mode: ${a.scout ? 'scout (read-only)' : 'record'}`);
await tanna();
await gsrtc();
process.exit(0);
