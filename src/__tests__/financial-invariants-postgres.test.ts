// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { readFile, readdir } from "node:fs/promises";
import { Pool } from "pg";
import { requireAuditDatabaseUrl } from "../../scripts/integration/audit-database-url.mjs";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { createPurchaseRequest, getSellerCommissionStatus, invalidateAlphaExchangeStoreCache } from "@/lib/alpha-exchange-store";
import { getCommissionCheckoutRuntime } from "@/lib/commission-checkout-runtime";
import { PLATFORM_RECEIVING_ADDRESSES } from "@/lib/platform-receiving-addresses";
import { DEMAND_TEST_WALLET, demandTestListing, demandTestUser } from "@/test-utils/usdt-demand-fixtures";
import { createTestSellerApprovalVerification } from "@/test-utils/seller-verification";

// Run only against an empty, disposable alpha_exchange_ci on loopback.
const url = process.env.ALPHA_FINANCIAL_TEST_DATABASE_URL;
let pool: Pool;
const proof = vi.hoisted(() => vi.fn());
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => pool }));
vi.mock("@/lib/commission-batch-tron-verifier", () => ({ verifyCommissionBatchTronReceipt: proof }));
vi.mock("@/lib/commission-evm-observer", () => ({ evmObserver: () => { throw Error("No remote EVM in fixture"); } }));
vi.mock("@/lib/mobile-push", () => ({ scheduleMobilePushDelivery: vi.fn() }));
vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));
vi.mock("@/lib/market-service", () => ({ DEFAULT_USD_ILS_RATE: 3.2, getUsdtIlsReferenceRate: async () => 3.2 }));

const cases = ["raise", "lower", "inventory", "below", "above", "minimum", "maximum", "retry"];
const ages = [1, 7, 30, 180];
const day = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const cutover = "2026-01-01T00:00:00.000Z";
const recipient = PLATFORM_RECEIVING_ADDRESSES.TRC20;

beforeAll(async () => {
  if (!url) return;
  pool = new Pool({ connectionString: requireAuditDatabaseUrl(url).toString(), max: 8 });
  const check = await pool.query("select current_database() as db, to_regnamespace('alpha_exchange') as existing");
  expect(check.rows[0]).toEqual({ db: "alpha_exchange_ci", existing: null });
  vi.stubGlobal("fetch", async () => { throw Error("No external requests in financial fixtures"); });
  vi.stubEnv("ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY", "0");
  vi.stubEnv("ALPHA_EXCHANGE_COMMISSION_CHECKOUT_V1", "1");
  vi.stubEnv("ALPHA_EXCHANGE_TRUST_WALLET_TRC20_RECEIVE_ADDRESS", recipient);
  vi.stubEnv("ALPHA_EXCHANGE_TRUST_WALLET_TRC20_ACTIVATED_AT", cutover);
  const repo = await getAlphaExchangeRepository();
  await repo.ensureReady();
  const db = await repo.loadSnapshot();
  const sellers = cases.concat(ages.map(age => "aged-" + age));
  db.users = [...cases.map(id => demandTestUser("buyer-" + id)), ...sellers.map(id => ({
    ...demandTestUser(id, true), sellerApprovalVerification: createTestSellerApprovalVerification(),
  }))];
  for (const user of db.users) user.notificationPreferences = { inApp: true, email: false, sms: false };
  db.marketplaceListings = cases.map(id => ({ ...demandTestListing(id),
    minimumTrade: "300.000001", maximumTrade: "700.000001", availableAmount: "800", originalAmount: "800" }));
  await repo.saveSnapshot(db, { selectedTables: ["users", "listings"] });
  invalidateAlphaExchangeStoreCache();
}, 30_000);
afterAll(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await pool?.end(); });

function buy(id: string, usdtAmount: string) {
  const buyerId = "buyer-" + id;
  return createPurchaseRequest({ buyerId, listingId: "listing-" + id, actorUserId: buyerId, buyerName: "Synthetic buyer",
    usdtAmount, paymentMethod: "Bank Transfer", bankName: "Bank Hapoalim", buyerReceivingWalletAddress: DEMAND_TEST_WALLET });
}
async function persisted(id: string) {
  return (await pool.query(`select
    (select count(*)::int from alpha_exchange.purchase_requests where listing_id=$1) as requests,
    (select count(distinct trade_id)::int from alpha_exchange.purchase_requests where listing_id=$1) as trades,
    (select count(*)::int from alpha_exchange.notifications where payload->>'relatedListingId'=$1) as notices`,
  ["listing-" + id])).rows[0];
}

it.skipIf(!url).each([
  ["below", "300", /minimum trade/i],
  ["above", "700.000002", /maximum trade/i],
] as const)("rejects an amount one micro-unit %s the seller limit", async (id, amount, error) => {
  await expect(buy(id, amount)).rejects.toThrow(error);
  expect(await persisted(id)).toEqual({ requests: 0, trades: 0, notices: 0 });
});

it.skipIf(!url).each([["minimum", "300.000001"], ["maximum", "700.000001"]])(
  "commits exactly the configured %s", async (id, amount) => {
    const { request } = await buy(id, amount);
    expect(request.usdtAmount).toBe(amount);
    expect(await persisted(id)).toMatchObject({ requests: 1, trades: 1 });
  });

it.skipIf(!url).each([
  ["raise", { minimumTrade: "500.000001" }],
  ["lower", { maximumTrade: "499.999999" }],
  ["inventory", { availableAmount: "499.999999" }],
] as const)("rechecks a waiting purchase after a concurrent listing change (%s)", async (id, change) => {
  const writer = await pool.connect();
  let committed = false;
  try {
    await writer.query("begin");
    await writer.query("select pg_advisory_xact_lock(61422917)");
    const result = buy(id, "500").then(() => null, (err: Error) => err);
    await vi.waitFor(async () => {
      const locks = await writer.query("select 1 from pg_locks where locktype='advisory' and objid=61422917 and not granted");
      expect(locks.rowCount).toBeGreaterThan(0);
    }, { timeout: 5000 });
    const stamp = new Date().toISOString();
    const updated = await writer.query("update alpha_exchange.listings set payload=payload || $1::jsonb, updated_at=$3 where id=$2",
      [{...change, updatedAt:stamp}, "listing-" + id, stamp]);
    expect(updated.rowCount).toBe(1);
    await writer.query("update alpha_exchange.runtime_meta set version=version+1 where singleton");
    await writer.query("commit");
    committed = true;
    expect(await result).toMatchObject({ message: expect.stringMatching(/listing changed|trade limits changed/i) });
    expect(await persisted(id)).toEqual({ requests: 0, trades: 0, notices: 0 });
  } finally { if (!committed) await writer.query("rollback"); writer.release(); invalidateAlphaExchangeStoreCache(); }
}, 15_000);

it.skipIf(!url)("persists one trade across duplicate concurrent purchases", async () => {
  const results = await Promise.allSettled([buy("retry", "500"), buy("retry", "500")]);
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find(r => r.status === "rejected")?.reason).toMatchObject({message: expect.stringMatching(/open request with this seller/i)});
  expect(await persisted("retry")).toMatchObject({ requests: 1, trades: 1 });
});

// Exercise the real checkout runtime and SQL guards. The final chain proof is synthetic.
async function installFeeFixture() {
  const dir = "supabase/migrations/";
  const files = await readdir(dir);
  const versions = ["20260925154330", "20260925163055", "20261003200429", "20261004220600", "20261006212854",
    "20261011145639", "20261011205852", "20261016130658", "20261017211725", "20261017212857",
    "20261127000100", "20261127020000", "20261127020100", "20261127025900", "20261127030000",
    "20261127162507", "20261127164930", "20261127175130", "20261127232844", "20261128005743",
    "20261129213236", "20261128072638", "20261214171557"];
  for (const version of versions) {
    const file = files.find(name => name.startsWith(version + "_"));
    if (!file) throw Error("Missing fixture migration " + version);
    await pool.query((await readFile(dir + file, "utf8")).replaceAll("\r\n", "\n"));
  }
  await pool.query("update alpha_exchange.commission_recipient_policy set retired_at=$1", [cutover]);
  await pool.query("update alpha_exchange.commission_evm_rail_policy set enabled_at=$1", [cutover]);
}
let fixture: Promise<void> | undefined;
it.skipIf(!url).each(ages)("reopens a %i-day overdue fee and settles repeated delivery exactly once", async age => {
  await (fixture ??= installFeeFixture());
  const sellerId = "aged-" + age;
  const now = Date.now();
  const issued = now - age * day;
  const dueAt = iso(issued - 3_600_000);
  const createdAt = iso(issued - 3 * day);
  const fee = { id: "fee-" + age, sellerId, source: "trade", rate: 0.01, grossAmount: (age + 10) * 100,
    commissionAmount: age + 10, paymentStatus: "overdue", createdAt, updatedAt: dueAt, dueAt,
    checkoutPolicy: { version: 3, id: "owner_wallet_usdt_v3" } };
  await pool.query(`insert into alpha_exchange.commissions
    (id,seller_id,payment_status,created_at,updated_at,due_at,sort_index,payload)
    values ($1,$2,'overdue',$3,$4,$4,0,$5)`, [fee.id, sellerId, createdAt, dueAt, fee]);
  invalidateAlphaExchangeStoreCache();
  const status = async () => getSellerCommissionStatus(sellerId, await (await getAlphaExchangeRepository()).loadSnapshot());
  expect((await status()).status).toBe("overdue");
  const input = { sellerId, network: "TRC20" as const };
  const time = vi.spyOn(Date, "now").mockReturnValue(issued);
  const issue = async () => (await getCommissionCheckoutRuntime()).issue(input);
  const checkout = await issue().finally(() => time.mockRestore());
  expect(Date.parse(checkout.createdAt)).toBe(issued);
  const service = await getCommissionCheckoutRuntime();
  expect((await service.state(sellerId)).checkout).toEqual(checkout);
  expect(await service.issue(input)).toEqual(checkout);
  const receipt = { network: input.network, recipient, signature: age.toString(16).padStart(64, "a"),
    amountMicros: checkout.expectedMicros, timestamp: now };
  const scan = (timestamp = now) => service.reconcile({ deposits: [{ ...receipt, timestamp }], deadline: now + 60_000 });
  proof.mockReset().mockResolvedValueOnce({ verified: false, pending: true }).mockResolvedValue({ verified: true });
  expect((await scan(issued - 1)).checked).toBe(0);
  expect(proof).not.toHaveBeenCalled();
  expect(await scan()).toMatchObject({ pending: 1, verified: 0, errors: 0 });
  expect((await status()).status).toBe("overdue");
  const results = await Promise.all([scan(), scan()]);
  expect(results.map(row => row.errors)).toEqual([0, 0]);
  expect(results.reduce((sum, row) => sum + row.verified, 0)).toBe(1);
  expect((await scan()).verified).toBe(0);
  expect((await status()).status).toBe("clear");
  expect((await pool.query(`select payment_status, payload->>'createdAt' as born, payload->>'dueAt' as due,
    (select count(*)::int from alpha_exchange.commission_batch_receipt_reservations where batch_id=$2) as receipts,
    (select count(*)::int from alpha_exchange.audit_logs where id=$2||':settled') as settlements,
    (select count(*)::int from alpha_exchange.notifications where id=$2||':notification') as notices
    from alpha_exchange.commissions where id=$1`, [fee.id, checkout.id])).rows).toEqual([
    { payment_status: "paid", born: createdAt, due: dueAt, receipts: 1, settlements: 1, notices: 1 },
  ]);
}, 30_000);
