// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scanBep20CommissionDeposits, type DepositScanProgress } from "./commission-deposit-discovery";
import { discoverCommissionHistory, type HistoryStore } from "./commission-deposit-history";
import { BSC_USDT_CONTRACT, CANONICAL_BEP20_COMMISSION_WALLET as recipient } from "./commission-config";

const SECOND = 1_800_000_000;
const HEAD = 600;
const since = (SECOND + 5) * 1000 + 1;
const until = (SECOND + 240) * 1000 - 1;
const heightSecond = (height: number) => SECOND + Math.floor(height / 2);
const hex = (n: number | bigint) => "0x" + n.toString(16);
const hash = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const payer = "0x" + "ab".repeat(20);
const units = BigInt("1000000000000");
const topic = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
function transfer(height: number, tx = height, index = 0, amount = units) {
  return { category: "erc20", to: recipient, from: payer, hash: hash(tx), uniqueId: hash(tx) + ":log:" + index,
    blockNum: hex(height), metadata: { blockTimestamp: new Date(heightSecond(height) * 1000).toISOString() },
    rawContract: { value: hex(amount), decimal: "0x12", address: BSC_USDT_CONTRACT } };
}
function log(height: number, tx: number, index: number, amount: bigint) {
  return { address: BSC_USDT_CONTRACT, topics: [topic, "0x" + "0".repeat(24) + payer.slice(2), "0x" + "0".repeat(24) + recipient.slice(2)],
    data: "0x" + amount.toString(16).padStart(64, "0"), removed: false, blockHash: hash(height), blockNumber: hex(height),
    transactionHash: hash(tx), logIndex: hex(index) };
}
type JsonRpc = { method: string; params: Array<Record<string, unknown> | string | boolean> };
type Handler = (method: string, params: JsonRpc["params"]) => unknown;
function mockProvider(handler: Handler, seconds = heightSecond, head: number | (() => number) = HEAD) {
  const calls: JsonRpc[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe("https://bnb-mainnet.g.alchemy.com/v2/synthetic-only");
    expect(init).toMatchObject({ method: "POST", cache: "no-store", redirect: "error" });
    const body = JSON.parse(String(init.body)) as JsonRpc;
    calls.push(body);
    const { method, params } = body;
    let result: unknown;
    if (method === "eth_chainId") result = "0x38";
    else if (method === "eth_getBlockByNumber") {
      const height = params[0] === "latest" ? (typeof head === "function" ? head() : head) : Number(params[0]);
      result = { number: hex(height), timestamp: hex(seconds(height)), hash: hash(height) };
    } else result = handler(method, params);
    return result instanceof Response ? result : Response.json({ jsonrpc: "2.0", id: 1, result });
  }));
  return calls;
}
const indexed = (calls: JsonRpc[]) => calls.filter(({ method }) => method === "alchemy_getAssetTransfers");
beforeEach(() => {
  vi.stubEnv("ALPHA_EXCHANGE_ETHERSCAN_API_KEY", "");
  vi.stubEnv("ALPHA_EXCHANGE_ALCHEMY_BSC_API_KEY", "synthetic-only");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Alchemy historical BEP20 discovery", () => {
  it("proves both inclusive timestamp boundaries even with several blocks per second, then queries only canonical USDT receipts", async () => {
    const calls = mockProvider(() => ({ transfers: [
      transfer(12, 1, 0, units / BigInt(2)), transfer(12, 1, 1, units / BigInt(2)), transfer(13, 2, 0, BigInt(1)), transfer(479),
    ] }));
    const result = await scanBep20CommissionDeposits(since, { until, page: 10, endBlock: "1" });
    expect(result).toMatchObject({ complete: true, pages: 1, deposits: [
      { amountMicros: 1, signature: hash(1), network: "BEP20", timestamp: (SECOND + 6) * 1000 },
      { amountMicros: 1, signature: hash(479), network: "BEP20", timestamp: (SECOND + 239) * 1000 },
    ] });
    expect(indexed(calls)[0].params[0]).toEqual({ fromBlock: hex(12), toBlock: hex(479), order: "asc", maxCount: "0x3e8",
      toAddress: recipient, contractAddresses: [BSC_USDT_CONTRACT], category: ["erc20"], excludeZeroValue: true, withMetadata: true });
    expect(calls.length).toBeLessThan(20);
  });

  it("recognizes terminal empty history with the full practical 78-day interval and bounded requests", async () => {
    const start = Date.parse("2026-09-10T00:00:00Z");
    const end = Date.parse("2026-11-27T00:00:00Z") - 1;
    const clock = (height: number) => Math.floor(start / 1000) + Math.floor((height - 121_000_000) * 0.45);
    const calls = mockProvider(() => ({ transfers: [] }), clock, 140_000_000);
    const result = await scanBep20CommissionDeposits(start, { until: end });
    expect(result).toMatchObject({ complete: true, deposits: [], pages: 1 });
    const filters = indexed(calls)[0].params[0] as Record<string, string>;
    expect(clock(Number(filters.fromBlock)) * 1000).toBeGreaterThanOrEqual(start);
    expect(clock(Number(filters.fromBlock) - 1) * 1000).toBeLessThan(start);
    expect(clock(Number(filters.toBlock)) * 1000).toBeLessThanOrEqual(end);
    expect(clock(Number(filters.toBlock) + 1) * 1000).toBeGreaterThan(end);
    expect(calls.filter(item => item.method === "eth_getBlockByNumber")).toHaveLength(11);
    expect(calls.length).toBe(13);
  });

  it("bounds each run and resumes after the provider's page key would have expired", async () => {
    let count = 0;
    const calls = mockProvider((_method, params) => {
      const filter = params[0] as Record<string, unknown>;
      expect(filter).not.toHaveProperty("pageKey");
      const from = Number(filter.fromBlock);
      if (count++ < 5) return { transfers: [transfer(from), transfer(from + 1)], pageKey: "expires-before-next-run" };
      return { transfers: [transfer(from)] };
    });
    const first = await scanBep20CommissionDeposits(since, { until });
    expect(first).toMatchObject({ complete: false, pages: 5, continuation: { alchemy: { since, until, next: 17 } } });
    expect(JSON.stringify(first.continuation)).not.toContain("expires-before-next-run");
    const next = await scanBep20CommissionDeposits(since, first.continuation);
    expect(next).toMatchObject({ complete: true, pages: 1, deposits: [{ signature: hash(17) }] });
    expect(new Set([...first.deposits, ...next.deposits].map(d => d.signature)).size).toBe(6);
    expect(indexed(calls)).toHaveLength(6);
  });

  it("reads a page-splitting block in full and sums all matching logs for one transaction", async () => {
    const calls = mockProvider((method, params) => {
      if (method === "eth_getLogs") return [log(12, 10, 0, units), log(12, 10, 1, units * BigInt(2))];
      return Number((params[0] as Record<string, string>).fromBlock) === 12
        ? { transfers: [transfer(12, 10, 0)], pageKey: "opaque" } : { transfers: [] };
    });
    expect(await scanBep20CommissionDeposits(since, { until })).toMatchObject({ complete: true, deposits: [{ signature: hash(10), amountMicros: 3 }] });
    expect(calls.find(c => c.method === "eth_getLogs")?.params).toEqual([{ fromBlock: "0xc", toBlock: "0xc", address: BSC_USDT_CONTRACT,
      topics: [topic, null, "0x" + "0".repeat(24) + recipient.slice(2)] }]);
  });

  it.each([
    null, {}, { transfers: null }, { transfers: [], partialErrors: [] }, { transfers: [], pageKey: "unexpected" }, { transfers: [], pageKey: null },
    { transfers: [transfer(479), transfer(12)] }, { transfers: [transfer(11)] }, { transfers: [transfer(480)] },
    { transfers: [transfer(12), transfer(12)] }, { transfers: [{ ...transfer(12), to: payer }] },
    { transfers: [{ ...transfer(12), rawContract: {} }] }, { transfers: [{ ...transfer(12), metadata: {} }] },
    { transfers: [{ ...transfer(12), hash: "bad" }] }, { transfers: [{ ...transfer(12), category: "external" }] },
    { transfers: [{ ...transfer(12), rawContract: { ...transfer(12).rawContract, address: payer } }] },
  ])("rejects malformed, unordered or out-of-range history without granting coverage %#", async value => {
    mockProvider(() => value);
    await expect(scanBep20CommissionDeposits(since, { until })).rejects.toThrow("bep20_alchemy_invalid_response");
  });

  it("refuses throttling and JSON-RPC errors, omitting provider detail and private key", async () => {
    mockProvider(() => new Response("synthetic-only", { status: 429 }));
    const limited = await scanBep20CommissionDeposits(since, { until });
    expect(limited).toMatchObject({ complete: false, deposits: [], continuation: { until, alchemy: { retryAt: expect.any(Number) } } });
    expect(JSON.stringify(limited)).not.toContain("synthetic-only");
    mockProvider(() => Response.json({ jsonrpc: "2.0", id: 1, result: { transfers: [] }, error: { message: "private" } }));
    await expect(scanBep20CommissionDeposits(since, { until })).rejects.toThrow(/^bep20_alchemy_invalid_response$/);
  });

  it.each(["HTTP", "JSON-RPC"])("preserves completed pages and honors Retry-After on a %s rate limit", async format => {
    let now = until + 90_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    let count = 0;
    const calls = mockProvider((_method, params) => {
      const first = Number((params[0] as Record<string, string>).fromBlock);
      if (count++ === 0) return { transfers: [transfer(first), transfer(first + 1)], pageKey: "temporary" };
      if (count === 2) return format === "HTTP" ? new Response("", { status: 429, headers: { "Retry-After": "9" } })
        : Response.json({ jsonrpc: "2.0", id: 1, error: { code: 429, message: "private" } }, { headers: { "Retry-After": "9" } });
      return { transfers: [transfer(first)] };
    });
    const first = await scanBep20CommissionDeposits(since, { until });
    expect(first).toMatchObject({ complete: false, deposits: [{ signature: hash(12) }],
      continuation: { until, alchemy: { next: 13, retryAt: now + 9000 } } });
    const used = calls.length;
    expect(await scanBep20CommissionDeposits(since, first.continuation)).toMatchObject({ complete: false, deposits: [], continuation: first.continuation });
    expect(calls).toHaveLength(used);
    now += 9000;
    const resumed = await scanBep20CommissionDeposits(since, first.continuation);
    expect(resumed).toMatchObject({ complete: true, deposits: [{ signature: hash(13) }] });
    expect(indexed(calls).map(item => (item.params[0] as Record<string, string>).fromBlock)).toEqual(["0xc", "0xd", "0xd"]);
  });

  it("retains a successful sibling header probe when the other historical boundary is throttled", async () => {
    let now = until + 90_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    mockProvider(() => ({ transfers: [] }));
    const normalFetch = globalThis.fetch;
    let probes = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as JsonRpc;
      if (body.method === "eth_getBlockByNumber" && body.params[0] !== "latest" && ++probes === 2) {
        return new Response("", { status: 429, headers: { "Retry-After": "1" } });
      }
      return normalFetch(input, init);
    }));
    const partial = await scanBep20CommissionDeposits(since, { until });
    expect(partial).toMatchObject({ complete: false, pages: 0, deposits: [],
      continuation: { alchemy: { retryAt: now + 1000, first: { after: { height: 12 } }, past: { after: { height: HEAD } } } } });
    now += 1000;
    expect(await scanBep20CommissionDeposits(since, partial.continuation)).toMatchObject({ complete: true, pages: 1 });
  });

  it("leaves a history window pending while the chain head has not reached its exclusive boundary", async () => {
    const calls = mockProvider(() => { throw Error("not reached"); }, heightSecond, 479);
    expect(await scanBep20CommissionDeposits(since, { until })).toMatchObject({ complete: false, deposits: [], continuation: { until } });
    expect(indexed(calls)).toEqual([]);
  });

  it("rejects a node that contradicts its own indexed dense block", async () => {
    mockProvider((method) => method === "eth_getLogs" ? [] : { transfers: [transfer(12)], pageKey: "opaque" });
    await expect(scanBep20CommissionDeposits(since, { until })).rejects.toThrow("bep20_alchemy_invalid_response");
  });

  it("resumes a time-budgeted block search from durable bounds, with no transfer evidence accepted early", async () => {
    let now = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => { now += 1600; return now; });
    mockProvider(() => ({ transfers: [] }), height => SECOND + Math.floor(height / 100), 200_000);
    const first = await scanBep20CommissionDeposits(since, { until });
    expect(first).toMatchObject({ complete: false, pages: 0, continuation: { alchemy: { since, until } } });
    expect(first.continuation?.alchemy?.first.after.height).toBeLessThan(200_000);
    clock.mockRestore();
    let result = first;
    for (let i = 0; i < 10 && !result.complete; i++) result = await scanBep20CommissionDeposits(since, result.continuation);
    expect(result).toMatchObject({ complete: true, deposits: [] });
  });

  it("resets the page when switching back to Etherscan and never sends an Alchemy key to it", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_ETHERSCAN_API_KEY", "etherscan-test");
    const hits: URL[] = [];
    vi.stubGlobal("fetch", vi.fn(async input => {
      const url = new URL(String(input));
      hits.push(url);
      return Response.json(url.searchParams.get("action") === "getblocknobytime"
        ? { status: "1", result: "479" } : { status: "0", message: "No transactions found", result: [] });
    }));
    const progress = { until, page: 88, endBlock: "12", alchemy: { since, until } } as DepositScanProgress;
    expect(await scanBep20CommissionDeposits(since, progress)).toMatchObject({ complete: true });
    expect(hits.every(url => url.host === "api.etherscan.io" && !url.href.includes("synthetic-only"))).toBe(true);
    expect(hits.at(-1)?.searchParams.get("page")).toBe("1");
  });

  it("publishes only after the terminal page and finds a late-indexed historical receipt on the next full sweep", async () => {
    let count = 0;
    mockProvider((_method, params) => {
      const from = Number((params[0] as Record<string, unknown>).fromBlock);
      if (count++ < 5) return { transfers: [transfer(from), transfer(from + 1)], pageKey: "temporary" };
      return { transfers: [transfer(count === 6 ? from : 30)] };
    });
    let checkpoint: Awaited<ReturnType<HistoryStore["load"]>> = null;
    const store: HistoryStore = {
      async load() { return structuredClone(checkpoint); },
      async save(_scope, version, state) {
        if ((checkpoint?.version ?? null) !== version) return false;
        checkpoint = { version: (version ?? 0) + 1, state: structuredClone(state) };
        return true;
      },
    };
    const off = async () => ({ configured: false, complete: false, pages: 0, deposits: [] });
    const run = () => discoverCommissionHistory({ scope: "legacy", since, now: until + 50_000, retiredAt: until + 1,
      networks: ["BEP20"], store, scanners: { TRC20: off, BEP20: scanBep20CommissionDeposits, BINANCE_DEPOSITS: off } });
    expect(await run()).toMatchObject({ complete: false, deposits: [], incompleteNetworks: ["BEP20"] });
    const resumed = await run();
    expect(resumed.complete).toBe(true);
    expect(resumed.deposits.map(d => d.signature)).toEqual([12, 13, 14, 15, 16, 17].map(hash));
    expect((await run()).deposits.map(d => d.signature)).toEqual([hash(30)]);
  });

  it("finishes an active legacy window in the same sweep when the next canonical block proves its live cutoff", async () => {
    vi.spyOn(Date, "now").mockReturnValue(until);
    let polls = 0;
    const calls = mockProvider(() => ({ transfers: [transfer(12)] }), heightSecond, () => ++polls === 1 ? 479 : 480);
    const off = async () => ({ configured: false, complete: false, pages: 0, deposits: [] });
    const result = await discoverCommissionHistory({ scope: "legacy", since, now: until, networks: ["BEP20"],
      store: { async load() { return null; }, async save() { return true; } },
      scanners: { TRC20: off, BEP20: scanBep20CommissionDeposits, BINANCE_DEPOSITS: off } });
    expect(result).toMatchObject({ complete: true, deposits: [{ signature: hash(12) }] });
    expect(calls.filter(item => item.method === "eth_getBlockByNumber" && item.params[0] === "latest")).toHaveLength(2);
    expect(indexed(calls)[0].params[0]).toMatchObject({ toBlock: hex(479) });
  });

  it("refuses a substituted network, host or provider-injected response ID", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ jsonrpc: "2.0", id: 1, result: "0x1" })));
    await expect(scanBep20CommissionDeposits(since, { until })).rejects.toThrow("bep20_alchemy_chain_mismatch");
    vi.stubEnv("ALPHA_EXCHANGE_ALCHEMY_BSC_API_KEY", "../invalid?key");
    await expect(scanBep20CommissionDeposits(since, { until })).rejects.toThrow("bep20_alchemy_key_invalid");
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.stubEnv("ALPHA_EXCHANGE_ALCHEMY_BSC_API_KEY", "synthetic-only");
    mockProvider(() => Response.json({ jsonrpc: "2.0", id: 3, result: { transfers: [] } }));
    await expect(scanBep20CommissionDeposits(since, { until })).rejects.toThrow("bep20_alchemy_invalid_response");
  });

  it("does not mistake removed logs or a mismatched dense-block hash for received funds", async () => {
    for (const extra of [{ removed: true }, { blockHash: hash(999) }, { blockNumber: "0x18" }]) {
      mockProvider(method => method === "eth_getLogs" ? [{ ...log(12, 10, 0, units), ...extra }]
        : { transfers: [transfer(12, 10, 0)], pageKey: "opaque" });
      await expect(scanBep20CommissionDeposits(since, { until })).rejects.toThrow("bep20_alchemy_invalid_response");
    }
  });

  it("keeps the original unconfigured behavior when neither provider has a key", async () => {
    vi.stubEnv("ALPHA_EXCHANGE_ALCHEMY_BSC_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn());
    expect(await scanBep20CommissionDeposits(since, { until })).toMatchObject({ configured: false, complete: false, deposits: [] });
    expect(fetch).not.toHaveBeenCalled();
  });
});
