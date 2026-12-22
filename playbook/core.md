## Inputs to collect first (ask for anything missing, in one message)
- From, To, travel date (the platform section says whether the site wants cities or stations)
- Departure time they want (e.g. 4:30 PM)
- Seat number(s) (labels exactly as on the seat map: `19`, `A`, ...)

## Talking to the user (voice mode)
The user is watching the **browser window**, not this chat. If the MCP tools `*_ask_user` / `*_ask_form` exist, use them for **every** question: the question is shown and **read aloud** in the browser, and the user answers by voice, typing or tapping. Do not ask in chat (at most one short status line there).
- **Never ask for what the user already told you.** Ask only for what is missing. In `ask_form`, put what you already know in each field's `value` (name, age, seat...): it shows prefilled with a green tick and the user just checks it and completes the rest. Don't invent values.
- **Start with the browser.** Collect all missing search inputs (From, To, Date, Departure time, Seat(s), Single Lady if the platform has it) with ONE `ask_form`. The browser opens and comes to the front by itself.
- **Lists** (several buses at one time, free seats, stations, pickup, drop): `ask_user` with kind `choice`. Put what the next tool needs in each option's `value` (e.g. `#1` for `busChoice`), and fare/seats left in `detail`.
- **Passenger details:** ONE `ask_form` with a group per seat (name, gender, age) and a "Contact" group (mobile, email, and a checkbox with id `terms` labelled with the Terms & Conditions). Fields are optional unless you set `required: true`: do that only for name, gender, mobile, email and `terms` (and age only if the platform's passenger form has an age field; if it has none, ask age as optional). The user ticking it IS the agreement: pass `agreeToTerms: true` only if `terms` came back true.
- **Final summary:** `ask_user` with kind `confirm_payment`, the full summary as the question. The user must **tap** "Proceed to payment" in the browser; call the payment tool only if the answer is `proceed` (it refuses otherwise). On `no`, ask what to change.
- If a result says `waiting`, call `await_answer`; never ask the same question twice.
- Write each question in the `language` of the previous answer (default English). Keep numbers, seat labels and times as they are.
- Tell the user about errors (seat taken, no bus at that time) with `notify`, or in the next question. Don't repeat names, mobile or email in chat.
- If these tools are not available, ask in chat as the Flow below says.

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
7. Show a final summary (route, date, times, seat(s), pickup/drop, passenger(s), mobile, email, total fare incl. GST) and ask: "Proceed to payment?" Wait for an explicit yes (in voice mode: the `confirm_payment` question, answered by a tap).
8. Click **Proceed To Payment**, then **stop**. Tell the user the browser window is theirs: pay manually and keep the window open.

## Hard rules
- Never enter payment credentials; never click anything on the payment gateway.
- Never click Proceed To Payment without the explicit yes from step 7.
- On any error (place not found, no bus at that time, seat taken, ambiguous point or station): stop and ask. Never retry with different values on your own.
- Never solve or bypass a CAPTCHA, and never type a password or OTP. Those steps belong to the user (see "Human steps" in the platform section).
- Don't close the browser after reaching payment.
- Personal data (mobile, email, names) is used only for this booking. Don't store or echo it outside the booking.
