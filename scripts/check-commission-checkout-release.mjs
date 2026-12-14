import { spawnSync } from 'node:child_process';
const env = Object.fromEntries(['PATH','HOME','TMPDIR','TMP','TEMP','LANG','LC_ALL','CI'].filter(key=>process.env[key]!==undefined).map(key=>[key,process.env[key]]));
Object.assign(env,{NODE_ENV:'test',ALPHA_EXCHANGE_COMMISSION_CHECKOUT_V1:'0',ALPHA_EXCHANGE_COMMISSION_BATCH_V1:'0',ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY:'1'});
// Keep the CPU-heavy embedded PostgreSQL suite from starving DOM assertions
// on small hosting build machines. All cases and their timeouts remain enforced.
for(const args of [
 ['./node_modules/vitest/vitest.mjs','run','--no-file-parallelism','src/lib/commission-checkout-no-expiry.test.ts','src/lib/commission-checkout-simultaneous.test.ts','src/lib/commission-notification-visibility.test.ts'],
 ['./node_modules/vitest/vitest.mjs','run','--no-file-parallelism','src/lib/commission-reference-rail.test.ts','src/lib/commission-receiving-rail-sql.test.ts','src/lib/commission-deposit-history.test.ts','src/app/api/cron/commission-payment-verification/route.test.ts'],
 ['--test','--test-concurrency=1','packages/evm-commission/evm-claims.test.mjs','packages/evm-commission/evm-commission.test.mjs'],
 ['scripts/test-owner-wallet-evm-ledger.mjs'],
 ['scripts/test-owner-wallet-carry-ledger.mjs'],
 ['scripts/test-owner-wallet-carry-upsert.mjs'],
 ['./node_modules/vitest/vitest.mjs','run','--no-file-parallelism','src/lib/commission-evm-policy.test.ts','src/lib/commission-evm-platform.test.ts','src/lib/commission-owner-network-switch.test.ts','src/lib/commission-network-availability.test.ts','src/lib/commission-checkout-destination.test.ts'],
 ['./node_modules/vitest/vitest.mjs','run','--no-file-parallelism','src/lib/offline-trade-recognition.test.ts','src/__tests__/offline-recognition-repository.test.ts','src/__tests__/offline-recognition-demand.test.ts'],
 ['./node_modules/vitest/vitest.mjs','run','--no-file-parallelism','src/__tests__/alpha-exchange-repository.test.ts','-t','preserves the corrected owner exception'],
 ['--experimental-strip-types','--import','./scripts/commission-batch-test-loader.mjs','--test','scripts/check-commission-checkout.mjs','scripts/check-commission-checkout-recovery.mjs','scripts/check-commission-checkout-repeat.mjs'],
 ['./node_modules/vitest/vitest.mjs','run','--no-file-parallelism','src/lib/commission-shortfall-ledger.test.ts','src/lib/commission-payment-confirmation.test.ts','src/lib/commission-checkout-reservations.test.ts','src/lib/commission-checkout-runtime.test.ts','src/app/api/alpha-exchange/commissions/checkout/route.test.ts','src/app/api/cron/commission-checkout/route.test.ts','src/components/sections/usdt-exchange/commission-checkout-panel.test.tsx'],
]) {
 const result=spawnSync(process.execPath,args,{stdio:'inherit',env});
 if(result.error||result.status!==0){console.error('Automatic checkout release gate failed.');process.exit(result.status??1);}
}
