/** Local-file browser verification only. Does not launch the Alpha application. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch {
  if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) throw new Error('Install the existing repository Playwright development dependency to run browser QA.');
  playwright = require(join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, 'playwright'));
}
const output = resolve('test-results/business-notifications-draft');
await mkdir(output, { recursive: true });
const browser = await playwright.chromium.launch({ headless: true, ...(process.env.ALPHA_DRAFT_CHROMIUM_PATH ? { executablePath: process.env.ALPHA_DRAFT_CHROMIUM_PATH } : {}) });
const scenarios = ['offer', 'counter_offer', 'duplicate', 'read', 'revoked', 'stale', 'outsider', 'timeout', 'retry', 'whatsapp_policy', 'chat_excluded', 'sms_blocked'];
const expected = { offer: 'simulated', counter_offer: 'simulated', duplicate: 'simulated', read: 'suppressed', revoked: 'suppressed', stale: 'suppressed', outsider: 'blocked', timeout: 'unknown', retry: 'failed', whatsapp_policy: 'blocked', chat_excluded: 'blocked', sms_blocked: 'blocked' };
const errors = [];
const externalRequests = [];
const results = [];
try {
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith('file://')) return route.continue();
      externalRequests.push(url); return route.abort();
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(new URL('./preview.html', import.meta.url).href);
    for (const locale of ['ar', 'en', 'he']) {
      await page.locator(`[data-locale="${locale}"]`).click();
      assert.equal(await page.locator('html').getAttribute('dir'), locale === 'en' ? 'ltr' : 'rtl');
      assert.equal(await page.locator('html').getAttribute('lang'), locale);
      for (const scenario of scenarios) {
        await page.locator('#scenario').selectOption(scenario);
        await page.locator('#run-demo').click();
        assert.equal(await page.locator('#error-banner').isVisible(), false, `${width}/${locale}/${scenario}`);
        assert.equal(await page.locator('#metric-real').textContent(), '0');
        assert.equal(await page.locator('#metric-cost').textContent(), '$0.00');
        assert.equal(await page.locator('.delivery-entry .status').first().getAttribute('data-status'), expected[scenario]);
        assert.equal(await page.locator('.check-mark.failed').count(), 0);
        assert.equal(await page.locator('#business-email').textContent(), 'alphatraders@alphatraders.co.il');
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        assert.equal(overflow, false, `Horizontal overflow at ${width}/${locale}/${scenario}`);
        if (scenario === 'duplicate') assert.equal(await page.locator('#metric-suppressed').textContent(), '4');
        results.push({ width, locale, scenario, passed: true });
      }
    }
    await page.locator('[data-locale="ar"]').click();
    await page.locator('#scenario').selectOption('duplicate');
    await page.locator('#run-demo').click();
    await page.screenshot({ path: join(output, `preview-ar-${width}.png`), fullPage: true });
    // Check keyboard activation, without accepting notifications or external permissions.
    await page.locator('#run-demo').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#metric-suppressed').textContent(), '4');
    await context.close();
  }
  assert.deepEqual(errors, [], 'Browser runtime errors');
  assert.deepEqual(externalRequests, [], 'Unexpected external network requests');
  const report = { passed: results.length, failed: 0, viewportWidths: [320, 390, 1280], locales: ['ar', 'en', 'he'], scenariosPerLocale: scenarios.length, externalRequests: 0, runtimeErrors: 0, realMessagesSent: 0, providerDeliveryVerified: false, results };
  await writeFile(join(output, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, failed: 0, externalRequests: 0, runtimeErrors: 0, output }, null, 2));
} finally {
  await browser.close();
}
