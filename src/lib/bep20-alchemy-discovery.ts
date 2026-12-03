import "server-only";
import { BSC_USDT_CONTRACT, CANONICAL_BEP20_COMMISSION_WALLET } from "./commission-config";
import type { CommissionDeposit, DepositScan, DepositScanProgress } from "./commission-deposit-discovery";

type Header = { height: number; seconds: number };
type ChainHeader = Header & { hash: string };
type Cut = { before: Header; after: Header };
export type AlchemyScanProgress = { since: number; until: number; first: Cut; past: Cut; next?: number; retryAt?: number };

const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const DESTINATION_TOPIC = "0x" + "0".repeat(24) + CANONICAL_BEP20_COMMISSION_WALLET.slice(2);
const ADDRESS = /^0x[\da-f]{40}$/i;
const HASH = /^0x[\da-f]{64}$/i;
const HEX = /^0x[\da-f]{1,64}$/i;
const PAGE_SIZE = 1000;
const MAX_PAGES = 5;
const MAX_HEADER_ROUNDS = 30;
const quantity = (n: number) => "0x" + n.toString(16);
const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const invalid = () => new Error("bep20_alchemy_invalid_response");

function hexNumber(value: unknown) {
  if (typeof value !== "string" || !HEX.test(value)) throw invalid();
  const number = Number(BigInt(value));
  if (!Number.isSafeInteger(number)) throw invalid();
  return number;
}

class AlchemyRateLimit extends Error {
  readonly retryAt: number;
  constructor(retryAfter: string | null) {
    super("bep20_alchemy_http_429");
    const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 3;
    this.retryAt = Date.now() + Math.min(3600, Math.max(1, seconds)) * 1000;
  }
}

function reader(key: string) {
  if (!/^[\w-]{1,200}$/.test(key)) throw new Error("bep20_alchemy_key_invalid");
  const url = "https://bnb-mainnet.g.alchemy.com/v2/" + key;
  const signal = AbortSignal.timeout(12_000);
  async function rpc(method: string, params: unknown[]): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(url, { method: "POST", cache: "no-store", redirect: "error", signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    } catch { throw new Error("bep20_alchemy_unavailable"); }
    if (response.status === 429) throw new AlchemyRateLimit(response.headers.get("Retry-After"));
    if (!response.ok) throw new Error("bep20_alchemy_http_" + response.status);
    let payload: unknown;
    try { payload = await response.json(); } catch { throw invalid(); }
    if (!object(payload) || payload.jsonrpc !== "2.0" || payload.id !== 1) throw invalid();
    if (object(payload.error) && payload.error.code === 429) throw new AlchemyRateLimit(response.headers.get("Retry-After"));
    if ("error" in payload || !("result" in payload)) throw invalid();
    return payload.result;
  }
  const headers = new Map<number | "latest", Promise<ChainHeader>>();
  function header(height: number | "latest"): Promise<ChainHeader> {
    let pending = height === "latest" ? undefined : headers.get(height);
    if (!pending) {
      pending = rpc("eth_getBlockByNumber", [height === "latest" ? height : quantity(height), false]).then(row => {
        if (!object(row) || typeof row.hash !== "string" || !HASH.test(row.hash)) throw invalid();
        const block = { height: hexNumber(row.number), seconds: hexNumber(row.timestamp), hash: row.hash.toLowerCase() };
        if ((height !== "latest" && height !== block.height) || !Number.isSafeInteger(block.seconds * 1000)) throw invalid();
        return block;
      });
      if (height !== "latest") headers.set(height, pending);
    }
    return pending;
  }
  return { rpc, header };
}

type Reader = ReturnType<typeof reader>;
const isClosed = (cut: Cut) => cut.after.height - cut.before.height === 1;
function validCut(cut: Cut | undefined, target: number) {
  if (!cut || !cut.before || !cut.after) return false;
  const { before, after } = cut;
  return [before.height, before.seconds, after.height, after.seconds].every(Number.isSafeInteger)
    && before.height >= -1 && before.height < after.height && before.seconds < target && after.seconds >= target
    && (before.height === -1 ? before.seconds === -1 : before.seconds >= 0);
}

// Seek the first block at or after the target second. Interpolation only selects
// a probe; two verified adjacent heights are required to establish each cut.
async function narrow(cut: Cut, target: number, api: Reader, round: number) {
  if (isClosed(cut)) return;
  const { before, after } = cut;
  let probe: number;
  if (after.seconds === target) probe = after.height - 1;
  else if (before.seconds === target - 1 && before.height >= 0) probe = before.height + 1;
  else if (round % 3 === 0) probe = Math.floor((before.height + after.height) / 2);
  else if (before.height < 0) probe = after.height - Math.max(1, (after.seconds - target) * 2);
  else probe = before.height + Math.round((target - before.seconds) / (after.seconds - before.seconds) * (after.height - before.height));
  if (probe <= before.height || probe >= after.height) probe = Math.floor((before.height + after.height) / 2);
  const mid = await api.header(probe);
  if (mid.seconds < before.seconds || mid.seconds > after.seconds) throw invalid();
  const point: Header = { height: mid.height, seconds: mid.seconds };
  if (mid.seconds < target) cut.before = point;
  else cut.after = point;
}

type Event = { hash: string; id: string; payer: string; units: bigint; block: number; timestamp: number };
function transfer(value: unknown, from: number, to: number, since: number, until: number): Event {
  if (!object(value) || !object(value.rawContract) || !object(value.metadata)) throw invalid();
  const { hash, uniqueId, category, rawContract, metadata } = value;
  const block = hexNumber(value.blockNum);
  const timestamp = typeof metadata.blockTimestamp === "string" ? Date.parse(metadata.blockTimestamp) : NaN;
  if (category !== "erc20" || typeof hash !== "string" || !HASH.test(hash)
    || typeof uniqueId !== "string" || uniqueId.length > 200 || !uniqueId.toLowerCase().startsWith(hash.toLowerCase() + ":") || uniqueId.length <= hash.length + 1
    || typeof value.to !== "string" || value.to.toLowerCase() !== CANONICAL_BEP20_COMMISSION_WALLET
    || typeof value.from !== "string" || !ADDRESS.test(value.from)
    || typeof rawContract.address !== "string" || rawContract.address.toLowerCase() !== BSC_USDT_CONTRACT
    || hexNumber(rawContract.decimal) !== 18 || typeof rawContract.value !== "string" || !HEX.test(rawContract.value)
    || block < from || block > to || !Number.isSafeInteger(timestamp) || timestamp < since || timestamp > until) throw invalid();
  return { hash: hash.toLowerCase(), id: uniqueId.toLowerCase(), payer: value.from.toLowerCase(), units: BigInt(rawContract.value), block, timestamp };
}

function deposits(events: Event[]): CommissionDeposit[] {
  const transfers = new Set<string>();
  const totals = new Map<string, Event>();
  for (const event of events) {
    if (transfers.has(event.id)) throw invalid();
    transfers.add(event.id);
    const total = totals.get(event.hash);
    if (!total) totals.set(event.hash, { ...event });
    else {
      if (event.block !== total.block || event.timestamp !== total.timestamp) throw invalid();
      total.units += event.units;
      if (total.payer !== event.payer) total.payer = "";
    }
  }
  const result: CommissionDeposit[] = [];
  for (const event of totals.values()) {
    const divisor = BigInt(1_000_000_000_000);
    const micros = event.units / divisor;
    if (event.units % divisor !== BigInt(0) || micros <= BigInt(0) || micros > BigInt(Number.MAX_SAFE_INTEGER)) continue;
    result.push({ network: "BEP20", signature: event.hash, payer: event.payer, timestamp: event.timestamp, amountMicros: Number(micros) });
  }
  return result;
}

// A page may end halfway through a block. Reading its canonical logs avoids
// expiring page keys and preserves a transaction spanning the pagination edge.
async function wholeBlock(api: Reader, height: number, since: number, until: number) {
  const tag = quantity(height);
  const [block, rows] = await Promise.all([api.header(height), api.rpc("eth_getLogs", [{
    fromBlock: tag, toBlock: tag, address: BSC_USDT_CONTRACT, topics: [TRANSFER_TOPIC, null, DESTINATION_TOPIC],
  }])]);
  const timestamp = block.seconds * 1000;
  if (!Array.isArray(rows) || rows.length >= 10_000 || timestamp < since || timestamp > until) throw invalid();
  return rows.map((row): Event => {
    if (!object(row) || row.removed !== false || typeof row.address !== "string" || row.address.toLowerCase() !== BSC_USDT_CONTRACT
      || typeof row.blockHash !== "string" || row.blockHash.toLowerCase() !== block.hash
      || hexNumber(row.blockNumber) !== height || typeof row.transactionHash !== "string" || !HASH.test(row.transactionHash)
      || typeof row.data !== "string" || !HASH.test(row.data) || !Array.isArray(row.topics) || row.topics.length !== 3
      || String(row.topics[0]).toLowerCase() !== TRANSFER_TOPIC || String(row.topics[2]).toLowerCase() !== DESTINATION_TOPIC
      || typeof row.topics[1] !== "string" || !/^0x0{24}[\da-f]{40}$/i.test(row.topics[1])) throw invalid();
    return { hash: row.transactionHash.toLowerCase(), id: String(hexNumber(row.logIndex)), payer: "0x" + row.topics[1].slice(-40).toLowerCase(),
      units: BigInt(row.data), block: height, timestamp };
  });
}

export async function scanAlchemyBep20Deposits(key: string, since: number, progress?: DepositScanProgress): Promise<DepositScan> {
  const api = reader(key);
  const started = Date.now();
  const scan: DepositScan = { configured: true, complete: false, pages: 0, deposits: [] };
  const retry = progress?.alchemy;
  if (retry && retry.since === since && retry.until === progress?.until && retry.retryAt !== undefined
    && Number.isSafeInteger(retry.retryAt) && started < retry.retryAt && retry.retryAt - started <= 3_600_000) {
    return { ...scan, continuation: progress };
  }
  if (await api.rpc("eth_chainId", []) !== "0x38") throw new Error("bep20_alchemy_chain_mismatch");
  let head = await api.header("latest");
  // For a one-shot review use the last wholly mined second. A durable historical
  // scan instead waits for a block *after* its exact requested cutoff.
  const until = progress?.until ?? head.seconds * 1000 - 1;
  if (!Number.isSafeInteger(since) || !Number.isSafeInteger(until) || since < 0 || until < since) throw invalid();
  const firstSecond = Math.ceil(since / 1000);
  const afterSecond = Math.floor(until / 1000) + 1;
  // A fresh durable window starts at wall time. Let a near-tip node mine
  // past that exact cutoff in this invocation, so catch-up can finish.
  if (until <= started && started - until <= 15_000 && afterSecond - head.seconds <= 5) {
    for (let retry = 0; head.seconds < afterSecond && retry < 4; retry++) {
      await new Promise(resolve => setTimeout(resolve, 750));
      head = await api.header("latest");
    }
  }
  if (head.seconds < afterSecond) return { ...scan, continuation: { until } };
  const initialCut = (): Cut => ({ before: { height: -1, seconds: -1 }, after: { height: head.height, seconds: head.seconds } });
  let state = progress?.alchemy;
  if (!state || state.since !== since || state.until !== until) state = { since, until, first: initialCut(), past: initialCut() };
  else state = structuredClone(state);
  if (!validCut(state.first, firstSecond) || !validCut(state.past, afterSecond)
    || state.first.after.height > head.height || state.past.after.height > head.height) throw invalid();
  delete state.retryAt;
  try {
    let round = 0;
    while (!isClosed(state.first) || !isClosed(state.past)) {
      if (round++ >= MAX_HEADER_ROUNDS || Date.now() - started >= 8_000) return { ...scan, continuation: { until, alchemy: state } };
      const probes = await Promise.allSettled([narrow(state.first, firstSecond, api, round), narrow(state.past, afterSecond, api, round)]);
      const failures = probes.filter(probe => probe.status === "rejected");
      if (failures.length) {
        // Preserve the independently successful cut; malformed evidence wins over a rate limit.
        const failure = failures.find(item => !(item.reason instanceof AlchemyRateLimit)) ?? failures[0];
        throw failure.reason;
      }
    }
    const last = state.past.after.height - 1;
    let next = state.next ?? state.first.after.height;
    if (!Number.isSafeInteger(next) || next < state.first.after.height || next > last + 1) throw invalid();
    while (next <= last && scan.pages < MAX_PAGES && Date.now() - started < 8_000) {
      const page = await api.rpc("alchemy_getAssetTransfers", [{ fromBlock: quantity(next), toBlock: quantity(last), order: "asc",
        toAddress: CANONICAL_BEP20_COMMISSION_WALLET, contractAddresses: [BSC_USDT_CONTRACT], category: ["erc20"],
        withMetadata: true, excludeZeroValue: true, maxCount: quantity(PAGE_SIZE) }]);
      if (!object(page) || "error" in page || "partialErrors" in page || !Array.isArray(page.transfers) || page.transfers.length > PAGE_SIZE
        || (Object.hasOwn(page, "pageKey") && (typeof page.pageKey !== "string" || !page.pageKey.trim() || page.pageKey.length > 2048))) throw invalid();
      const events = page.transfers.map(row => transfer(row, next, last, since, until));
      if (events.some((event, index) => index > 0 && event.block < events[index - 1].block)) throw invalid();
      scan.pages++;
      if (!page.pageKey) {
        scan.deposits.push(...deposits(events));
        next = last + 1;
      } else {
        const edge = events.at(-1)?.block;
        if (edge === undefined) throw invalid();
        if (edge > next) {
          scan.deposits.push(...deposits(events.filter(event => event.block < edge)));
          next = edge;
        } else {
          const all = await wholeBlock(api, edge, since, until);
          // An inconsistent node/index reply cannot certify a dense block.
          const evidence = new Map<string, number>();
          for (const event of all) {
            const key = [event.hash, event.payer, event.units].join(":");
            evidence.set(key, (evidence.get(key) ?? 0) + 1);
          }
          for (const event of events) {
            const key = [event.hash, event.payer, event.units].join(":");
            const count = evidence.get(key) ?? 0;
            if (!count) throw invalid();
            evidence.set(key, count - 1);
          }
          scan.deposits.push(...deposits(all));
          next = edge + 1;
        }
      }
      state.next = next;
    }
    scan.complete = next > last;
    if (!scan.complete) scan.continuation = { until, alchemy: { ...state, next } };
    return scan;
  } catch (error) {
    if (!(error instanceof AlchemyRateLimit)) throw error;
    return { ...scan, continuation: { until, alchemy: { ...state, retryAt: error.retryAt } } };
  }
}
