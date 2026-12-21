import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { loadManifest, type Manifest, type StageName } from './manifest.js';
import type { BusOption, Contact, Passenger, SearchParams, Stage } from './types.js';
import { artifactsDir } from './util.js';

export const log = (...a: unknown[]) => console.error('[booker]', ...a); // stderr only: stdout belongs to MCP

export interface SessionOptions {
  /** Payment needs a visible window. Headless is only for tests of the earlier steps. */
  headless?: boolean;
}

/** The contract every platform adapter fulfils. The CLI, the MCP server and the smoke test only use this. */
export interface PlatformAdapter {
  readonly currentStage: Stage;
  readonly isOpen: boolean;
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
  readonly manifest: Manifest;

  constructor(readonly id: string, protected opts: SessionOptions = {}) {
    this.manifest = loadManifest(id);
  }

  get currentStage(): Stage { return this.stage; }
  get isOpen(): boolean { return !!this.browser?.isConnected(); }
  onClose(cb: () => void) { this.browser?.on('disconnected', cb); }

  protected async ensurePage(): Promise<Page> {
    if (this.page && this.isOpen) return this.page;
    const headless = this.opts.headless ?? false;
    try {
      this.browser = await chromium.launch({ channel: 'chrome', headless });
    } catch {
      log('Google Chrome not found, falling back to bundled Chromium (run `npx playwright install chromium` if this fails)');
      this.browser = await chromium.launch({ headless });
    }
    const ctx = await this.browser.newContext({ viewport: { width: 1400, height: 1000 } });
    this.page = await ctx.newPage();
    this.page.setDefaultTimeout(15000);
    this.stage = 'idle';
    return this.page;
  }

  protected need(...stages: Stage[]) {
    if (!stages.includes(this.stage)) {
      throw new Error(`Step not allowed now (current stage: ${this.stage}; needs: ${stages.join(' or ')}). Call the earlier steps first.`);
    }
  }

  protected async guard<T>(label: string, fn: () => Promise<T>): Promise<T> {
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
