// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ snapshot: vi.fn() }));
vi.mock("@/lib/crypto-market-snapshot", () => ({ getCryptoMarketSnapshot: mocks.snapshot }));
import { GET } from "./route";

beforeEach(() => vi.resetAllMocks());

describe("public ticker snapshot route", () => {
  it("returns the source timestamps and stale status directly with no browser or CDN cache", async () => {
    const snapshot = {
      quotes: [{ symbol: "XLMUSDT", price: 0.123456, changePercent: -1.23, updatedAt: 1_795_824_000_000 }],
      fetchedAt: 1_795_824_000_000, stale: true,
    };
    mocks.snapshot.mockResolvedValue(snapshot);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(snapshot);
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
  });

  it("returns an explicit temporary-unavailable response without exposing provider diagnostics", async () => {
    mocks.snapshot.mockRejectedValue(new Error("provider diagnostics that must remain private"));
    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Market prices temporarily unavailable" });
    expect(response.headers.get("retry-after")).toBe("15");
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
  });
});
