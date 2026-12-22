import type { BrowserContext, Page } from 'playwright';

/**
 * Bring the booking window to the front so the user sees the question.
 * Best effort: the OS may refuse focus changes (the overlay then flashes the tab title instead).
 * Verified on macOS; Windows and Linux rely on the same Playwright call. BUS_NO_FOCUS=1 turns it off.
 */
export async function bringToFront(page: Page | undefined): Promise<void> {
  if (!page || process.env.BUS_NO_FOCUS === '1') return;
  try { await page.bringToFront(); } catch { /* window may be closing */ }
}

/**
 * Make the visible window fill the screen. The page follows the window (viewport: null), so the booking site and the assistant panel
 * get the whole screen. Best effort: 'maximized' first, then explicit bounds from the screen's available area (macOS ignores --start-maximized).
 */
export async function maximizeWindow(ctx: BrowserContext, page: Page): Promise<void> {
  try {
    const cdp = await ctx.newCDPSession(page);
    const { windowId } = await cdp.send('Browser.getWindowForTarget');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
    const fits = await page.evaluate(() => window.outerWidth >= screen.availWidth - 40 && window.outerHeight >= screen.availHeight - 40).catch(() => false);
    if (!fits) {
      const a = await page.evaluate(() => ({ left: (screen as unknown as { availLeft?: number }).availLeft ?? 0, top: (screen as unknown as { availTop?: number }).availTop ?? 0, width: screen.availWidth, height: screen.availHeight }));
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: { ...a, windowState: 'normal' } });
    }
    await cdp.detach();
  } catch { /* cosmetic: the default window size still works */ }
}
