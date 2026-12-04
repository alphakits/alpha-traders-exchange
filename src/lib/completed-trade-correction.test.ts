import { describe, expect, it } from "vitest";
import { prepareCompletedTradeCorrection } from "./completed-trade-correction";
import { completed, input, now, seed } from "@/test/completed-trade-correction-fixture";

describe("completed trade owner correction", () => {
  it("previews and commits identical quantities, both fees, receipt, rank and inventory; preserves completion and reviews", () => {
    const db = seed();
    const untouched = structuredClone(db);
    const preview = prepareCompletedTradeCorrection(db, input, now);
    expect(db).toEqual(untouched);
    const result = prepareCompletedTradeCorrection(db, input, "2026-12-02T10:01:00.000Z", preview.planHash);
    expect(result.summary.after).toMatchObject({ usdtAmount: "5390", fiatAmount: "18999.21", sellerFeeUsdt: "53.9", buyerFeeUsdt: "53.9",
      commissionUsdt: "107.8", listingAvailableUsdt: "19610", sellerLifetimeVolumeUsdt: "48271.34828", sellerRank: "silver", buyerLifetimeVolumeUsdt: "5390" });
    const changed = result.snapshot;
    expect(changed.purchaseRequests[0]).toMatchObject({ completedAt: completed, sellerBuyerReview: db.purchaseRequests[0]?.sellerBuyerReview,
      completionReceipt: { baseFiatAmount: "18811.10", buyerFeeFiat: "188.11", totalPlatformFeeUsdt: "107.8", fiatAmount: "18999.21",
        receiptNumber: "ATR-trade-one", completedAt: completed } });
    expect(changed.marketplaceListings[0]).toMatchObject({ originalAmount: "25000", maximumTrade: "19610" });
    expect(changed.users[1]?.sellerPromotionHistory?.map(p => p.id)).toEqual(["silver"]);
    expect(changed.notifications.map(n => n.userId).sort()).toEqual(["buyer","seller"]);
    expect(changed.notifications.some(n => n.message.includes(input.reason))).toBe(false);
    expect(changed.commissionRecords[0]).toMatchObject({ commissionAmount: 107.8, paymentReservedExpectedAmounts: [200.000005], paymentStatus: "pending" });
    expect(changed.auditLogs[0]).toMatchObject({ reason: input.reason, actorUserId: "owner", oldValue: { receipt: untouched.purchaseRequests[0]!.completionReceipt },
      newValue: { summary: result.summary } });
    expect(prepareCompletedTradeCorrection(changed, input, now, preview.planHash)).toMatchObject({ changed: false, snapshot: changed });
    expect(() => prepareCompletedTradeCorrection(changed, { ...input, usdtAmount: "5400" }, now)).toThrow(/already used/);
  });
  it("rejects stale previews and nonowners, including a disabled owner", () => {
    const db = seed();
    const preview = prepareCompletedTradeCorrection(db, input, now);
    db.marketplaceListings[0]!.availableAmount = "14000";
    expect(() => prepareCompletedTradeCorrection(db,input,now,preview.planHash)).toThrow(/Preview/);
    expect(() => prepareCompletedTradeCorrection(db,{...input,actorUserId:"admin"},now)).toThrow(/Owner/);
    db.users[0]!.disabled = true;
    expect(() => prepareCompletedTradeCorrection(db,input,now)).toThrow(/Owner/);
  });
  it("retains a later owner inventory recount, manual caps and closed publication state", () => {
    const db = seed();
    const l = db.marketplaceListings[0]!;
    l.status = "closed"; l.maximumTrade = "900";
    expect(prepareCompletedTradeCorrection(db,input,now).snapshot.marketplaceListings[0]).toMatchObject({ availableAmount:"19610",maximumTrade:"900",status:"closed" });
    db.auditLogs.push({ id:"recount",listingId:l.id, actorUserId:"seller",action:"listing_edited",createdAt:"2026-12-01T20:00:00.000Z",newValue:{availableAmount:"3000"} });
    l.availableAmount="3000";
    expect(prepareCompletedTradeCorrection(db,input,now).snapshot.marketplaceListings[0]).toEqual(l);
  });
  it("protects reserved quantity and records both bespoke rates with a fee-only correction", () => {
    const db=seed();
    db.purchaseRequests.push({...db.purchaseRequests[0]!, id:"second",tradeId:"second",buyerId:"other",status:"accepted",completedAt:undefined,completionReceipt:undefined,usdtAmount:"14800"});
    expect(() => prepareCompletedTradeCorrection(db,{...input,usdtAmount:"11000"},now)).toThrow(/unreserved/);
    const changed=prepareCompletedTradeCorrection(db,{...input,usdtAmount:undefined,sellerFee:{mode:"fixed",value:"12"},buyerFee:{mode:"percent",value:"0.5"}},now);
    expect(changed.summary.after).toMatchObject({sellerFeeUsdt:"12",buyerFeeUsdt:"50",commissionUsdt:"62",fiatAmount:"35074.50"});
    expect(changed.snapshot.marketplaceListings[0]).toEqual(db.marketplaceListings[0]);
    expect(changed.snapshot.users[1]).toEqual(db.users[1]);
  });
  it("preserves paid receipts, records overpayment as credit and reverses the correction through a separate audit", () => {
    const db = seed();
    const fee = db.commissionRecords[0]!;
    Object.assign(fee, { paymentStatus: "paid", paidAt: completed, paymentVerificationStatus: "verified", paymentSignature: "a".repeat(64) });
    const first = prepareCompletedTradeCorrection(db, input, now);
    expect(first.summary).toMatchObject({ creditUsdt: "92.2", outstandingUsdt: "0" });
    expect(first.snapshot.commissionRecords[0]).toEqual(fee);
    const revert = prepareCompletedTradeCorrection(first.snapshot, { ...input, usdtAmount: "10000", operationId: "fixture-reverse-2" }, now);
    expect(revert.summary).toMatchObject({ creditUsdt: "0", outstandingUsdt: "0", after: { listingAvailableUsdt: "15000", sellerRank: "gold" } });
    expect(revert.snapshot.commissionRecords[0]).toEqual(fee);
    expect(revert.snapshot.auditLogs.filter(a => a.id.startsWith("audit-trade-correction-"))).toHaveLength(2);
    expect(revert.snapshot.purchaseRequests[0]!.completionReceipt!.history.filter(entry => entry.event === "completed_trade_corrected")).toHaveLength(2);
  });
  it("checks attested buyer credits, missing listings, dispute and price evidence without modifying the source", () => {
    const db = seed();
    const request = db.purchaseRequests[0]!;
    request.buyerVolumeCredit = { source: "owner_attestation" } as NonNullable<typeof request.buyerVolumeCredit>;
    expect(() => prepareCompletedTradeCorrection(db, input, now)).toThrow(/separate owner attestation/);
    delete request.buyerVolumeCredit;
    db.marketplaceListings = [];
    expect(prepareCompletedTradeCorrection(db,input,now).summary.after).toMatchObject({ listingAvailableUsdt: null, buyerLifetimeVolumeUsdt: "5390" });
    db.disputes = [{ id: "dispute", purchaseRequestId: request.id,status:"open" } as typeof db.disputes[number]];
    expect(() => prepareCompletedTradeCorrection(db, input, now)).toThrow(/dispute/);
    db.disputes = [];
    request.completionReceipt!.fiatAmount = "1.00";
    expect(() => prepareCompletedTradeCorrection(db, input, now)).toThrow(/terms disagree/);
  });
});

it("shows delivered demand terms only to its matched participants and keeps the original request price and quantity", async () => {
  const { readDemandWorkspace } = await import("./usdt-demand-engine");
  const { demandTestUser, demandTestMarket, demandTestTerms } = await import("@/test-utils/usdt-demand-fixtures");
  const db = seed();
  for (const id of ["seller","buyer","outsider"]) {
    const existing = db.users.find(u => u.id === id);
    if (existing) Object.assign(existing, demandTestUser(id, id !== "buyer")); else db.users.push(demandTestUser(id,true));
  }
  const offer = { id:"offer", operationId:"op-offer",sellerId:"seller",listingId:"listing-one",listingUpdatedAt:completed,revision:1,price:"3.49",state:"accepted" as const,createdAt:completed };
  db.usdtDemands = [{ ...demandTestTerms(),id:"demand",operationId:"op-demand",revision:1,requesterId:"buyer",amount:"10000",price:"3.50",
    state:"matched",acceptedOfferId:offer.id,purchaseRequestId:"trade-one",createdAt:completed,updatedAt:completed,expiresAt:now,offers:[offer],history:[] }];
  db.purchaseRequests[0]!.usdtDemandId = "demand";
  const result = prepareCompletedTradeCorrection(db,input,now);
  expect(result.snapshot.usdtDemands).toEqual(db.usdtDemands);
  for (const viewer of ["buyer","seller"]) {
    expect(readDemandWorkspace(result.snapshot,viewer,demandTestMarket(),{id:"demand"}).requests[0]).toMatchObject({
      state:"fulfilled", amount:"10000", price:"3.50", settlement:{usdtAmount:"5390",fiatAmount:"18999.21",pricePerUsdt:"3.49"} });
  }
  expect(readDemandWorkspace(result.snapshot,"outsider",demandTestMarket(),{id:"demand"}).requests[0]?.settlement).toBeUndefined();
});

it("keeps earlier offline volume, its independent paid commission and an explicit rank override", async () => {
  const { prepareOwnerOfflineTradeRecognition } = await import("./offline-trade-recognition");
  const db = seed();
  const seller = db.users[1]!;
  seller.lifetimeCompletedVolumeUsdt = 14200;
  seller.sellerRankOverride = { rank: "diamond", reason: "Owner assignment", setAt: completed, setByUserId: "owner" };
  db.commissionRecords.push({ id: "offline-fee", source: "admin_manual", sellerId: "seller", issuedByUserId: "owner",
    commissionAmount: 42, paymentStatus: "paid", rate: 0.01, grossAmount: 4200, createdAt: completed, updatedAt: completed });
  const recognized = prepareOwnerOfflineTradeRecognition(db, { operationId: "offline-fixture", actorUserId: "owner", sellerId: "seller", buyerId: "buyer",
    usdtAmount: "4200", commissionId: "offline-fee", offlineCompletionConfirmed: true }, completed).snapshot;
  const result = prepareCompletedTradeCorrection(recognized,input,now);
  expect(result.summary.after).toMatchObject({ buyerLifetimeVolumeUsdt: "9590", sellerLifetimeVolumeUsdt: "9590", sellerRank: "diamond" });
  expect(result.snapshot.trustSnapshots[0]!.snapshot).toMatchObject({ completedTrades: 2, totalUsdtVolume: 9590, averageTradeSize: 4795 });
  expect(result.snapshot.commissionRecords[1]).toEqual(db.commissionRecords[1]);
  expect(result.snapshot.users[1]!.sellerRankOverride).toEqual(seller.sellerRankOverride);
});

it("avoids redundant corrections but allows an equivalent fixed fee to replace a percentage for later adjustments", () => {
  const db = seed();
  expect(() => prepareCompletedTradeCorrection(db,{...input,usdtAmount:"10000",buyerFee:{mode:"default"},sellerFee:{mode:"default"}},now)).toThrow(/does not change/);
  const updated = prepareCompletedTradeCorrection(db,{...input,usdtAmount:"10000",buyerFee:{mode:"fixed",value:"100"}},now);
  expect(updated.changed).toBe(true);
  expect(() => prepareCompletedTradeCorrection(updated.snapshot,{...input,operationId:"repeat-fee-rule",usdtAmount:"10000",buyerFee:{mode:"fixed",value:"100"}},now)).toThrow(/does not change/);
});

it("rechecks the exact payable reference when a separate checkout reserves it between preview and save", () => {
  const db = seed();
  const first = prepareCompletedTradeCorrection(db, input, now);
  const reserved = new Set([107800001]);
  expect(() => prepareCompletedTradeCorrection(db, input, now, first.planHash, reserved)).toThrow(/Preview/);
  const refreshed = prepareCompletedTradeCorrection(db, input, now, undefined, reserved);
  expect(refreshed.snapshot.commissionRecords[0]?.paymentExpectedAmount).toBe(107.800002);
  expect(prepareCompletedTradeCorrection(db, input, completed, refreshed.planHash, reserved).summary).toEqual(refreshed.summary);
});

it("reconciles an automatic promotion across successive partial corrections crossing the threshold cumulatively", () => {
  const first = prepareCompletedTradeCorrection(seed(), { ...input, usdtAmount: "9000" }, now);
  expect(first.summary.after.sellerRank).toBe("gold");
  expect(first.snapshot.users[1]!.sellerPromotionHistory![0]!.lifetimeCompletedVolumeUsdt).toBe(51881.34828);
  const second = prepareCompletedTradeCorrection(first.snapshot, { ...input, operationId: "cumulative-correction", usdtAmount: "7000" }, now);
  expect(second.summary.after).toMatchObject({ sellerLifetimeVolumeUsdt: "49881.34828", sellerRank: "silver" });
  expect(second.snapshot.users[1]!.sellerPromotionHistory?.map(p => p.rank)).toEqual(["silver"]);
});

it("reopens a sellable remainder after reversing an automatic minimum-size pause, and preserves a later manual pause", () => {
  const db = seed();
  const first = prepareCompletedTradeCorrection(db, {...input, usdtAmount: "24980"}, now);
  expect(first.snapshot.marketplaceListings[0]).toMatchObject({availableAmount:"20",status:"paused"});
  const revised = {...input, operationId:"fix-minimum-remainder"};
  expect(prepareCompletedTradeCorrection(first.snapshot,revised,now).summary.after).toMatchObject({listingAvailableUsdt:"19610",listingStatus:"active"});
  first.snapshot.auditLogs.unshift({id:"manual-pause",action:"listing_paused",actorUserId:"seller",listingId:"listing-one",createdAt:"2026-12-02T10:01:00Z"});
  expect(prepareCompletedTradeCorrection(first.snapshot,revised,"2026-12-02T10:02:00Z").summary.after.listingStatus).toBe("paused");
});
