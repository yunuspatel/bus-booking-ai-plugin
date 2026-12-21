// Read-only page probe for onboarding: npm run platform:probe -- --url https://example.com/ [--headed] [--wait 3000]
// Opens the page, waits, and dumps what a human would look at: blocking overlays, forms, visible controls,
// widget libraries, login/CAPTCHA markers. It never clicks, types or submits. Output: artifacts/probe-<host>.{json,png}.
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const { values: a } = parseArgs({ options: { url: { type: 'string' }, headed: { type: 'boolean' }, wait: { type: 'string', default: '3000' } } });
if (!a.url || !/^https?:\/\//.test(a.url)) { console.error('Usage: npm run platform:probe -- --url <https://...> [--headed] [--wait ms]'); process.exit(1); }
const url = new URL(a.url);

const browser = await chromium.launch({ channel: 'chrome', headless: !a.headed }).catch(() => chromium.launch({ headless: !a.headed }));
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  page.setDefaultTimeout(20000);
  await page.addInitScript('window.__name = window.__name || ((f) => f)'); // tsx (esbuild) injects __name() into evaluate callbacks
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(Number(a.wait) || 3000);

  const info = await page.evaluate(() => {
    const visible = (e: Element) => {
      const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    const desc = (e: Element) => {
      const h = e as HTMLInputElement;
      return {
        tag: e.tagName.toLowerCase(), type: h.type || undefined, id: e.id || undefined, name: h.name || undefined,
        placeholder: h.placeholder || undefined, readonly: h.readOnly || undefined,
        label: e.getAttribute('aria-label') || undefined,
        text: ((e as HTMLElement).innerText || h.value || '').trim().replace(/\s+/g, ' ').slice(0, 40) || undefined,
        class: (typeof e.className === 'string' ? e.className : '').slice(0, 60) || undefined,
      };
    };
    const vw = innerWidth, vh = innerHeight;
    const overlays = [...document.querySelectorAll('body *')].filter(e => {
      const cs = getComputedStyle(e);
      if (cs.position !== 'fixed' && cs.position !== 'absolute') return false;
      const r = e.getBoundingClientRect();
      return visible(e) && r.width * r.height > vw * vh * 0.35 && Number(cs.zIndex) >= 10;
    }).slice(0, 5).map(e => ({
      ...desc(e),
      closeCandidates: [...e.querySelectorAll('button, a, [class*=close i], [id*=close i]')].filter(visible).slice(0, 5).map(desc),
    }));
    const q = (sel: string) => !!document.querySelector(sel);
    return {
      title: document.title, finalUrl: location.href,
      overlays,
      forms: [...document.forms].map(f => ({ id: f.id || undefined, name: f.name || undefined, action: f.getAttribute('action') || undefined, method: f.method })),
      controls: [...document.querySelectorAll('input:not([type=hidden]), select, textarea, button, [role=button], a[onclick]')].filter(visible).slice(0, 150).map(desc),
      hints: {
        hashRouting: location.hash.startsWith('#/'),
        jqueryUiDatepicker: q('.hasDatepicker, #ui-datepicker-div'),
        jqueryUiAutocomplete: q('.ui-autocomplete-input'),
        bootstrapDatepicker: q('.datepicker, .datepicker-days'),
        flatpickr: q('.flatpickr-input, .flatpickr-calendar'),
        muiOrReact: q('[class*=Mui], #root, [data-reactroot]'),
        angularOrVue: q('[ng-app], [ng-version], [data-v-app], #app[data-v-app]'),
        captcha: q('[id*=captcha i], [class*=captcha i], .g-recaptcha, .h-captcha, iframe[src*=recaptcha], iframe[src*=hcaptcha]'),
        passwordField: q('input[type=password]'),
        iframes: [...document.querySelectorAll('iframe')].map(f => f.src).filter(Boolean).slice(0, 10),
      },
    };
  });

  mkdirSync('artifacts', { recursive: true });
  const base = `artifacts/probe-${url.host.replace(/[^a-z0-9]+/gi, '-')}`;
  writeFileSync(`${base}.json`, `${JSON.stringify(info, null, 2)}\n`);
  await page.screenshot({ path: `${base}.png` });

  console.log(`Title: ${info.title}\nFinal URL: ${info.finalUrl}`);
  console.log('Hints:', Object.entries(info.hints).filter(([, v]) => (Array.isArray(v) ? v.length : v)).map(([k, v]) => (Array.isArray(v) ? `${k}=${v.join(',')}` : k)).join(', ') || 'none');
  console.log(`Forms: ${info.forms.length}; visible controls: ${info.controls.length}`);
  if (info.overlays.length) {
    console.log('\nBLOCKING OVERLAY(S): clicks will be intercepted until dismissed. Close candidates:');
    info.overlays.forEach(o => console.log(`  #${o.id ?? ''}.${o.class ?? ''} -> ${o.closeCandidates.map(c => `${c.tag}#${c.id ?? ''} "${c.text ?? ''}"`).join(' | ')}`));
  }
  if (info.hints.captcha) console.log('\nCAPTCHA marker found: that step is a human checkpoint. Do not automate it.');
  if (info.hints.passwordField) console.log('\nPassword field visible: login is a human checkpoint. Do not automate it.');
  console.log(`\nFull dump: ${base}.json\nScreenshot: ${base}.png`);
} finally {
  await browser.close();
}
