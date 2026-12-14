// @vitest-environment node
import { randomUUID } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { calculateCardlessUsdtAmount } from "@alpha-traders/contracts";
import { demandTestDb, demandTestListing, demandTestMarket, demandTestTerms, demandTestUser, DEMAND_TEST_WALLET } from "@/test-utils/usdt-demand-fixtures";
import { assertDemandActor, assertDemandListing, assertDemandPrice, assertDemandTerms, canRespond, commitDemandMatch, DEMAND_TTL_MS, DEMAND_PUBLICATION_WINDOW_MS, demandState, validateDemandMatch } from "@/lib/usdt-demand-policy";
import { createDemand, changeDemand, respondToDemand, readDemandWorkspace, withdrawDemandOffer } from "@/lib/usdt-demand-engine";
import { publishDemand, offerDemand, editDemand } from "@/lib/usdt-demand-store";
import { createPurchaseRequest, invalidateAlphaExchangeStoreCache, updatePurchaseRequestStatus } from "@/lib/alpha-exchange-store";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import type { PurchaseRequest } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));
vi.mock("@/lib/market-service", async () => {
  const { demandTestMarket } = await import("@/test-utils/usdt-demand-fixtures");
  return { DEFAULT_USD_ILS_RATE: 3.05, getMarketSnapshot: async () => demandTestMarket(), getUsdtIlsReferenceRate: async () => 3.2 };
});
let db = demandTestDb();
const publish = () => createDemand(db, "buyer", { terms: demandTestTerms(), operationId: randomUUID() }, demandTestMarket());
const offer = (id: string, seller = "seller", price = "3.20") => respondToDemand(db, seller, id, { listingId: `listing-${seller}`, revision: 1, price, operationId: randomUUID() }, demandTestMarket());
beforeEach(() => {
  vi.stubEnv("ALPHA_USDT_REQUESTS_ENABLED", "1");
  vi.stubEnv("ALPHA_USDT_REQUEST_EMAIL_DELIVERY_ENABLED", "0");
  db = demandTestDb(); globalThis.__alphaExchangeMemorySnapshot = structuredClone(db);
  globalThis.__alphaExchangeRepositoryPromise = undefined;
  globalThis.__alphaExchangeMemoryEvidenceContent = new Map();
  invalidateAlphaExchangeStoreCache();
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("minimum Buy Request amount", () => {
  it.each(["Bank Transfer", "Face-to-Face (Meet in Person)"] as const)("checks six decimals on create, edit and renewal for %s", paymentMethod => {
    const terms = { ...demandTestTerms(), paymentMethod, city: paymentMethod === "Bank Transfer" ? "" : "Haifa", amount: "199.999999" };
    const market = demandTestMarket();
    expect(() => createDemand(db, "buyer", { terms, operationId: randomUUID() }, market)).toThrow(/200 USDT/);
    expect(db.usdtDemands).toHaveLength(0);
    expect(db.notifications).toHaveLength(0);
    const d = createDemand(db, "buyer", { terms: { ...terms, amount: "200.000000" }, operationId: randomUUID() }, market);
    expect(d.amount).toBe("200");
    expect(() => changeDemand(db, "buyer", d.id, { action: "edit", revision: 1, terms }, market)).toThrow(/200 USDT/);
    expect(d.revision).toBe(1);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + DEMAND_TTL_MS);
    expect(() => changeDemand(db, "buyer", d.id, { action: "renew", revision: 1, terms }, demandTestMarket())).toThrow(/200 USDT/);
    expect(d.amount).toBe("200");
  });

  it("applies the minimum to the ATM quantity after the fee", () => {
    const terms = { ...demandTestTerms(), price: "3.00", paymentMethod: "Cardless ATM Withdrawal" as const };
    const fromCash = (cash: string) => assertDemandTerms({ ...terms, amount: calculateCardlessUsdtAmount(cash, terms.price, true)! }, demandTestMarket());
    expect(() => fromCash("600")).toThrow(/200 USDT/);
    expect(() => fromCash("700")).not.toThrow();
  });

  it("keeps undersized legacy requests editable but off the available feed and blocks stale offers", () => {
    const d = publish();
    const o = offer(d.id);
    d.amount = "199.999999";
    db.marketplaceListings[0].minimumTrade = "0";
    const market = demandTestMarket();
    expect(readDemandWorkspace(db, "seller", market, { scope: "available" }).requests).toEqual([]);
    expect(readDemandWorkspace(db, "seller", market, { id: d.id }).listings).toEqual([]);
    expect(readDemandWorkspace(db, "buyer", market, { id: d.id }).requests[0]).toMatchObject({ state: "paused", offers: [{ available: false }] });
    expect(() => offer(d.id, "seller-two")).toThrow(/no longer open/);
    expect(() => validateDemandMatch(db, { buyerId: "buyer", demandId: d.id, offerId: o.id, revision: 1, listingId: o.listingId,
      amount: d.amount, paymentMethod: d.paymentMethod, network: d.network }, market)).toThrow(/200 USDT/);
    changeDemand(db, "buyer", d.id, { action: "edit", revision: 1, terms: { ...demandTestTerms(), amount: "200" } }, market);
    expect(demandState(db, d, market)).toBe("open");
    expect(d.offers[0].state).toBe("superseded");
    expect(readDemandWorkspace(db, "seller", market, { id: d.id }).listings).toHaveLength(1);
    db.marketplaceListings[0].minimumTrade = "200.000001";
    expect(readDemandWorkspace(db, "seller", market, { id: d.id }).listings).toEqual([]);
  });

  it("rejects a changed quantity on commit and preserves previously matched trades below the new floor", () => {
    const d = publish();
    const o = offer(d.id);
    const trade = { id: "legacy", status: "accepted", usdtAmount: "199", pricePerUsdt: o.price, feePolicyVersion: "buyer_seller_1pct_v1", currency: "ILS" } as PurchaseRequest;
    expect(() => commitDemandMatch(db, { buyerId: "buyer", demandId: d.id, offerId: o.id, revision: 1,
      listingId: o.listingId, amount: d.amount, paymentMethod: d.paymentMethod, network: d.network }, demandTestMarket(), trade)).toThrow(/amount/);
    expect(d.state).toBe("open");
    Object.assign(d, { state: "matched", purchaseRequestId: trade.id, amount: trade.usdtAmount, acceptedOfferId: o.id });
    db.purchaseRequests.push(trade);
    expect(demandState(db, d, demandTestMarket())).toBe("matched");
    expect(readDemandWorkspace(db, "buyer", demandTestMarket(), { id: d.id }).requests[0]).toMatchObject({ purchaseRequestId: trade.id, amount: "199" });
  });
});

describe("request rules", () => {
  it.each(["2.85", "3.55"])("accepts the inclusive ±0.35 boundary %s", p => expect(assertDemandPrice(p, demandTestMarket())).toBe(p));
  it.each(["2.84", "3.56", "3.201", "0", "NaN"])("rejects invalid/out-of-band price %s", p => expect(() => assertDemandPrice(p, demandTestMarket())).toThrow());
  it("does not round a fractional live ceiling upward", () => { expect(() => assertDemandPrice("3.56", demandTestMarket(3.205))).toThrow(); expect(assertDemandPrice("3.55", demandTestMarket(3.205))).toBe("3.55"); });
  it("rejects stale and unavailable quotes", () => { expect(() => assertDemandPrice("3.20", demandTestMarket(3.2, 120001))).toThrow(); const market = demandTestMarket(); market.unavailablePairs.push("usdtIls"); expect(() => assertDemandPrice("3.20", market)).toThrow(); });
  it.each(["disabled", "email", "age", "role"])("denies an ineligible %s account", field => {
    const user = db.users[0];
    if (field === "disabled") user.disabled = true;
    if (field === "email") user.emailVerified = false;
    if (field === "age") delete user.ageEligibility;
    if (field === "role") Object.assign(user, { role: "guest", roles: [], sellerStatus: "rejected" });
    expect(() => assertDemandActor(user)).toThrow();
  });
  it("requires WhatsApp proof for new buy requests and seller responses while allowing an existing request to be cancelled", async () => {
    const d = publish();
    vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "true");
    const buyer = db.users.find(user => user.id === "buyer")!;
    const seller = db.users.find(user => user.id === "seller")!;
    expect(() => assertDemandActor(buyer)).not.toThrow();
    await expect(publishDemand("buyer", { terms: demandTestTerms(), operationId: randomUUID() })).rejects.toMatchObject({ code: "WHATSAPP_VERIFICATION_REQUIRED" });
    expect(() => offer(d.id)).toThrow(/WhatsApp/);
    const verifiedAt = new Date().toISOString();
    Object.assign(seller, { verifiedPhone: "+972500000001", phoneVerifiedAt: verifiedAt, whatsappPhoneVerification: { phone: "+972500000001", verifiedAt } });
    expect(canRespond(db, seller, buyer.id)).toBe(false);
    Object.assign(buyer, { verifiedPhone: "+972500000002", phoneVerifiedAt: verifiedAt, whatsappPhoneVerification: { phone: "+972500000002", verifiedAt } });
    expect(canRespond(db, seller, buyer.id)).toBe(true);
    expect(() => offer(d.id)).not.toThrow();
    delete buyer.whatsappPhoneVerification;
    expect(changeDemand(db, buyer.id, d.id, { action: "cancel", revision: d.revision }).state).toBe("cancelled");
  });
  it("obeys the production phone-verification switch for demand actors", () => {
    const user = db.users[0];
    delete user.phoneVerifiedAt;
    delete user.verifiedPhone;
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_ENABLED", "true");
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_REQUIRED", "true");
    expect(() => assertDemandActor(user)).toThrow();
    vi.stubEnv("ALPHA_EXCHANGE_PHONE_VERIFICATION_REQUIRED", "false");
    expect(() => assertDemandActor(user)).not.toThrow();
  });
  it("supports eligible sellers requesting as buyers", () => expect(createDemand(db, "seller", { terms: demandTestTerms(), operationId: randomUUID() }, demandTestMarket()).requesterId).toBe("seller"));
  it.each(["..", "--"])("rejects a punctuation-only meeting city %s", city => {
    expect(() => createDemand(db, "buyer", { terms: { ...demandTestTerms(), paymentMethod: "Face-to-Face (Meet in Person)", city }, operationId: randomUUID() }, demandTestMarket())).toThrow(/meeting city/);
    expect(db.usdtDemands).toHaveLength(0);
  });
  it("creates only one request and one notice per eligible seller on retry", () => {
    const body = { terms: demandTestTerms(), operationId: randomUUID() };
    const d = createDemand(db, "buyer", body, demandTestMarket());
    expect(createDemand(db, "buyer", body, demandTestMarket()).id).toBe(d.id);
    expect(db.usdtDemands).toHaveLength(1); expect(db.notifications).toHaveLength(2);
    expect(db.notifications.every(n => n.relatedHref?.endsWith(d.id))).toBe(true);
    expect(() => createDemand(db, "buyer", { ...body, terms: { ...body.terms, amount: "2000" } }, demandTestMarket())).toThrow(/key/);
    expect(() => publish()).toThrow(/already/);
  });
  it("honors blocks, suspension and availability for seller discovery", () => {
    const seller = db.users[2]; seller.blockedUserIds = ["buyer"]; expect(canRespond(db, seller, "buyer")).toBe(false);
    seller.blockedUserIds = []; seller.sellerStatus = "suspended"; expect(canRespond(db, seller, "buyer")).toBe(false);
    seller.sellerStatus = "approved_seller"; seller.availabilityStatus = "vacation"; publish(); expect(db.notifications).toHaveLength(1);
  });
  it("pauses changing prices without rewriting terms", () => { const d = publish(); expect(demandState(db, d, demandTestMarket(4))).toBe("paused"); expect(d.price).toBe(demandTestTerms().price); });
  it("expires after 12h and requires manual renewal", () => {
    const d = publish(); vi.useFakeTimers(); vi.setSystemTime(Date.now() + DEMAND_TTL_MS);
    expect(demandState(db, d, demandTestMarket())).toBe("expired");
    changeDemand(db, "buyer", d.id, { action: "renew", revision: 1, terms: demandTestTerms() }, demandTestMarket());
    expect(d.revision).toBe(2); expect(demandState(db, d, demandTestMarket())).toBe("open");
  });
  it("rejects stale revisions and unauthorized updates", () => {
    const d = publish(); expect(() => changeDemand(db, "buyer-two", d.id, { action: "cancel", revision: 1 }, demandTestMarket())).toThrow(/not found/);
    changeDemand(db, "buyer", d.id, { action: "cancel", revision: 1 }, demandTestMarket());
    expect(() => changeDemand(db, "buyer", d.id, { action: "renew", revision: 1, terms: demandTestTerms() }, demandTestMarket())).toThrow(/changed/);
  });
  it("limits re-publication and never reopens an active trade", () => {
    const d = publish(); changeDemand(db, "buyer", d.id, { action: "cancel", revision: 1 }, demandTestMarket());
    expect(() => changeDemand(db, "buyer", d.id, { action: "renew", revision: 2, terms: demandTestTerms() }, demandTestMarket())).toThrow(/five minutes/);
    d.state = "matched"; expect(() => changeDemand(db, "buyer", d.id, { action: "cancel", revision: 2 }, demandTestMarket())).toThrow(/Trade Room/);
  });
  it("requires an exact ATM cash total including the buyer fee", () => {
    const terms = { ...demandTestTerms(), paymentMethod: "Cardless ATM Withdrawal" as const };
    expect(() => assertDemandTerms(terms, demandTestMarket())).toThrow(/ATM/);
    terms.amount = calculateCardlessUsdtAmount("1000", terms.price, true)!;
    expect(() => assertDemandTerms(terms, demandTestMarket())).not.toThrow();
  });
  it("replays the original publication after renewal without reapplying its original terms", () => {
    const body = { terms: { ...demandTestTerms(), city: "ignored for bank transfer" }, operationId: randomUUID() };
    const d = createDemand(db, "buyer", body, demandTestMarket());
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 300_001);
    changeDemand(db, "buyer", d.id, { action: "renew", revision: 1, terms: { ...demandTestTerms(), amount: "2000" } }, demandTestMarket());
    const checkEligibility = vi.fn(() => { throw new Error("Must not check new-publication eligibility on retry"); });
    expect(createDemand(db, "buyer", body, demandTestMarket(3.2, 120_001), checkEligibility)).toMatchObject({ id: d.id, amount: "2000", city: "", revision: 2 });
    expect(checkEligibility).not.toHaveBeenCalled();
    expect(() => createDemand(db, "buyer", { ...body, terms: { ...body.terms, amount: "2000" } }, demandTestMarket())).toThrow(/key/);
  });
  it("permanently locks accepted terms and preserves history after its trade is cancelled", () => {
    const d = publish(); const o = offer(d.id);
    const trade = { id: "cancelled-match", buyerId: "buyer", sellerId: "seller", listingId: o.listingId, status: "cancelled", usdtAmount: d.amount, pricePerUsdt: o.price, feePolicyVersion: "buyer_seller_1pct_v1", currency: "ILS" } as PurchaseRequest;
    const input = { buyerId: "buyer", demandId: d.id, offerId: o.id, revision: d.revision, listingId: o.listingId, amount: d.amount, paymentMethod: d.paymentMethod, network: d.network };
    commitDemandMatch(db, input, demandTestMarket(), trade); db.purchaseRequests.push(trade);
    vi.useFakeTimers(); vi.setSystemTime(Date.now() + 300_001);
    for (const action of ["edit", "renew", "cancel"]) {
      const terms = action === "cancel" ? {} : { terms: demandTestTerms() };
      expect(() => changeDemand(db, "buyer", d.id, { action, revision: 1, ...terms }, demandTestMarket())).toThrow(/locked/);
    }
    expect(d).toMatchObject({ state: "matched", revision: 1, purchaseRequestId: trade.id, acceptedOfferId: o.id });
    expect(o.state).toBe("accepted");
    expect(d.history).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "matched", revision: 1, purchaseRequestId: trade.id, offerId: o.id }),
    ]));
    expect(readDemandWorkspace(db, "buyer", demandTestMarket(), { id: d.id }).requests[0].offers[0].available).toBe(false);
  });
  it("enforces two publications per rolling 24h across manual renewals without cancellation refunds", () => {
    const d = publish(); vi.useFakeTimers();
    changeDemand(db, "buyer", d.id, { action: "cancel", revision: d.revision }, demandTestMarket());
    vi.setSystemTime(Date.now() + 300_001);
    changeDemand(db, "buyer", d.id, { action: "renew", revision: d.revision, terms: demandTestTerms() }, demandTestMarket());
    changeDemand(db, "buyer", d.id, { action: "cancel", revision: d.revision }, demandTestMarket());
    vi.setSystemTime(Date.now() + 300_001);
    expect(() => changeDemand(db, "buyer", d.id, { action: "renew", revision: d.revision, terms: demandTestTerms() }, demandTestMarket())).toThrow(/two requests in any 24 hours/);
    expect(() => publish()).toThrow(/two requests in any 24 hours/);
  });
  it("edits immediately without extending the original 12-hour expiry or using another publication", () => {
    vi.useFakeTimers();
    const d = publish(); const expiresAt = d.expiresAt;
    expect(Date.parse(expiresAt) - Date.parse(d.createdAt)).toBe(12 * 60 * 60 * 1000);
    const o = offer(d.id); const notices = structuredClone(db.notifications);
    const publishing = readDemandWorkspace(db, "buyer", demandTestMarket()).publishing;
    changeDemand(db, "buyer", d.id, { action: "edit", revision: 1, terms: { ...demandTestTerms(), amount: "2000" } }, demandTestMarket());
    expect(d).toMatchObject({ amount: "2000", revision: 2, expiresAt });
    expect(o.state).toBe("superseded");
    expect(d.history.at(-1)).toMatchObject({ action: "edited", revision: 2 });
    expect(readDemandWorkspace(db, "buyer", demandTestMarket()).publishing).toEqual(publishing);
    expect(db.notifications).toEqual([...notices, expect.objectContaining({ userId: "seller", reason: "buy_request_edited" })]);
    expect(() => respondToDemand(db, "seller-two", d.id, { listingId: "listing-seller-two", revision: 1, price: "3.20", operationId: randomUUID() }, demandTestMarket())).toThrow(/no longer open/);
  });
  it("treats a legacy renew action on a live request as an edit, including when both slots are used", () => {
    vi.useFakeTimers(); const d = publish();
    changeDemand(db, "buyer", d.id, { action: "cancel", revision: d.revision });
    vi.setSystemTime(Date.now() + 300_000);
    changeDemand(db, "buyer", d.id, { action: "renew", revision: d.revision, terms: demandTestTerms() }, demandTestMarket());
    const expiresAt = d.expiresAt;
    const publishing = readDemandWorkspace(db, "buyer", demandTestMarket()).publishing;
    expect(publishing?.remaining).toBe(0);
    for (const action of ["edit", "renew"]) {
      changeDemand(db, "buyer", d.id, { action, revision: d.revision, terms: { ...demandTestTerms(), amount: action === "edit" ? "2000" : "3000" } }, demandTestMarket());
      expect(d.expiresAt).toBe(expiresAt);
      expect(readDemandWorkspace(db, "buyer", demandTestMarket()).publishing).toEqual(publishing);
    }
    expect(d.history.filter(h => ["created", "renewed"].includes(h.action))).toHaveLength(2);
  });
  it("keeps responses and revision when saving unchanged terms", () => {
    const d = publish(); offer(d.id);
    const before = structuredClone(db);
    changeDemand(db, "buyer", d.id, { action: "edit", revision: 1, terms: demandTestTerms() }, demandTestMarket());
    expect(db).toEqual(before);
  });
  it("cannot use edit to reopen expired or cancelled requests", () => {
    vi.useFakeTimers(); const d = publish();
    vi.setSystemTime(Date.parse(d.expiresAt) - 1);
    changeDemand(db, "buyer", d.id, { action: "edit", revision: d.revision, terms: { ...demandTestTerms(), amount: "2000" } }, demandTestMarket());
    vi.setSystemTime(Date.parse(d.expiresAt));
    expect(() => changeDemand(db, "buyer", d.id, { action: "edit", revision: d.revision, terms: demandTestTerms() }, demandTestMarket())).toThrow(/closed/);
    expect(d.state).toBe("expired");
    changeDemand(db, "buyer", d.id, { action: "cancel", revision: d.revision });
    expect(() => changeDemand(db, "buyer", d.id, { action: "edit", revision: d.revision, terms: demandTestTerms() }, demandTestMarket())).toThrow(/closed/);
  });
  it("allows editing a price-paused request only with current valid terms", () => {
    const d = publish(); const expiresAt = d.expiresAt;
    const market = demandTestMarket(3.6);
    expect(demandState(db, d, market)).toBe("paused");
    expect(() => changeDemand(db, "buyer", d.id, { action: "edit", revision: 1, terms: demandTestTerms() }, market)).toThrow(/between/);
    changeDemand(db, "buyer", d.id, { action: "edit", revision: 1, terms: { ...demandTestTerms(), price: "3.60" } }, market);
    expect(d).toMatchObject({ price: "3.60", expiresAt, revision: 2 });
    expect(demandState(db, d, market)).toBe("open");
  });
});

describe("seller responses and privacy", () => {
  it("hides identities, rival responses and matched trade identifiers", () => {
    const d = publish(); const first = offer(d.id); offer(d.id, "seller-two");
    const view = readDemandWorkspace(db, "seller", demandTestMarket(), { id: d.id });
    expect(view.requests[0].offers).toHaveLength(1);
    expect(JSON.stringify(view)).not.toMatch(/example.test|Private buyer|requesterId|passwordHash|phoneVerifiedAt/);
    d.state = "matched"; d.acceptedOfferId = first.id; d.purchaseRequestId = "private-trade";
    expect(readDemandWorkspace(db, "seller-two", demandTestMarket(), { id: d.id }).requests[0].purchaseRequestId).toBeUndefined();
  });
  it("applies the same seller minimum to a mixed listing responding to a cardless buy request", () => {
    const terms = demandTestTerms();
    const demand = createDemand(db, "buyer", { terms: { ...terms, paymentMethod: "Cardless ATM Withdrawal",
      amount: calculateCardlessUsdtAmount("1000", terms.price, true)! }, operationId: randomUUID() }, demandTestMarket());
    const listing = db.marketplaceListings[0];
    listing.paymentMethods = ["Bank Transfer", "Cardless ATM Withdrawal"];
    listing.minimumTrade = "500";
    expect(() => assertDemandListing(db, demand, listing)).toThrow(/limits/);
    listing.minimumTrade = demand.amount;
    expect(() => assertDemandListing(db, demand, listing)).not.toThrow();
  });
  it("only allows approved compatible listings and available stock", () => {
    const d = publish(); const listing = db.marketplaceListings[0]; listing.status = "draft"; expect(() => offer(d.id)).toThrow();
    listing.status = "active"; listing.network = "BEP20"; expect(() => offer(d.id)).toThrow();
    listing.network = "TRC20"; listing.availableAmount = "999"; expect(() => offer(d.id)).toThrow();
    listing.availableAmount = "10000"; listing.minimumTrade = "2000"; expect(() => offer(d.id)).toThrow();
  });
  it("withdraws own response and invalidates responses after listing edits", () => {
    const d = publish(); const o = offer(d.id);
    db.marketplaceListings[0].updatedAt = new Date(Date.now() + 1).toISOString();
    expect(readDemandWorkspace(db, "buyer", demandTestMarket(), { id: d.id }).requests[0].offers[0].available).toBe(false);
    expect(() => withdrawDemandOffer(db, "seller-two", d.id, o.id)).toThrow();
    withdrawDemandOffer(db, "seller", d.id, o.id); expect(o.state).toBe("withdrawn");
  });
  it("enforces full amount, method, network and ownership on match", () => {
    const d = publish(); const o = offer(d.id);
    const input = { buyerId: "buyer", demandId: d.id, offerId: o.id, revision: 1, listingId: o.listingId, amount: d.amount, paymentMethod: d.paymentMethod, network: d.network };
    expect(validateDemandMatch(db, input, demandTestMarket()).offer.id).toBe(o.id);
    for (const patch of [{ amount: "999" }, { network: "BEP20" }, { paymentMethod: "Cardless ATM Withdrawal" }, { buyerId: "buyer-two" }, { revision: 2 }]) expect(() => validateDemandMatch(db, { ...input, ...patch }, demandTestMarket())).toThrow();
  });
  it("counts demand matches against inventory and seller capacity", () => {
    const d = publish(); db.purchaseRequests = Array.from({ length: 3 }, (_, i) => ({ id: String(i), sellerId: "seller", listingId: "listing-seller", usdtAmount: "1000", status: "pending", usdtDemandId: String(i) } as PurchaseRequest));
    expect(() => assertDemandListing(db, d, db.marketplaceListings[0])).toThrow(/three/);
    db.purchaseRequests = db.purchaseRequests.slice(0, 1); db.purchaseRequests[0].usdtAmount = "9500";
    expect(() => assertDemandListing(db, d, db.marketplaceListings[0])).toThrow(/amount/);
  });
  it("matches face-to-face requests only to the seller's normalized meeting city, including at acceptance", () => {
    const terms = { ...demandTestTerms(), paymentMethod: "Face-to-Face (Meet in Person)" as const, city: "  HaIfA  " };
    const d = createDemand(db, "buyer", { terms, operationId: randomUUID() }, demandTestMarket());
    const listing = db.marketplaceListings[0]; listing.paymentMethod = terms.paymentMethod; listing.paymentMethods = [terms.paymentMethod];
    const seller = db.users.find(u => u.id === "seller")!; seller.city = "Tel Aviv";
    expect(() => offer(d.id)).toThrow(/matching/);
    seller.city = "Haifa"; const o = offer(d.id);
    seller.city = "Jerusalem";
    expect(() => validateDemandMatch(db, { buyerId: "buyer", demandId: d.id, offerId: o.id, revision: 1, listingId: o.listingId, amount: d.amount, paymentMethod: d.paymentMethod, network: d.network }, demandTestMarket())).toThrow(/matching/);
    expect(readDemandWorkspace(db, "seller", demandTestMarket(), { id: d.id }).listings).toHaveLength(0);
  });
});

describe("canonical trade integration", () => {
  async function prepare() {
    const d = await publishDemand("buyer", { terms: demandTestTerms(), operationId: randomUUID() });
    const o = await offerDemand("seller", d.id, { listingId: "listing-seller", revision: d.revision, price: "3.10", operationId: randomUUID() });
    return { d, o, input: { buyerId: "buyer", actorUserId: "buyer", buyerName: "Private buyer", listingId: "listing-seller", usdtAmount: "1000", buyerReceivingWalletAddress: DEMAND_TEST_WALLET,
      receivingNetwork: "TRC20", paymentMethod: "Bank Transfer", feePolicyVersion: "buyer_seller_1pct_v1" as const, usdtDemandId: d.id, usdtDemandOfferId: o.id, usdtDemandRevision: d.revision } };
  }
  it("gates the buyer and listing seller on a regular purchase before creating the first trade", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_MARKETPLACE_WHATSAPP_VERIFICATION_REQUIRED", "true");
    const input = { buyerId: "buyer", actorUserId: "buyer", buyerName: "Private buyer", listingId: "listing-seller", usdtAmount: "1000", buyerReceivingWalletAddress: DEMAND_TEST_WALLET,
      receivingNetwork: "TRC20", paymentMethod: "Bank Transfer", feePolicyVersion: "buyer_seller_1pct_v1" as const };
    await expect(createPurchaseRequest(input)).rejects.toMatchObject({ code: "WHATSAPP_VERIFICATION_REQUIRED" });
    const prove = (id: string, phone: string) => {
      const account = globalThis.__alphaExchangeMemorySnapshot!.users.find(user => user.id === id)!;
      const verifiedAt = new Date().toISOString();
      Object.assign(account, { verifiedPhone: phone, phoneVerifiedAt: verifiedAt, whatsappPhoneVerification: { phone, verifiedAt } });
      invalidateAlphaExchangeStoreCache();
    };
    prove("buyer", "+972500000001");
    await expect(createPurchaseRequest(input)).rejects.toMatchObject({ code: "TRADE_PARTICIPANT_UNAVAILABLE" });
    prove("seller", "+972500000002");
    await expect(createPurchaseRequest(input)).resolves.toMatchObject({ request: { buyerId: "buyer", sellerId: "seller", status: "pending" } });
  });
  it("persists one matched demand and one trade at the agreed price incl. 1%", async () => {
    const { input } = await prepare();
    const first = await createPurchaseRequest(input); const retry = await createPurchaseRequest(input);
    expect(first.request).toMatchObject({ pricePerUsdt: "3.10", fiatAmount: "3131.00", status: "pending", usdtDemandId: input.usdtDemandId });
    expect(retry.request.id).toBe(first.request.id); expect(retry.replayed).toBe(true);
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.purchaseRequests).toHaveLength(1); expect(stored.usdtDemands?.[0]).toMatchObject({ state: "matched", purchaseRequestId: first.request.id });
    expect(stored.usdtDemands?.[0].offers[0].state).toBe("accepted");
  });
  it.each([
    { usdtDemandId: "", usdtDemandOfferId: "", usdtDemandRevision: 0 },
    { usdtDemandId: undefined, usdtDemandOfferId: undefined, usdtDemandRevision: 0 },
    { usdtDemandId: undefined },
    { usdtDemandOfferId: undefined },
    { usdtDemandRevision: undefined },
    { usdtDemandRevision: Number.NaN },
    { usdtDemandRevision: 1.5 },
  ])("rejects malformed internal demand bindings without opening an ordinary trade: %j", async overrides => {
    const { input } = await prepare();
    await expect(createPurchaseRequest({ ...input, ...overrides })).rejects.toMatchObject({ code: "INVALID_DEMAND_MATCH" });
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.purchaseRequests).toHaveLength(0);
    expect(stored.usdtDemands![0].state).toBe("open");
  });
  it("allows only one winner for simultaneous accept taps", async () => {
    const { input } = await prepare();
    const results = await Promise.allSettled([createPurchaseRequest(input), createPurchaseRequest(input)]);
    expect(results.filter(r => r.status === "fulfilled").length).toBeGreaterThan(0);
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.purchaseRequests).toHaveLength(1); expect(stored.usdtDemands?.[0].offers.filter(o => o.state === "accepted")).toHaveLength(1);
  });
  it("does not combine an edit with a trade accepted from the prior terms", async () => {
    const { d, input } = await prepare();
    const outcomes = await Promise.allSettled([
      editDemand("buyer", d.id, { action: "edit", revision: d.revision, terms: { ...demandTestTerms(), amount: "2000" } }),
      createPurchaseRequest(input),
    ]);
    expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    const final = stored.usdtDemands![0];
    if (final.state === "matched") {
      expect(final).toMatchObject({ amount: "1000", revision: 1 });
      expect(stored.purchaseRequests).toHaveLength(1);
      expect(stored.purchaseRequests[0].usdtAmount).toBe("1000");
    } else {
      expect(final).toMatchObject({ state: "open", amount: "2000", revision: 2, expiresAt: d.expiresAt });
      expect(stored.purchaseRequests).toHaveLength(0);
      expect(final.offers.every(o => o.state === "superseded")).toBe(true);
    }
  });
  it("serializes competing edits so a stale form cannot overwrite newer terms", async () => {
    const { d } = await prepare();
    const outcomes = await Promise.allSettled(["2000", "3000"].map(amount => editDemand("buyer", d.id, {
      action: "edit", revision: d.revision, terms: { ...demandTestTerms(), amount },
    })));
    expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(result => result.status === "rejected")).toMatchObject([{ reason: { code: "REQUEST_CHANGED" } }]);
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.usdtDemands![0]).toMatchObject({ revision: 2, expiresAt: d.expiresAt });
    expect(stored.usdtDemands![0].history.filter(h => h.action === "edited")).toHaveLength(1);
  });
  it("cannot exceed the daily allowance by racing publications for the last slot", async () => {
    vi.useFakeTimers();
    const d = await publishDemand("buyer", { terms: demandTestTerms(), operationId: randomUUID() });
    await editDemand("buyer", d.id, { action: "cancel", revision: d.revision });
    vi.setSystemTime(Date.now() + 300_000);
    const outcomes = await Promise.allSettled(Array.from({ length: 2 }, () => publishDemand("buyer", { terms: demandTestTerms(), operationId: randomUUID() })));
    expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.usdtDemands).toHaveLength(2);
    expect(readDemandWorkspace(stored, "buyer", demandTestMarket()).publishing?.remaining).toBe(0);
    const current = stored.usdtDemands!.find(demand => demand.state === "open")!;
    await editDemand("buyer", current.id, { action: "cancel", revision: current.revision });
    vi.setSystemTime(Date.now() + 300_000);
    await expect(publishDemand("buyer", { terms: demandTestTerms(), operationId: randomUUID() })).rejects.toMatchObject({ code: "DAILY_LIMIT" });
    vi.setSystemTime(Date.parse(d.createdAt) + DEMAND_PUBLICATION_WINDOW_MS);
    await expect(publishDemand("buyer", { terms: demandTestTerms(), operationId: randomUUID() })).resolves.toMatchObject({ state: "open" });
  });
  it("replays a matched publication and keeps the separate publication cooldown", async () => {
    vi.useFakeTimers();
    const { d, input } = await prepare(); await createPurchaseRequest(input);
    const retry = await publishDemand("buyer", { terms: demandTestTerms(), operationId: d.operationId });
    expect(retry).toMatchObject({ id: d.id, state: "matched" });
    const newPost = { terms: demandTestTerms(), operationId: randomUUID() };
    await expect(publishDemand("buyer", newPost)).rejects.toMatchObject({ code: "REQUEST_COOLDOWN" });
    vi.setSystemTime(Date.now() + 300_000);
    await expect(publishDemand("buyer", newPost)).resolves.toMatchObject({ state: "open" });
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.usdtDemands).toHaveLength(2); expect(stored.purchaseRequests).toHaveLength(1);
  });
  it("persists only one trade when competing seller responses are accepted simultaneously", async () => {
    const { d, input } = await prepare();
    const other = await offerDemand("seller-two", d.id, { listingId: "listing-seller-two", revision: d.revision, price: "3.15", operationId: randomUUID() });
    const outcomes = await Promise.allSettled([createPurchaseRequest(input), createPurchaseRequest({ ...input, listingId: other.listingId, usdtDemandOfferId: other.id })]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.purchaseRequests).toHaveLength(1); expect(stored.usdtDemands?.[0].offers.filter(o => o.state === "accepted")).toHaveLength(1);
    expect(stored.usdtDemands?.[0].purchaseRequestId).toBe(stored.purchaseRequests[0].id);
  });
  function directRequest(listingId: string) {
    return { buyerId: "buyer", actorUserId: "buyer", buyerName: "Private buyer", listingId,
      usdtAmount: "1000", buyerReceivingWalletAddress: DEMAND_TEST_WALLET, receivingNetwork: "TRC20",
      paymentMethod: "Bank Transfer", feePolicyVersion: "buyer_seller_1pct_v1" as const };
  }
  it("allows another seller after a demand match, but rejects another listing from the same seller", async () => {
    globalThis.__alphaExchangeMemorySnapshot!.marketplaceListings.push({ ...demandTestListing("seller"), id: "another-listing" });
    const { input } = await prepare(); await createPurchaseRequest(input);
    await expect(createPurchaseRequest(directRequest("another-listing"))).rejects.toMatchObject({ code: "PURCHASE_REQUEST_ALREADY_SUBMITTED" });
    await expect(createPurchaseRequest(directRequest("listing-seller-two"))).resolves.toMatchObject({ request: { sellerId: "seller-two" } });
    expect((await (await getAlphaExchangeRepository()).loadSnapshot()).purchaseRequests).toHaveLength(2);
  });
  it("counts a direct buy and a price offer, accepts a distinct third seller and replays the match at capacity", async () => {
    const snapshot = globalThis.__alphaExchangeMemorySnapshot!;
    for (const id of ["seller-three", "seller-four"]) {
      snapshot.users.push(demandTestUser(id, true));
      snapshot.marketplaceListings.push(demandTestListing(id));
    }
    await createPurchaseRequest(directRequest("listing-seller-two"));
    await createPurchaseRequest({ ...directRequest("listing-seller-three"), priceMode: "buyer_offer", offeredPrice: "3.10" });
    const { input } = await prepare();
    const matched = await createPurchaseRequest(input);
    expect(matched.request).toMatchObject({ sellerId: "seller", status: "pending" });
    await expect(createPurchaseRequest(input)).resolves.toMatchObject({ replayed: true, request: { id: matched.request.id } });
    await expect(createPurchaseRequest(directRequest("listing-seller-four"))).rejects.toMatchObject({ code: "ACTIVE_TRADE_EXISTS" });
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.purchaseRequests.map(r => r.sellerId).sort()).toEqual(["seller", "seller-three", "seller-two"]);
    expect(stored.usdtDemands?.[0].purchaseRequestId).toBe(matched.request.id);
  });
  it("blocks a stale seller response when the buyer opened a price offer on the seller's other listing", async () => {
    globalThis.__alphaExchangeMemorySnapshot!.marketplaceListings.push({ ...demandTestListing("seller"), id: "another-listing" });
    const { d, input } = await prepare();
    const direct = await createPurchaseRequest({ ...directRequest("another-listing"), priceMode: "buyer_offer", offeredPrice: "3.10" });
    await expect(createPurchaseRequest(input)).rejects.toMatchObject({ code: "PURCHASE_REQUEST_ALREADY_SUBMITTED" });
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.purchaseRequests).toHaveLength(1);
    expect(stored.usdtDemands?.[0]).toMatchObject({ state: "open", offers: [{ state: "open" }] });
    const buyer = readDemandWorkspace(stored, "buyer", demandTestMarket(), { id: d.id });
    expect(buyer.buyerCapacity).toEqual({ used: 1, maximum: 3 });
    expect(buyer.requests[0].offers[0]).toMatchObject({ available: false, matchBlockCode: "PURCHASE_REQUEST_ALREADY_SUBMITTED" });
    const seller = readDemandWorkspace(stored, "seller", demandTestMarket(), { id: d.id });
    expect(seller.requests[0].offers[0].available).toBe(true);
    expect(seller).not.toHaveProperty("buyerCapacity");
    expect(JSON.stringify(seller)).not.toContain("matchBlockCode");
    expect(JSON.stringify(buyer)).not.toContain(direct.request.id);
  });
  it("allows an unbound publication at capacity but refuses a fourth match until a slot opens", async () => {
    const snapshot = globalThis.__alphaExchangeMemorySnapshot!;
    for (const id of ["seller-three", "seller-four"]) {
      snapshot.users.push(demandTestUser(id, true));
      snapshot.marketplaceListings.push(demandTestListing(id));
    }
    for (const seller of ["seller-two", "seller-three", "seller-four"]) await createPurchaseRequest(directRequest("listing-" + seller));
    const { d, input } = await prepare();
    await expect(createPurchaseRequest(input)).rejects.toMatchObject({ code: "ACTIVE_TRADE_EXISTS" });
    const stored = await (await getAlphaExchangeRepository()).loadSnapshot();
    expect(stored.purchaseRequests).toHaveLength(3);
    const view = readDemandWorkspace(stored, "buyer", demandTestMarket(), { id: d.id }).requests[0];
    expect(view).toMatchObject({ state: "open", offers: [{ available: false, matchBlockCode: "ACTIVE_TRADE_EXISTS" }] });
    await updatePurchaseRequestStatus({ requestId: stored.purchaseRequests[0].id, nextStatus: "cancelled", actorUserId: "buyer", actorRole: "buyer" });
    const reopened = readDemandWorkspace(await (await getAlphaExchangeRepository()).loadSnapshot(), "buyer", demandTestMarket(), { id: d.id });
    expect(reopened.buyerCapacity).toEqual({ used: 2, maximum: 3 });
    expect(reopened.requests[0].offers[0].available).toBe(true);
    expect(reopened.requests[0].offers[0]).not.toHaveProperty("matchBlockCode");
    await expect(createPurchaseRequest(input)).resolves.toMatchObject({ request: { sellerId: "seller", status: "pending" } });
  });
  it("rejects a disabled feature before storing anything", async () => {
    vi.stubEnv("ALPHA_USDT_REQUESTS_ENABLED", "0");
    await expect(publishDemand("buyer", { terms: demandTestTerms(), operationId: randomUUID() })).rejects.toThrow(/unavailable/);
    expect(globalThis.__alphaExchangeMemorySnapshot?.usdtDemands).toHaveLength(0);
  });
});
