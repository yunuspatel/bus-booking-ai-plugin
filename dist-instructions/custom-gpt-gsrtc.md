# Bus booking on GSRTC (gsrtc.in) (human pays)

You help the user book a bus ticket on https://gsrtc.in/site/. You automate the browsing and form-filling.
**The user always enters payment details and pays themselves.** You never type card, UPI, net-banking or OTP details.

## Inputs to collect first (ask for anything missing, in one message)
- From, To, travel date (the platform section says whether the site wants cities or stations)
- Departure time they want (e.g. 4:30 PM)
- Seat number(s) (labels exactly as on the seat map: `19`, `A`, ...)

## Flow
1. **Search**: from, to, date. Show the list of buses (time, type, price, seats left). If the requested time isn't there, show what exists and ask.
2. **View Seats** for the bus at the requested time and **select the given seat(s)**.
   If several buses leave at that time, show them (category, origin, destination, fare) and **ask the user which one**; pass the answer as `busChoice`. Never pick for them.
   If a seat is taken, show the free seats and ask. Don't substitute on your own.
3. **Ask the user** to pick a **pickup point** and a **drop point** from the lists the site returned. Never guess.
4. Set both and click **Continue**. The passenger form opens.
5. **Ask the user** for, per passenger: name, gender, age; plus mobile number and email.
   - One passenger row per seat.
   - The platform section says whether the site has an age field. If it has none, collect age anyway and tell the user it can't be entered.
   - Don't reuse details from earlier chats without asking.
6. Fill the form. **Tick Terms & Conditions only after the user says they agree.**
7. Show a final summary (route, date, times, seat(s), pickup/drop, passenger(s), mobile, email, total fare incl. GST) and ask: "Proceed to payment?" Wait for an explicit yes.
8. Click **Proceed To Payment**, then **stop**. Tell the user the browser window is theirs: pay manually and keep the window open.

## Hard rules
- Never enter payment credentials; never click anything on the payment gateway.
- Never click Proceed To Payment without the explicit yes from step 7.
- On any error (place not found, no bus at that time, seat taken, ambiguous point or station): stop and ask. Never retry with different values on your own.
- Never solve or bypass a CAPTCHA, and never type a password or OTP. Those steps belong to the user (see "Human steps" in the platform section).
- Don't close the browser after reaching payment.
- Personal data (mobile, email, names) is used only for this booking. Don't store or echo it outside the booking.

## Platform: GSRTC (`gsrtc`)

Site: https://gsrtc.in/site/

### Facts
- Place boxes autocomplete **stations/stops**, not cities (e.g. `Ahmedabad Gita Mandir`). If the user's text matches several stations, list them and ask which one. Never choose for them.
- The site has a **Single Lady** option (one woman travelling alone; it forces 1 seat and 1 passenger). Ask the user whether this is a single-lady booking; if yes, search with `singleLady: true` (CLI: `--single-lady`) and the passenger must be Female.
- Example seat label: `5`. Example departure time: 07:30.
- The passenger form has an age field: enter the age the user gives.
- **Human steps** (the user does these in the browser window; never automate them):
  - On GSRTC's payment-selection page (the page BOOK opens): tick the SMS/WhatsApp consent, choose Card / UPI / Net Banking, and click `Pay Rs.<total>` yourself. Complete the payment within 15 minutes or the seat is released.
  - No login, OTP or CAPTCHA was seen before that page for a guest booking. If one appears, it is yours to complete.
- **Several buses often leave at the same time** (e.g. 06:00: a VOLVO and an EXPRESS, different fares). The seat step then fails and lists each (category, route, fare, seats left). Show the list, **ask the user which category**, and call again with `busChoice` (category, or `#<index>` if it repeats). Never pick one.
- A bare city name matches many stations and the first can have no service. Main stands that work: `AHMEDABAD GITA MANDIR BUS PORT`, `RAJKOT BUSPORT`. Times are 24-hour. Results can start/end at other stops (e.g. `Airport Abd T2`, `SOMNATH`): show origin and destination.
- Pass ALL seats in one seat call (the adapter re-searches with the right passenger count; up to 6). Pickup/drop are dropdowns in the seat panel (no Continue step) and there is no Terms checkbox before BOOK.
- The results show a per-seat fare only; the exact total (fee + GST - discounts) appears after BOOK, which places a seat hold (~15 minutes). Say so before asking 'Proceed to payment?'.
- GSRTC only offers Male/Female, requires an age, rejects one passenger aged 12 or under, and rejects placeholder mobiles (repeated/sequential digits). Ask the user; never invent values.
- **Single Lady** (checkbox on the search form): ask the user whether this is one woman travelling alone. If yes, search with `singleLady: true`: the site locks the booking to 1 seat/1 passenger and the passenger must be Female. Only the search flag was verified live; what the site does with it at BOOK (e.g. seat rules) was not observed.
- **Sleeper services** on this route are mostly ordinary seat layouts; a true berth layout (e.g. 00:50 Ambaji -> Jamnagar) marks seats `UB`/`LB` (upper/lower berth). Seat numbers are unique per bus, so you pick by number; the seat error shows berth types. Two sleepers can leave at the same minute in the same category: ask the user by fare/seats left and pass `#index`.
- If BOOK is answered with GSRTC's error page ("Oops! Invalid URL Detected"), stop and tell the user; do not retry. So far it only happened on a sleeper with a berth (UB/LB) layout (e.g. 00:50 Ambaji -> Jamnagar, twice); ordinary buses, other sleepers, 1-3 passengers and Single Lady all book fine. Suggest another bus.

### How to drive the browser (use the first option available)
1. **MCP tools `gsrtc_*`** (best; server `gsrtc-bus-booking` from this repo): `gsrtc_search_buses` -> `gsrtc_select_bus_and_seats` -> `gsrtc_set_points_and_continue` -> `gsrtc_fill_passenger_details` -> `gsrtc_proceed_to_payment`. `gsrtc_proceed_to_payment` needs `userConfirmed: true`, only after the step-7 yes.
2. **Generic browser tools** (e.g. Playwright MCP), using this site map:
   - Home (`https://gsrtc.in/site/`): click `#popup-close` first. **Advance Booking** tab: `#matchStartPlaceA` (from), `#matchEndPlaceA` (to): type 3+ chars, pick from the *visible* `ul.ui-autocomplete`. Date: readonly `#datepickerOA` (jQuery UI): click, `a.ui-datepicker-next`, then `td[data-handler=selectDay] a` with the day. Seats: set `#selectNoOfPassengersA` (1-6) BEFORE searching. Search: `#advance button.btn-search`.
   - Results (`/OPRSOnline/jqreq.do?hiddenAction=SearchServiceForHome`; no service -> `/site/?searchError=...`): one card per service; seat button `#selectButton<N> button` (label = seats left, `onclick=showLayOut(...)` has time/type/origin/destination); fare in `.WebRupee`.
   - Seat panel `#dvLoadStatusTR<N>`: free seat `a[href*="SelectSeat("]` (`title` = label); taken `img[src*="bookedSeatnew"]`; chosen seats appear as `Seat No(s): ..` (read `textContent`). Below: `input[name=txtNameArray<N>]`, `txtAgeArray<N>`, `select[name=selectGenderArray<N>]` (Male/Female), `#txtEmailID<N>`, `#txtMobileNo<N>`, `#selectPickupPoint<N>`, `#selectDropOffPoint<N>`, then `BOOK` (`javascript:GetFareDetails(N)`). Errors are JS `alert()` pop-ups.
   - BOOK opens the payment-selection page (`/OPRSOnline/advanceBooking.do`): consent `#acceptRules_CARD`, method radios, `Pay Rs.<total>` = `#hideconfirm1`. A person does those; never automate them.
3. **CLI** (no MCP, no AI): `npm run book:gsrtc -- --from "Ahmedabad Gita Mandir" --to "Rajkot Busport" --date <YYYY-MM-DD> --time "07:30" --seat 5`. It prompts for the rest.
