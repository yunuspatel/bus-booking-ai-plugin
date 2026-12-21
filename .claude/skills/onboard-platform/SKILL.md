---
name: onboard-platform
description: Onboard a new bus-booking website (e.g. gsrtc.in) into this repo. Scaffolds platforms/<id>/, explores the live site read-only, implements the Playwright adapter stage by stage, then regenerates the Claude skill, Copilot instructions, Codex/AGENTS.md, Custom GPT text, MCP config and no-AI CLI command from the manifest. Use when the user wants to add, support, onboard or extend a bus platform. Not for booking a ticket (use bus-booking).
argument-hint: "<id> <url>  e.g. gsrtc https://gsrtc.in/site/"
---

# Onboard a new bus platform

You are a maintainer's pair-programmer. Your job: make `npm run book:<id>`, the MCP tools `<id>_*`, and every generated agent file work for a new site, without changing the safety model.

**Division of labour.** Scripts do everything deterministic (scaffold, generate, validate, probe). You do the part only judgment can do: reading the live site and writing the adapter. Never hand-write a generated file.

| Task | Command (no AI) |
|---|---|
| Scaffold `platforms/<id>/` | `npm run platform:new -- --id <id> --name "<Name>" --url <url> [--granularity station]` |
| Look at a page, read-only | `npm run platform:probe -- --url <url>` |
| Test the stages built so far | `npm run smoke -- --platform <id> --upto search\|seats\|points\|passenger` |
| Regenerate skills, Copilot, Codex, GPT, MCP config, `book:<id>` script, README table | `npm run sync-platforms` |
| Validate everything | `npm run verify` (typecheck + generated files up to date + manifests/adapters consistent) |

Worked examples: `platforms/tanna/` (SPA, city-level, all five stages) and `platforms/gsrtc/` (server-rendered, station-level, jQuery widgets, draft).

## Ground rules (they override the user's convenience)
1. **Humans pay and authenticate.** Never type card/UPI/bank/OTP/password values, never solve or bypass a CAPTCHA, never touch a payment gateway, never click past "Proceed To Payment". If a login, OTP or CAPTCHA appears, stop, record it under `humanCheckpoints` in `platform.json`, and ask the user how to proceed. Persisting a logged-in session is a contract gap (see below), not something to improvise.
2. **Read-only first.** Stages `search` and `seats` (opening a seat map) are read-only. Before stage 3 (Continue can place a temporary hold on real seats) and stage 4 (submitting a form), **tell the user exactly what you will do and get a yes**: which route/date, that you will use dummy data (`Test Passenger`, `9999999999`, `test@example.com`), that you will never click payment. Never use the user's real personal data for exploration.
3. **Be a polite client.** One browser window, no loops over many routes/dates, pause between steps. Mention to the user that automating a site should respect its terms of use; if the terms look hostile to automation, say so and let them decide.
4. **Never invent facts.** Selectors, URLs, fares, windows and flows come from what you saw live. Write unknowns as unchecked boxes in `NOTES.md`, not as claims.
5. **Don't edit generated files** (anything with a GENERATED banner, `.mcp.json`, `.vscode/mcp.json`, the `book:*` scripts, the README platform table). Edit `platform.json`, `NOTES.md`, `adapter.ts` or `playbook/core.md`, then re-run sync.
6. **Don't commit or push** unless the user asks.

## Inputs (ask for what is missing, in one message)
- Site URL and a short **id** (2-24 lowercase letters/digits, e.g. `gsrtc`) and display **name**.
- If the site has several booking tabs/flows, which one is in scope (e.g. GSRTC "Advance Booking" only).
- A route + days-ahead that reliably has buses (used by the smoke test).

## Workflow

### 0. Preflight
`npm run platform:check` (is the id free? does the repo verify cleanly before you start?). If `platforms/<id>` exists, stop and ask: continue onboarding it, or pick another id.

### 1. Scaffold
Run `platform:new` with the right `--granularity` if you already know it (else `city`; fix it after step 2). It creates a draft manifest with nothing implemented, an adapter with commented stage skeletons, and a `NOTES.md` discovery checklist.

### 2. Probe
`npm run platform:probe -- --url <home url>` and read `artifacts/probe-<host>.json` plus the screenshot. Record in `NOTES.md`: blocking overlays (and their close button), widget libraries (autocomplete, datepicker), forms, CAPTCHA/password markers. Re-probe later pages by navigating in your own throwaway script.

### 3. Build the stages, in order, one at a time
For each stage `search -> seats -> points -> passenger -> payment`:
1. **Explore** with a throwaway Playwright script in `artifacts/` (git-ignored; model it on `scripts/probe.ts` or on an existing adapter). Dump the DOM around what you need; prefer structured attributes (`onclick` args, `data-*`, ids) over scraping text.
2. **Record** what you learned in `NOTES.md` (tick the checklist) before coding.
3. **Implement** the matching adapter method (contract below). Keep it minimal; reuse `BaseSession` helpers (`ensurePage`, `need`, `guard`) and `src/util.ts`.
4. **Test**: `npm run smoke -- --platform <id> --upto <stage>`. A green run is not enough: **spot-check 2-3 parsed values against the live page or screenshot** (the GSRTC fare parser once returned the trip duration "04:30" as price 4, and the smoke test still passed until a sanity check was added).
5. **Flip** `implemented.<stage>: true` in `platform.json`. `npm run platform:check` fails if the flag and the adapter disagree.

Stop after the last stage you can finish safely; a `draft` platform with `search` only is a valid, honest result. Stage 5 (`payment`) may be implemented but must never be exercised by tests.

### 4. Complete the manifest
Fill `examples`, `places.granularity`, `passengerForm.hasAgeField`, `humanCheckpoints`, `notes` (quirks the booking agent must know), `siteMap` (one selector line per page, for agents using a generic browser tool), `limits`, `smoke`. Set `status: "stable"` only when all five stages are implemented (the schema enforces it).

### 5. Generate and verify
```bash
npm run sync-platforms     # skill, router skill, Copilot instructions + prompt, AGENTS.md (Codex), Custom GPT text, MCP configs, Codex TOML, book:<id>, README
npm run verify
npm run book:<id> -- --help
```
Read the generated `.claude/skills/bus-booking-<id>/SKILL.md` as if you were the booking agent: is anything misleading or missing? If so, fix the manifest, not the output. For a platform that changed Tanna-shared code, also run `npm run smoke -- --platform tanna`.

### 6. Report
Tell the user: stages automated, human checkpoints, contract gaps, what was tested live and what was not, how to run it (`npm run book:<id>`), and what to do next. Offer to commit; don't commit unasked.

## Adapter contract (`src/session.ts`, `PlatformAdapter`)
Extend `BaseSession`, `export const createSession`. Override only finished stages; the rest throw "not automated yet".

| Stage / method | Needs stage | Sets stage | Must |
|---|---|---|---|
| `search({from,to,date})` | any | `searched` | Navigate, dismiss blockers, fill, submit, parse. Return `BusOption[]` (`[]` if no buses). Throw clear errors: place not found, ambiguous place (list candidates, **never auto-pick**), date outside window. |
| `selectBusAndSeats(time, seats)` | searched.. | `seats_selected` | Find the bus by departure time (24h or AM/PM via `to24h`); 0 or >1 matches -> error listing options. A taken/missing seat -> error ending **`Free seats: a, b, c.`** (the smoke test relies on this). Return `{pickupPoints, dropPoints, selectedSeats}`. Re-run the search first if reselecting leaves stale state. |
| `setPointsAndContinue(pickup, drop)` | seats_selected.. | `points_selected` | Unique-substring match; none/several -> error listing matches. Open the passenger form. |
| `fillPassengerDetails(p, contact, agree)` | points_selected.. | `passenger_filled` | One row per seat (error if counts differ). Tick Terms **only** if `agree`. Verify custom checkboxes by state. Never proceed. |
| `proceedToPayment()` | passenger_filled | `at_payment` | Refuse headless; require Terms ticked; click "Proceed To Payment"; `bringToFront()`; stop. Never touch the gateway. |

Always wrap work in `this.guard('<label>', ...)` (saves `artifacts/error-<id>-<label>.png`). Log to stderr only (stdout is the MCP channel).

## Patterns and pitfalls already met
- **Blocking popup** (GSRTC `#popup-overlay`): click its close button, then wait for it to hide. `platform:probe` lists overlays.
- **Autocomplete menus**: type with `pressSequentially` (min-length rules), scope to the *visible* menu (jQuery UI keeps one hidden `ul` per box), and decide city vs station. First-option-wins picks obscure stops with no service.
- **Readonly date inputs**: click the input, walk months with the widget's next arrow, click an enabled day. Disabled days have no click handler. Don't type into them.
- **Custom checkboxes** (hidden real input): click the label, then verify `isChecked()`.
- **Parsing results**: use attributes the site itself uses (GSRTC `showLayOut(...)` args). A class name like `.fare` may wrap several things. Several buses can leave at the same minute: put origin/destination into `busType` so the user can choose.
- **SPA hash routes / AJAX panels**: wait for elements; never `networkidle`.
- **Time formats** differ (Tanna `04:30 PM`, GSRTC `16:30`); `to24h` accepts both.
- **State leaks** (an open seat panel keeps old clicks): re-run `search` to get a clean page.

## Contract gaps
If the site needs something the interface cannot express (GSRTC's search form wants a passenger count; a site requiring login; a two-leg flow), do **not** hack around it:
1. Describe the gap in `NOTES.md` under "Contract gap".
2. Propose the smallest change to `src/session.ts` / `src/types.ts` / `playbook/core.md` and **ask the maintainer** before editing shared code, because Tanna and every other adapter depend on it.
3. After an approved change: update all adapters, `npm run verify`, and `npm run smoke -- --platform tanna`.

## Definition of done
- [ ] `platforms/<id>/` has `platform.json`, `adapter.ts`, `NOTES.md` with the checklist filled in honestly.
- [ ] `npm run smoke -- --platform <id> --upto <last stage>` passes and parsed values were spot-checked.
- [ ] `npm run sync-platforms` then `npm run verify` pass; generated diff reviewed.
- [ ] `humanCheckpoints` lists every login/OTP/CAPTCHA seen; none is automated.
- [ ] Nothing was committed, pushed or paid for; no real personal data was used.
