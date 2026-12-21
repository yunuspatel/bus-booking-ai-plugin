# bus-booking-ai-plugin

An AI-tool-agnostic assistant that books a bus on [tannabus.in](https://tannabus.in/#/) for you
and **stops at the payment page**, so *you* enter payment details and pay manually.

```
search -> View Seats (time you give) -> select seat(s) -> ask pickup/drop -> Continue
       -> ask passenger details -> fill + tick Terms -> confirm -> Proceed To Payment -> YOU pay
```

## How it is built (three layers, any AI tool can use them)

| Layer | Where | Used by |
|---|---|---|
| **Playbook**: the instructions, written once | `playbook/bus-booking.md` | every tool, via generated adapters |
| **MCP server**: 7 `tanna_*` tools over one visible Chrome window | `src/mcp-server.ts` | Claude, Copilot, Codex, Cursor, Gemini CLI, any MCP client |
| **CLI**: same engine, no AI needed | `src/cli.ts` | you, in a terminal |

All three share `src/booker.ts` (the Playwright flow). The flow is a state machine, so steps can't run out of order,
and `tanna_proceed_to_payment` needs `userConfirmed: true`.

## Setup

```bash
npm install          # needs Node 20+ and Google Chrome (falls back to bundled Chromium)
npm run typecheck
```

## Use it

### Claude (Claude Code / Desktop)
Open this folder. `.mcp.json` registers the server and `.claude/skills/bus-booking/SKILL.md` is the skill. Then say:
> Book Ahmedabad to Bhavnagar on 2026-12-21, 4:30 PM bus, seat 19.

### GitHub Copilot (VS Code, agent mode)
`.vscode/mcp.json` registers the server; `.github/copilot-instructions.md` holds the playbook.
Run the `/book-bus` prompt (`.github/prompts/book-bus.prompt.md`) in agent mode.

### Codex CLI / Cursor / Gemini CLI / others
They read `AGENTS.md`. Register the server with your tool's MCP config: command `npx`, args `["tsx","src/mcp-server.ts"]`
(working directory = this repo). Codex example (`~/.codex/config.toml`):
```toml
[mcp_servers.tanna-bus-booking]
command = "npx"
args = ["tsx", "src/mcp-server.ts"]
cwd = "/absolute/path/to/bus-booking-ai-plugin"
```

### ChatGPT (chat UI)
The ChatGPT chat UI can't launch a local stdio MCP server or a local Chrome window. Options:
use **Codex CLI** (above) with your ChatGPT account, or use the CLI below yourself.
`dist-instructions/custom-gpt-instructions.md` is the playbook for a Custom GPT (it can guide you but can't drive your browser).

### No AI at all
```bash
npm run cli -- --from Ahmedabad --to Bhavnagar --date 2026-12-21 --time "4:30 PM" --seat 19
```
It prompts for pickup/drop, passenger details, mobile, email and Terms, asks for a final yes, clicks Proceed To Payment and
keeps the window open for you. Optional defaults: copy `profile.example.json` to `profile.json` (git-ignored).

## Editing the instructions
Edit **only** `playbook/bus-booking.md`, then run `npm run sync-playbook` to regenerate `SKILL.md`, `AGENTS.md`,
the Copilot files and the Custom GPT text.

## Testing
`npm run smoke` drives the MCP server against the live site with dummy data, headless, up to the filled form.
It never calls the payment tool. Failure screenshots go to `artifacts/` (git-ignored).

## Safety model
- Never types payment credentials and never touches the gateway page.
- Proceed To Payment requires an explicit user confirmation and ticked Terms.
- Passenger details are asked each time; nothing personal is stored in the repo (`profile.json` is git-ignored).
- Errors (no bus at that time, seat taken, ambiguous pickup point) stop the flow and ask, never auto-substitute.

## Known limits
- The site has **no age field** (the third passenger box is the read-only seat number), so age is collected but not entered.
- Selectors target the site's current markup (`#FromCity`, `#SelectseatTab_N`, `.seat-icon02`, `#Journy_0_0_name`, ...). If the site changes, `src/booker.ts` is the only file to fix; the generic-browser fallback in the playbook may need the same update.
- The final "Proceed To Payment" click has not been exercised against the live site by the automated test, to avoid creating a payment session.
- One-way trips, one booking at a time. Return-date bookings aren't automated.
