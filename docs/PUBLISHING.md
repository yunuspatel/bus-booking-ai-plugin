# Publishing and distribution plan

How to ship this project as an npm package, a Claude Code plugin, a Claude Desktop extension and an MCP Registry
listing, and how to extend it to phones and voice assistants later.

> **Status: Step 1 (build and npm package) is implemented locally and tested from a packed tarball; nothing is published yet.
> Steps 2-4 are still plans.** Items marked *(verify)* are formats or commands recalled from memory of the
> tools' docs. Check the current official docs before relying on them; they change.

## 1. Architecture constraint

The app is a Playwright-driven browser plus an MCP server (`src/mcp-server.ts`, stdio) and a CLI. The browser must run on a
real machine with a visible window, because **the user pays in that window**. So:

- Packaging distributes the server and skills; every user still needs a desktop with Chrome.
- Phones and voice assistants can only be remote controls for a "host" machine that runs the browser (section 8).

## 2. Findings that shape the work

| Finding | Consequence |
|---|---|
| `src/platform-loader.ts` imports `platforms/<id>/adapter.ts`; `src/manifest.ts` reads `platform.json` from `<root>/platforms/`. | After `tsc` only `.js` exists and `platform.json` is not copied. The loader and build need a change. |
| `.mcp.json` runs `npx tsx src/mcp-server.ts --platform <id>`. | Only works inside this checkout. Published configs must run the built package. |
| Skills are generated into `.claude/skills/`. | A Claude Code plugin expects a top-level `skills/` folder *(verify)*. The generator must write there too. |
| The CLI/README use Google Chrome and fall back to bundled Chromium. | `npm install` does not download browsers. Handle first run (section 4, step 6). |
| `package.json` had `"private": true` and no `bin`/`files`. | Done in Step 1. `prepack` now always builds, and `prepublishOnly` runs the version check and `verify`, so an unbuilt or inconsistent package cannot be published. |

## 3. Prerequisites

| Need | Why |
|---|---|
| npm account with 2FA | Publish the package. |
| A free package name (`npm view <name>`) | Unscoped (e.g. `bus-booking-mcp`) or scoped (`@yunuspatel/...`). Avoid operator names (GSRTC, Tanna) in the name. |
| Public GitHub repo `yunuspatel/bus-booking-ai-plugin` | Marketplace hosting; `io.github.yunuspatel/*` registry namespace. |
| Node 20+; Claude Code and Claude Desktop installed | Build and test each route. |
| `@anthropic-ai/mcpb` CLI | Pack the Desktop extension. |
| `mcp-publisher` CLI | Publish to the MCP Registry. |
| Terms-of-use review of gsrtc.in and tannabus.in | See `DISCLAIMER.md`. Do this before publishing publicly. |
| A clean second Mac or user account, with no checkout | Test installs the way a stranger would. |

## 4. Step 1: build and npm package (everything depends on this)

1. **Build config.** Add `tsconfig.build.json` compiling `src/` and `platforms/*/adapter.ts` only (exclude `scripts/`).
   Add `npm run build` that runs it and copies each `platforms/<id>/platform.json` to `dist/platforms/<id>/`.
2. **Loader.** Make `createSession` import `adapter.js` when present, else `adapter.ts` (tsx in development).
   `repoRoot` (`../` from `manifest`) then resolves to `dist/` in the build and to the repo root in development.
3. **Writable paths.** Check where `profile.json` and `artifacts/` are read/written; they must not resolve inside `node_modules`
   (use the current directory or a per-user config dir).
4. **`package.json`.**
   - remove `"private": true`;
   - `bin`: `{ "bus-booking-mcp": "dist/src/mcp-server.js", "bus-booking": "dist/src/cli.js" }` (adjust to the real output paths, add a `#!/usr/bin/env node` shebang);
   - `files`: `dist`, `README.md`, `LICENSE`, `NOTICE`, `DISCLAIMER.md`;
   - `scripts.prepublishOnly`: `npm run verify && npm run build`;
   - `mcpName`: `io.github.yunuspatel/<name>` (needed for Step 4).
5. **One server for all platforms.** Add `--platform all` to `mcp-server.ts`. Tool names are already prefixed (`gsrtc_*`, `tanna_*`),
   so they do not collide. This gives the plugin, `.mcpb` and registry a single server entry.
6. **Browser setup.** Use installed Chrome if present; otherwise fail with a clear message to run `npx playwright install chromium`
   (or install on first run).
7. **Test and publish.**
   ```bash
   npm run build && npm pack
   mkdir /tmp/t && cd /tmp/t && npx -y /path/to/<tarball>.tgz --platform all   # clean-folder check
   npm publish --access public                                                # add --provenance in CI
   ```

## 5. Step 2: Claude Code plugin and marketplace *(formats: verify)*

1. `.claude-plugin/plugin.json`: name, version, description, author, license, repository.
2. Top-level `skills/` with `bus-booking`, `bus-booking-gsrtc`, `bus-booking-tanna` (update `scripts/sync-platforms.ts` to write them;
   keep `.claude/skills/` for working in this repo). **Do not ship `onboard-platform`**, which is for maintainers.
3. Plugin `.mcp.json` running `npx -y <package> --platform all` (not `tsx`).
4. `.claude-plugin/marketplace.json` listing the plugin (`source` pointing at this repo).
5. Validate with `claude plugin validate` (check the exact command in the docs).
6. Install on the clean Mac:
   ```
   /plugin marketplace add yunuspatel/bus-booking-ai-plugin
   /plugin install <plugin>@<marketplace>
   ```

## 6. Step 3: Claude Desktop extension (`.mcpb`) *(format: verify)*

1. `manifest.json`: metadata, `server.type: node`, entry point, command/args (`--platform all`), tool list.
2. Bundle `dist/` and production `node_modules`. **Do not bundle Chromium** (150 MB+); require Google Chrome and say so in the description.
3. `mcpb pack`; install on the clean Mac by double-click; run a search through Claude Desktop.
4. Attach the `.mcpb` to a GitHub release. Submitting to Anthropic's extension directory is optional.

## 7. Step 4: MCP Registry *(commands: verify)*

1. Publish to npm first, with `mcpName` in `package.json`.
2. Add `server.json`: name `io.github.yunuspatel/<name>`, the npm package and version, stdio transport, `--platform all`.
3. `mcp-publisher login github`, then `mcp-publisher publish`.

## 8. Later: phone, Mac-to-Mac and voice

Run the browser and server on a **host** (your Mac, an always-on mini PC or a cloud VM); the phone is only the front end.

| Front end | How |
|---|---|
| Claude Code Remote Control | No code. Keep Claude running on the Mac; drive it from an iPhone or any browser. |
| Remote MCP connector | Add a Streamable HTTP transport with token auth to `mcp-server.ts`; expose via Tailscale or Cloudflare Tunnel; add as a custom connector in the Claude mobile app (check plan support). |
| Own front end | Telegram bot or PWA calling the Claude API with these tools. Works on any phone. |
| Another Mac | Install the plugin or run `npx`; no extra work. |

**Payment hand-off.** The user must see the payment page in the host browser:
- simplest: remote desktop (Tailscale plus Screens or Chrome Remote Desktop);
- smoother: headed browser on a VM with noVNC/KasmVNC, link sent to the phone at "Proceed To Payment";
- unlikely to work: opening the payment URL in the phone's own browser (gateway sessions are tied to the host browser's cookies; untested here).

**Security.** The remote endpoint controls a live browser with passenger data. Authenticate it, keep it single-user, never expose it unauthenticated.

**Voice (Samsung, Bixby, Google Assistant).** Third-party Assistant "Conversational Actions" were shut down and Gemini is replacing Assistant;
Bixby capsules look like a dead end *(verify both)*. Use voice only to start the request: a Bixby/Google routine, Tasker or Siri Shortcut
opens your PWA or bot, and structured choices (bus, seats, points, passenger details, Terms, the final yes) are confirmed on screen.
The human-pays rule must never be relaxed for voice.

## 9. Release hygiene

**Versioning.** Use semver (`x.y.z`) and a git tag `v<version>` for every release. The version must be identical in `package.json`,
`.claude-plugin/plugin.json`, `manifest.json` (.mcpb) and `server.json` (including its `packages[]` entry).
`npm run check-version` compares `package.json` with every one of those files that exists (and `marketplace.json` if it lists a version);
`npx tsx scripts/check-version.ts v0.2.0` also checks a tag. It runs in `prepublishOnly` and in the release workflow.

Release steps:
```bash
npm version <patch|minor|major> --no-git-tag-version   # bump package.json, then edit plugin.json, manifest.json, server.json to match
npm run check-version && npm run verify
git commit -am "Release vX.Y.Z" && git tag vX.Y.Z      # push the tag only when ready to publish
```

**Optional CI publish.** `.github/workflows/release.yml` runs on a pushed `v*` tag: checks tag = version, runs `npm run verify`, builds, then
`npm publish --access public --provenance`. One-time setup: add an npm token as the repository secret `NPM_TOKEN`
(and publish the first version by hand or via this workflow). Pushing a tag is what publishes, so review before tagging.
Attaching the `.mcpb` to the GitHub release can be added once Step 3 exists.

- Test matrix before announcing: Claude Code, Claude Desktop, VS Code or Cursor, on a machine without the repo.
- Re-run `npm run verify` and the smoke test (`npm run smoke -- --platform <id>`) before each release; selectors break when the sites change.

## 10. Suggested order

1. Step 1 (build and npm), then publish `0.1.0`.
2. Step 2 (plugin and marketplace).
3. Step 3 (`.mcpb`).
4. Step 4 (registry listing).
5. Remote and voice (section 8) as a separate project.
