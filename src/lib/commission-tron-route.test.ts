// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import type { AlphaExchangeDb, CommissionRecord, OnchainCommissionRoute } from "@/types/alpha-exchange";
import { createCommissionCheckoutWorkflow, type CheckoutDeposit } from "./commission-checkout-workflow";
import { readNewTronRoute, routeForNewTrade } from "./commission-tron-route";

const fixtures = vi.hoisted(() => ({
  first: "THZnuY8LcYsxKhY4CXrEeV7qTuzjMy6F49",
  second: "THf6nUy5ffk6iBA2Q8yMzqcnTbv1j7uRoo",
}));
vi.mock("./commission-checkout-destination", () => ({
  approvedTronCheckoutRecipient: (value: string) => [fixtures.first, fixtures.second].includes(value),
}));
const activation = "2026-11-27T00:00:00.000Z";
const createdAt = "2026-11-27T00:00:01.000Z";
const now = Date.parse(createdAt) + 60000;
const route: OnchainCommissionRoute = { version: 2, network: "TRC20", recipient: fixtures.first };
const configure = (recipient: string) => readNewTronRoute({
  ALPHA_EXCHANGE_TRUST_WALLET_TRC20_RECEIVE_ADDRESS: recipient,
  ALPHA_EXCHANGE_TRUST_WALLET_TRC20_ACTIVATED_AT: activation,
});
const fee = (id: string, onchainRoute?: OnchainCommissionRoute): CommissionRecord => ({
  id, sellerId: "synthetic-seller", source: "trade", rate: .01, grossAmount: 1000,
  commissionAmount: 10, createdAt, updatedAt: createdAt, paymentStatus: "pending", onchainRoute,
});
let snapshot: AlphaExchangeDb;
const verifier = vi.fn(async () => ({verified: true}));
const workflow = (legacyRetiredAt?: number) => createCommissionCheckoutWorkflow({
  legacyRetiredAt,
  read: async () => structuredClone(snapshot),
  atomic: async (mutation) => {
    const next = structuredClone(snapshot);
    const result = mutation(next);
    snapshot = next;
    return result;
  }, verify: verifier, destination: () => "legacy-test", now: () => now, random: () => 11,
});
const issue = (network: "TRC20" | "BEP20" = "TRC20") => workflow().issue({ sellerId: "synthetic-seller", network });
const state = () => workflow().state("synthetic-seller");
const reconcile = (...deposits: CheckoutDeposit[]) => workflow().reconcile({ deposits, deadline: now + 90_000 });
beforeEach(() => {
  verifier.mockClear();
  snapshot = {users:[{id:"synthetic-seller",sellerStatus:"approved_seller"}], commissionRecords:[fee("new",route)],
    notifications:[], auditLogs:[]} as unknown as AlphaExchangeDb;
});
it("requires an approved checksummed public address and both settings; the activation millisecond is excluded",()=>{
  expect(readNewTronRoute({})).toBeUndefined();
  expect(() => configure(fixtures.first.slice(0,-1) + "x")).toThrow();
  expect(() => readNewTronRoute({ALPHA_EXCHANGE_TRUST_WALLET_TRC20_RECEIVE_ADDRESS:fixtures.first})).toThrow();
  expect(routeForNewTrade(activation,configure(fixtures.first))).toBeUndefined();
  expect(routeForNewTrade(createdAt,configure(fixtures.first))).toEqual(route);
});
it("preserves unmarked fees created before or after activation, and all historical amount reservations",async()=>{
  snapshot.commissionRecords=[{...fee("old"),paymentReservedExpectedAmounts:[10.000001],paymentExpectedAmount:10.000002}];
  expect((await state()).allowedNewNetworks).toBeUndefined();
  const issued=await issue("BEP20");
  expect(issued.onchainRoute).toBeUndefined();
  expect(snapshot.commissionRecords[0].paymentExpectedAmount).toBe(10.000002);
  expect(snapshot.commissionRecords[0].paymentReservedExpectedAmounts).toContain(10.000001);
});
it("refuses merged cohorts, malformed routes, and differently pinned wallets before issuing instructions",async()=>{
  for(const other of [undefined,{...route,recipient:fixtures.second},{...route,version:3} as unknown as OnchainCommissionRoute]){
    snapshot.commissionRecords=[fee("one",route),fee("two",other)];
    expect((await state()).allowedNewNetworks).toEqual([]);
    await expect(issue()).rejects.toThrow("checkout_route_review_required");
    expect(snapshot.auditLogs).toHaveLength(0);
  }
});
it("pins the original address on retry and never adds a second network to a v2 checkout",async()=>{
  await expect(issue("BEP20")).rejects.toThrow("invalid_network");
  const first=await issue();
  expect(first.onchainRoute).toEqual(route);
  expect((await issue()).id).toBe(first.id);
  expect((await state()).canChangeNetwork).toBe(false);
  await expect(workflow().issue({sellerId:"synthetic-seller",network:"BEP20",currentCheckoutId:first.id})).rejects.toThrow("payment_in_progress");
});
it("rejects cross-recipient, untagged and private claims and settles the exact issued invoice only once",async()=>{
  const issued=await issue();
  const deposit: CheckoutDeposit={network:"TRC20",signature:"a".repeat(64),amountMicros:issued.expectedMicros,timestamp:now,recipient:fixtures.first};
  for(const wrong of [{...deposit,recipient:undefined},{...deposit,recipient:fixtures.second},{...deposit,signature:"binance-deposit:1"}]){
    expect((await reconcile(wrong)).verified).toBe(0);
  }
  expect(verifier).not.toHaveBeenCalled();
  const outcomes=await Promise.all([reconcile(deposit),reconcile(deposit)]);
  expect(outcomes.reduce((sum,row)=>sum+row.verified,0)).toBe(1);
  expect(verifier).toHaveBeenCalledWith(deposit,Date.parse(issued.createdAt),route);
  expect(snapshot.commissionRecords[0]).toMatchObject({paymentStatus:"paid",recipientWalletAddress:fixtures.first});
  expect(snapshot.auditLogs.filter(row=>row.id===issued.id+":settled")).toHaveLength(1);
});
it("holds a receipt reported with the same identifier at two different destinations",async()=>{
  const issued=await issue();
  const deposit: CheckoutDeposit={network:"TRC20",signature:"d".repeat(64),amountMicros:issued.expectedMicros,timestamp:now,recipient:fixtures.first};
  expect((await reconcile(deposit,{...deposit,recipient:fixtures.second})).reviewReasons.conflicting_receipt).toBe(1);
  expect(verifier).not.toHaveBeenCalled();
  expect(snapshot.commissionRecords[0].paymentStatus).toBe("pending");
});

it("retiring the original instructions keeps a pre-existing fee visible as history and never issues or returns a pay destination",async()=>{
  const cutoff = now + 1000;
  snapshot.commissionRecords=[fee("old")];
  const original=await issue();
  const retired=workflow(cutoff);
  expect(await retired.state("synthetic-seller")).toMatchObject({legacyPaymentInstructionsRetired:true,checkout:null,status:"ready",
    allowedNewNetworks:[],canChangeNetwork:false,pendingCount:1});
  await expect(retired.issue({sellerId:"synthetic-seller",network:"TRC20"})).rejects.toThrow("legacy_payment_instructions_retired");
  const late:CheckoutDeposit={network:"TRC20",signature:"d".repeat(64),timestamp:cutoff,amountMicros:original.expectedMicros};
  expect((await retired.reconcile({deposits:[late],deadline:now+60000})).verified).toBe(0);
  expect((await retired.reconcile({deposits:[{...late,timestamp:now}],deadline:now+60000})).verified).toBe(1);
  expect(snapshot.commissionRecords[0].paymentStatus).toBe("paid");
});
it("an active retirement holds unissued historical and unbound carry-forward balances and permits a pinned fee",async()=>{
  const retired=workflow(now);
  for(const source of ["trade","tolerance_carry_forward"] as const){
    snapshot.commissionRecords=[{...fee("held"),source}];
    expect((await retired.state("synthetic-seller")).allowedNewNetworks).toEqual([]);
    await expect(retired.issue({sellerId:"synthetic-seller",network:"BEP20"})).rejects.toThrow("legacy_payment_instructions_retired");
  }
  snapshot.commissionRecords=[{...fee("admin",route),source:"admin_manual"}];
  expect((await retired.issue({sellerId:"synthetic-seller",network:"TRC20"})).onchainRoute).toEqual(route);
});
