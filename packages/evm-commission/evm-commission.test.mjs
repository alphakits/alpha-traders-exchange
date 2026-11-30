import test from "node:test";
import assert from "node:assert/strict";
import { createMPT } from "@ethereumjs/mpt";
import { RLP } from "@ethereumjs/rlp";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { APPROVED_EVM_RECIPIENT, createEvmCommissionAdapter, validEvmRoute } from "./evm-commission.mjs";
import { TRANSFER, checkedReceipts, header } from "./evm-block.mjs";

const now = 1_800_000_000_000;
const token = { ERC20: "0xdac17f958d2ee523a2206206994597c13d831ec7", BEP20: "0x55d398326f99059ff775485246999027b3197955" };
const hash = n => "0x" + n.toString(16).padStart(64,"0");
const hx = n => "0x" + n.toString(16);
const bytes = s => Buffer.from(s.slice(2), "hex");
const addressTopic = s => "0x" + "0".repeat(24) + s.slice(2).toLowerCase();
async function blockFixture(network, n, rows = []) {
  const logs = rows.map((row,i) => ({
    address: row.contract ?? token[network], topics: [TRANSFER, hash(21), addressTopic(row.to ?? APPROVED_EVM_RECIPIENT)],
    data: hash(row.units ?? (network === "ERC20" ? 3_250_000n : 3_250_000_000_000_000_000n)),
    blockNumber:hx(n), blockHash:hash(n), transactionHash:hash(999), transactionIndex:"0x0", logIndex:hx(i), removed:false,
  }));
  const bloom = Buffer.alloc(256);
  for (const log of logs) for (const data of [log.address,...log.topics]) {
    const words = Buffer.from(keccak_256(bytes(data)));
    for (let k=0;k<3;k++) { const pos=words.readUInt16BE(2*k)%2048; bloom[255-Math.floor(pos/8)] |= 2**(pos%8); }
  }
  const logsBloom = "0x"+bloom.toString("hex");
  const receipts = logs.length ? [{ blockNumber:hx(n), blockHash:hash(n), transactionHash:hash(999), transactionIndex:"0x0",
    status:"0x1", type:"0x2", cumulativeGasUsed:"0x5208", logsBloom, logs }] : [];
  const trie = await createMPT({ useKeyHashing:false });
  if (receipts.length) {
    const payload=RLP.encode([1,21000,bloom,logs.map(l=>[bytes(l.address),l.topics.map(bytes),bytes(l.data)])]);
    await trie.put(RLP.encode(0),Buffer.concat([Buffer.from([2]),payload]));
  }
  return { block: { number:hx(n), hash:hash(n), parentHash:hash(n-1), timestamp:hx(now/1000 - 10+n-100),
    logsBloom, transactions:receipts.map(r=>r.transactionHash), receiptsRoot:"0x"+Buffer.from(trie.root()).toString("hex") },receipts };
}
async function rig(network,rows=[{}]) {
  let head = 100;
  const blocks = new Map([[100,await blockFixture(network,100)],[101,await blockFixture(network,101,rows)],[102,await blockFixture(network,102)]]);
  const make = name => ({operator:name,host:name+".example",calls:[],fault:null, async request(m,p) {
    this.calls.push([m,p]);if(this.fault){const override=this.fault(m,p);if(override!==undefined)return override;}
    if(m==="eth_chainId")return network==="ERC20"?"0x1":"0x38";
    const n=p[0]==="finalized"?head:Number(BigInt(p[0]));
    return structuredClone(m==="eth_getBlockByNumber"?blocks.get(n).block:blocks.get(n).receipts);
  }});
  const primary=make("primary"),witness=make("witness");
  const api=createEvmCommissionAdapter(primary,witness,{now:()=>now});
  const route=await api.issueRoute(network);
  return {primary,witness,api,route,blocks,setHead:n=>{head=n;}};
}

for (const network of ["ERC20","BEP20"]) test(network+" verifies canonical fractional USDT, accumulates pages and binds the receipt",async()=>{
  const {api,route,setHead,primary}=await rig(network);
  assert.equal(validEvmRoute(route),true);
  setHead(102);
  const first=await api.scanPage(route,null,2);
  assert.equal(first.status,"partial");assert.equal(first.coverage,null);assert.equal(first.staged.length,1);
  const observation=first.staged[0];
  assert.equal(observation.amountMicros,3_250_000);
  assert.equal((await api.verify(route,observation,first.coverage,3_250_000,now-20_000)).verified,false);
  const final=await api.scanPage(route,first.cursor,2);
  assert.equal(final.status,"complete");
  const verified=await api.verify(route,observation,final.coverage,3_250_000,now-20_000);
  assert.equal(verified.verified,true);assert.equal(verified.transfer.receiptKey,`evm:${route.chainId}:${hash(999).slice(2)}`);
  for(const [amount,time] of [[3_250_001,now-20_000],[3_250_000,now]])assert.equal((await api.verify(route,observation,final.coverage,amount,time)).verified,false);
  assert.equal((await api.verify(route,{...observation,chainId:999},final.coverage,3_250_000,now-20_000)).verified,false);
  assert.equal((await api.verify(route,observation,{...final.coverage,throughHash:hash(7)},3_250_000,now-20_000)).verified,false);
  assert.equal(JSON.stringify(primary.calls).toLowerCase().includes(APPROVED_EVM_RECIPIENT.toLowerCase()),false);
});

test("a pruned or altered receipt set cannot masquerade as a complete empty window",async()=>{
  const {api,route,primary,witness,setHead,blocks}=await rig("BEP20");setHead(101);
  primary.fault=m=>m==="eth_getBlockReceipts"?[]:undefined;
  const validFallback=await api.scanPage(route);assert.equal(validFallback.staged.length,1);
  witness.fault=m=>m==="eth_getBlockReceipts"?[]:undefined;
  assert.deepEqual(await api.scanPage(route),{status:"unavailable",staged:[],cursor:null,coverage:null});
  const raw=structuredClone(blocks.get(101).receipts);raw[0].logs[0].data=hash(3n);
  await assert.rejects(checkedReceipts(header(blocks.get(101).block),raw),/receipt_root_mismatch/);
});
test("chain disagreement, stale finality, corrupted checkpoint and an unapproved recipient fail closed",async()=>{
  const {api,route,primary,setHead,blocks}=await rig("ERC20");setHead(102);
  const part=await api.scanPage(route,null,1);
  assert.equal((await api.scanPage(route,{...part.cursor,previousHash:hash(3)})).status,"unavailable");
  assert.equal((await api.scanPage({...route,recipient:"0x"+"99".repeat(20)})).status,"unavailable");
  primary.fault=m=>m==="eth_chainId"?"0x38":undefined;
  assert.equal((await api.scanPage(route)).status,"unavailable");
  primary.fault=(m,p)=>m==="eth_getBlockByNumber"&&p[0]==="finalized"?{...blocks.get(102).block,timestamp:"0x1"}:undefined;
  assert.equal((await api.scanPage(route)).status,"unavailable");
});
test("wrong tokens, wrong recipients, and split legacy plus new recipients never credit the new fee",async()=>{
  for(const rows of [[{contract:"0x"+"33".repeat(20)}],[{to:"0x"+"22".repeat(20)}],
    [{},{to:"0x7088a120cde7351dbf3e7831a9da3f74058c89a0"}],[{units:3250000000000000001n}]]) {
    const {api,route,setHead}=await rig("BEP20",rows);setHead(101);
    const page=await api.scanPage(route);assert.equal(page.status,"complete");assert.deepEqual(page.staged,[]);
  }
});
