import { chromium, type Browser, type Page } from 'playwright';
import type { BusOption, Contact, Passenger, SearchParams, Stage } from './types.js';
import { MONTHS, esc, parseDate, to24h, validateContact } from './util.js';

const HOME = 'https://tannabus.in/#/';
const log = (...a: unknown[]) => console.error('[booker]', ...a); // stderr only: stdout belongs to MCP

export interface BookerOptions {
  /** Payment needs a visible window. Headless is only for tests of the earlier steps. */
  headless?: boolean;
}

/**
 * One stateful booking flow in one visible browser window.
 * Every step validates the stage it needs, and the flow ALWAYS stops at the payment page.
 * This class never types card/UPI/bank details.
 */
export class BookingSession {
  private browser?: Browser;
  private page?: Page;
  private stage: Stage = 'idle';
  private busIndex?: number;
  private seats: string[] = [];
  private passengerCount = 0;
  private lastSearch?: SearchParams;

  constructor(private opts: BookerOptions = {}) {}

  get currentStage(): Stage { return this.stage; }
  get isOpen(): boolean { return !!this.browser?.isConnected(); }
  onClose(cb: () => void) { this.browser?.on('disconnected', cb); }

  private async ensurePage(): Promise<Page> {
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

  private need(...stages: Stage[]) {
    if (!stages.includes(this.stage)) {
      throw new Error(`Step not allowed now (current stage: ${this.stage}; needs: ${stages.join(' or ')}). Call the earlier steps first.`);
    }
  }

  private async guard<T>(label: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      try { await this.page?.screenshot({ path: `artifacts/error-${label}.png` }); } catch { /* best effort */ }
      throw new Error(`${label} failed: ${(e as Error).message.split('\n')[0]} (screenshot: artifacts/error-${label}.png)`);
    }
  }

  // ---- 1. search ---------------------------------------------------------
  async search({ from, to, date }: SearchParams): Promise<BusOption[]> {
    return this.guard('search', async () => {
      this.lastSearch = { from, to, date };
      const target = parseDate(date);
      const page = await this.ensurePage();
      await page.goto(HOME, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.locator('#FromCity').waitFor({ timeout: 30000 });

      for (const [id, city] of [['FromCity', from], ['ToCity', to]] as const) {
        const input = page.locator(`#${id}`);
        await input.click();
        await input.fill(city);
        const opt = page.getByRole('option', { name: new RegExp(esc(city), 'i') }).first();
        try {
          await opt.waitFor({ timeout: 5000 });
        } catch {
          throw new Error(`No city matching "${city}" for ${id}.`);
        }
        await opt.click();
      }

      await page.locator('#txtFromDate').click();
      const picker = page.locator('.datepicker-days');
      for (let i = 0; i < 13; i++) {
        const header = (await picker.locator('.datepicker-switch').innerText()).trim();
        if (header === `${MONTHS[target.m - 1]} ${target.y}`) break;
        const next = picker.locator('th.next');
        if (i === 12 || (await next.evaluate(e => (e as HTMLElement).style.visibility)) === 'hidden') {
          throw new Error(`Date ${date} is outside the bookable window.`);
        }
        await next.click();
      }
      const day = picker.locator('td.day:not(.old):not(.new)').filter({ hasText: new RegExp(`^${target.d}$`) });
      if ((await day.count()) === 0 || (await day.first().getAttribute('class'))?.includes('disabled')) {
        throw new Error(`${date} is not selectable (past date or not open for booking).`);
      }
      await day.first().click();

      await page.locator('button.searchbtn').click();
      await page.waitForURL(/AvailbleRoutes/);
      const found = await page.locator('[id^=SelectseatTab_]').first().waitFor({ timeout: 15000 }).then(() => true, () => false);
      this.stage = 'searched';
      this.busIndex = undefined;
      this.seats = [];
      return found ? this.readBuses() : [];
    });
  }

  private async readBuses(): Promise<BusOption[]> {
    const page = this.page!;
    return page.$$eval('[id^=SelectseatTab_]', buttons =>
      buttons.map(btn => {
        let card: HTMLElement | null = btn as HTMLElement;
        while (card && !(card.querySelectorAll('[id^=SelectseatTab_]').length === 1 && /\d{1,2}:\d{2}\s?[AP]M/i.test(card.innerText) && /Seats? Available/i.test(card.innerText))) {
          card = card.parentElement;
        }
        const text = card?.innerText ?? '';
        const times = text.match(/\d{1,2}:\d{2}\s?[AP]M/gi) ?? [];
        const price = text.match(/STARTS AT\s*[₹Rs.\s]*([\d,]+)/i)?.[1];
        const seats = text.match(/(\d+)\s+Seats? Available/i)?.[1];
        const type = text.split('\n').map(s => s.trim()).find(s => /^\d\s*X\s*\d/i.test(s)) ?? '';
        return {
          index: Number(btn.id.replace('SelectseatTab_', '')),
          departureTime: times[0] ?? '',
          arrivalTime: times[1] ?? '',
          busType: type,
          fromPrice: price ? Number(price.replace(/,/g, '')) : null,
          seatsAvailable: seats ? Number(seats) : null,
        };
      }));
  }

  // ---- 2. pick bus + seats -------------------------------------------------
  async selectBusAndSeats(departureTime: string, seats: string[]): Promise<{ pickupPoints: string[]; dropPoints: string[]; selectedSeats: string[] }> {
    this.need('searched', 'seats_selected', 'points_selected');
    if (seats.length === 0) throw new Error('Provide at least one seat.');
    return this.guard('select-seats', async () => {
      const page = this.page!;
      // An opened seat panel replaces that bus's "View Seats" button and keeps earlier seat clicks.
      // Re-running the search gives a clean page, so retries and seat changes always start fresh.
      if (this.busIndex !== undefined && this.lastSearch) await this.search(this.lastSearch);
      const want = to24h(departureTime);
      const buses = await this.readBuses();
      const matches = buses.filter(b => b.departureTime && to24h(b.departureTime) === want);
      if (matches.length === 0) {
        throw new Error(`No bus departs at ${departureTime}. Available: ${buses.map(b => b.departureTime).join(', ') || 'none'}.`);
      }
      if (matches.length > 1) {
        throw new Error(`Several buses depart at ${departureTime}: ${matches.map(b => `${b.busType} (#${b.index})`).join('; ')}. Ask the user which one.`);
      }
      const bus = matches[0]!;
      await page.locator(`#SelectseatTab_${bus.index}`).click();
      await page.locator('.bookingseatchart').waitFor();
      this.busIndex = bus.index;

      for (const seat of seats) {
        const exact = new RegExp(`^\\s*${esc(seat)}\\s*$`);
        const label = page.locator('.bookingseatchart span.seat').filter({ hasText: exact });
        // `has` is matched relative to the seat element, so it needs its own un-prefixed locator
        const free = page.locator('.bookingseatchart .seat-icon02.seat_available').filter({ has: page.locator('span.seat', { hasText: exact }) });
        if ((await free.count()) === 0) {
          const open = (await page.locator('.bookingseatchart .seat-icon02.seat_available span.seat').allInnerTexts()).map(s => s.trim());
          const why = (await label.count()) === 0 ? 'does not exist on this bus' : 'is not available';
          throw new Error(`Seat "${seat}" ${why}. Free seats: ${open.join(', ')}.`);
        }
        await free.first().click();
      }
      this.seats = seats;

      const pickupPoints = await this.readOptions('#ddlboardingPoint');
      const dropPoints = await this.readOptions('#ddldroppingPoint');
      this.stage = 'seats_selected';
      return { pickupPoints, dropPoints, selectedSeats: seats };
    });
  }

  private async readOptions(inputSel: string): Promise<string[]> {
    const page = this.page!;
    await page.locator(inputSel).click();
    const opts = (await page.getByRole('option').allInnerTexts()).map(s => s.trim()).filter(s => s && !/^select\s/i.test(s));
    await page.keyboard.press('Escape');
    return opts;
  }

  private async choose(inputSel: string, wanted: string, kind: string) {
    const page = this.page!;
    await page.locator(inputSel).click();
    const options = page.getByRole('option').filter({ hasNotText: /^\s*Select\s/i });
    const hits = options.filter({ hasText: new RegExp(esc(wanted), 'i') });
    const n = await hits.count();
    if (n === 0) throw new Error(`No ${kind} point matches "${wanted}".`);
    if (n > 1) {
      const names = (await hits.allInnerTexts()).map(s => s.trim()).join(' | ');
      throw new Error(`"${wanted}" matches several ${kind} points: ${names}. Be more specific.`);
    }
    await hits.first().click();
  }

  // ---- 3. points -> Continue ----------------------------------------------
  async setPointsAndContinue(pickup: string, drop: string): Promise<{ journeySummary: string }> {
    this.need('seats_selected', 'points_selected');
    return this.guard('set-points', async () => {
      const page = this.page!;
      await this.choose('#ddlboardingPoint', pickup, 'pickup');
      await this.choose('#ddldroppingPoint', drop, 'drop');
      await page.getByRole('button', { name: /^continue$/i }).click();
      await page.locator('#Journy_0_0_name').waitFor();
      this.passengerCount = await page.locator('input[name=name]').count();
      this.stage = 'points_selected';
      return { journeySummary: await this.modalText() };
    });
  }

  private async modalText(): Promise<string> {
    const dlg = this.page!.locator('[role=dialog], .modal').filter({ has: this.page!.locator('#Journy_0_0_name') }).first();
    return (await dlg.innerText()).replace(/\n{2,}/g, '\n').trim();
  }

  // ---- 4. passenger details + T&C (does NOT proceed) ------------------------
  async fillPassengerDetails(passengers: Passenger[], contact: Contact, agreeToTerms: boolean): Promise<{ warnings: string[]; summary: string }> {
    this.need('points_selected', 'passenger_filled');
    if (passengers.length !== this.passengerCount) {
      throw new Error(`Form has ${this.passengerCount} passenger row(s) (one per seat) but ${passengers.length} passenger(s) were given.`);
    }
    validateContact(contact.mobile, contact.email);
    return this.guard('fill-passenger', async () => {
      const page = this.page!;
      const warnings: string[] = [];
      for (const [i, p] of passengers.entries()) {
        if (!p.name.trim()) throw new Error(`Passenger ${i + 1} needs a name.`);
        await page.locator(`#Journy_0_${i}_name`).fill(p.name.trim());
        await page.locator(`#Journy_0_${i}_gender`).click();
        await page.getByRole('option', { name: new RegExp(`^${esc(p.gender)}$`, 'i') }).click();
        if (p.age !== undefined) warnings.push('The site has no age field; age was not entered.');
      }
      await page.locator('input[name=custMobile]').fill(contact.mobile);
      await page.locator('input[name=custEmail]').fill(contact.email);
      await this.setTerms(agreeToTerms);
      this.stage = 'passenger_filled';
      return { warnings: [...new Set(warnings)], summary: await this.modalText() };
    });
  }

  /** The Terms box is custom-styled (real input hidden), so click its label and verify the resulting state. */
  private async setTerms(wanted: boolean) {
    const page = this.page!;
    const input = page.locator('#Terms');
    if ((await input.isChecked()) === wanted) return;
    const targets = [page.locator('label[for="Terms"]'), page.getByText(/I Agree To All/i), input];
    for (const t of targets) {
      try { await t.first().click({ timeout: 3000, force: true }); } catch { continue; }
      if ((await input.isChecked()) === wanted) return;
    }
    throw new Error('Could not set the Terms & Conditions checkbox.');
  }

  // ---- 5. proceed to payment, then hand over to the human -----------------------
  async proceedToPayment(): Promise<{ url: string; message: string }> {
    this.need('passenger_filled');
    if (this.opts.headless) throw new Error('Payment needs a visible browser; start without headless.');
    return this.guard('proceed', async () => {
      const page = this.page!;
      if (!(await page.locator('#Terms').isChecked())) throw new Error('Terms & Conditions are not ticked.');
      await page.getByRole('button', { name: /proceed to payment/i }).click();
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await page.bringToFront();
      this.stage = 'at_payment';
      return {
        url: page.url(),
        message: 'Reached the payment step. The browser window is left open: enter payment details and pay manually. Nothing further is automated.',
      };
    });
  }

  async close() {
    await this.browser?.close().catch(() => undefined);
    this.browser = undefined; this.page = undefined; this.stage = 'idle';
  }
}
