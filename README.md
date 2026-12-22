# bus-booking-ai-plugin

An AI-tool-agnostic assistant that books a bus on a supported platform (see the table below) for you
and **stops at the payment page**, so *you* enter payment details and pay manually.

```
search -> View Seats (time you give) -> select seat(s) -> ask pickup/drop -> Continue
       -> ask passenger details -> fill + tick Terms -> confirm -> Proceed To Payment -> YOU pay
```

## Demo video

<video src="docs/bus-booking-demo.webm" poster="docs/bus-booking-demo-poster.jpg" controls muted playsinline width="100%">
  <a href="docs/bus-booking-demo.webm"><img src="docs/bus-booking-demo-poster.jpg" alt="End-to-end demo: an AI assistant books a Tanna Travels and a GSRTC ticket up to the payment page"></a>
</video>

**[Watch the end-to-end demo](docs/bus-booking-demo.webm)** (3 min 36 s, 3.5 MB, no sound, captions on screen). If the player above does not load, open the file directly.

It books one ticket on each platform, from the first question to the payment page, and shows the guard rails on the way:

| Part | What you see |
|---|---|
| Both | Questions appear in the booking window (prefilled with what the user already said) and are answered by tap or typing; the AI's MCP call and the server's reply are shown at the top |
| Tanna Travels | City search and calendar, a taken seat refused with the free seats listed, seat swap chosen by the user, pickup/drop from the site's lists, passenger form with the Terms box ticked by the user, "no age field" disclosed, total read from the site |
| GSRTC | An ambiguous station refused (the user picks), two buses at 06:00 refused (the user picks the category), age required, the seat-hold warning in the summary, BOOK reaching the payment-selection page |
| Safety gate | The AI says "confirmed" but the user has not tapped: the payment tool refuses. Only a real tap on **Proceed to payment** lets it continue; then it stops and the page is yours |
| Last card | The checks made during the recording itself, plus the result of `npm run verify` and `npm run test:assistant` run just before it |

**What is real and what is simulated.** The MCP server (`src/mcp-server.ts` over stdio), the platform adapters, the booking state machine, the payment gate and the in-browser assistant panel are the real code. The two booking *sites* are local look-alikes (`scripts/demo/sites/`) with generic styling and a "simulated" banner, served inside the recorded browser only; every request to a real host is blocked, so nothing is searched, held or paid. The *AI model* is a script that follows [the playbook](playbook/core.md) call by call, and the *human* is a script that taps and types in the panel. The recording therefore shows that the code path works end to end; it does **not** prove that the live operator sites still match the adapters (for that run `npm run smoke -- --platform <id>`, see [Testing](#testing)). Re-record it with `npm run demo:video` (needs Chrome and Playwright's ffmpeg: `npx playwright install ffmpeg`).

## Platforms

<!-- platforms:start -->
| Platform | Site | Status | Automated steps | No-AI command |
|---|---|---|---|---|
| **GSRTC** (`gsrtc`) | gsrtc.in | stable | search, seats, points, passenger, payment | `npm run book:gsrtc` |
| **Tanna Travels** (`tanna`) | tannabus.in | stable | search, seats, points, passenger, payment | `npm run book:tanna` |

**GSRTC limits**
- Station-level places: the user must name a specific station.
- Male/Female only; up to 6 seats per booking (site rules); advance booking tab only (MP/MLA, Divyang, AWT, Statue of Unity, Electric are out of scope).
- BOOK places a real seat hold (about 15 minutes) and shows the exact total only then. The smoke test never clicks it; the hand-off was verified once by hand through the adapter.
- Berth-layout sleepers (UB/LB): selecting seats works, but BOOK failed twice with GSRTC's error page, so they cannot be booked yet. Cause unknown. Ladies-reserved seats were not present on any bus sampled (unverified).

**Tanna Travels limits**
- No age field on the passenger form: age is collected but not entered.
- One-way trips, one booking at a time. Return-date bookings aren't automated.
- The final Proceed To Payment click is not exercised by the automated test, to avoid creating a payment session.
<!-- platforms:end -->

## How it is built

| Layer | Where | Used by |
|---|---|---|
| **Playbook core**: the platform-neutral flow and hard rules, written once | `playbook/core.md` | every generated file |
| **Platform**: manifest (data) + adapter (Playwright) + notes | `platforms/<id>/{platform.json,adapter.ts,NOTES.md}` | generators, CLI, MCP |
| **Engine**: base session, manifest schema, generic CLI and MCP server | `src/` | all platforms |
| **Generated adapters** for each AI tool | skills, Copilot, `AGENTS.md`, Custom GPT, MCP config | Claude, Copilot, Codex, Cursor, Gemini CLI, ChatGPT |

The flow is a state machine, so steps can't run out of order, and `<id>_proceed_to_payment` needs `userConfirmed: true`.
Nothing about a platform is hard-coded in the CLI, the MCP server or the generators: they read `platform.json` and call the adapter contract (`src/session.ts`).

## Install

Needs a desktop with Google Chrome and Node 20+. You pay in the browser window the tool opens.

| Where | How |
|---|---|
| Claude Code plugin | `/plugin marketplace add yunuspatel/bus-booking-ai-plugin`, then `/plugin install bus-booking@bus-booking-plugins` (or in one step on Claude Code 2.1.275+: `/plugin install bus-booking --marketplace yunuspatel/bus-booking-ai-plugin`) |
| Claude Desktop | Download `bus-booking-mcp-<version>.mcpb` from the GitHub release and open it |
| GitHub Copilot (VS Code, agent mode) | Add the server to your user MCP config, no checkout needed: see [GitHub Copilot](#github-copilot-vs-code-agent-mode) |
| Any MCP client | Run `npx -y bus-booking-mcp` (stdio; all platforms) |
| No AI | `npx -y -p bus-booking-mcp bus-booking --platform tanna` |
| MCP Registry | `io.github.yunuspatel/bus-booking-mcp` |

The sections below are for working in a checkout of this repo.

## Setup

```bash
npm install          # needs Node 20+ and Google Chrome (falls back to bundled Chromium)
npm run verify       # typecheck + generated files up to date + every platform consistent
```

## Use it

### No AI at all (CLI)
```bash
npm run book:tanna -- --from Ahmedabad --to Bhavnagar --date 2026-12-21 --time "4:30 PM" --seat 19
npm run book:gsrtc -- --from "Ahmedabad Gita Mandir" --to "Rajkot Busport" --date 2026-12-24
npm run cli -- --list          # platforms and which steps are automated
```
It prompts for anything missing, asks for a final yes, clicks Proceed To Payment (on platforms that reach it) and keeps the window open for you.
Optional defaults: copy `profile.example.json` to `profile.json` (git-ignored).

### Claude (Claude Code / Desktop)
Open this folder. `.mcp.json` registers one MCP server per platform; `.claude/skills/bus-booking` picks the platform and
`.claude/skills/bus-booking-<id>` is the per-platform skill. Say: *Book Ahmedabad to Bhavnagar on 2026-12-21, 4:30 PM bus, seat 19 on Tanna.*

### GitHub Copilot (VS Code, agent mode)
**In a checkout of this repo:** `.vscode/mcp.json` registers the servers; `.github/copilot-instructions.md` holds the playbook.
Run `/book-bus` (asks which platform) or `/book-bus-<id>` in agent mode.

**Without a checkout (any machine with VS Code, Node 20+ and Chrome):**
1. Command Palette -> **MCP: Open User Configuration**, and add:
   ```json
   { "servers": { "bus-booking": { "type": "stdio", "command": "npx", "args": ["-y", "bus-booking-mcp"] } } }
   ```
   (On Windows, if `npx` fails to start, use `"command": "cmd", "args": ["/c", "npx", "-y", "bus-booking-mcp"]`.)
2. **MCP: List Servers** -> start `bus-booking`. In Copilot Chat choose **Agent** mode: the `gsrtc_*` and `tanna_*` tools should be listed.
3. The playbook is not delivered without a workspace. Copy [`.github/prompts/book-bus.prompt.md`](.github/prompts/book-bus.prompt.md) into your user prompts folder
   (**Chat: New Prompt File** -> User) and run `/book-bus`.
4. When Copilot asks to approve tools, allow the booking tools but never tick "always allow" for `*_proceed_to_payment`.

Copilot Business/Enterprise admins can switch off MCP servers by policy. Use a capable model: small ones tend to ask in chat instead of using the `*_ask_form` tools.

### Codex CLI / Cursor / Gemini CLI / others
They read `AGENTS.md`. Register the MCP servers with your tool's config. For Codex, paste `dist-instructions/codex-config.toml`
into `~/.codex/config.toml` and set `cwd` to this repo's absolute path.

### ChatGPT (chat UI)
The ChatGPT chat UI can't launch a local stdio MCP server or a local Chrome window. Use **Codex CLI** with your ChatGPT account, or the CLI above.
`dist-instructions/custom-gpt-<id>.md` is the playbook for a Custom GPT per platform (it can guide you but can't drive your browser).

## Voice mode (questions in the browser)
When you book through an AI tool, the booking browser opens **in front** and every question is **shown and read aloud there**.
You answer by **voice** (tap the mic and speak), by **typing**, or by **tapping** an option; the answer goes straight back to the AI tool, so you
never need to look at the chat. Passenger details are one on-screen form with a mic on each field. English, Hindi and Gujarati (language picker on the panel).

- **Needs** Google Chrome (the bundled Chromium has no speech service: typing still works). The first time you tap the mic, Chrome may ask for microphone access for the booking site.
- **Privacy:** speech recognition is Chrome's built-in service, which sends the audio to Google. The mic only listens while you hold a question open and have tapped it. This app records and stores nothing. The panel and the mic exist **only on the booking site**, never on a payment gateway.
- **Payment is still yours.** The final summary has a green **Proceed to payment** button: only a real tap on it lets the AI go on (saying "yes" just highlights it), and the server enforces that. The button is locked for its first 2 seconds so a stray click can't confirm it. Then you pay in that window.
- The window opens maximised. Typing works in every field even when the site's own pop-up tries to keep keyboard focus; the voice stops as soon as you start answering. Form fields are optional unless the AI marks them required (age is optional on sites without an age field).
- **Read-aloud voices** come from your computer. If it has none for Hindi or Gujarati the question is still shown as text (a note says so); recognition does not need them.
- Settings: `BUS_NO_FOCUS=1` stops the window from jumping to the front; `BUS_ASK_WAIT_SECONDS` (default 50) is how long one tool call waits before it reports "still waiting".
- If your AI tool asks permission for each tool call, that prompt appears in the **chat window** and pulls you back to it. Allow the booking tools once, but **not** the payment tool, e.g. Claude Code `.claude/settings.local.json`:
  ```json
  { "permissions": { "allow": ["mcp__gsrtc-bus-booking__gsrtc_search_buses", "mcp__gsrtc-bus-booking__gsrtc_select_bus_and_seats",
      "mcp__gsrtc-bus-booking__gsrtc_set_points_and_continue", "mcp__gsrtc-bus-booking__gsrtc_fill_passenger_details",
      "mcp__gsrtc-bus-booking__gsrtc_ask_user", "mcp__gsrtc-bus-booking__gsrtc_ask_form", "mcp__gsrtc-bus-booking__gsrtc_await_answer", "mcp__gsrtc-bus-booking__gsrtc_notify"] } }
  ```
  (same idea for `tanna-bus-booking`, with the `tanna_` tool names; other tools have their own allow-list setting). Leave `*_proceed_to_payment` out so it keeps asking.

## Responsible use
- One booking at a time, for yourself or someone who asked you to. No bulk, repeated or speculative seat holds, no resale: holds are real and affect other travellers.
- You are responsible for following each platform's terms of use; the maintainer's summary is in [docs/TERMS-REVIEW.md](docs/TERMS-REVIEW.md) (not legal advice, not a permission from any operator).
- Independent project, not affiliated with GSRTC, Tanna Travels or any operator.

## Privacy
- **Payment:** never entered, stored or sent by this software; you pay in the browser window.
- **Passenger details** (names, mobile, email) go to the AI tool you use and are covered by *its* privacy terms. This project stores none of them (`profile.json` is optional, git-ignored and local).
- **Voice:** speech recognition is Chrome's built-in service, which sends audio to Google, and only while you have tapped the mic on an open question. Typing works instead.
- **Bus sites:** your booking is made on the operator's own website, so it is subject to their terms and privacy policy.
- Details: [DISCLAIMER.md](DISCLAIMER.md). Security reports: [SECURITY.md](SECURITY.md).

## Support and maintenance
Best-effort, volunteer-run. Bus sites change without notice, so a platform can break until its adapter is repaired; there is no response-time promise.
If something stops working, open a **"A bus site changed"** issue (version, platform, where it failed, no personal data). Fixes are released as patch versions.
See [CONTRIBUTING.md](CONTRIBUTING.md) to help.

## Add a new platform

In Claude Code, run the **`onboard-platform`** skill: *"Onboard https://example.com/ as platform `example`"*.
It scaffolds, probes the live site read-only, implements the adapter stage by stage with you, and regenerates everything.
The deterministic parts are plain commands you can also run yourself:

```bash
npm run platform:new -- --id <id> --name "<Name>" --url <https://site/> [--granularity station]   # scaffold
npm run platform:probe -- --url <https://site/>            # read-only: overlays, forms, widgets, CAPTCHA/login markers
npm run smoke -- --platform <id> --upto search             # live test of the stages built so far (never clicks payment)
npm run sync-platforms                                     # skills, Copilot, AGENTS.md/Codex, GPT, MCP configs, book:<id>, README table
npm run verify                                             # CI-able consistency check
```

A platform is `draft` until all five stages (search, seats, points, passenger, payment) are automated; draft platforms are still
published to every tool, with an honest "stops after X" banner. A freshly scaffolded platform with nothing automated is not published.

## Editing the instructions
- Platform facts: edit `platforms/<id>/platform.json`. Shared flow and rules: edit `playbook/core.md`.
- Then run `npm run sync-platforms`. Never edit files with a GENERATED banner by hand; `npm run verify` fails if they drift.

## Testing
- `npm test`: unit tests (speech-text normaliser: spoken digits/emails/names in English, Hindi, Gujarati; yes/no; option matching). Part of `npm run verify`.
- `npm run test:assistant`: drives the real browser panel in headless Chrome (typed answers, long wait, reload, form validation, the payment tap gate, host allow-list). Needs Chrome or `npx playwright install chromium`.
- `npm run demo:video`: re-records [the demo video](#demo-video) (`docs/bus-booking-demo.webm`). It runs the real MCP server and adapters against local simulated sites, makes 24 assertions along the way and exits non-zero if one fails, so it doubles as an end-to-end regression run. Add `-- --skip-checks` to skip the `verify` / `test:assistant` pre-flight, or `-- --only tanna|gsrtc` for one platform.
- **Voice cannot be automated.** Before a release, check by hand on a real Chrome: (1) a question appears, comes to the front and is read aloud; (2) the mic prompt, then speak an answer in each language; (3) a spoken phone number and email land correctly in the form; (4) "yes" on the payment summary only highlights the button; (5) both platforms, search through to the payment page (stop before paying); (6) the panel is gone on the payment page.
- `npm run smoke -- --platform <id>` drives that platform's MCP server against the live site with dummy data, headless, up to the filled form,
and sanity-checks the parsed results. It never calls the payment tool. Failure screenshots go to a private temp folder (`$TMPDIR/bus-booking-artifacts`; override with `BUS_ARTIFACTS_DIR`).

## Safety model
- Never types payment credentials and never touches the gateway page.
- At the hand-over the automation stops answering the site's pop-ups (JavaScript alerts/confirms), so the user's own click on Pay behaves exactly as in a normal browser.
- Proceed To Payment requires an explicit user confirmation and ticked Terms. In voice mode that confirmation is a tap on the browser's green button, enforced by the server (a spoken "yes" or the AI's say-so is not enough).
- Passenger details are asked each time; nothing personal is stored in the repo (`profile.json` is git-ignored).
- Errors (no bus at that time, seat taken, ambiguous pickup point) stop the flow and ask, never auto-substitute.

## Known limits
- Per-platform limits are listed in the platforms table above (generated from each `platform.json`).
- Selectors target each site's current markup. If a site changes, fix that platform's `adapter.ts` and `siteMap`, then run `npm run sync-platforms`.
- One-way trips, one booking at a time.

## Publishing and roadmap
How this will be packaged (npm, Claude Code plugin, Desktop extension, MCP Registry) and extended to phones and voice:
see [docs/PUBLISHING.md](docs/PUBLISHING.md).

## Disclaimer
Independent project, not affiliated with or endorsed by GSRTC, Tanna Travels or any other platform. It never handles payment: you pay
yourself. You are responsible for complying with each platform's terms of use. Provided "AS IS" with no warranty.
Read the full [DISCLAIMER](DISCLAIMER.md) before use.

## License
Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE).
