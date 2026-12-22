import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { BrowserContext, Frame, Page } from 'playwright';
import type { AskKind, AskOutcome, AskRequest, AskVia, FormGroup } from '../types.js';
import { bringToFront } from './focus.js';

export type Lang = 'en-IN' | 'hi-IN' | 'gu-IN';
const LANGS: readonly Lang[] = ['en-IN', 'hi-IN', 'gu-IN'];

/** Who called the exposed function (Playwright does not export this type). */
interface BindingSource { context: BrowserContext; page: Page; frame: Frame }

type OverlayAsk = Omit<AskRequest, 'kind'> & { id: string; kind: AskKind | 'form'; groups?: FormGroup[] };

/** What the page renders. Node owns it; the page only displays it and reports what the user did. */
interface OverlayState {
  enabled: boolean;
  lang: Lang;
  ask: OverlayAsk | null;
  /** Shown as a "working" pill while the automation is busy; also greys out any open question so it cannot sit on top of a click. */
  working: string | null;
  note: { id: number; text: string; speak: boolean } | null;
  handover: boolean;
}

export interface AssistantOptions {
  /** Hostname of the booking site (from the manifest). The overlay and its bridge only work there, never on a payment gateway. */
  allowedHost: string;
  /** Counter that changes whenever the booking changes (any stage call). A payment confirmation only counts for the booking it was given for. */
  getMutation: () => number;
  /** Tests only: open shadow root so Playwright can reach the overlay. */
  openShadow?: boolean;
}

interface Pending {
  id: string;
  kind: AskKind | 'form';
  done: boolean;
  promise: Promise<AskOutcome>;
  resolve: (o: AskOutcome) => void;
  idleTimer: NodeJS.Timeout;
}

const IDLE_LIMIT_MS = 10 * 60_000;
const MAX_TEXT = 2000;
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** Reads the client files next to this module (src/ in development, dist/src/ in the built package). */
function clientSource(): string {
  const read = (f: string) => readFileSync(new URL(`./client/${f}`, import.meta.url), 'utf8');
  const normalize = read('normalize.js').replace(/^export /gm, '');
  return `${normalize}\n${read('overlay.js')}`;
}

/**
 * Shows the AI's questions inside the booking browser, reads them aloud and returns what the user answers
 * by voice, typing or tapping. One question at a time. Never touches payment pages: see `trusted()`.
 */
export class Assistant {
  /** True once any question was asked through the browser. From then on the payment tap-confirmation is mandatory. */
  used = false;
  private page?: Page;
  private bound?: BrowserContext;
  private pending?: Pending;
  private paymentConfirm?: { mutation: number };
  private handoverTimer?: NodeJS.Timeout;
  private noteSeq = 0;
  private state: OverlayState = { enabled: true, lang: 'en-IN', ask: null, working: null, note: null, handover: false };

  constructor(private readonly opts: AssistantOptions) {}

  get language(): Lang { return this.state.lang; }
  get hasOpenQuestion(): boolean { return !!this.pending && !this.pending.done; }

  /** Call once per browser context, BEFORE its first page is created. */
  async attach(ctx: BrowserContext): Promise<void> {
    this.bound = ctx;
    await ctx.exposeBinding('__busCall', (src, msg) => this.onMessage(src, msg));
    const cfg = { host: this.opts.allowedHost, openShadow: !!this.opts.openShadow };
    await ctx.addInitScript({ content: `(function(){var CFG=${JSON.stringify(cfg)};\n${clientSource()}\n})();` });
  }

  bindPage(page: Page): void { this.page = page; }

  /** Forget everything (browser closed or flow cancelled). */
  reset(): void {
    if (this.pending && !this.pending.done) this.finish({ status: 'closed', message: 'The browser window was closed.' });
    clearTimeout(this.handoverTimer);
    this.page = undefined; this.bound = undefined; this.paymentConfirm = undefined; this.used = false;
    this.state = { enabled: true, lang: this.state.lang, ask: null, working: null, note: null, handover: false };
  }

  // ---- asking -------------------------------------------------------------------------------------------
  async ask(req: AskRequest, waitMs: number): Promise<AskOutcome> {
    return this.open({ ...req }, req.kind, waitMs);
  }

  async askForm(title: string, groups: FormGroup[], waitMs: number): Promise<AskOutcome> {
    return this.open({ kind: 'form', question: title, groups }, 'form', waitMs);
  }

  private async open(req: Omit<OverlayAsk, 'id'>, kind: AskKind | 'form', waitMs: number): Promise<AskOutcome> {
    if (this.pending && !this.pending.done) {
      throw new Error(`A question (id ${this.pending.id}) is still open in the browser. Call await_answer to get its answer before asking another.`);
    }
    this.used = true;
    const id = randomUUID().slice(0, 8);
    let resolve!: (o: AskOutcome) => void;
    const promise = new Promise<AskOutcome>(r => { resolve = r; });
    const idleTimer = setTimeout(() => this.finish({ status: 'timed_out', message: 'The user did not answer within 10 minutes. Tell them in chat and stop.' }), IDLE_LIMIT_MS);
    idleTimer.unref();
    this.pending = { id, kind, done: false, promise, resolve, idleTimer };
    this.paymentConfirm = undefined; // any new question retracts an earlier payment confirmation
    this.state = { ...this.state, enabled: true, handover: false, ask: { ...req, id } };
    await bringToFront(this.page);
    await this.push();
    return this.wait(id, waitMs);
  }

  /** Wait for the answer to the open question, or report that the user is still thinking. */
  async wait(id: string | undefined, waitMs: number): Promise<AskOutcome> {
    const p = this.pending;
    if (!p || (id && p.id !== id)) throw new Error(id ? `No open question with id ${id}.` : 'No question is open.');
    const r = await Promise.race([p.promise, sleep(waitMs).then(() => undefined)]);
    if (r) return r;
    return { status: 'waiting', askId: p.id, message: 'The user has not answered yet. Call await_answer again (do not ask the question again).' };
  }

  private finish(o: AskOutcome) {
    const p = this.pending;
    if (!p || p.done) return;
    p.done = true;
    clearTimeout(p.idleTimer);
    p.resolve(o);
    this.state = { ...this.state, ask: null };
    void this.push();
  }

  // ---- messages from the page --------------------------------------------------------------------------
  /** Only the booking site's top frame may talk to us: a payment gateway or an ad frame in the same window gets nothing. */
  private trusted(src: BindingSource): boolean {
    if (!this.page || src.page !== this.page || src.frame !== this.page.mainFrame()) return false;
    try {
      const h = new URL(src.frame.url()).hostname;
      return h === this.opts.allowedHost || h === `www.${this.opts.allowedHost}`;
    } catch { return false; }
  }

  private async onMessage(src: BindingSource, msg: unknown): Promise<OverlayState | { ok: boolean } | null> {
    if (!this.trusted(src) || !msg || typeof msg !== 'object') return null;
    const m = msg as Record<string, unknown>;
    switch (m.t) {
      case 'hello': return this.state;
      case 'lang':
        if (LANGS.includes(m.lang as Lang)) this.state = { ...this.state, lang: m.lang as Lang };
        return { ok: true };
      case 'answer':
      case 'form': return { ok: this.onAnswer(m) };
      default: return null;
    }
  }

  private onAnswer(m: Record<string, unknown>): boolean {
    const p = this.pending;
    if (!p || p.done || m.askId !== p.id) return false;
    const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : undefined);
    const via = (['voice', 'typed', 'tap', 'form'] as const).includes(m.via as AskVia) ? (m.via as AskVia) : 'typed';
    const language = LANGS.includes(m.lang as Lang) ? (m.lang as Lang) : this.state.lang;
    this.state = { ...this.state, lang: language };

    if (p.kind === 'form') {
      if (m.t !== 'form' || !Array.isArray(m.groups)) return false;
      const groups = (m.groups as { title?: unknown; values?: Record<string, unknown> }[]).map(g => ({
        title: text(g.title) ?? '',
        values: Object.fromEntries(Object.entries(g.values ?? {}).map(([k, v]) => [k, typeof v === 'boolean' ? v : (text(v) ?? '')])),
      }));
      this.finish({ status: 'answered', via: 'form', language, groups });
      return true;
    }
    if (m.t !== 'answer') return false;
    const answer = text(m.answer);
    const optionValue = text(m.optionValue);
    if (p.kind === 'confirm_payment' && optionValue === 'proceed') {
      // Only a real, physical click on the button counts: a script or a spoken "yes" cannot start a payment.
      if (via !== 'tap' || m.trusted !== true) return false;
      this.paymentConfirm = { mutation: this.opts.getMutation() };
    }
    this.finish({ status: 'answered', answer, optionValue, via, language });
    return true;
  }

  // ---- payment gate ---------------------------------------------------------------------------------
  /**
   * Once the assistant has been used, `proceed_to_payment` only works right after the user tapped "Proceed to payment"
   * in the browser for the current state of the booking. (Without the assistant the older chat-based confirmation still applies.)
   */
  requirePaymentConfirmation(askToolName: string): void {
    if (!this.used) return;
    const c = this.paymentConfirm;
    if (!c || c.mutation !== this.opts.getMutation()) {
      throw new Error(`The user has not confirmed payment in the browser. Show the final summary with ${askToolName} (kind "confirm_payment"); they must tap "Proceed to payment" themselves. Any change to the booking needs a new confirmation.`);
    }
    this.paymentConfirm = undefined;
  }

  // ---- status / notes / hand-over --------------------------------------------------------------------
  /** Show or clear a "working on it" pill. While set, an open question is greyed out and click-through. */
  setWorking(text: string | null): void {
    this.state = { ...this.state, working: text };
    void this.push();
  }

  async notify(text: string, speak: boolean): Promise<void> {
    this.used = true;
    this.state = { ...this.state, enabled: true, note: { id: ++this.noteSeq, text: text.slice(0, MAX_TEXT), speak } };
    await bringToFront(this.page);
    await this.push();
  }

  /** After "Proceed To Payment": show and speak one last message, then remove the overlay for good. */
  async handover(): Promise<void> {
    if (!this.used) return;
    this.state = { ...this.state, ask: null, working: null, handover: true };
    await this.push();
    this.handoverTimer = setTimeout(() => { this.state = { ...this.state, enabled: false, handover: false }; void this.push(); }, 15_000);
    this.handoverTimer.unref();
  }

  /** Remove the overlay right now and keep it away (the page is about to become a payment page). */
  async disable(): Promise<void> {
    this.state = { ...this.state, enabled: false, ask: null, working: null, handover: false };
    await this.push();
  }

  private async push(): Promise<void> {
    const page = this.page;
    if (!page || page.isClosed()) return;
    // A navigation in flight can reject this; the page asks again with `hello` when it loads, so nothing is lost.
    await page.evaluate(s => (window as unknown as { __busRender?: (s: unknown) => void }).__busRender?.(s), this.state).catch(() => undefined);
  }
}
