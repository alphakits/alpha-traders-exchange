// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { demandTestDb, demandTestTerms, demandTestUser, DEMAND_TEST_WALLET } from "@/test-utils/usdt-demand-fixtures";
import { publishDemand, offerDemand } from "@/lib/usdt-demand-store";
import { createPurchaseRequest, getAccountProfileData, getMyMarketplaceListings, getPublicUserProfileRouteData, invalidateAlphaExchangeStoreCache, updateMarketplaceListingForSeller, updatePurchaseRequestStatus } from "@/lib/alpha-exchange-store";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { publicAccountUsername } from "@/lib/public-account-username";
import { isRequestableMarketplaceListing } from "@/lib/requestable-listing";

const hooks = vi.hoisted(() => ({ market: undefined as undefined | (() => Promise<void>), reference: undefined as undefined | (() => Promise<void>) }));
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/market-service", async () => {
  const { demandTestMarket } = await import("@/test-utils/usdt-demand-fixtures");
  return { DEFAULT_USD_ILS_RATE: 3.05, getMarketSnapshot: async () => { await hooks.market?.(); return demandTestMarket(); }, getUsdtIlsReferenceRate: async () => { await hooks.reference?.(); return 3.2; } };
});
beforeEach(() => {
  vi.stubEnv("ALPHA_USDT_REQUESTS_ENABLED", "1"); vi.stubEnv("ALPHA_USDT_REQUEST_EMAIL_DELIVERY_ENABLED", "0");
  globalThis.__alphaExchangeMemorySnapshot = structuredClone(demandTestDb());
  globalThis.__alphaExchangeRepositoryPromise = undefined;
  globalThis.__alphaExchangeMemoryEvidenceContent = new Map(); hooks.market = undefined; hooks.reference = undefined;
  invalidateAlphaExchangeStoreCache();
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const stored = async () => (await getAlphaExchangeRepository()).loadSnapshot();
async function prepare(buyerId = "buyer") {
  const d = await publishDemand(buyerId, { terms: demandTestTerms(), operationId: randomUUID() });
  const o = await offerDemand("seller", d.id, { listingId: "listing-seller", revision: 1, price: "3.10", operationId: randomUUID() });
  return { buyerId, actorUserId: buyerId, buyerName: "Private buyer", listingId: "listing-seller", usdtAmount: "1000",
    buyerReceivingWalletAddress: DEMAND_TEST_WALLET, receivingNetwork: "TRC20", paymentMethod: "Bank Transfer",
    feePolicyVersion: "buyer_seller_1pct_v1" as const, usdtDemandId: d.id, usdtDemandOfferId: o.id, usdtDemandRevision: 1 };
}
function shrinkListing() {
  return updateMarketplaceListingForSeller({ listingId: "listing-seller", sellerId: "seller", actorUserId: "seller", availableAmount: "500", maximumTrade: "500", changeReason: "inventory_update" });
}
function gate() { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; }

describe("pending demand inventory reservations", () => {
  it.each([
    { inventory: "10000", expected: 1 },
    { inventory: "1000", expected: 0 },
  ])("keeps public, account and seller overview counts consistent after reserving 1,000 of $inventory", async ({ inventory, expected }) => {
    const listing = globalThis.__alphaExchangeMemorySnapshot!.marketplaceListings.find(row => row.id === "listing-seller")!;
    listing.availableAmount = inventory;
    listing.originalAmount = inventory;
    listing.maximumTrade = inventory;
    await createPurchaseRequest(await prepare());
    const publicProfile = await getPublicUserProfileRouteData({ username: publicAccountUsername("seller"), viewerUserId: "buyer" });
    const account = await getAccountProfileData("seller");
    const ownListings = await getMyMarketplaceListings("seller", "all");
    expect(ownListings.find(row => row.id === listing.id)?.status).toBe("matched");
    expect(publicProfile?.stats?.activeListings).toBe(expected);
    expect(account.stats.kind).toBe("seller");
    if (account.stats.kind !== "seller") throw new Error("Expected seller statistics");
    expect(account.stats.activeListings).toBe(expected);
    expect(ownListings.filter(row => isRequestableMarketplaceListing(row))).toHaveLength(expected);
    expect((await stored()).purchaseRequests).toHaveLength(1);
  });

  it("does not count a closed listing with leftover inventory as publicly requestable", async () => {
    const listing = globalThis.__alphaExchangeMemorySnapshot!.marketplaceListings.find(row => row.id === "listing-seller")!;
    listing.status = "closed";
    const publicProfile = await getPublicUserProfileRouteData({ username: publicAccountUsername("seller"), viewerUserId: "buyer" });
    const account = await getAccountProfileData("seller");
    expect(publicProfile?.stats?.activeListings).toBe(0);
    expect(account.stats).toMatchObject({ kind: "seller", activeListings: 0 });
    const ownListings = await getMyMarketplaceListings("seller", "all");
    expect(ownListings.filter(row => isRequestableMarketplaceListing(row))).toHaveLength(0);
    expect(ownListings[0].availableAmount).toBe("10000");
  });

  it("stops counting available listings when the third pending reservation fills seller capacity", async () => {
    globalThis.__alphaExchangeMemorySnapshot!.users.push(demandTestUser("buyer-three"));
    for (const buyerId of ["buyer", "buyer-two", "buyer-three"]) await createPurchaseRequest(await prepare(buyerId));
    const publicProfile = await getPublicUserProfileRouteData({ username: publicAccountUsername("seller"), viewerUserId: "buyer" });
    const account = await getAccountProfileData("seller");
    const ownListings = await getMyMarketplaceListings("seller", "all");
    expect(publicProfile?.stats?.activeListings).toBe(0);
    expect(account.stats).toMatchObject({ kind: "seller", activeListings: 0 });
    expect(ownListings[0]).toMatchObject({ availableAmount: "10000", sellerActiveTradeCount: 3, newRequestBlockReason: "trade_limit" });
    expect(ownListings.filter(row => isRequestableMarketplaceListing(row))).toHaveLength(0);
    expect((await stored()).purchaseRequests).toHaveLength(3);
  });

  it("commits the listing lock with the match and refuses a seller inventory edit", async () => {
    const input = await prepare(); const created = await createPurchaseRequest(input);
    expect((await stored()).marketplaceListings[0]).toMatchObject({ status: "matched", activeTradeRequestId: created.request.id, availableAmount: "10000" });
    await expect(shrinkListing()).rejects.toThrow(/locked/);
    expect((await stored()).marketplaceListings[0].availableAmount).toBe("10000");
  });
  it.each(["cancelled", "declined"] as const)("releases the pending reservation on %s without deducting inventory", async status => {
    const input = await prepare(); const { request } = await createPurchaseRequest(input);
    const isSeller = status === "declined";
    await updatePurchaseRequestStatus({ requestId: request.id, nextStatus: status,
      actorUserId: isSeller ? "seller" : "buyer", actorRole: isSeller ? "approved_seller" : "buyer" });
    const snapshot = await stored();
    expect(snapshot.marketplaceListings[0]).toMatchObject({ status: "active", availableAmount: "10000" });
    expect(snapshot.marketplaceListings[0].activeTradeRequestId).toBeUndefined();
    await expect(shrinkListing()).resolves.toMatchObject({ availableAmount: "500" });
  });
  it("seller acceptance retains one reservation and cancellation releases it", async () => {
    const { request } = await createPurchaseRequest(await prepare());
    const command = { requestId: request.id, nextStatus: "accepted" as const, actorUserId: "seller", actorRole: "approved_seller" as const };
    await updatePurchaseRequestStatus(command); await updatePurchaseRequestStatus(command);
    expect((await stored()).marketplaceListings[0]).toMatchObject({ status: "matched", activeTradeRequestId: request.id, availableAmount: "10000" });
    await expect(shrinkListing()).rejects.toThrow(/locked/);
    await updatePurchaseRequestStatus({ requestId: request.id, nextStatus: "cancelled", actorUserId: "buyer", actorRole: "buyer" });
    expect((await stored()).marketplaceListings[0]).toMatchObject({ status: "active", availableAmount: "10000" });
  });
  it("duplicate concurrent match taps persist one trade and its listing lock", async () => {
    const input = await prepare();
    const results = await Promise.allSettled([createPurchaseRequest(input), createPurchaseRequest(input)]);
    expect(results.some(result => result.status === "fulfilled")).toBe(true);
    const snapshot = await stored(); expect(snapshot.purchaseRequests).toHaveLength(1);
    expect(snapshot.usdtDemands![0].purchaseRequestId).toBe(snapshot.purchaseRequests[0].id);
    expect(snapshot.marketplaceListings[0]).toMatchObject({ status: "matched", activeTradeRequestId: snapshot.purchaseRequests[0].id });
  });
  it("keeps the other pending demand reserved when one seller response is declined", async () => {
    await createPurchaseRequest(await prepare()); await createPurchaseRequest(await prepare("buyer-two"));
    const before = await stored(); const representative = before.marketplaceListings[0].activeTradeRequestId!;
    const remaining = before.purchaseRequests.find(request => request.id !== representative)!;
    await updatePurchaseRequestStatus({ requestId: representative, nextStatus: "declined", actorUserId: "seller", actorRole: "approved_seller" });
    expect((await stored()).marketplaceListings[0]).toMatchObject({ status: "matched", activeTradeRequestId: remaining.id, availableAmount: "10000" });
    await expect(shrinkListing()).rejects.toThrow(/locked/);
    await updatePurchaseRequestStatus({ requestId: remaining.id, nextStatus: "cancelled", actorUserId: remaining.buyerId, actorRole: "buyer" });
    expect((await stored()).marketplaceListings[0]).toMatchObject({ status: "active", availableAmount: "10000" });
  });
  it("rechecks the buyer at commit when an offer on another listing from this seller wins the race", async () => {
    const snapshot = globalThis.__alphaExchangeMemorySnapshot!;
    snapshot.marketplaceListings.push({ ...snapshot.marketplaceListings[0], id: "another-listing" });
    const input = await prepare(); const paused = gate(); const entered = gate();
    hooks.market = async () => { hooks.market = undefined; entered.resolve(); await paused.promise; };
    const matching = createPurchaseRequest(input);
    await entered.promise;
    try {
      await createPurchaseRequest({ ...input, listingId: "another-listing", usdtDemandId: undefined, usdtDemandOfferId: undefined,
        usdtDemandRevision: undefined, priceMode: "buyer_offer", offeredPrice: "3.10" });
    } finally { paused.resolve(); }
    await expect(matching).rejects.toMatchObject({ code: "PURCHASE_REQUEST_ALREADY_SUBMITTED" });
    const final = await stored();
    expect(final.purchaseRequests).toMatchObject([{ listingId: "another-listing", priceMode: "buyer_offer" }]);
    expect(final.usdtDemands).toMatchObject([{ state: "open", offers: [{ state: "open" }] }]);
    expect(final.marketplaceListings.find(l => l.id === input.listingId)?.activeTradeRequestId).toBeUndefined();
  });
  it("rejects a match if a seller inventory edit wins the race", async () => {
    const input = await prepare(); const paused = gate(); const entered = gate();
    hooks.market = async () => { entered.resolve(); await paused.promise; };
    const matching = createPurchaseRequest(input); const outcome = matching.then(() => "matched", () => "rejected");
    await entered.promise; await shrinkListing(); paused.resolve();
    expect(await outcome).toBe("rejected");
    expect((await stored()).purchaseRequests).toHaveLength(0);
    expect((await stored()).marketplaceListings[0]).toMatchObject({ status: "active", availableAmount: "500" });
  });
  it("rejects a stale inventory edit if the demand match wins the commit race", async () => {
    const input = await prepare(); const paused = gate(); const entered = gate();
    // Pause the seller's quote validation after reading its old listing, before
    // writeDb's local commit queue. The match can then acquire the commit first.
    hooks.reference = async () => { hooks.reference = undefined; entered.resolve(); await paused.promise; };
    const editing = updateMarketplaceListingForSeller({ listingId: "listing-seller", sellerId: "seller", actorUserId: "seller", availableAmount: "500", maximumTrade: "500", price: "3.21" });
    const outcome = editing.then(() => "edited", () => "rejected");
    await entered.promise; const match = await createPurchaseRequest(input); paused.resolve();
    expect(await outcome).toBe("rejected");
    expect((await stored()).marketplaceListings[0]).toMatchObject({ status: "matched", availableAmount: "10000", activeTradeRequestId: match.request.id });
    expect((await stored()).purchaseRequests).toHaveLength(1);
  });
});
