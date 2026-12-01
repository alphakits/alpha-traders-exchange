import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Review-only regression suite. It neither builds/deploys the site nor runs the
// production pre-deploy operator. Provider transports are mocked by the tests.
if (process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_ENVIRONMENT_ID
  || process.env.VERCEL || process.env.VERCEL_ENV) {
  throw new Error('Run the notification audit in an isolated checkout, never in a hosted deployment.');
}
if (['SUPABASE_DB_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DATABASE_URL', 'TWILIO_AUTH_TOKEN',
  'META_WHATSAPP_ACCESS_TOKEN', 'VONAGE_API_SECRET', 'RESEND_API_KEY'].some(key => process.env[key])) {
  throw new Error('Run the notification audit without database or provider credentials.');
}
if (process.argv.length !== 2) throw new Error('This fixed audit does not accept additional arguments.');
const root = fileURLToPath(new URL('../../', import.meta.url));
const output = 'test-results/business-notifications-draft/application-tests.json';
mkdirSync(new URL('../../test-results/business-notifications-draft/', import.meta.url), { recursive: true });
const files = [
  'src/lib/notification-action-required.test.ts',
  'src/lib/mobile-notifications.test.ts',
  'src/__tests__/price-offer-lifecycle.test.ts',
  'src/lib/browser-push.test.ts',
  'src/lib/browser-push-state.test.ts',
  'src/lib/browser-push-service-worker.test.ts',
  'src/components/profile/account-notification-preferences.test.tsx',
  'src/components/profile/account-notification-preferences-recovery.test.tsx',
  'src/components/profile/account-notification-preferences-trade-focus.test.tsx',
  'src/components/settings/account-settings-panel.test.tsx',
  'src/components/auth/account-verification-recovery.test.tsx',
  'src/components/auth/account-verification-resume.test.tsx',
  'src/__tests__/whatsapp-platform.test.ts',
  'src/lib/twilio-whatsapp.test.ts',
  'src/lib/env-validation.messaging.test.ts',
  'src/__tests__/whatsapp-readiness-route.test.ts',
  'src/app/api/alpha-exchange/admin/whatsapp/readiness/route.test.ts',
  'src/__tests__/whatsapp-notification-preferences-route.test.ts',
  'src/__tests__/whatsapp-policy-availability.test.ts',
  'src/__tests__/whatsapp-notifications.test.ts',
  'src/lib/vonage-sms.test.ts',
  'src/lib/phone-verification-delivery.test.ts',
  'src/lib/phone-verification-channels.test.ts',
  'src/lib/phone-verification-store.test.ts',
  'src/app/api/alpha-exchange/phone/send-code/route.test.ts',
  'src/app/api/alpha-exchange/phone/verify-code/route.test.ts',
  'src/__tests__/mobile-phone-verification-route.test.ts',
];
const result = spawnSync(process.execPath, [
  'node_modules/vitest/vitest.mjs', 'run', ...files, '--maxWorkers=2',
  '--reporter=default', '--reporter=json', `--outputFile.json=${output}`,
], { cwd: root, env: process.env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
