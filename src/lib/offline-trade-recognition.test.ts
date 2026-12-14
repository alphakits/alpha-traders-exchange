import { describe, expect, it } from "vitest";
import { prepareOwnerOfflineTradeRecognition, validatedOfflineTradeRecognitions, offlineRecognitionAuditId, type OwnerOfflineTradeRecognitionInput } from "@/lib/offline-trade-recognition";
import { historicalReconciliationHash } from "@/lib/historical-trade-reconciliation";
import { summarizeBuyerPurchases } from "@/lib/buyer-purchase-progress";
import { calculateSellerTrustSnapshot } from "@/lib/trust-engine";
import { setSnapshotIdentityDirectory } from "@/lib/alpha-exchange-identity-directory";
import type { AlphaExchangeDb, OwnerOfflineTradeRecognition, PurchaseRequest } from "@/types/alpha-exchange";

const BEFORE = "2026-10-31T17:48:09.581Z";
const NOW = "2026-11-27T16:45:00.000Z";
const input: OwnerOfflineTradeRecognitionInput = { operationId: "owner-offline-recognition-fixture-v1",
  actorUserId: "owner", sellerId: "seller", buyerId: "buyer", usdtAmount: "4200",
  commissionId: "manual-fee", offlineCompletionConfirmed: true };
function seed(): AlphaExchangeDb {
  const requests = ["14672.940267", "6,000", "14283.638139", ...Array.from({length:20}, () => "1")]
    .map((usdtAmount, index) => ({ id: `purchase-${index}`, buyerId: index === 0 ? "buyer" : "other-buyer",
      sellerId:"seller",listingId:"listing",status:"completed",usdtAmount,fiatAmount:"100",pricePerUsdt:"3.2",
      buyerName:"Buyer",currency:"ILS",network:"TRC20",paymentMethod:"Bank Transfer",
      createdAt:BEFORE,updatedAt:BEFORE,completedAt:BEFORE,timeline:[],messages:[] })) as PurchaseRequest[];
  requests[0].buyerVolumeCredit = {source:"owner_attestation",operationId:"owner-buyer-prior-credit-v1",
    inputFingerprint:"a".repeat(64),recordedAt:"2026-11-01T15:00:00.000Z",recordedByUserId:"owner",
    reason:"Approved prior buyer recognition.",requestId:requests[0].id,buyerId:"buyer",
    settledUsdtAmount:"14672.940267",creditedUsdtAmount:"15000"};
  return {
    users:[{id:"owner",role:"owner",roles:["owner"]},
      {id:"seller",role:"approved_seller",sellerStatus:"approved_seller",fullName:"Seller",createdAt:"2025-01-01T00:00:00.000Z",lifetimeCompletedVolumeUsdt:34976.57840599999,sellerPrestigeRank:"silver"},
      {id:"buyer",role:"buyer"},{id:"other-buyer",role:"buyer"}],
    purchaseRequests:requests, marketplaceListings:[], sellerReviews:[], notifications:[],trustSnapshots:[],trustScoreHistory:[],
    commissionRecords:[{id:"manual-fee",source:"admin_manual",sellerId:"seller",issuedByUserId:"owner",
      commissionAmount:42,paymentStatus:"pending",createdAt:NOW,updatedAt:NOW},
      {id:"carry",source:"tolerance_carry_forward",sellerId:"seller",commissionAmount:0.005748,paymentStatus:"pending"}],
    auditLogs:[],
  } as unknown as AlphaExchangeDb;
}
function stats(db:AlphaExchangeDb) {
  const proofs=validatedOfflineTradeRecognitions(db);
  const buyer=summarizeBuyerPurchases(db.purchaseRequests,"buyer",db.sellerReviews,proofs);
  const seller=calculateSellerTrustSnapshot({seller:db.users.find(user=>user.id==="seller")!,
    requests:db.purchaseRequests.filter(request=>request.sellerId==="seller"),listings:db.marketplaceListings,
    commissions:db.commissionRecords,offlineTradeRecognitions:proofs,now:Date.parse(NOW)});
  return {buyer,seller};
}
describe("owner-attested offline trade recognition",()=>{
  it("adds exactly one completed trade and 4200 to both participants without changing execution, fees or prior credit",()=>{
    const before=seed(), original=structuredClone(before), initial=stats(before);
    const plan=prepareOwnerOfflineTradeRecognition(before,input,NOW), after=stats(plan.snapshot);
    expect(initial.buyer).toMatchObject({lifetimeCompletedVolumeUsdt:15000,completedTrades:1,reviewsGiven:0});
    expect(initial.seller.completedTrades).toBe(23);
    expect(initial.seller.totalUsdtVolume).toBeCloseTo(34976.578406,6);
    expect(after.buyer).toMatchObject({lifetimeCompletedVolumeUsdt:19200,completedTrades:2,reviewsGiven:0,activeTrades:0});
    expect(after.seller).toMatchObject({totalUsdtVolume:39176.578406,completedTrades:24,level:"silver"});
    for(const key of ["users","purchaseRequests","commissionRecords","marketplaceListings","notifications","trustSnapshots","trustScoreHistory"] as const) {
      expect(plan.snapshot[key]).toEqual(before[key]);
    }
    for(const key of ["rating","responseSampleCount","responseTimeMinutes","revenueGenerated","recentActivityScore","completionRate","acceptanceRate"] as const) {
      expect(after.seller[key]).toEqual(initial.seller[key]);
    }
    expect(plan.snapshot.auditLogs).toHaveLength(1);
    expect(Object.keys(plan.proof)).not.toEqual(expect.arrayContaining(["completedAt","network","fiatAmount","pricePerUsdt","buyerName"]));
    expect(before).toEqual(original);
  });
  it("replays once, preserves a persisted lifetime floor, and keeps a duplicate projected row from adding twice",()=>{
    const first=prepareOwnerOfflineTradeRecognition(seed(),input,NOW);
    const second=prepareOwnerOfflineTradeRecognition(first.snapshot,input,"2026-11-27T17:00:00.000Z");
    expect(second.changed).toBe(false); expect(second.snapshot).toEqual(first.snapshot);
    first.snapshot.users.find(user=>user.id==="seller")!.lifetimeCompletedVolumeUsdt=39176.578406;
    first.snapshot.auditLogs.push(structuredClone(first.audit));
    expect(stats(first.snapshot).buyer.lifetimeCompletedVolumeUsdt).toBe(19200);
    expect(stats(first.snapshot).seller.totalUsdtVolume).toBe(39176.578406);
  });
  it.each([
    {actorUserId:"buyer"},{actorUserId:"missing"},{buyerId:"seller"},{buyerId:"missing"},
    {usdtAmount:"0"},{usdtAmount:"-4200"},{usdtAmount:"4200oops"},{usdtAmount:"4200.0000001"},
    {operationId:"short"},{commissionId:"carry"},{offlineCompletionConfirmed:false},
  ])("rejects unauthorized or malformed preparation %j",patch=>{
    expect(()=>prepareOwnerOfflineTradeRecognition(seed(),{...input,...patch} as OwnerOfflineTradeRecognitionInput,NOW)).toThrow("Offline trade recognition:");
  });
  it("requires actual enabled owner authority for creation, even when an owner directory identity is visible",()=>{
    const db=seed(); db.users[0].disabled=true;
    expect(()=>prepareOwnerOfflineTradeRecognition(db,input,NOW)).toThrow("enabled owner");
    db.users=db.users.filter(user=>user.id!=="owner");
    setSnapshotIdentityDirectory(db,[{id:"owner",role:"owner"},{id:"seller"},{id:"buyer"}]);
    expect(()=>prepareOwnerOfflineTradeRecognition(db,input,NOW)).toThrow("enabled owner");
  });
  it("projects a scoped proof with hidden owner and participant identities without exposing them",()=>{
    const first=prepareOwnerOfflineTradeRecognition(seed(),input,NOW);
    const identities=first.snapshot.users.map(({id,role,roles,disabled})=>({id,role,roles,disabled}));
    first.snapshot.users=first.snapshot.users.filter(user=>user.id==="buyer");
    setSnapshotIdentityDirectory(first.snapshot,identities);
    expect(validatedOfflineTradeRecognitions(first.snapshot)).toHaveLength(1);
    expect(JSON.stringify(first.snapshot.users)).not.toContain('"id":"owner"');
  });
  it.each(["inputFingerprint","actorUserId","targetUserId","kind","recordedAt","extraExecutionFact","ownerRole","missingFee"])("ignores forged or incomplete proof %s",field=>{
    const first=prepareOwnerOfflineTradeRecognition(seed(),input,NOW);
    const audit=first.snapshot.auditLogs[0], proof=audit.newValue as OwnerOfflineTradeRecognition;
    if(field==="inputFingerprint") proof.inputFingerprint="b".repeat(64);
    if(field==="actorUserId") audit.actorUserId="buyer";
    if(field==="targetUserId") audit.targetUserId="buyer";
    if(field==="kind") (proof as {kind:string}).kind="untrusted";
    if(field==="recordedAt") proof.recordedAt="2026-11-27T16:45:00Z";
    if(field==="extraExecutionFact") Object.assign(proof,{network:"TRC20"});
    if(field==="ownerRole") first.snapshot.users[0].role="buyer";
    if(field==="ownerRole") first.snapshot.users[0].roles=["buyer"];
    if(field==="missingFee") first.snapshot.commissionRecords=[];
    expect(validatedOfflineTradeRecognitions(first.snapshot)).toHaveLength(0);
    expect(stats(first.snapshot).buyer.completedTrades).toBe(1);
  });
  it("rejects a second operation on the same commission and fails closed on conflicting persisted proofs",()=>{
    const first=prepareOwnerOfflineTradeRecognition(seed(),input,NOW);
    const next={...input,operationId:"owner-offline-recognition-second-v1"};
    expect(()=>prepareOwnerOfflineTradeRecognition(first.snapshot,next,NOW)).toThrow("already has recognition");
    const duplicate=structuredClone(first.audit), proof=duplicate.newValue as OwnerOfflineTradeRecognition;
    proof.operationId=next.operationId;proof.inputFingerprint=historicalReconciliationHash(next);duplicate.id=offlineRecognitionAuditId(next.operationId);
    first.snapshot.auditLogs.push(duplicate);
    expect(validatedOfflineTradeRecognitions(first.snapshot)).toHaveLength(0);
  });
  it("rejects changed input on replay",()=>{
    const first=prepareOwnerOfflineTradeRecognition(seed(),input,NOW);
    expect(()=>prepareOwnerOfflineTradeRecognition(first.snapshot,{...input,usdtAmount:"4201"},NOW)).toThrow("operation reuse");
  });
  it("gives the actual completed purchase ownership when the same fee is later linked, without stacking recognition",()=>{
    const first=prepareOwnerOfflineTradeRecognition(seed(),input,NOW);
    const request={...first.snapshot.purchaseRequests[0],id:"actual-later",usdtAmount:"4200",buyerVolumeCredit:undefined};
    first.snapshot.purchaseRequests.push(request);
    Object.assign(first.snapshot.commissionRecords[0],{purchaseRequestId:request.id,listingId:request.listingId,buyerId:"buyer"});
    expect(validatedOfflineTradeRecognitions(first.snapshot)).toHaveLength(0);
    expect(stats(first.snapshot).buyer).toMatchObject({lifetimeCompletedVolumeUsdt:19200,completedTrades:2});
    expect(stats(first.snapshot).seller).toMatchObject({completedTrades:24});
    expect(stats(first.snapshot).seller.totalUsdtVolume).toBeCloseTo(39176.578406,6);
  });
});
