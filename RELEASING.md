# Releasing

How to release a new version: tag it, let GitHub Actions publish it to npm, and update the other listings.
Design background: [docs/PUBLISHING.md](docs/PUBLISHING.md). Terms-of-use status of the supported sites: [docs/TERMS-REVIEW.md](docs/TERMS-REVIEW.md).

## Quick version

```bash
# 1. On a branch: bump, regenerate, check
git checkout main && git pull && git checkout -b release/X.Y.Z
npm version <patch|minor|major> --no-git-tag-version
npm run sync-platforms
npm run check-version && npm run verify
git add -A && git commit -m "Release X.Y.Z" && git push -u origin release/X.Y.Z
# 2. Open a PR, wait for CI, MERGE IT.  (The version bump must be on main before you tag.)
# 3. Tag the merge commit and push the tag: this starts the publish
git checkout main && git pull
git grep -n '"version"' package.json        # must show X.Y.Z
git tag vX.Y.Z && git push origin vX.Y.Z
# 4. Watch Actions -> "Release". Then check npm, and update the MCP Registry by hand:
#    mcp-publisher validate && mcp-publisher wait-for-npm && mcp-publisher login github && mcp-publisher publish
```

**The order matters: merge the bump, then tag.** A tag whose commit has an older version fails the tag check (nothing is published).

## What a release produces

| Target | Name | How it is published |
|---|---|---|
| npm package | `bus-booking-mcp` | The release workflow, on a pushed `v*` tag |
| GitHub release | `vX.Y.Z` with `bus-booking-mcp-X.Y.Z.mcpb` (Claude Desktop extension) | The release workflow |
| Claude Code plugin | `bus-booking@bus-booking-plugins` | Nothing to publish: installs from this repo; its MCP server runs the npm package |
| MCP Registry | `io.github.yunuspatel/bus-booking-mcp` | By hand: `mcp-publisher validate`, `login github`, `publish` (step 6), after npm has the version |

One version number drives all of it. It lives in `package.json`; `npm run sync-platforms` copies it into
`plugins/bus-booking/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `mcpb/manifest.json` and `server.json`.
`npm run check-version` fails if any differ (CI runs it, and so does the release workflow).

Use semver: patch for fixes (including a site changing and an adapter being repaired), minor for new platforms or features, major for breaking changes.

## Step by step

### 1. Prepare the version (on a branch)

```bash
git checkout main && git pull
git checkout -b release/X.Y.Z
npm version patch --no-git-tag-version      # or minor / major, or: npm version 0.2.0 --no-git-tag-version
npm run sync-platforms                      # regenerates the plugin, marketplace, mcpb and server.json versions
npm run check-version && npm run verify
```

`--no-git-tag-version` stops npm from creating a tag itself; you tag later, after the merge. Before a release also run the smoke test
for each platform, because selectors break when the sites change: `npm run smoke -- --platform gsrtc`, then `tanna` (it never pays).

### 2. Merge it

Commit, push the branch, open a PR, wait for the **CI** checks (Node 20 and 24), merge. Do not tag yet.

### 3. Tag the merged commit

```bash
git checkout main && git pull
git log --oneline -1                        # should be your merged "Release X.Y.Z" commit
grep '"version"' package.json               # should show X.Y.Z
git tag vX.Y.Z && git push origin vX.Y.Z
```

The tag is `v` plus the exact version. Pushing it is what publishes: anything pushed as `v*` starts `.github/workflows/release.yml`.
Only push a tag when you mean to release.

### 4. What the workflow does

Open the repo's **Actions** tab, workflow **Release**, the run named after your tag. It:
1. checks out the tagged commit (by hand, because this repo uses SHA-256 object format and `actions/checkout` cannot fetch it);
2. installs Node 24 and the latest npm (Trusted Publishing needs a recent npm), then `npm ci`;
3. **checks that the tag equals the version** in `package.json` and every manifest;
4. runs `npm run verify` and `npm run build`;
5. publishes to npm with `npm publish --access public --provenance`, authenticated by GitHub OIDC (no stored token);
6. builds the Desktop extension with `npm run build:mcpb`;
7. creates a GitHub release for the tag with the `.mcpb` attached and generated notes.

### 5. Check the result

- npm: `npm view bus-booking-mcp version` should print X.Y.Z. **npm can take a few minutes to show a new version.** The publish step prints
  "Your package is being processed and may take a few minutes to become available" and `+ bus-booking-mcp@X.Y.Z`; that means it was accepted.
  The package page also shows a provenance badge.
- GitHub: Releases has `vX.Y.Z` with the `.mcpb`.
- A quick install test: `npx -y bus-booking-mcp` starts a stdio server (Ctrl+C to stop). See "Test installs".

### 6. Update the MCP Registry (manual)

The registry checks that the npm package exists, so do this after the Release workflow has published. `server.json` is already bumped by `npm run sync-platforms`.
Install the CLI once: `brew install mcp-publisher` (or download it from the registry's GitHub releases). `mcp-publisher --help` lists the commands.

```bash
git checkout main && git pull                       # publish from the tagged commit, so server.json matches the release
mcp-publisher validate                              # checks server.json against the current schema; fix anything it reports
mcp-publisher wait-for-npm --timeout 10m            # waits until npm serves the exact version in server.json
mcp-publisher login github                          # device-code login in the browser; skip if still logged in
mcp-publisher publish                               # publishes ./server.json
```

Useful extras:

```bash
mcp-publisher publish --skip-existing               # re-run safely: succeeds if this exact version is already live
mcp-publisher publish --retry-timeout 10m           # npm slow to show the version: keep retrying (default 4m, 0 = no retry)
mcp-publisher logout                                # clear the saved login (shared machine)
# Mark a bad version (the registry never reuses a version number; publish a fixed patch as well):
mcp-publisher status --status deprecated --message "Use 1.0.3 or later" io.github.yunuspatel/bus-booking-mcp 1.0.2
mcp-publisher status --status active io.github.yunuspatel/bus-booking-mcp 1.0.2     # restore it
```

Verify that the registry shows the new version (the output must contain `"version":"X.Y.Z"` and `"isLatest":true`):

```bash
curl -s "https://registry.modelcontextprotocol.io/v0.1/servers?search=bus-booking" | grep -o '"version":"[^"]*"' | sort -u
```

The login token is in `~/.config/mcp-publisher/token.json`: never commit or paste it. Registry fields come from `server.json`: its `description` is limited to 100 characters
(the generator checks), and its `name` must equal `mcpName` in `package.json`.

## One-time setup (already done; for reference or a new package)

- **npm Trusted Publisher** (package `bus-booking-mcp` -> Settings -> Trusted Publisher): Publisher GitHub Actions; Organization or user `yunuspatel`;
  Repository `bus-booking-ai-plugin`; Workflow filename `release.yml` (filename only); Environment blank; **tick "Allow npm publish"** (the workflow
  publishes directly; without it only `npm stage publish` is allowed); leave "Allow npm dist-tag" off. The fields cannot be edited later: delete and recreate to fix a typo.
- **No `NPM_TOKEN` secret.** Do not create a bypass-2FA token for CI; npm is restricting them.
- The first version (`0.1.0`) was published by hand with `npm publish --access public` and a 2FA code, which also created the package.
- The repository is public (npm provenance needs a public source repository).

## Troubleshooting (all of these happened)

| Symptom in the Actions log | Cause | Fix |
|---|---|---|
| `Version check failed: git tag vX is "X", expected "Y"` | Tag pushed before the version bump was merged. Nothing was published. | Merge the bump. Delete the tag (below), then re-tag the new commit. |
| Checkout: `fatal: couldn't find remote ref <64 hex characters>` | `actions/checkout` cannot fetch from a SHA-256 repository. | Already worked around with the manual checkout step in both workflows. Keep it. |
| Publish: `404 Not Found - PUT https://registry.npmjs.org/bus-booking-mcp` after the provenance lines | Trusted Publisher missing or its fields do not match; or "Allow npm publish" not ticked. | Fix the settings, then **Re-run failed jobs** on the same run. |
| Publish ok but `npm view` shows the old version | npm is still processing. | Wait a few minutes and retry. |
| Version `0.0.0-stage` in `npm view ... versions` | A placeholder entry on the package, not from this repo's releases. | Ignore it. |

**Re-running a failed release.** If the run failed before or at the publish step (nothing on npm), fix the cause and use **Re-run failed jobs**; the same tag and commit are used.
If the publish step succeeded but a later step failed (for example creating the GitHub release), do **not** re-run all jobs: `npm publish` would fail because the version exists.
Create the release by hand instead: `npm run build:mcpb && gh release create vX.Y.Z build/bus-booking-mcp-X.Y.Z.mcpb --generate-notes`.

**Deleting a wrong tag (only if nothing was published for it):**
```bash
git push origin :refs/tags/vX.Y.Z && git tag -d vX.Y.Z
```
then fix `main` and tag again. If the version reached npm, it can never be reused: release the next patch instead.

**A bad version is already on npm:** publish a fixed patch release. Mark the bad one with `npm deprecate bus-booking-mcp@X.Y.Z "reason"`.
Unpublishing is possible only in a short window and under npm's rules; do not rely on it.

**A site changed and a platform breaks:** fix the adapter, run the smoke test, release a patch. If an operator objects to automated access, remove that
platform and update `DISCLAIMER.md` and `docs/TERMS-REVIEW.md`.

**A secret leaked:** revoke it (npm or GitHub) first, then rotate. Nothing in this repo needs a long-lived npm token.

## Test installs

- Claude Code plugin (after npm has the version):
  ```
  /plugin marketplace add yunuspatel/bus-booking-ai-plugin
  /plugin install bus-booking@bus-booking-plugins
  ```
  Then ask it to search buses on one platform. Skills: `/bus-booking:bus-booking`, `/bus-booking:bus-booking-gsrtc`, `/bus-booking:bus-booking-tanna`.
- Claude Desktop: open the `.mcpb` from the GitHub release and run a search. Needs Google Chrome and Node 20+ on that machine.
- Any MCP client: `npx -y bus-booking-mcp`.
- Never complete a payment as part of a test; stop at the payment page.

## Before the first announcement (still open)

- [x] Read the GSRTC Google Drive PDFs and agent terms (done 2026-12-22, see `docs/TERMS-REVIEW.md`).
- [x] Live smoke test, both platforms (2026-12-22; GSRTC passed after the seat-retry fix, which ships in the next patch).
- [x] Manual voice check on real Chrome, both platforms (done by the maintainer, 2026-12-22).
- [x] SHA-256 repository format: accepted by the maintainer (2026-12-22). Contributors need a recent Git; see `CONTRIBUTING.md`.
- [x] Release the GSRTC seat-retry fix as a patch (released as v1.0.3; smoke test passed on both platforms from the tag, 2026-12-22).
- [x] Live install test with GitHub Copilot in VS Code (agent mode), using the published `bus-booking-mcp@1.0.3` from the user MCP config: GSRTC and Tanna both reached the payment page (stopped before paying), and a vague request without the prompt file stayed on the flow (2026-12-22; run on the maintainer's machine, not a second one).
- [ ] Install tests on a second machine (plugin and `.mcpb`, and Copilot again) with the new version, and publish the MCP Registry listing (step 6).
