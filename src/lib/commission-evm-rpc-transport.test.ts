// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { httpsEvmRpc } from "../../packages/evm-commission/evm-commission.mjs";

const endpoint = "https://rpc.example.test";
const client = () => httpsEvmRpc("Synthetic operator", endpoint);
const success = () => Response.json({ jsonrpc: "2.0", id: 1, result: "0x1" });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("bounded read-only EVM RPC recovery", () => {
  it("rejects unserializable input without starting a request or leaving a deadline timer", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const params: unknown[] = [];
    params.push(params);
    await expect(client().request("eth_chainId", params)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("recovers one transient HTTP 429 using the same read and waits before retrying", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429 })).mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", fetch);
    const result = expect(client().request("eth_chainId", [])).resolves.toBe("0x1");
    void result.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(([url, init]) => [String(url), init.method, init.body])).toEqual([
      [endpoint + "/", "POST", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] })],
      [endpoint + "/", "POST", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] })],
    ]);
    expect(fetch.mock.calls.every(([, init]) => init.redirect === "error" && init.cache === "no-store")).toBe(true);
  });

  it("honors a bounded provider Retry-After delay", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "2" } }))
      .mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", fetch);
    const result = expect(client().request("eth_getBlockByNumber", ["finalized", false])).resolves.toBe("0x1");
    void result.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await result;
  });

  it("stops after the single retry if rate limiting persists", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockImplementation(async () => new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", fetch);
    const result = expect(client().request("eth_getBlockReceipts", ["0x10"])).rejects.toThrow("rpc_unavailable");
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not wait beyond the whole-operation deadline for Retry-After", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 429, headers: { "Retry-After": "30" } }));
    vi.stubGlobal("fetch", fetch);
    await expect(client().request("eth_chainId", [])).rejects.toThrow("rpc_unavailable");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([401, 403, 500])("does not retry HTTP %i", async status => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status }));
    vi.stubGlobal("fetch", fetch);
    await expect(client().request("eth_chainId", [])).rejects.toThrow("rpc_unavailable");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("never repeats a non-read RPC method", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 429 }));
    vi.stubGlobal("fetch", fetch);
    await expect(client().request("eth_sendRawTransaction", ["synthetic-only"])).rejects.toThrow("rpc_unavailable");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    { jsonrpc: "2.0", id: 2, result: "0x1" },
    { jsonrpc: "2.0", id: 1, error: { code: 15, message: "synthetic rejected response" } },
    { jsonrpc: "2.0", id: 1 },
  ])("rejects malformed or rejected JSON-RPC envelopes without retry", async body => {
    const fetch = vi.fn().mockResolvedValue(Response.json(body));
    vi.stubGlobal("fetch", fetch);
    await expect(client().request("eth_chainId", [])).rejects.toThrow("rpc_unavailable");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("bounds a non-cooperating stalled fetch to ten seconds", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetch);
    const result = expect(client().request("eth_chainId", [])).rejects.toThrow("rpc_unavailable");
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps response-body reading inside the original ten-second deadline", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({
      ok: true, status: 200, json: () => new Promise(() => {}),
    }), 9_500)));
    vi.stubGlobal("fetch", fetch);
    const result = expect(client().request("eth_chainId", [])).rejects.toThrow("rpc_unavailable");
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not restart the deadline when a late rate-limit response arrives", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(
      new Response(null, { status: 429 }),
    ), 9_500)));
    vi.stubGlobal("fetch", fetch);
    const result = expect(client().request("eth_chainId", [])).rejects.toThrow("rpc_unavailable");
    await vi.advanceTimersByTimeAsync(10_000);
    await result;
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
