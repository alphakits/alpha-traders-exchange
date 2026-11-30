// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { verifyCommissionBatchTronReceipt } from "./commission-batch-tron-verifier";
import { CANONICAL_TRC20_COMMISSION_WALLET, OFFICIAL_TRON_USDT_CONTRACT } from "./commission-config";
import { tronAddressToHex } from "./wallet-address";
const testWallet = vi.hoisted(() => "THZnuY8LcYsxKhY4CXrEeV7qTuzjMy6F49");
vi.mock("./commission-config", async (original) => ({
  ...await original<typeof import("./commission-config")>(), APPROVED_TRON_CHECKOUT_RECIPIENTS: [testWallet],
}));
afterEach(() => vi.unstubAllGlobals());
it("verifies the exact solidified recipient and refuses a transaction paying two fee destinations on either rail",async()=>{
  const receipt={signature:"b".repeat(64),network:"TRC20" as const,amountMicros:1234567,timestamp:Date.now()-1000};
  const transfer=(address:string)=>({address:tronAddressToHex(OFFICIAL_TRON_USDT_CONTRACT)!.slice(2),
    topics:["ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef","0".repeat(64),"0".repeat(24)+tronAddressToHex(address)!.slice(2)],
    data:BigInt(receipt.amountMicros).toString(16).padStart(64,"0")});
  const logs=[transfer(testWallet)];
  vi.stubGlobal("fetch",vi.fn(async()=>({ok:true,json:async()=>({id:receipt.signature,blockNumber:1,
    blockTimeStamp:receipt.timestamp,receipt:{result:"SUCCESS"},log:logs})})));
  expect((await verifyCommissionBatchTronReceipt(receipt,receipt.timestamp,testWallet)).verified).toBe(true);
  expect((await verifyCommissionBatchTronReceipt(receipt,receipt.timestamp)).verified).toBe(false);
  logs.push(transfer(CANONICAL_TRC20_COMMISSION_WALLET));
  for(const address of [testWallet,CANONICAL_TRC20_COMMISSION_WALLET]){
    expect(await verifyCommissionBatchTronReceipt(receipt,receipt.timestamp,address)).toMatchObject({verified:false,code:"tron_ambiguous_receiving_addresses"});
  }
});
