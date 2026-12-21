# Releasing

Checklist for publishing this project. Background and design: [docs/PUBLISHING.md](docs/PUBLISHING.md).
Terms-of-use status of the supported sites: [docs/TERMS-REVIEW.md](docs/TERMS-REVIEW.md).

What gets released from one version number:

| Target | Name | How |
|---|---|---|
| npm package | `bus-booking-mcp` | `npm publish` (by hand for 0.1.0, then the release workflow) |
| Claude Code plugin | `bus-booking@bus-booking-plugins` | Installs from this repo; its MCP server runs the npm package |
| Claude Desktop extension | `bus-booking-mcp-<version>.mcpb` | Attached to the GitHub release |
| MCP Registry | `io.github.yunuspatel/bus-booking-mcp` | `mcp-publisher publish`, by hand, after npm |

The version lives in `package.json`. `npm run sync-platforms` copies it into `plugins/bus-booking/.claude-plugin/plugin.json`,
`.claude-plugin/marketplace.json`, `mcpb/manifest.json` and `server.json`. `npm run check-version` fails if any of them differ.

## Before the first public release (once)

- [ ] Finish the open items in `docs/TERMS-REVIEW.md` (GSRTC Google Drive PDFs and agent terms) and decide whether to write to the operators.
- [ ] Confirm you are happy with the SHA-256 repository format (some tools assume SHA-1).
- [ ] Re-run the smoke test for each platform: `npm run smoke -- --platform gsrtc`, then `tanna`. Selectors break when the sites change.

## First release (0.1.0): by hand

1. Update `main` after merging:
   ```bash
   git checkout main && git pull
   ```
2. Check what will be published:
   ```bash
   npm run check-version && npm run verify && npm pack --dry-run
   ```
   Expect `dist/` plus `README.md`, `LICENSE`, `NOTICE`, `DISCLAIMER.md` and `package.json`. Nothing from `plugins/`, `mcpb/` or `build/`.
3. Publish (run it yourself; npm asks for your 2FA code):
   ```bash
   npm publish --access public
   ```
   `prepack` rebuilds `dist/` and `prepublishOnly` re-runs the checks. Add `--provenance` only when publishing from CI.
   A published version can never be reused, so a mistake means a new version.
4. Set up Trusted Publishing so CI needs no token. On npmjs.com: package `bus-booking-mcp` -> Settings -> Trusted Publisher -> GitHub Actions:
   user `yunuspatel`, repository `bus-booking-ai-plugin`, workflow filename `release.yml`, environment blank (names are case-sensitive).
5. Publish to the MCP Registry (needs step 3 done):
   ```bash
   brew install mcp-publisher
   mcp-publisher validate        # if it rejects the $schema URL in server.json, update it (see scripts/sync-platforms.ts)
   mcp-publisher login github
   mcp-publisher publish
   ```
6. Create the GitHub release with the Desktop extension (or skip and let the next version's workflow do it):
   ```bash
   npm run build:mcpb
   gh release create v0.1.0 build/bus-booking-mcp-0.1.0.mcpb --generate-notes
   ```
   Tag the commit you published: `git tag v0.1.0 <commit>` and push it first if the tag does not exist. Pushing a `v*` tag also starts
   the release workflow, which would try to publish again and fail because the version exists; create this one release by hand
   with `gh release create --target <commit>` so the tag is made by GitHub, or accept the failed run.
7. Test installs on a second machine or user account (see "Test installs").

## Every later release: tag and let CI publish

1. On a branch: bump the version, regenerate, check.
   ```bash
   npm version <patch|minor|major> --no-git-tag-version
   npm run sync-platforms
   npm run check-version && npm run verify
   ```
2. Open a PR, wait for CI (Node 20 and 24), merge.
3. Tag the merge commit and push the tag:
   ```bash
   git checkout main && git pull
   git tag vX.Y.Z && git push origin vX.Y.Z
   ```
4. `.github/workflows/release.yml` then: checks that the tag equals the version in every manifest, runs `verify`, builds, runs
   `npm publish --provenance` through Trusted Publishing, builds the `.mcpb` and creates a GitHub release with it attached.
   Watch the run under the Actions tab.
5. Update the registry listing by hand: `mcp-publisher publish` (the version in `server.json` was already bumped by `sync-platforms`).

The release workflow has not run yet. If the first run fails, check these first: the Trusted Publisher settings (exact spelling), the
Node and npm versions the workflow installs (Trusted Publishing needs a recent npm), and the manual checkout step (this repo uses SHA-256 objects).

## Test installs

- Claude Code plugin (after the npm package is live):
  ```
  /plugin marketplace add yunuspatel/bus-booking-ai-plugin
  /plugin install bus-booking@bus-booking-plugins
  ```
  Then ask it to search buses on one platform. Skills are `/bus-booking:bus-booking`, `/bus-booking:bus-booking-gsrtc`, `/bus-booking:bus-booking-tanna`.
- Claude Desktop: open the `.mcpb` from the GitHub release and run a search. Needs Google Chrome and Node 20+ on that machine.
- Any MCP client: `npx -y bus-booking-mcp` should start a stdio server (stop it with Ctrl+C).
- Never complete a payment as part of a test; stop at the payment page.

## If something goes wrong

- **Published a broken version:** publish a fixed patch version. `npm deprecate bus-booking-mcp@X.Y.Z "reason"` marks the bad one. Unpublishing is
  allowed only in a short window and under npm's rules; do not rely on it.
- **A site changed and a platform breaks:** fix the adapter, run the smoke test, release a patch. If an operator objects to automated access,
  remove that platform and update `DISCLAIMER.md` and `docs/TERMS-REVIEW.md`.
- **Wrong tag pushed before publishing:** delete it with `git push origin :refs/tags/vX.Y.Z` and `git tag -d vX.Y.Z`, then re-tag. If the workflow already
  published, you cannot reuse the version.
- **A token or secret leaked:** revoke it on npm or GitHub first, then rotate. Nothing in this repo needs a long-lived npm token.
