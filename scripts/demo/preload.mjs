// Demo harness hook, loaded into the REAL MCP server process with `node --import`. It changes nothing in the product code; it only
// wraps Playwright's launcher so that, for the recorded run:
//   - the browser is headless with a fixed 1440x810 viewport and exposes a local DevTools port (the harness plays the "user" and films it),
//   - (unless DEMO_LIVE) the booking site's hostname is answered from a LOCAL simulated page (scripts/demo/sites/*.html),
//   - every other network request is blocked, so the demo can never reach a real operator site or any payment gateway.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

// DEMO_LIVE=1 (used only by the social-media reel capture): no simulated site, no overlay, no request blocking: the REAL site is loaded,
// read-only up to the point the script goes on to. The viewport comes from DEMO_VIEWPORT (WxH).
const { DEMO_SITE_FILE, DEMO_SITE_HOST, DEMO_CDP_PORT, DEMO_OVERLAY, DEMO_LIVE, DEMO_VIEWPORT } = process.env;
if (!DEMO_CDP_PORT) throw new Error('demo preload: DEMO_CDP_PORT is missing');
if (!DEMO_LIVE && (!DEMO_SITE_FILE || !DEMO_SITE_HOST || !DEMO_OVERLAY)) throw new Error('demo preload: DEMO_* variables are missing');
const html = DEMO_LIVE ? '' : readFileSync(DEMO_SITE_FILE, 'utf8');
const overlay = DEMO_LIVE ? '' : readFileSync(DEMO_OVERLAY, 'utf8');
const [vw, vh] = DEMO_LIVE ? (DEMO_VIEWPORT ?? '1280x720').split('x').map(Number) : [1440, 810];

const launch = chromium.launch.bind(chromium);
chromium.launch = async (opts = {}) => {
  const browser = await launch({
    ...opts,
    headless: true,
    args: [...(opts.args ?? []).filter(a => !a.startsWith('--window-')), `--remote-debugging-port=${DEMO_CDP_PORT}`, '--remote-debugging-address=127.0.0.1'],
  });
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (o = {}) => {
    const ctx = await newContext({ ...o, viewport: { width: vw, height: vh }, deviceScaleFactor: 1 });
    if (DEMO_LIVE) return ctx;
    await ctx.addInitScript(overlay);
    await ctx.route('**/*', route => {
      const u = new URL(route.request().url());
      if (u.hostname === DEMO_SITE_HOST && route.request().resourceType() === 'document') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      return route.abort();
    });
    return ctx;
  };
  return browser;
};
