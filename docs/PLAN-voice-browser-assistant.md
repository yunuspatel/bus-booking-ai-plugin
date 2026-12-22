# Plan: browser-first voice assistant for bus booking

Status: **Implemented on this branch (phases 1-4), not yet released or committed.** Voice itself still needs the manual QA checklist in the README (speech cannot be automated). · Branch: `feat/browser-voice-assistant` · Target release: 0.2.0

## 1. Problem

Today the user starts a booking in their AI tool (Claude / Copilot / Codex). A Chrome window opens and automates the
site, but every question the AI has (which bus? which pickup point? passenger details? "Proceed to payment?") appears
in the AI tool's chat window. The user is watching the browser, so they miss the questions and the flow stalls.

## 2. Goal (user experience)

1. The user invokes the skill. **Chrome opens and comes to the front immediately.** The AI tool's window is not needed again.
2. Everything the AI would ask is **shown in the browser and read aloud**.
3. The user answers by **voice (mic) or typing**, in the browser. The answer goes back to the AI tool, which continues.
4. Multi-field input (passenger details) is a **single on-screen form with a mic button per field**.
5. Languages: **English (en-IN), Hindi (hi-IN), Gujarati (gu-IN)**, switchable from the overlay.
6. Payment stays fully manual, and the "Proceed to payment?" confirmation becomes **enforced by the server**, not just by the AI's good behaviour.

### Decisions already made (from the Q&A)
| Topic | Decision |
|---|---|
| Speech-to-text | Chrome built-in Web Speech API. Audio goes to Google's speech service (disclosed in the UI). Typed fallback always available. |
| Languages | English + Hindi + Gujarati, with a picker. |
| Multi-field input | On-screen form, per-field mic, editable. |
| Entry point | Browser-first: collect missing from/to/date/time/seat in the browser. |

## 3. Key constraint and design

MCP is request/response: the AI tool calls our server; our server cannot push a question to the user. So the browser
can only speak a question if **the AI passes it to a tool**. We add tools that show the question in the browser and
**block until the user answers**, then return the answer as the tool result.

```
User ──voice/type──> Browser overlay ──binding──> MCP server ──tool result──> AI tool
User <──read aloud── Browser overlay <──evaluate── MCP server <──tool call──── AI tool (question)
```

### 3.1 New MCP tools (per platform, same prefix convention: `<P>_*`)

| Tool | Purpose | Returns |
|---|---|---|
| `<P>_ask_user` | One question. `kind`: `text` \| `choice` (tappable options) \| `confirm` \| `confirm_payment`. Optional `options[]`, `hint`. | `{ answer, via: "voice"\|"typed"\|"tap", optionValue?, language }` or `{ status: "waiting", askId }` |
| `<P>_ask_form` | Structured input: `groups[]` (e.g. one per passenger) of `fields[]` (`text`, `select`, `number`, `tel`, `email`, `checkbox` for Terms). | `{ values, language }` or `{ status: "waiting", askId }` |
| `<P>_await_answer` | Resume a `waiting` ask (long-poll). | same as the ask it resumes |
| `<P>_notify` | Non-blocking message in the browser (spoken if `speak: true`), for errors/handover. | `{ shown: true }` |

**Browser opens lazily**: the first ask/notify call launches Chrome at the platform home page and focuses it
(both adapters already `goto(baseUrl)` in `search`, so the pre-opened page is reused).

**Long-poll for client timeouts.** Clients differ in MCP tool timeouts (Claude Code is generous; Copilot/Codex may be
~60 s). Each ask waits up to `BUS_ASK_WAIT_SECONDS` (default 50) and then returns `{status:"waiting"}`; the AI calls
`<P>_await_answer`. The overlay keeps the question on screen the whole time. Hard cap 10 min idle → `{status:"timed_out"}`.

**Language handoff.** Every answer carries the user's selected `language`. Tool descriptions and the playbook tell the AI to
write the next question in that language (digits, seat labels and times stay as-is).

### 3.2 Browser side (overlay)

- A self-contained script injected with `context.addInitScript` (survives GSRTC's full-page loads and Tanna's SPA routing).
  **Pending state lives in Node**, so a navigation just re-renders the current question.
- **Shadow DOM** panel docked at the bottom, max ~35 % height, `pointer-events` only on the panel: must not intercept the
  adapters' clicks or collide with site CSS/selectors.
- **Read aloud**: `speechSynthesis`, voice picked by language; waits for `voiceschanged` (the spike showed an empty
  list at first call). If no voice exists for the language (likely for Gujarati on some OSes) the text is still shown and a
  small note says so.
- **Mic (push-to-talk)**: `webkitSpeechRecognition` with the selected language. The user taps the mic button to speak
  (visible pulsing indicator while listening, tap again to stop). It never starts by itself. First use shows a one-line
  privacy notice. Mic can only be used while a question is pending.
- **Typed fallback** always visible (also used when recognition errors, e.g. bundled Chromium has no speech service).
- **Voice-input normaliser** (unit-tested): spoken digits → `9876543210` (en/hi/gu number words, "double"/"triple"),
  email phrases ("at the rate", "dot", "underscore"), and for name/email fields force `en-IN` recognition so the site gets
  Latin script even if the UI language is Hindi/Gujarati. The user can always edit before submitting.
- Progress toasts (text) at each stage, e.g. "Searching Ahmedabad → Rajkot…". Only questions and the final handover are spoken.

### 3.3 Window focus

`focus.ts`: `page.bringToFront()` on browser open, before every ask, and on notify (verified in the spike: moves Chrome
from behind another app to frontmost on macOS). Best-effort on Windows/Linux (Playwright's `bringToFront`; OS may refuse
focus-stealing, in which case the tab title flashes). `BUS_NO_FOCUS=1` disables stealing. No extra OS permissions needed.

### 3.4 Payment safety (stronger than today)

- Overlay and mic are injected **only on the platform's own host** (from the manifest), never on a payment gateway.
  The overlay is removed the moment `Proceed To Payment` is clicked.
- New server-side gate: `proceedToPayment` is refused unless the **last `confirm_payment` ask was answered by a tap on the
  "Proceed to payment" button** (voice "yes" fills the button but does not trigger it; spoken amounts can be misheard).
  The confirmation shows the full summary (route, date, times, seats, pickup/drop, passengers, total) and is invalidated by
  any later form change. `userConfirmed: true` stays in the schema for compatibility but is no longer sufficient when the
  assistant is active. The no-AI CLI keeps its own readline prompt.
- Terms & Conditions: a form checkbox the user ticks themselves; `agreeToTerms` is derived from it.
- Transcripts and form values are never written to disk or logs (stderr logs only lengths/status).

### 3.5 Playbook / agent behaviour

- `playbook/core.md`: new section "Talking to the user". When `<P>_ask_*` tools exist, **every** question goes through them
  (none in chat); chat gets at most a one-line status. If the tools are absent (generic-browser route), behave as today.
  Add: ask for all missing search inputs via one `ask_form`; bus choice / pickup / drop via `ask_user kind=choice`;
  passenger + contact + Terms via one `ask_form`; summary via `confirm_payment`.
- MCP server `instructions` string repeats the rule (clients that ignore skills still see it).
- Regenerate all per-tool files with `npm run sync-platforms` (skills, Copilot prompts, AGENTS.md, plugin skills, Custom GPT text).
  `scripts/lib/render.ts` lists the new tools in the "How to drive" chain.
- README: "Voice mode" section, plus a recommended **allowlist for tool permission prompts**: those prompts appear in the AI
  window and would pull the user back to it. Snippets for Claude Code, Copilot, Codex that allow `*_search_buses`, `*_ask_*` … but **not** `*_proceed_to_payment`.

## 4. Files

| New | Purpose |
|---|---|
| `src/assistant/overlay.ts` (+ built client string) | Injected UI: panel, TTS, STT, form, language picker, normaliser |
| `src/assistant/bridge.ts` | Pending-ask registry, long-poll, Node⇄page binding, payment-confirm gate |
| `src/assistant/focus.ts` | Bring-to-front logic |
| `src/assistant/normalize.ts` | Pure functions for digits/email/name normalisation (shared by overlay build and unit tests) |
| `test/*.test.ts` | Unit tests (`node --test` via tsx) |
| `scripts/assistant-test.ts` | Headless integration test (typed answers; no real speech) |

| Changed | Change |
|---|---|
| `src/session.ts` | `BaseSession` owns an `Assistant`; installs init script in `ensurePage`; hides overlay at payment; gate in `proceedToPayment` base wrapper |
| `src/mcp-server.ts` | Register ask/await/notify tools; server `instructions`; gate check on payment tool |
| `src/types.ts` | Ask/answer/form types |
| `playbook/core.md`, `scripts/lib/render.ts` | Agent instructions, then `npm run sync-platforms` |
| `README.md`, `package.json` | Docs, `test` / `test:assistant` scripts |

Adapters (`platforms/*/adapter.ts`) should need **no changes**; verify the overlay does not break their selectors.

## 5. Phases

1. **Foundation**: bridge + overlay (text only, typed answers) + `ask_user`/`ask_form`/`await_answer`/`notify` + browser-first open + focus. Integration test passes.
2. **Voice**: TTS with language/voice selection, STT with auto-listen, normaliser + unit tests, language picker, fallbacks and notices.
3. **Safety + agent behaviour**: payment gate, host allowlist, overlay removal, playbook/instructions, `sync-platforms`, `verify` green.
4. **Docs + QA**: README voice mode, permission allowlist snippets, manual QA checklist run on both platforms.
   *Stretch (not in 0.2.0 unless time allows)*: reuse the overlay for the no-AI CLI (`--voice`).

## 6. Test strategy

- **Unit**: normaliser (digits in en/hi/gu, "double"/"triple", email phrases, edge cases), long-poll/pending state machine, payment-gate state machine.
- **Integration (headless, `npm run test:assistant`)**: MCP client → ask tool → answer typed in the overlay → result; long-poll `waiting` → `await_answer`; question survives a page navigation; overlay does not block adapter clicks (search + seats on a live site via existing `smoke`); `proceed_to_payment` refused without the tap-confirm.
- **Manual (voice cannot be automated)**: checklist for mic permission prompt, each language, read-aloud with/without a voice, focus from another app, both platforms end-to-end up to the payment page (stop before paying).
- `npm run verify` must pass; existing `smoke` unchanged.

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| AI ignores the tools and asks in chat | Playbook + server `instructions` + tool descriptions say so; verify manually in Claude Code; Copilot/Codex checked after. |
| Client tool timeout | Long-poll (50 s) + `await_answer`. |
| Speech recognition unavailable or errors (`network`, `not-allowed`, bundled Chromium) | Typed input always shown; clear inline message. |
| Mis-heard phone/email | Per-field editable form; normaliser; validation mirrors `validateContact`. |
| No Gujarati/Hindi TTS voice installed | Text still shown; notice; language is still used for recognition. |
| Overlay interferes with site/selectors | Shadow DOM, docked, minimal pointer-events; integration check on both sites. |
| Focus stealing refused by OS | Tab-title flash; `BUS_NO_FOCUS`; documented. |
| macOS mic permission for Chrome | One-time system prompt; documented in README; `grantPermissions(['microphone'])` on the context. |
| Voice data privacy | Disclosed in-UI and README; mic only while a question is pending; never on payment pages. |

## 8. Out of scope

On-device speech (Whisper), voice on payment pages, picking seats by clicking the seat map, new platforms, version bump / release (done separately per `RELEASING.md`).

## 9. Acceptance criteria

- Invoking the skill with no details opens and focuses Chrome; a spoken question appears and is read aloud within ~2 s.
- A full booking up to the payment page on **both** platforms can be completed with zero typing in the AI window.
- Answers by voice, by typing and by tap all work; Hindi/Gujarati can be selected.
- `proceed_to_payment` cannot succeed without the on-screen tap confirmation.
- The overlay is absent on payment gateway pages; the browser stays open for the user to pay.
- `npm run verify`, unit tests and `test:assistant` pass; README documents voice mode and the allowlist.

## 10. Confirmed decisions (second round of Q&A)

1. Mic is **push-to-talk** (user taps to speak); no auto-listening.
2. Payment confirmation requires a **tap**, not a spoken "yes" alone.
3. Progress is text only; only questions and the final handover are read aloud.
4. Windows/Linux focus is best-effort; macOS is the verified path.
5. Tool names `ask_user`, `ask_form`, `await_answer`, `notify` (prefixed per platform like the rest). Not explicitly raised; say if you want different names.
