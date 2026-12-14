// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";

it("keeps all possible reminder stages, unknown and legacy rows, without transferring closed history", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema alpha_exchange;
      create table alpha_exchange.runtime_meta (singleton boolean, version bigint);
      create table alpha_exchange.purchase_requests (sort_index bigint, payload jsonb);`);
    const query = vi.fn((sql: string, params?: unknown[]) => db.query(sql, params));
    const repository = new AlphaExchangeRepository({ query } as unknown as Pool);
    vi.spyOn(repository, "ensureReady").mockResolvedValue();
    expect(await repository.loadTradeReminderProbe()).toBeNull();
    await db.exec("insert into alpha_exchange.runtime_meta values (true, 7)");
    expect((await repository.loadTradeReminderProbe())?.purchaseRequests).toEqual([]);
    const stages = ["pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent", "future"];
    const active = [...stages.map(status => ({ id: status, status })), { id: "missing" }, { id: "null", status: null }];
    const inactive = ["completed", "locked", "review_open", "declined", "cancelled"]
      .map(status => ({ id: status, status, messages: ["history".repeat(9000)] }));
    await db.query(`insert into alpha_exchange.purchase_requests
      select position, row_data from jsonb_array_elements($1::jsonb) with ordinality as x(row_data, position)
      order by position desc`, [JSON.stringify([...inactive, ...active])]);
    query.mockClear();
    const probe = await repository.loadTradeReminderProbe();
    expect(query).toHaveBeenCalledTimes(1);
    expect((await query.mock.results[0].value).rows[0].purchase_requests).toEqual(active);
    expect(probe?.purchaseRequests).toEqual(active);
    expect(probe?.users).toEqual([]);
    expect(probe).not.toHaveProperty("__runtimeVersion");
  } finally { await db.close(); }
}, 30_000);
