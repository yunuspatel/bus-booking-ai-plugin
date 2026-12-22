# Contributing

Thanks for helping. The most useful contributions are **adapter fixes when a bus site changes** and **new platforms**.

## Ground rules

- **The human pays.** No change may enter payment details, automate a payment gateway, or let the AI skip the user's final confirmation.
- No bulk, repeated or speculative seat holds, and nothing that helps resale. Holds are real and affect other travellers.
- Keep wording neutral: no operator logos and nothing implying affiliation (see [DISCLAIMER.md](DISCLAIMER.md)).
- Never include real names, mobile numbers, emails, booking ids or tickets in code, tests, screenshots, issues or pull requests.

## Set up

```bash
git clone https://github.com/yunuspatel/bus-booking-ai-plugin.git
cd bus-booking-ai-plugin
npm install            # Node 20+ and Google Chrome
npm run verify         # typecheck, unit tests, generated files up to date, platform consistency
```

This repository uses Git's **SHA-256 object format**. You need a reasonably recent Git (2.42 or newer is safest). If a tool or an old Git cannot
clone it, say so in an issue.

## Generated files

Files with a `GENERATED` banner (skills, Copilot instructions, `AGENTS.md`, plugin, marketplace, `mcpb/manifest.json`, `server.json`, the README platform table)
are written by `npm run sync-platforms`. Edit `platforms/<id>/platform.json` or `playbook/core.md`, then re-run it. `npm run verify` fails if they drift.

## Fixing a site change

1. Reproduce with `npm run smoke -- --platform <id>` (headless, dummy data, never calls the payment tool).
2. Fix `platforms/<id>/adapter.ts` and the `siteMap` in `platform.json`; note what changed in `platforms/<id>/NOTES.md`.
3. Run `npm run sync-platforms && npm run verify`, then smoke again.

## Adding a platform

Follow `.claude/skills/onboard-platform/SKILL.md` (works with any agent that can read files and run commands), or the commands in the README.
New platforms start as `draft` until all five stages work. Include a short terms-of-use note for the site in `docs/TERMS-REVIEW.md`.

## Pull requests

- Keep them small and say how you tested (which platform, which stage). Do not test by paying.
- **CI only runs for the repository owner** (`github.actor == repository_owner` in `.github/workflows/ci.yml`). For an outside pull request, the maintainer
  runs the checks, so please run `npm run verify` yourself and paste the result.
- Release and publishing files (`.github/workflows/`, `package.json`, `server.json`, `plugins/`, `.claude-plugin/`, `mcpb/`, `LICENSE`, `DISCLAIMER.md`) need the owner's review.
  Versions are bumped by the maintainer only; see [RELEASING.md](RELEASING.md).

## Support expectations

This is a best-effort, volunteer project. Sites change without notice and a platform can break until someone repairs its adapter. Issues are welcome;
there is no response-time promise.
