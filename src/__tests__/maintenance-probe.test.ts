// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { runAlphaExchangeMaintenance } from "@/lib/alpha-exchange-store";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: () => null }));

describe("idle marketplace maintenance", () => {
  const past = "2024-01-10T00:00:00.000Z";
  const future = "2099-12-10T00:00:00.000Z";
  const listing = { id: "listing", sellerId: "seller", status: "active", expiresAt: future };
  const trade = { id: "order", sellerId: "seller", listingId: "listing", status: "accepted", updatedAt: past };
  const fee = { id: "fee", paymentStatus: "pending", dueAt: future };
  const previous = globalThis.__alphaExchangeRepositoryPromise;
  let db: PGlite;
  let repository: AlphaExchangeRepository;
  const query = vi.fn((sql: string, values?: unknown[]) => db.query(sql, values));
  const canonical = () => ({ users: [], marketplaceListings: [], purchaseRequests: [], commissionRecords: [],
    __runtimeVersion: 8 } as unknown as AlphaExchangeDb & { __runtimeVersion: number });

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create schema alpha_exchange;
      create table alpha_exchange.runtime_meta (singleton boolean, version bigint);
      create table alpha_exchange.listings (sort_index bigint, payload jsonb);
      create table alpha_exchange.purchase_requests (sort_index bigint, payload jsonb);
      create table alpha_exchange.commissions (sort_index bigint, payload jsonb);`);
  }, 30_000);
  afterAll(async () => { await db.close(); });
  beforeEach(async () => {
    await db.exec(`truncate alpha_exchange.runtime_meta, alpha_exchange.listings,
      alpha_exchange.purchase_requests, alpha_exchange.commissions;
      insert into alpha_exchange.runtime_meta values (true, 7);`);
    query.mockClear();
    repository = new AlphaExchangeRepository({ query } as unknown as Pool);
    vi.spyOn(repository, "ensureReady").mockResolvedValue();
    // Model a competing worker that has already consumed any due action.
    vi.spyOn(repository, "loadSnapshot").mockImplementation(async () => canonical());
    vi.spyOn(repository, "beginTradeTrustTransaction").mockImplementation(async () => ({
      snapshot: canonical(), close: vi.fn(), commit: vi.fn(),
    }));
    globalThis.__alphaExchangeRepositoryPromise = Promise.resolve(repository);
  });
  afterEach(() => {
    globalThis.__alphaExchangeRepositoryPromise = previous;
    vi.restoreAllMocks();
  });

  async function insert(table: "listings" | "purchase_requests" | "commissions", rows: object[]) {
    await db.query(`insert into alpha_exchange.${table}
      select position, item from jsonb_array_elements($1::jsonb) with ordinality as x(item, position)
      order by position desc`, [JSON.stringify(rows)]);
  }

  it("reads only lock and deadline inputs and reconciles trust without a full snapshot", async () => {
    const media = "private_image".repeat(35_000);
    await insert("listings", [{ ...listing, photos: [media], status: "in_trade", activeTradeRequestId: trade.id,
      lockedAt: past, expiresAt: past }]);
    await insert("purchase_requests", [{ ...trade, messages: [{ imageUrl: media }] },
      { ...trade, id: "second", status: "payment_sent" }, { ...trade, id: "closed", status: "completed" }]);
    await insert("commissions", [{ ...fee, details: media }, { ...fee, id: "settled", paymentStatus: "waived", dueAt: past }]);
    const save = vi.spyOn(repository, "saveSnapshot");
    await expect(runAlphaExchangeMaintenance()).resolves.toEqual({ changed: false });
    expect(repository.loadSnapshot).not.toHaveBeenCalled();
    expect(repository.beginTradeTrustTransaction).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledOnce();
    const wire = (await query.mock.results[0].value).rows;
    expect(Buffer.byteLength(JSON.stringify(wire))).toBeLessThan(2048);
    expect(wire[0].purchase_requests.map((r: { id: string }) => r.id)).toEqual(["order", "second"]);
    expect(wire[0].commissions).toHaveLength(1);
    const probe = await repository.loadMaintenanceProbe();
    expect(probe).not.toHaveProperty("__runtimeVersion");
    await expect(repository.saveSnapshot(structuredClone(probe) as AlphaExchangeDb)).rejects.toThrow("Maintenance probes");
  });

  it.each([
    ["expired listing", { ...listing, expiresAt: past }, null, null],
    ["legacy available listing", { ...listing, status: "available", expiresAt: undefined, createdAt: past }, null, null],
    ["stale lock", { ...listing, status: "matched", activeTradeRequestId: trade.id }, { ...trade, status: "completed" }, null],
    ["unlinked demand", listing, { ...trade, status: "pending", usdtDemandId: "reserved" }, null],
    ["missing lock time", { ...listing, status: "matched", activeTradeRequestId: trade.id }, trade, null],
    ["release deadline", null, { ...trade, status: "usdt_release_pending", usdtReleaseDeadlineAt: past }, null],
    ["overdue commission", null, null, { ...fee, dueAt: past }],
    ["legacy commission", null, null, { ...fee, dueAt: undefined, createdAt: past }],
  ] as const)("rechecks %s on fresh state before acting", async (_name, ad, order, record) => {
    if (ad) await insert("listings", [ad]);
    if (order) await insert("purchase_requests", [order]);
    if (record) await insert("commissions", [record]);
    const save = vi.spyOn(repository, "saveSnapshot");
    await expect(runAlphaExchangeMaintenance()).resolves.toEqual({ changed: false });
    expect(repository.loadSnapshot).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });

  it.each(["incomplete", "missing version", "error"])("falls back on %s", async mode => {
    if (mode === "error") query.mockRejectedValueOnce(new Error("Unavailable"));
    if (mode === "missing version") await db.exec("delete from alpha_exchange.runtime_meta");
    if (mode === "incomplete") await insert("listings", [{ status: "paused" }]);
    await expect(runAlphaExchangeMaintenance()).resolves.toEqual({ changed: false });
    expect(repository.loadSnapshot).toHaveBeenCalledOnce();
  });
});
