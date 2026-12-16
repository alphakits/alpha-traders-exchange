// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { requireAuditDatabaseUrl } from "../../scripts/integration/audit-database-url.mjs";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { createPurchaseRequest, updateTradeTerms, updatePurchaseRequestStatus, invalidateAlphaExchangeStoreCache } from "@/lib/alpha-exchange-store";
import { DEMAND_TEST_WALLET, demandTestListing, demandTestUser } from "@/test-utils/usdt-demand-fixtures";
import { createTestSellerApprovalVerification } from "@/test-utils/seller-verification";

// Run only against an empty, disposable alpha_exchange_ci on loopback.
const url = process.env.ALPHA_TRADE_RACE_TEST_DATABASE_URL;
let pool: Pool;
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => pool }));
vi.mock("@/lib/mobile-push", () => ({ scheduleMobilePushDelivery: vi.fn() }));
vi.mock("@/lib/browser-push", () => ({ scheduleBrowserPushDelivery: vi.fn() }));
vi.mock("@/lib/market-service", () => ({ DEFAULT_USD_ILS_RATE: 3.2, getUsdtIlsReferenceRate: async () => 3.2 }));

const cases = ["tight","exact","propose","accept","buyer","initial","direct-min","direct-max","direct-stock"];
beforeAll(async () => {
  if (!url) return;
  pool = new Pool({ connectionString: requireAuditDatabaseUrl(url).toString(), max: 8 });
  const check = await pool.query("select current_database() as db, to_regnamespace('alpha_exchange') as existing");
  expect(check.rows[0]).toEqual({ db: "alpha_exchange_ci", existing: null });
  vi.stubGlobal("fetch", async () => { throw Error("No external requests in financial fixtures"); });
  vi.stubEnv("ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY", "0");
  const repo = await getAlphaExchangeRepository();
  await repo.ensureReady();
  const db = await repo.loadSnapshot();
  const sellers = cases;
  db.users = [...cases.flatMap(id => [demandTestUser("buyer-" + id),demandTestUser("other-" + id)]), ...sellers.map(id => ({
    ...demandTestUser(id, true), sellerApprovalVerification: createTestSellerApprovalVerification(),
  }))];
  for (const user of db.users) user.notificationPreferences = { inApp: true, email: false, sms: false };
  db.marketplaceListings = cases.map(id => ({ ...demandTestListing(id),
    minimumTrade: "300.000001", maximumTrade: "700.000001", availableAmount: id === "tight" ? "999.999999" : "1000", originalAmount: "1000" }));
  await repo.saveSnapshot(db, { selectedTables: ["users", "listings"] });
  invalidateAlphaExchangeStoreCache();
}, 30_000);
afterAll(async () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); await pool?.end(); });

async function offer(id: string, buyerId = "buyer-" + id) {
  const {request} = await createPurchaseRequest({buyerId, listingId:"listing-" + id, actorUserId:buyerId,
    buyerName:"Synthetic buyer", usdtAmount:"500", paymentMethod:"Bank Transfer", bankName:"Bank Hapoalim",
    buyerReceivingWalletAddress:DEMAND_TEST_WALLET, priceMode:"buyer_offer", offeredPrice:"3.05"});
  return request;
}
function counter(r: Awaited<ReturnType<typeof offer>>) {
  return updateTradeTerms({requestId:r.id, actorUserId:r.sellerId, action:"counter_offer", value:"3.10", expectedUpdatedAt:r.updatedAt});
}
function agree(r: Awaited<ReturnType<typeof counter>>) {
  return updatePurchaseRequestStatus({requestId:r.id, actorUserId:r.buyerId, actorRole:"buyer", nextStatus:"accepted", acceptCounterOfferId:r.termsProposal!.id});
}
async function stored(id: string) {
  return (await pool.query(`select l.payload->>'minimumTrade' as minimum,
    (select count(*)::int from alpha_exchange.notifications n join alpha_exchange.purchase_requests p
      on n.payload->>'relatedRequestId'=p.id where p.listing_id=l.id) as notices,
    (select jsonb_agg(p.payload order by p.id) from alpha_exchange.purchase_requests p where p.listing_id=l.id) as requests
    from alpha_exchange.listings l where l.id=$1`, ["listing-"+id])).rows[0];
}

it.skipIf(!url).each([["tight",1],["exact",2]] as const)("serializes concurrent counter acceptances with %s inventory", async (id,count)=>{
  const a=await counter(await offer(id));
  const b=await counter(await offer(id,"other-"+id));
  const results=await Promise.allSettled([agree(a),agree(b)]);
  expect(results.filter(x=>x.status==="fulfilled")).toHaveLength(count);
  for(const result of results) if(result.status==="rejected") expect(result.reason).toMatchObject({code:"listing-amount-unavailable"});
  const requests: {status:string;usdtAmount:string;pricePerUsdt:string}[]=(await stored(id)).requests;
  expect(requests).toHaveLength(2);
  const accepted=requests.filter(r=>r.status==="accepted");
  expect(accepted).toHaveLength(count);
  for(const r of accepted) expect(r).toMatchObject({usdtAmount:"500",pricePerUsdt:"3.10"});
},15000);

it.skipIf(!url).each(["initial","propose","accept","buyer","direct-min","direct-max","direct-stock"])("rechecks %s against a winning seller change despite writer clock skew",async id=>{
  const direct=id.startsWith("direct-");
  const request=id==="initial"||direct?undefined:await offer(id);
  const proposal=id==="buyer"?await counter(request!):undefined;
  const baseline=await stored(id);
  const writer=await pool.connect();
  let committed=false;
  try {
    await writer.query("begin");
    await writer.query("select pg_advisory_xact_lock(61422917)");
    const action=proposal?agree(proposal):!request?offer(id):id==="propose"?counter(request):
      updatePurchaseRequestStatus({requestId:request.id,actorUserId:id,actorRole:"approved_seller",nextStatus:"accepted"});
    const result=action.then(()=>null,(err:Error)=>err);
    await vi.waitFor(async()=>{
      const locks=await writer.query("select 1 from pg_locks where locktype='advisory' and objid=61422917 and not granted");
      expect(locks.rowCount).toBeGreaterThan(0);
    },{timeout:5000});
    const original=await writer.query("select payload->>'updatedAt' as stamp from alpha_exchange.listings where id=$1",["listing-"+id]);
    const stamp=new Date(Date.parse(original.rows[0].stamp)-5000).toISOString();
    const change=id==="direct-max"?{maximumTrade:"499.999999"}:id==="direct-stock"?{availableAmount:"499.999999"}:{minimumTrade:"500.000001"};
    await writer.query("update alpha_exchange.listings set payload=payload || $1::jsonb, updated_at=$3 where id=$2",
      [{...change,updatedAt:direct?original.rows[0].stamp:stamp},"listing-"+id,direct?original.rows[0].stamp:stamp]);
    if (!direct) await writer.query("update alpha_exchange.runtime_meta set version=version+1 where singleton");
    await writer.query("commit");
    committed=true;
    const error=await result;
    expect(await stored(id)).toEqual({...baseline,minimum:change.minimumTrade??baseline.minimum});
    expect(error).toMatchObject({message:expect.stringMatching(/limits|minimum trade|listing changed|no longer matches/i)});
  } finally {
    if(!committed) await writer.query("rollback");
    writer.release();
    invalidateAlphaExchangeStoreCache();
  }
},15000);
