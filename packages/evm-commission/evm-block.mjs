import { createMPT } from "@ethereumjs/mpt";
import { RLP } from "@ethereumjs/rlp";
import { keccak_256 } from "@noble/hashes/sha3.js";

export const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export function fixedHex(value, bytes) {
  if (typeof value !== "string" || value.length !== bytes * 2 + 2 || !/^0x[0-9a-f]+$/i.test(value)) throw Error("invalid_rpc_hex");
  return value.toLowerCase();
}
function dataBytes(value) {
  if (typeof value !== "string" || !/^0x(?:[a-f0-9]{2})*$/i.test(value)) throw Error("invalid_log_data");
  return Buffer.from(value.slice(2), "hex");
}
export function quantity(value) {
  if (typeof value !== "string" || !/^0x(?:0|[1-9a-f][a-f0-9]{0,15})$/i.test(value)) throw Error("invalid_rpc_quantity");
  const n = Number(BigInt(value));
  if (!Number.isSafeInteger(n)) throw Error("unsafe_integer");
  return n;
}
export const toHex = n => "0x" + n.toString(16);
export function header(raw) {
  if (!raw || !Array.isArray(raw.transactions)) throw Error("missing_block");
  const transactions = raw.transactions.map(tx => fixedHex(tx, 32));
  if (new Set(transactions).size !== transactions.length) throw Error("duplicate_transaction");
  return {
    number: quantity(raw.number), timestamp: quantity(raw.timestamp), hash: fixedHex(raw.hash, 32),
    parentHash: fixedHex(raw.parentHash, 32), receiptsRoot: fixedHex(raw.receiptsRoot, 32),
    logsBloom: fixedHex(raw.logsBloom, 256), transactions,
  };
}
export function bloomMayContain(bloom, value) {
  const bytes = dataBytes(bloom);
  const hashed = keccak_256(dataBytes(value));
  for (let i = 0; i < 6; i += 2) {
    const bit = ((hashed[i] << 8) | hashed[i + 1]) & 2047;
    if ((bytes[255 - (bit >> 3)] & (1 << (bit & 7))) === 0) return false;
  }
  return true;
}

export async function checkedReceipts(block, rawReceipts) {
  if (!Array.isArray(rawReceipts) || rawReceipts.length !== block.transactions.length) throw Error("incomplete_receipts");
  const trie = await createMPT({ useKeyHashing: false });
  const ordered = [...rawReceipts].sort((a, b) => quantity(a.transactionIndex) - quantity(b.transactionIndex));
  const receipts = [];
  let nextLogIndex = 0;
  for (let i = 0; i < ordered.length; i++) {
    const r = ordered[i];
    if (quantity(r.transactionIndex) !== i || fixedHex(r.transactionHash, 32) !== block.transactions[i]
      || fixedHex(r.blockHash, 32) !== block.hash || quantity(r.blockNumber) !== block.number || !Array.isArray(r.logs)) throw Error("inconsistent_receipt");
    const status = quantity(r.status);
    const type = quantity(r.type ?? "0x0");
    if (status > 1 || type > 127 || (!status && r.logs.length)) throw Error("unsupported_receipt");
    const encodedLogs = [];
    const logs = [];
    for (const log of r.logs) {
      if (!Array.isArray(log.topics) || log.topics.length > 4 || log.removed !== false ||
        quantity(log.transactionIndex) !== i || quantity(log.blockNumber) !== block.number || fixedHex(log.transactionHash, 32) !== block.transactions[i] ||
        fixedHex(log.blockHash, 32) !== block.hash || quantity(log.logIndex) !== nextLogIndex) throw Error("inconsistent_log");
      const address = fixedHex(log.address, 20);
      const topics = log.topics.map(t => fixedHex(t, 32));
      const data = dataBytes(log.data);
      encodedLogs.push([dataBytes(address), topics.map(dataBytes), data]);
      logs.push({ address, topics, data, index: nextLogIndex++ });
    }
    const encoded = RLP.encode([status, quantity(r.cumulativeGasUsed), dataBytes(fixedHex(r.logsBloom, 256)), encodedLogs]);
    await trie.put(RLP.encode(i), type ? Buffer.concat([Buffer.from([type]), encoded]) : encoded);
    receipts.push({ hash: block.transactions[i], status, logs });
  }
  if ("0x" + Buffer.from(trie.root()).toString("hex") !== block.receiptsRoot) throw Error("receipt_root_mismatch");
  return receipts;
}
