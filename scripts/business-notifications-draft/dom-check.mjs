/** DOM behavior verification; deliberately not a browser/layout or phone test. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.ALPHA_DRAFT_JSDOM_PATH || 'jsdom');
const html = await readFile(new URL('./preview.html', import.meta.url), 'utf8');
const runtimeErrors = [];
let outboundAttempts = 0;
const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', error => runtimeErrors.push(error.message));
const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  url: 'https://alpha-draft.invalid/',
  // No resources loader: no styles, scripts, images or links are fetched.
  virtualConsole,
  beforeParse(window) {
    const forbidden = () => { outboundAttempts += 1; throw new Error('External requests are forbidden in the draft.'); };
    window.fetch = forbidden;
    window.XMLHttpRequest = forbidden;
    window.WebSocket = forbidden;
    window.navigator.sendBeacon = forbidden;
  },
});
const { window } = dom;
const document = window.document;
const byId = id => { const element = document.getElementById(id); assert.ok(element, id); return element; };
const expected = { offer: 'simulated', counter_offer: 'simulated', duplicate: 'simulated', read: 'suppressed', revoked: 'suppressed', stale: 'suppressed', outsider: 'blocked', timeout: 'unknown', retry: 'failed', whatsapp_policy: 'blocked', chat_excluded: 'blocked', sms_blocked: 'blocked' };
const results = [];
try {
  assert.equal(document.documentElement.lang, 'ar');
  assert.equal(document.documentElement.dir, 'rtl');
  assert.equal(byId('error-banner').hidden, true);
  assert.equal(byId('metric-simulated').textContent, '1');
  assert.match(document.querySelector('meta[http-equiv="Content-Security-Policy"]').content, /connect-src 'none'/);
  assert.equal(document.querySelectorAll('script[src],link[href],img[src],iframe').length, 0);

  for (const locale of ['ar', 'en', 'he']) {
    document.querySelector(`[data-locale="${locale}"]`).click();
    assert.equal(document.documentElement.lang, locale);
    assert.equal(document.documentElement.dir, locale === 'en' ? 'ltr' : 'rtl');
    assert.equal(document.querySelectorAll('[data-locale][aria-pressed="true"]').length, 1);
    assert.equal(byId('scenario').options.length, 12);
    for (const [scenario, status] of Object.entries(expected)) {
      byId('scenario').value = scenario;
      byId('scenario').dispatchEvent(new window.Event('change', { bubbles: true }));
      byId('run-demo').click();
      assert.equal(byId('error-banner').hidden, true, `${locale}/${scenario}`);
      assert.equal(document.querySelector('.delivery-entry .status').dataset.status, status);
      assert.equal(byId('metric-real').textContent, '0');
      assert.equal(byId('metric-cost').textContent, '$0.00');
      assert.equal(byId('business-email').textContent, 'alphatraders@alphatraders.co.il');
      assert.equal(document.querySelectorAll('.check-mark.failed').length, 0);
      assert.equal(document.querySelectorAll('#checks-list li').length, 4);
      assert.ok(byId('message-body').textContent.length > 10);
      assert.ok(byId('run-announcement').textContent.length > 0);
      if (scenario === 'duplicate') assert.equal(byId('metric-suppressed').textContent, '4');
      results.push({ locale, scenario, passed: true });
    }
  }
  assert.equal(outboundAttempts, 0);
  assert.deepEqual(runtimeErrors, []);
  const output = resolve('test-results/business-notifications-draft');
  await mkdir(output, { recursive: true });
  const report = { verification: 'jsdom_controls_and_inline_script_only', passed: results.length, failed: 0, realBrowserVerified: false, layoutVerified: false, phoneVerified: false, outboundAttempts, runtimeErrors: runtimeErrors.length, results };
  await writeFile(join(output, 'dom-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, failed: 0, realBrowserVerified: false, layoutVerified: false, outboundAttempts, runtimeErrors: 0, output }, null, 2));
} finally {
  window.close();
}
