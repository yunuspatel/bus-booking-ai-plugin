import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { loadManifest, type Manifest, type StageName } from './manifest.js';
import type { BusOption, Contact, Passenger, SearchParams, Stage } from './types.js';
import { artifactsDir } from './util.js';
import { Assistant } from './assistant/bridge.js';
import { bringToFront, maximizeWindow } from './assistant/focus.js';

export const log = (...a: unknown[]) => console.error('[booker]', ...a); // stderr only: stdout belongs to MCP

export interface SessionOptions {
  /** Payment needs a visible window. Headless is only for tests of the earlier steps. */
  headless?: boolean;
}

/** The contract every platform adapter fulfils. The CLI, the MCP server and the smoke test only use this. */
export interface PlatformAdapter {
  readonly currentStage: Stage;
  readonly isOpen: boolean;
  /** Asks the user questions inside the browser window (read aloud; answered by voice, typing or tapping). */
  readonly assistant: Assistant;
  /** Opens the visible browser at the site's home page and brings it to the front. Safe to call repeatedly. */
  openBrowser(): Promise<void>;
  /** Call once the booking is handed to the user: from then on the automation must not touch anything in the window (see BaseSession). */
  releaseToUser(): void;
  onClose(cb: () => void): void;
  search(p: SearchParams): Promise<BusOption[]>;
  /** `busChoice` disambiguates several buses at the same time: a category ("VOLVO") or "#<index>" from the error's option list. */
  selectBusAndSeats(departureTime: string, seats: string[], busChoice?: string): Promise<{ pickupPoints: string[]; dropPoints: string[]; selectedSeats: string[] }>;
  setPointsAndContinue(pickup: string, drop: string): Promise<{ journeySummary: string }>;
  fillPassengerDetails(passengers: Passenger[], contact: Contact, agreeToTerms: boolean): Promise<{ warnings: string[]; summary: string }>;
  proceedToPayment(): Promise<{ url: string; message: string }>;
  close(): Promise<void>;
}

/**
 * Shared plumbing for adapters: one visible Chrome window, stage checks, error screenshots.
 * Stage methods default to "not automated yet", so a draft adapter only overrides the stages it has finished.
 * Adapters never type card/UPI/bank details: the flow always stops at the payment page.
 */
export abstract class BaseSession implements PlatformAdapter {
  protected browser?: Browser;
  protected page?: Page;
  protected stage: Stage = 'idle';
  /** Bumped by every stage call, so a payment confirmation can be tied to the exact booking state it was given for. */
  protected mutation = 0;
  readonly manifest: Manifest;
  readonly assistant: Assistant;

  constructor(readonly id: string, protected opts: SessionOptions = {}) {
    this.manifest = loadManifest(id);
    this.assistant = new Assistant({
      allowedHost: new URL(this.manifest.baseUrl).hostname,
      getMutation: () => this.mutation,
      openShadow: process.env.BUS_ASSISTANT_TEST === '1',
    });
  }

  get currentStage(): Stage { return this.stage; }
  /** True only while the booking WINDOW exists: on macOS, closing the last window leaves the Chrome process running. */
  get isOpen(): boolean { return !!this.browser?.isConnected() && !!this.page && !this.page.isClosed(); }
  onClose(cb: () => void) {
    let fired = false;
    const once = () => { if (!fired) { fired = true; cb(); } };
    this.browser?.on('disconnected', once);
    this.page?.on('close', once);
  }

  protected async ensurePage(): Promise<Page> {
    if (this.page && this.isOpen) return this.page;
    if (this.browser) { await this.browser.close().catch(() => undefined); this.browser = undefined; this.page = undefined; } // window was closed: start clean, never leak a faceless Chrome
    const headless = this.opts.headless ?? false;
    // A visible window must fit the user's screen (a fixed 1400x1000 viewport overflowed laptop screens and cut off the assistant panel),
    // so headed Chrome gets a normal window and the page simply follows its size. Headless keeps a fixed viewport (BUS_VIEWPORT=WxH overrides it for tests).
    const args = headless ? [] : ['--window-size=1280,800', '--window-position=40,30'];
    try {
      this.browser = await chromium.launch({ channel: 'chrome', headless, args });
    } catch {
      log('Google Chrome not found, falling back to bundled Chromium (run `npx playwright install chromium` if this fails)');
      this.browser = await chromium.launch({ headless, args });
    }
    const vp = /^(\d{3,4})x(\d{3,4})$/.exec(process.env.BUS_VIEWPORT ?? '');
    const viewport = headless ? { width: vp ? Number(vp[1]) : 1400, height: vp ? Number(vp[2]) : 1000 } : null;
    const ctx = await this.browser.newContext({ viewport });
    // Microphone only for the booking site itself (push-to-talk answers); never for any other origin.
    await ctx.grantPermissions(['microphone'], { origin: new URL(this.manifest.baseUrl).origin }).catch(() => undefined);
    await this.assistant.attach(ctx); // before the first page exists, so every page gets the overlay
    this.page = await ctx.newPage();
    this.assistant.bindPage(this.page);
    this.page.setDefaultTimeout(15000);
    this.watchWindow(ctx, this.page);
    if (!headless) await maximizeWindow(ctx, this.page);
    this.stage = 'idle';
    return this.page;
  }

  /**
   * Hand the window to the human. Playwright answers every JavaScript alert/confirm/prompt by itself: it dismisses them when nothing is
   * listening, and the GSRTC adapter dismisses them on purpose while filling the form. A dismissed confirm() is "Cancel", so the user's own
   * click on "Pay" would silently do nothing. A listener that does nothing keeps such a dialog open for the user to answer.
   */
  releaseToUser(): void {
    const page = this.page;
    if (!page || page.isClosed()) return;
    page.removeAllListeners('dialog');
    page.on('dialog', () => { /* the user answers; never auto-dismiss */ });
  }

  /** Diagnostics for "the window went away" reports. Hosts only (never full URLs, which can carry booking data). stderr only. */
  private watchWindow(ctx: BrowserContext, page: Page) {
    const host = (u: string) => { try { return new URL(u).host || u.slice(0, 20); } catch { return u.slice(0, 20); } };
    page.on('close', () => log(`booking window closed (stage: ${this.stage})`));
    page.on('crash', () => log(`booking page crashed (stage: ${this.stage})`));
    page.on('framenavigated', f => { if (f === page.mainFrame()) log(`navigated to ${host(f.url())} (stage: ${this.stage})`); });
    ctx.on('page', p => { if (p !== page) log(`the site opened another window: ${host(p.url())} (stage: ${this.stage})`); });
  }

  async openBrowser(): Promise<void> {
    const page = await this.ensurePage();
    if (page.url() === 'about:blank') await page.goto(this.manifest.baseUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await bringToFront(page);
  }

  protected need(...stages: Stage[]) {
    if (this.page?.isClosed() && this.stage !== 'idle') {
      this.stage = 'idle';
      throw new Error('The booking window was closed, so this booking was lost (the browser may still be running without a window). Nothing was paid. Tell the user, and start again from the search.');
    }
    if (!stages.includes(this.stage)) {
      throw new Error(`Step not allowed now (current stage: ${this.stage}; needs: ${stages.join(' or ')}). Call the earlier steps first.`);
    }
  }

  protected async guard<T>(label: string, fn: () => Promise<T>): Promise<T> {
    this.mutation++;
    try {
      return await fn();
    } catch (e) {
      let shot: string | undefined;
      try { shot = join(artifactsDir(), `error-${this.id}-${label}.png`); await this.page?.screenshot({ path: shot }); } catch { shot = undefined; /* best effort */ }
      throw new Error(`${label} failed: ${(e as Error).message.split('\n')[0]}${shot ? ` (screenshot: ${shot})` : ''}`);
    }
  }

  protected notAutomated(stage: StageName): never {
    throw new Error(
      `The "${stage}" step is not automated for ${this.manifest.name} yet. ` +
      `Continue manually in the open browser window (${this.manifest.baseUrl}), or finish onboarding (platforms/${this.id}/NOTES.md).`);
  }

  // ---- stage methods: override the ones the platform has implemented ----------
  async search(_p: SearchParams): Promise<BusOption[]> { return this.notAutomated('search'); }
  async selectBusAndSeats(_t: string, _s: string[], _busChoice?: string): Promise<{ pickupPoints: string[]; dropPoints: string[]; selectedSeats: string[] }> { return this.notAutomated('seats'); }
  async setPointsAndContinue(_p: string, _d: string): Promise<{ journeySummary: string }> { return this.notAutomated('points'); }
  async fillPassengerDetails(_p: Passenger[], _c: Contact, _a: boolean): Promise<{ warnings: string[]; summary: string }> { return this.notAutomated('passenger'); }
  async proceedToPayment(): Promise<{ url: string; message: string }> { return this.notAutomated('payment'); }

  async close() {
    this.assistant.reset();
    await this.browser?.close().catch(() => undefined);
    this.browser = undefined; this.page = undefined; this.stage = 'idle';
  }
}

/**
 * Several buses can leave at the same minute. Never pick one: narrow by the user's answer (`#<index>` or a category
 * such as "VOLVO"), and if that still isn't exactly one bus, throw an error listing the options so the agent asks the user.
 */
export function chooseBus(matches: BusOption[], departureTime: string, busChoice?: string): BusOption {
  const choice = busChoice?.trim();
  let pool = matches;
  if (choice && matches.length > 1) {
    const byIndex = /^#?\d+$/.test(choice) ? matches.filter(b => b.index === Number(choice.replace('#', ''))) : [];
    pool = byIndex.length ? byIndex : matches.filter(b => b.busType.toLowerCase().includes(choice.toLowerCase()));
  }
  if (pool.length === 1) return pool[0]!;
  const list = (pool.length ? pool : matches).map(b => `[#${b.index}] ${b.busType}, Rs.${b.fromPrice ?? '?'}, ${b.seatsAvailable ?? '?'} seats`).join(' | ');
  const sameCategory = new Set(matches.map(b => b.busType.split(':')[0]?.trim())).size === 1;
  throw new Error(pool.length === 0
    ? `No bus departing at ${departureTime} matches "${choice}". Options: ${list}. Ask the user which one (category or #index).`
    : sameCategory
      ? `Several buses depart at ${departureTime} in the SAME category: ${list}. Show the user the fare and seats left of each, ask which one, and pass its #index as busChoice; never choose for them.`
      : `Several buses depart at ${departureTime}: ${list}. Ask the user which category they want (or the #index if the category repeats); never choose for them.`);
}

/** Maps each manifest stage to the adapter method that implements it (used by the checker). */
export const STAGE_METHOD: Record<StageName, keyof PlatformAdapter> = {
  search: 'search',
  seats: 'selectBusAndSeats',
  points: 'setPointsAndContinue',
  passenger: 'fillPassengerDetails',
  payment: 'proceedToPayment',
};
