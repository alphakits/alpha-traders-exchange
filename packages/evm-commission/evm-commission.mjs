import { TRANSFER, bloomMayContain, checkedReceipts, fixedHex, header, quantity, toHex } from "./evm-block.mjs";

export const APPROVED_EVM_RECIPIENT = "0x0392a8E26894FA0cF6fAC4E74b8009E3860cf4FF";
const CHAINS = Object.freeze({
  BEP20: { chainId: 56, tokenContract: "0x55d398326f99059ff775485246999027b3197955", decimals: 18,
    maxFinalityAgeSeconds: 120, legacyRecipient: "0x7088a120cde7351dbf3e7831a9da3f74058c89a0" },
  ERC20: { chainId: 1, tokenContract: "0xdac17f958d2ee523a2206206994597c13d831ec7", decimals: 6,
    maxFinalityAgeSeconds: 1800, legacyRecipient: null },
});
const addressTopic = address => "0x" + "0".repeat(24) + fixedHex(address, 20).slice(2);
const valueKey = (chainId, txHash) => "evm:" + chainId + ":" + fixedHex(txHash, 32).slice(2);
function safeNumber(value) { return Number.isSafeInteger(value) && value >= 0; }

export function validEvmRoute(route) {
  if (!route || route.version !== 3 || !Object.hasOwn(CHAINS, route.network)) return false;
  const chain = CHAINS[route.network];
  return route.chainId === chain.chainId && route.tokenContract === chain.tokenContract && route.decimals === chain.decimals
    && route.recipient === APPROVED_EVM_RECIPIENT && safeNumber(route.fromBlock) && /^0x[0-9a-f]{64}$/.test(route.fromBlockHash);
}

export function httpsEvmRpc(operator, endpoint, headers = {}) {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password || !operator) throw Error("invalid_rpc_configuration");
  return {
    operator, host: url.hostname,
    async request(method, params) {
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
      const controller = new AbortController();
      const signal = controller.signal;
      const deadline = Date.now() + 10_000;
      const timer = setTimeout(() => controller.abort(), 10_000);
      const mayRetry = ["eth_chainId", "eth_getBlockByNumber", "eth_getBlockReceipts"].includes(method);
      let rejectOnAbort;
      const aborted = new Promise((_, reject) => {
        rejectOnAbort = () => reject(Error("rpc_unavailable"));
        signal.addEventListener("abort", rejectOnAbort, { once: true });
      });
      const read = async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          if (signal.aborted) throw Error("rpc_unavailable");
          const response = await fetch(url, {
            method: "POST", redirect: "error", cache: "no-store", signal,
            headers: { ...headers, "Content-Type": "application/json" }, body,
          });
          // Public nodes can briefly rate-limit a valid read. Retry only the
          // same observation once, within its original deadline. Verification
          // still requires both operators and the complete canonical receipt.
          if (response.status === 429 && mayRetry && attempt === 0) {
            if (response.body) void response.body.cancel().catch(() => {});
            const retryAfter = response.headers.get("Retry-After");
            const providerDelay = retryAfter && /^\d+(?:\.\d+)?$/.test(retryAfter.trim())
              ? Number(retryAfter) * 1000 : retryAfter ? Date.parse(retryAfter) - Date.now() : 0;
            const delay = Math.max(1000, Number.isFinite(providerDelay) ? providerDelay : 0);
            if (signal.aborted || delay >= deadline - Date.now()) throw Error("rpc_unavailable");
            await new Promise((resolve, reject) => {
              const onAbort = () => { clearTimeout(wait); reject(Error("rpc_unavailable")); };
              const wait = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, delay);
              signal.addEventListener("abort", onAbort, { once: true });
            });
            continue;
          }
          if (!response.ok) throw Error("rpc_unavailable");
          const data = await response.json();
          if (signal.aborted || !data || typeof data !== "object" || data.error || data.id !== 1
            || data.jsonrpc !== "2.0" || !Object.hasOwn(data, "result")) throw Error("rpc_unavailable");
          return data.result;
        }
        throw Error("rpc_unavailable");
      };
      try { return await Promise.race([read(), aborted]); }
      finally { clearTimeout(timer); signal.removeEventListener("abort", rejectOnAbort); }
    },
  };
}

function sameHeader(a, b) {
  return a.number === b.number && a.hash === b.hash && a.parentHash === b.parentHash && a.timestamp === b.timestamp
    && a.logsBloom === b.logsBloom && a.receiptsRoot === b.receiptsRoot && a.transactions.length === b.transactions.length
    && a.transactions.every((hash, i) => b.transactions[i] === hash);
}

function transfers(route, block, receipts) {
  const beneficiary = addressTopic(route.recipient);
  const legacy = CHAINS[route.network].legacyRecipient;
  const previousBeneficiary = legacy ? addressTopic(legacy) : null;
  const observations = [];
  for (const receipt of receipts) {
    if (receipt.status !== 1) continue;
    let amount = 0n;
    let alsoLegacy = false;
    const logIndices = [];
    for (const log of receipt.logs) {
      if (log.address !== route.tokenContract || log.topics.length !== 3 || log.topics[0] !== TRANSFER || log.data.length !== 32) continue;
      const value = BigInt("0x" + log.data.toString("hex"));
      if (!value) continue;
      if (log.topics[2] === previousBeneficiary) alsoLegacy = true;
      if (log.topics[2] === beneficiary) { amount += value; logIndices.push(log.index); }
    }
    if (!logIndices.length || alsoLegacy) continue;
    const divisor = 10n ** BigInt(route.decimals - 6);
    if (amount % divisor || amount / divisor > BigInt(Number.MAX_SAFE_INTEGER)) continue;
    observations.push({
      network: route.network, chainId: route.chainId, tokenContract: route.tokenContract, recipient: route.recipient,
      signature: receipt.hash, receiptKey: valueKey(route.chainId, receipt.hash), logIndices,
      eventKeys: logIndices.map(index => valueKey(route.chainId, receipt.hash) + ":" + index),
      blockNumber: block.number, blockHash: block.hash, timestamp: block.timestamp * 1000, amountMicros: Number(amount / divisor),
    });
  }
  return observations;
}

export function createEvmCommissionAdapter(primary, witness, options = {}) {
  if (!primary || !witness || !primary.operator || !witness.operator || primary.operator === witness.operator
    || !primary.host || !witness.host || primary.host === witness.host) throw Error("independent_rpc_operators_required");
  const nodes = [primary, witness];
  const now = options.now ?? Date.now;
  const read = (node, tag) => node.request("eth_getBlockByNumber", [tag, false]).then(header);

  async function canonical(number) {
    const blocks = await Promise.all(nodes.map(node => read(node, toHex(number))));
    if (!sameHeader(blocks[0], blocks[1]) || blocks[0].number !== number) throw Error("canonical_header_disagreement");
    return blocks[0];
  }
  async function finalized(network) {
    const chain = CHAINS[network];
    if (!Object.hasOwn(CHAINS, network)) throw Error("unsupported_chain");
    const ids = await Promise.all(nodes.map(node => node.request("eth_chainId", []).then(quantity)));
    if (ids.some(id => id !== chain.chainId)) throw Error("wrong_chain");
    const tips = await Promise.all(nodes.map(node => read(node, "finalized")));
    const ageLimit = chain.maxFinalityAgeSeconds;
    if (tips.some(tip => now()/1000 - tip.timestamp > ageLimit || tip.timestamp > now()/1000 + 60)) throw Error("stale_finality");
    const n = Math.min(...tips.map(tip => tip.number));
    const tip = await canonical(n);
    if (tips.some(t => t.number === n && !sameHeader(t, tip))) throw Error("finality_disagreement");
    return tip;
  }
  async function observationsFor(route, block) {
    if (![route.tokenContract, TRANSFER, addressTopic(route.recipient)].every(term => bloomMayContain(block.logsBloom, term))) return [];
    for (const node of nodes) {
      try {
        const raw = await node.request("eth_getBlockReceipts", [toHex(block.number)]);
        return transfers(route, block, await checkedReceipts(block, raw));
      } catch { /* The fallback must reproduce the same independently witnessed receipt root. */ }
    }
    throw Error("receipt_coverage_unavailable");
  }
  async function issueRoute(network) {
    const tip = await finalized(network);
    const chain = CHAINS[network];
    return { version: 3, network, chainId: chain.chainId, tokenContract: chain.tokenContract, decimals: chain.decimals,
      recipient: APPROVED_EVM_RECIPIENT, fromBlock: tip.number, fromBlockHash: tip.hash };
  }
  function routeKey(r) { return [r.version, r.chainId, r.recipient, r.tokenContract, r.fromBlock, r.fromBlockHash].join(":"); }

  // The caller stores each cursor and its staged observations atomically using compare-and-swap.
  // Partially covered windows cannot authorize payment.
  async function scanPage(route, cursor = null, maxBlocks = 32) {
    try {
      if (!validEvmRoute(route) || !Number.isInteger(maxBlocks) || maxBlocks < 1 || maxBlocks > 128) throw Error("invalid_scan");
      const scope = routeKey(route);
      const tip = await finalized(route.network);
      if (cursor && (cursor.scope !== scope || !safeNumber(cursor.nextBlock) || cursor.nextBlock <= route.fromBlock ||
        !/^0x[0-9a-f]{64}$/.test(cursor.previousHash))) throw Error("invalid_cursor");
      const next = cursor?.nextBlock ?? route.fromBlock;
      if (tip.number < next - 1 || tip.number < route.fromBlock) throw Error("finality_behind_checkpoint");
      const base = await canonical(cursor ? next - 1 : route.fromBlock);
      if (base.hash !== (cursor?.previousHash ?? route.fromBlockHash)) throw Error("checkpoint_hash_mismatch");
      const last = Math.min(tip.number, next + maxBlocks - 1);
      const staged = [];
      let previousHash = cursor?.previousHash ?? base.parentHash;
      for (let start = next; start <= last; start += 6) {
        const heights = Array.from({ length: Math.min(6, last - start + 1) }, (_, i) => start + i);
        const blocks = await Promise.all(heights.map(n => n === base.number ? base : canonical(n)));
        for (const block of blocks) {
          if (block.parentHash !== previousHash || (block.number === tip.number && block.hash !== tip.hash)) throw Error("chain_discontinuity");
          previousHash = block.hash;
        }
        const pages = await Promise.all(blocks.map(block => observationsFor(route, block)));
        staged.push(...pages.flat());
      }
      const nextCursor = { scope, nextBlock: last + 1, previousHash };
      return {
        status: last === tip.number ? "complete" : "partial", staged, cursor: nextCursor,
        coverage: last === tip.number ? { scope, throughBlock: tip.number, throughHash: tip.hash } : null,
      };
    } catch { return { status: "unavailable", staged: [], cursor: null, coverage: null }; }
  }
  // Only the private durable scan store may provide this coverage and staged observation.
  async function verify(route, observation, coverage, expectedMicros, earliestMs) {
    try {
      if (!validEvmRoute(route) || !coverage || coverage.scope !== routeKey(route) || !safeNumber(coverage.throughBlock)
        || !safeNumber(observation?.blockNumber) || observation.blockNumber < route.fromBlock || observation.blockNumber > coverage.throughBlock
        || !safeNumber(expectedMicros) || !expectedMicros || !safeNumber(earliestMs)) return { verified: false, pending: true };
      const tip = await finalized(route.network);
      if (tip.number < coverage.throughBlock) return { verified: false, pending: true };
      const [anchor, covered, block] = await Promise.all([canonical(route.fromBlock), canonical(coverage.throughBlock), canonical(observation.blockNumber)]);
      if (anchor.hash !== route.fromBlockHash || covered.hash !== coverage.throughHash || block.hash !== observation.blockHash) return { verified: false, pending: true };
      const candidates = await observationsFor(route, block);
      const match = candidates.find(x => x.receiptKey === observation.receiptKey && x.signature === observation.signature
        && x.network === observation.network && x.chainId === observation.chainId && x.recipient === observation.recipient
        && x.timestamp === observation.timestamp && x.tokenContract === observation.tokenContract
        && x.amountMicros === observation.amountMicros && x.amountMicros === expectedMicros && x.timestamp >= earliestMs
        && x.logIndices.length === observation.logIndices?.length && x.logIndices.every((index, i) => index === observation.logIndices[i])
        && x.eventKeys.length === observation.eventKeys?.length && x.eventKeys.every((key, i) => key === observation.eventKeys[i]));
      return match ? { verified: true, pending: false, transfer: match } : { verified: false, pending: false };
    } catch { return { verified: false, pending: true }; }
  }
  return { issueRoute, scanPage, verify };
}
