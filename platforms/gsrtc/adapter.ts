// Adapter for GSRTC (https://gsrtc.in/site/). DRAFT: only the search stage is automated so far.
// Discovery facts and the remaining TODOs are in NOTES.md. Selectors below were verified against the live site.
// Rules that never change: never type card/UPI/bank/OTP/password values, never solve a CAPTCHA, stop at the payment page.
import type { Locator, Page } from 'playwright';
import { BaseSession, chooseBus, type SessionOptions } from '../../src/session.js';
import type { BusOption, Contact, Passenger, SearchParams } from '../../src/types.js';
import { MONTHS, parseDate, to24h, validateContact } from '../../src/util.js';

const MAX_CANDIDATES = 15;
const MAX_SEATS = 6; // the search form's passenger-count box offers 1-6

export class GsrtcSession extends BaseSession {
  private lastSearch?: SearchParams;
  /** The site fixes how many seats (= passenger rows) a booking may have at SEARCH time, via #selectNoOfPassengersA. */
  private passengerCount = 1;
  private busIndex?: number;
  private bus?: BusOption;
  private seats: string[] = [];
  private pickup = '';
  private drop = '';
  /** The site reports every validation error through window.alert(); we capture them instead of losing them. */
  private alerts: string[] = [];

  constructor(opts: SessionOptions = {}) { super('gsrtc', opts); }

  protected override async ensurePage(): Promise<Page> {
    const existing = this.page && this.isOpen;
    const page = await super.ensurePage();
    if (!existing) page.on('dialog', d => { this.alerts.push(d.message().trim()); void d.dismiss(); });
    return page;
  }

  private panel(): Locator { return this.page!.locator(`#dvLoadStatusTR${this.busIndex}`); }

  // ---- 1. search ----------------------------------------------------------------------------------
  override async search(p: SearchParams): Promise<BusOption[]> {
    return this.runSearch(p, 1);
  }

  private async runSearch(params: SearchParams, passengers: number): Promise<BusOption[]> {
    const { from, to, date, singleLady } = params;
    return this.guard('search', async () => {
      this.lastSearch = { from, to, date, singleLady: !!singleLady };
      this.passengerCount = passengers;
      this.busIndex = undefined;
      const target = parseDate(date);
      const page = await this.ensurePage();
      // A second search in the same browser session (e.g. after a seat was taken and the user picks another) must start clean: with the
      // previous search's cookies the results page's script fails and the seat button then does nothing (seen 2026-12-22).
      await page.context().clearCookies();
      await page.evaluate(() => { try { sessionStorage.clear(); localStorage.clear(); } catch { /* not on the site yet */ } }).catch(() => undefined);
      await page.goto(this.manifest.baseUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.locator('#matchStartPlaceA').waitFor({ timeout: 30000 });
      // A welcome popup (#popup-overlay) intercepts every click until it is closed.
      await page.locator('#popup-close').click({ timeout: 4000 }).catch(() => undefined);
      await page.locator('#popup-overlay').waitFor({ state: 'hidden', timeout: 4000 }).catch(() => undefined);

      await this.pickStation(page, '#matchStartPlaceA', from, 'from');
      await this.pickStation(page, '#matchEndPlaceA', to, 'to');
      await this.pickDate(page, target, date);
      await page.locator('#selectNoOfPassengersA').selectOption(String(passengers));
      // "Single Lady" (#singleLadyA): the site then locks the passenger box to 1 and sends singleLady=Y with the search.
      if (singleLady) await page.locator('#singleLadyA').check();

      await Promise.all([
        page.waitForLoadState('domcontentloaded'),
        page.locator('#advance button.btn-search').click(),
      ]);
      // "No service" sends the user back to the home page with ?searchError=...
      const found = await page.locator('button[onclick*="showLayOut"]').first().waitFor({ timeout: 20000 }).then(() => true, () => false);
      this.stage = 'searched';
      if (!found || page.url().includes('searchError')) return [];
      return this.readBuses(page);
    });
  }

  /**
   * Place boxes are jQuery-UI autocompletes over STATIONS ("AHMEDABAD GITA MANDIR BUS PORT"), min 3 chars.
   * Each box owns a <ul.ui-autocomplete>; only the visible one is current. Never auto-pick among several.
   */
  private async pickStation(page: Page, selector: string, text: string, kind: string) {
    if (text.trim().length < 3) throw new Error(`The ${kind} station needs at least 3 characters.`);
    const input = page.locator(selector);
    await input.click();
    await input.fill('');
    await input.pressSequentially(text.trim(), { delay: 60 });
    const items = page.locator('ul.ui-autocomplete:visible li.ui-menu-item');
    try {
      await items.first().waitFor({ timeout: 6000 });
    } catch {
      throw new Error(`No ${kind} station matching "${text}".`);
    }
    await page.waitForTimeout(400); // let the menu settle after the last keystroke
    const names = (await items.allInnerTexts()).map(s => s.trim()).filter(Boolean);
    const exact = names.filter(n => n.toLowerCase() === text.trim().toLowerCase());
    const pool = exact.length === 1 ? exact : names;
    if (pool.length > 1) {
      const shown = pool.slice(0, MAX_CANDIDATES).join(' | ');
      throw new Error(`"${text}" matches several ${kind} stations: ${shown}${pool.length > MAX_CANDIDATES ? ' | ...' : ''}. Ask the user which one.`);
    }
    await items.nth(names.indexOf(pool[0]!)).click();
    const chosen = (await input.inputValue()).trim();
    if (!chosen) throw new Error(`Could not select the ${kind} station "${text}".`);
  }

  /** jQuery UI datepicker on a readonly input: walk the months, then click an enabled day (`td[data-handler=selectDay]`). */
  private async pickDate(page: Page, target: { d: number; m: number; y: number }, raw: string) {
    await page.locator('#datepickerOA').click();
    const picker = page.locator('#ui-datepicker-div');
    await picker.waitFor();
    for (let i = 0; i < 13; i++) {
      const month = (await picker.locator('.ui-datepicker-month').innerText()).trim();
      const year = (await picker.locator('.ui-datepicker-year').innerText()).trim();
      if (month === MONTHS[target.m - 1] && year === String(target.y)) break;
      const next = picker.locator('a.ui-datepicker-next');
      if (i === 12 || ((await next.getAttribute('class')) ?? '').includes('ui-state-disabled')) {
        throw new Error(`Date ${raw} is outside the bookable window.`);
      }
      await next.click();
    }
    const day = picker.locator('td[data-handler="selectDay"] a').filter({ hasText: new RegExp(`^${target.d}$`) });
    if ((await day.count()) === 0) throw new Error(`${raw} is not selectable (past date or not open for booking).`);
    await day.first().click();
  }

  /**
   * Each service has a seat button: onclick="showLayOut('<id>,<n>,<TYPE>,<n>,<n>,<duration>,<departure>,<boarding stop>,<origin>,<destination>,<code>,<flag>','<idx>','<seats>')".
   * Times are 24h "HH:MM". Several services can depart at the same minute from different stops, so the origin/destination go into busType.
   */
  private async readBuses(page: Page): Promise<BusOption[]> {
    const rows = await page.$$eval('button[onclick*="showLayOut"]', buttons => buttons.map(btn => {
      const m = (btn.getAttribute('onclick') ?? '').match(/showLayOut\('([^']*)'\s*,\s*'(\d+)'\s*,\s*'(\d+)'/);
      let card: Element | null = btn;
      while (card && !card.querySelector('.WebRupee')) card = card.parentElement;
      // `.fare` also wraps the duration ("04:30"), so read the rupee amounts. With a discount there are two: original, then discounted.
      const amounts = [...(card?.querySelectorAll('.WebRupee') ?? [])].map(e => (e.textContent ?? '').replace(/[^\d.]/g, '')).filter(Boolean);
      const fare = amounts[amounts.length - 1];
      return { args: m?.[1] ?? '', index: Number(m?.[2] ?? -1), seats: Number(m?.[3] ?? NaN), fare: fare ?? '' };
    }));
    return rows.filter(r => r.args).map(r => {
      const p = r.args.split(',');
      const [dh, dm] = (p[6] ?? '').split(':').map(Number);
      const [uh, um] = (p[5] ?? '').split(':').map(Number);
      const arrive = dh === undefined || dm === undefined || uh === undefined || um === undefined || [dh, dm, uh, um].some(Number.isNaN)
        ? '' : ((t: number) => `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`)(dh * 60 + dm + uh * 60 + um);
      return {
        index: r.index,
        departureTime: p[6] ?? '',
        arrivalTime: arrive,
        busType: `${p[2] ?? ''}: ${p[8] ?? ''} -> ${p[9] ?? ''}`,
        fromPrice: r.fare ? Number(r.fare.replace(/,/g, '')) : null,
        seatsAvailable: Number.isNaN(r.seats) ? null : r.seats,
      };
    });
  }

  // ---- 2. seats -----------------------------------------------------------------------------------
  /**
   * Opens the seat panel of the bus departing at `departureTime` and selects the seats.
   * Several services often leave at the same minute (VOLVO and SLEEPER, different stops): `chooseBus` then throws
   * an error listing them so the agent asks the user for the category. We never pick one.
   * The panel also holds the pickup/drop <select>s and the passenger form; those are later stages.
   * Clicking a seat is client-side only (no request), so nothing is held on the server at this stage.
   */
  override async selectBusAndSeats(departureTime: string, seats: string[], busChoice?: string) {
    // Seats may be changed until BOOK: a re-search below gives a clean page, so this is safe even after the form was filled.
    this.need('searched', 'seats_selected', 'points_selected', 'passenger_filled');
    if (seats.length === 0) throw new Error('Provide at least one seat.');
    if (seats.length > MAX_SEATS) throw new Error(`GSRTC allows at most ${MAX_SEATS} seats per booking.`);
    if (new Set(seats).size !== seats.length) throw new Error('Each seat can only be listed once.');
    const badLabel = seats.find(x => !/^[A-Za-z0-9]{1,4}$/.test(x));
    if (badLabel) throw new Error(`Invalid seat label "${badLabel}". Use the label as shown on the seat map, e.g. "5".`);
    if (!this.lastSearch) throw new Error('Search first.');
    if (this.lastSearch.singleLady && seats.length !== 1) {
      throw new Error('A Single Lady booking is for one woman travelling alone: exactly 1 seat. Search again without singleLady for more seats.');
    }

    return this.guard('select-seats', async () => {
      // Seat count is fixed at search time and an opened panel keeps old clicks: re-search for a clean page when either differs.
      if (this.busIndex !== undefined || seats.length !== this.passengerCount) await this.runSearch(this.lastSearch!, seats.length);
      const page = this.page!;
      const want = to24h(departureTime);
      const buses = await this.readBuses(page);
      const matches = buses.filter(b => b.departureTime && to24h(b.departureTime) === want);
      if (matches.length === 0) {
        const times = [...new Set(buses.map(b => b.departureTime))].join(', ');
        throw new Error(`No bus departs at ${departureTime}. Available: ${times || 'none'}.`);
      }
      const bus = chooseBus(matches, departureTime, busChoice);

      await page.locator(`#selectButton${bus.index} button`).click();
      const box = page.locator(`#dvLoadStatusTR${bus.index}`);
      await box.locator('img[src*="busSteering"]').first().waitFor({ timeout: 15000 });
      this.busIndex = bus.index;
      this.bus = bus;
      this.seats = seats;

      const freeSeats = box.locator('a[href*="SelectSeat("]');
      const freeLabels = async () => (await freeSeats.evaluateAll(as => as.map(a => a.getAttribute('title') ?? ''))).map(t => t.trim()).filter(Boolean);
      // Sleeper layouts caption each berth "14 UB" / "14 LB" (upper/lower). Seat numbers are unique per bus, so the number is the label.
      const berthTypes = async (free: string[]) => {
        const caps = await box.locator('.seatLayoutNoTxt').allInnerTexts();
        const tags = caps.map(c => /^\s*(\w+)\s+(UB|LB)\s*$/i.exec(c)).filter((x): x is RegExpExecArray => !!x && free.includes(x[1]!)).map(x => `${x[1]}=${x[2]!.toUpperCase()}`);
        return tags.length ? ` Berth types (UB upper, LB lower): ${tags.join(', ')}.` : '';
      };
      for (const seat of seats) {
        const seatLink = freeSeats.and(page.locator(`[title="${seat}"]`));
        if ((await seatLink.count()) === 0) {
          const exists = (await box.locator('img[title]').evaluateAll(is => is.map(i => (i.getAttribute('title') ?? '').trim()))).includes(seat);
          const free = await freeLabels();
          throw new Error(`Seat "${seat}" ${exists ? 'is not available' : 'does not exist on this bus'}. Free seats: ${free.join(', ')}.${await berthTypes(free)}`);
        }
        await seatLink.first().click();
        await page.waitForTimeout(250); // let the page's click handler run before the next seat
      }

      // The panel prints "Seat No(s): 13, 28 Email Id..." next to the passenger form. It updates a moment after each click,
      // so poll until it equals what we asked for. (Read textContent: the live innerText omits this line.)
      const readShown = async () => {
        const text = ((await box.textContent()) ?? '').replace(/\s+/g, ' ');
        return (/Seat No\(s\):\s*(.*?)\s*Email/.exec(text)?.[1] ?? '').split(/[\s,]+/).filter(Boolean);
      };
      let got = await readShown();
      for (let i = 0; i < 10 && !(got.length === seats.length && seats.every(x => got.includes(x))); i++) {
        await page.waitForTimeout(300);
        got = await readShown();
      }
      if (got.length !== seats.length || !seats.every(x => got.includes(x))) {
        throw new Error(`The site shows seat(s) "${got.join(', ') || 'none'}" instead of "${seats.join(', ')}".`);
      }

      const pickupPoints = await this.readSelect(box, 'select[id^=selectPickupPoint]');
      const dropPoints = await this.readSelect(box, 'select[id^=selectDropOffPoint]');
      this.stage = 'seats_selected';
      return { pickupPoints, dropPoints, selectedSeats: seats };
    });
  }

  private async readSelect(box: Locator, selector: string): Promise<string[]> {
    const opts = await box.locator(`${selector} option`).allInnerTexts();
    return opts.map(o => o.trim()).filter(o => o && !/^select\b/i.test(o));
  }

  // ---- 3. points ----------------------------------------------------------------------------------
  /** GSRTC has no Continue step: the pickup/drop <select>s sit in the open seat panel, so this only chooses the options. */
  override async setPointsAndContinue(pickup: string, drop: string) {
    this.need('seats_selected', 'points_selected', 'passenger_filled');
    return this.guard('set-points', async () => {
      const N = this.busIndex!;
      this.pickup = await this.chooseOption(`#selectPickupPoint${N}`, pickup, 'pickup');
      this.drop = await this.chooseOption(`#selectDropOffPoint${N}`, drop, 'drop');
      this.stage = 'points_selected';
      return { journeySummary: this.summary() };
    });
  }

  private async chooseOption(selector: string, wanted: string, kind: string): Promise<string> {
    const select = this.panel().locator(selector);
    const options = (await select.locator('option').allInnerTexts()).map(o => o.trim());
    const real = options.map((text, index) => ({ text, index })).filter(o => o.text && !/^select\b/i.test(o.text));
    const hits = real.filter(o => o.text.toLowerCase().includes(wanted.trim().toLowerCase()));
    if (hits.length === 0) throw new Error(`No ${kind} point matches "${wanted}". Options: ${real.map(o => o.text).join(' | ')}.`);
    if (hits.length > 1) throw new Error(`"${wanted}" matches several ${kind} points: ${hits.map(o => o.text).join(' | ')}. Be more specific.`);
    await select.selectOption({ index: hits[0]!.index });
    return hits[0]!.text;
  }

  // ---- 4. passenger -------------------------------------------------------------------------------
  /**
   * Fills the rows in the open panel. Nothing is submitted: the site validates only when BOOK is clicked.
   * GSRTC has no Terms box before BOOK, so `agreeToTerms` has nothing to tick (the SMS/WhatsApp consent on the payment page is the user's).
   */
  override async fillPassengerDetails(passengers: Passenger[], contact: Contact, _agreeToTerms: boolean) {
    this.need('points_selected', 'passenger_filled');
    if (passengers.length !== this.seats.length) {
      throw new Error(`The form has ${this.seats.length} passenger row(s) (one per seat) but ${passengers.length} passenger(s) were given.`);
    }
    validateContact(contact.mobile, contact.email);
    if (this.lastSearch?.singleLady && (passengers.length !== 1 || passengers[0]!.gender !== 'Female')) {
      throw new Error('A Single Lady booking is one woman travelling alone: exactly 1 passenger, gender Female. Ask the user, or search again without singleLady.');
    }
    passengers.forEach((p, i) => {
      if (!p.name.trim()) throw new Error(`Passenger ${i + 1} needs a name.`);
      if (p.gender === 'Other') throw new Error(`GSRTC only offers Male or Female (passenger ${i + 1}). Ask the user.`);
      if (p.age === undefined) throw new Error(`GSRTC requires an age for passenger ${i + 1}. Ask the user.`);
      if (passengers.length === 1 && p.age <= 12) throw new Error('GSRTC does not allow a single passenger aged 12 or under ("Single Child not allowed").');
    });
    return this.guard('fill-passenger', async () => {
      const N = this.busIndex!;
      const box = this.panel();
      for (const [i, p] of passengers.entries()) {
        await box.locator(`input[name="txtNameArray${N}"]`).nth(i).fill(p.name.trim());
        await box.locator(`input[name="txtAgeArray${N}"]`).nth(i).fill(String(p.age));
        await box.locator(`select[name="selectGenderArray${N}"]`).nth(i).selectOption({ label: p.gender });
      }
      await box.locator(`#txtEmailID${N}`).fill(contact.email);
      await box.locator(`#txtMobileNo${N}`).fill(contact.mobile);
      this.stage = 'passenger_filled';
      const lines = passengers.map((p, i) => `Passenger ${i + 1} (seat ${this.seats[i]}): ${p.name.trim()}, ${p.gender}, ${p.age}`);
      return {
        warnings: ['GSRTC has no Terms checkbox before BOOK. The SMS/WhatsApp consent, the payment method and the Pay button are on the next page and are yours.'],
        summary: `${this.summary()}\n${lines.join('\n')}\nMobile: ${contact.mobile}\nEmail: ${contact.email}`,
      };
    });
  }

  private summary(): string {
    const b = this.bus;
    const fare = b?.fromPrice != null ? `Fare per seat from the results: Rs.${b.fromPrice} (the exact total incl. GST is shown after BOOK).` : '';
    return [
      `${b?.busType ?? ''}`, `Date: ${this.lastSearch?.date ?? ''}  Departs: ${b?.departureTime ?? ''}  Arrives: ${b?.arrivalTime ?? ''}`,
      `Seat(s): ${this.seats.join(', ')}`, this.pickup && `Pickup: ${this.pickup}`, this.drop && `Drop: ${this.drop}`, fare,
    ].filter(Boolean).join('\n');
  }

  // ---- 5. payment hand-off ------------------------------------------------------------------------
  /**
   * BOOK validates, places the seat hold and opens GSRTC's payment-selection page. We stop there.
   * Never tick the SMS/WhatsApp consent, never choose a method, never click "Pay Rs.<total>" (#hideconfirm1).
   */
  override async proceedToPayment() {
    this.need('passenger_filled');
    if (this.opts.headless) throw new Error('Payment needs a visible browser; start without headless.');
    return this.guard('proceed', async () => {
      const page = this.page!;
      this.alerts.length = 0;
      await this.panel().locator('a').filter({ hasText: /^\s*BOOK\s*$/ }).first().click();
      const pay = page.locator('#hideconfirm1');
      // Poll for up to ~30 s: BOOK is answered by a page load, so the first checks usually run before the next page exists.
      for (let i = 0; i < 60; i++) {
        if (this.alerts.length) throw new Error(`GSRTC rejected the details: ${[...new Set(this.alerts)].join(' / ')} Fix the value with the user, then fill the passenger details again.`);
        // GSRTC's own error page ("Oops! Invalid URL Detected ..."). Seen only on the berth-layout sleeper service (twice, hours apart);
        // NOT caused by an earlier seat hold (three back-to-back BOOKs for the same contact worked). Cause unknown, so don't retry.
        if (await page.getByText(/Invalid URL Detected/i).first().isVisible().catch(() => false)) {
          throw new Error("GSRTC answered BOOK with its error page (\"Oops! Invalid URL Detected\"). It has only been seen on a sleeper service with a berth (UB/LB) layout; ordinary buses and other sleepers book fine. Do not retry on your own: tell the user, close this window, and suggest another bus.");
        }
        if (await pay.isVisible().catch(() => false)) break;
        await page.waitForTimeout(500);
      }
      if (!(await pay.isVisible().catch(() => false))) throw new Error('The payment page did not appear after BOOK.');
      const total = ((await pay.innerText()).match(/Rs\.?\s*([\d,.]+)/i)?.[1]) ?? '?';
      await page.bringToFront();
      this.stage = 'at_payment';
      return {
        url: page.url(),
        message: `Reached GSRTC's payment page: total Rs.${total}. The seat is held (the page says to finish within 15 minutes). The browser window is yours: tick the SMS/WhatsApp consent, choose Card/UPI/Net Banking and click Pay yourself. Nothing further is automated.`,
      };
    });
  }
}

export const createSession = (opts?: SessionOptions) => new GsrtcSession(opts);
