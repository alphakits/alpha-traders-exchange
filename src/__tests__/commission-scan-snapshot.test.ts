// @vitest-environment node
import { PGlite } from "@electric-sql/pglite";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { getCommissionBatchReceiptReservations, getPendingCommissionBatches } from "@/lib/commission-batch-workflow";
import { pendingCommissionCheckouts } from "@/lib/commission-checkout-workflow";

const createdAt = "2026-01-01T00:00:00.000Z";
const sellerId = "seller";
const amount = 5_000_000;
function event(id: string, kind: string, fields: Record<string, unknown> = {}, actorUserId = sellerId) {
  return { id, actorUserId, targetUserId: sellerId, createdAt, action: "commission_recorded", newValue: { kind, ...fields } };
}
function issued(id: string, ...members: string[]) {
  const total = amount * members.length;
  return event(id + ":issued", "commission_checkout_issued_v1", { checkout: {
    id, sellerId, network: "TRC20", createdAt, expectedMicros: total, requestedMicros: total, dueMicros: total,
    commissions: members.map(id => ({ id, dueMicros: amount, createdAt })),
  } });
}
function approved(id: string, signature: string) {
  return event(id + ":approved", "commission_batch_receipt_approval_v1", { batch: {
    id, sellerId, kind: "owner_confirmed_receipt", signature, network: "TRC20", createdAt,
    approvedByUserId: "owner", expectedAmountMicros: amount, commissionIds: [id],
    expectedCommissions: [{ id, amountMicros: amount, createdAt }],
  } }, "owner");
}

describe("scheduled commission scan projection", () => {
  let db: PGlite;
  let repository: AlphaExchangeRepository;
  let query: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`create schema alpha_exchange;
      create table alpha_exchange.runtime_meta (singleton boolean, version bigint);
      create table alpha_exchange.commissions (sort_index bigint, payload jsonb);
      create table alpha_exchange.audit_logs (sort_index bigint, payload jsonb);`);
  });
  afterAll(async () => { await db.close(); });
  beforeEach(async () => {
    await db.exec(`truncate alpha_exchange.runtime_meta, alpha_exchange.commissions, alpha_exchange.audit_logs;
      insert into alpha_exchange.runtime_meta values (true, 7);`);
    query = vi.fn((sql: string, params?: unknown[]) => db.query(sql, params));
    repository = new AlphaExchangeRepository({ query } as unknown as Pool);
    vi.spyOn(repository, "ensureReady").mockResolvedValue();
    vi.spyOn(repository, "loadSnapshot").mockRejectedValue(new Error("Unexpected full read"));
    vi.spyOn(repository, "saveSnapshot").mockRejectedValue(new Error("Unexpected write"));
  });

  async function insert(table: "commissions" | "audit_logs", ordered: unknown[]) {
    // Deliberately store rows in reverse order.
    await db.query(`insert into alpha_exchange.${table}
      select position, row_data from jsonb_array_elements($1::jsonb) with ordinality as x(row_data, position)
      order by position desc`, [JSON.stringify(ordered)]);
  }

  it("preserves checkout eligibility, owner retirement, batch priority and settled receipt reservations", async () => {
    const resolution = { version: 1, id: "waiver", actorUserId: "owner", commissionId: "waived", sellerId,
      outcome: "waived", recordedAt: createdAt, amountMicros: amount, feeCreatedAt: createdAt,
      retiredCheckoutIds: ["retired"] };
    const commissions = ["open", "paid", "waived", "batch1", "batch2", "batch3"].map(id => ({
      id, sellerId, createdAt, commissionAmount: 5, paymentStatus: id === "paid" ? "paid" : id === "waived" ? "waived" : "pending",
      ...(id === "waived" ? { ownerResolution: resolution } : {}),
    }));
    const history = [
      issued("live", "open"), issued("other-flow", "paid"), issued("closed", "open"), issued("retired", "open", "waived"),
      event("closed:settled", "commission_checkout_settled_v1", { checkoutId: "closed" }),
      event("waiver", "commission_owner_resolution_v1", { resolution }, "owner"),
      approved("batch1", "a".repeat(64)), approved("batch2", "b".repeat(64)), approved("batch3", "c".repeat(64)),
      event("attempt", "commission_batch_receipt_attempt_v1", { batchId: "batch1" }),
      event("settled", "commission_batch_receipt_settled_v1", { batchId: "batch3" }),
      event("future", "commission_future_event_v99"),
    ];
    await insert("commissions", commissions);
    await insert("audit_logs", [
      ...history, event("near", "commissionXother"), event("bare", "commission"), { id: "untagged" },
      event("unrelated", "trade_completed", { details: "private".repeat(50_000) }),
    ]);
    const probe = await repository.loadCommissionScanSnapshot();
    expect(query).toHaveBeenCalledTimes(1);
    // Inspect the DB response before repository filtering to catch transfer regressions.
    const wire = await query.mock.results[0].value;
    expect(wire.rows[0].audit_logs).toEqual(history);
    expect(JSON.stringify(wire.rows).length).toBeLessThan(12_000);
    expect(probe.commissionRecords).toEqual(commissions);
    expect(probe.auditLogs).toEqual(history);
    expect(probe.__runtimeVersion).toBe(7);
    const full = await repository.loadSelectedSnapshot(["commissions", "audit_logs"]);
    expect(pendingCommissionCheckouts(probe)).toEqual(pendingCommissionCheckouts(full));
    expect(pendingCommissionCheckouts(probe).map(item => item.id)).toEqual(["live"]);
    expect(getPendingCommissionBatches(probe)).toEqual(getPendingCommissionBatches(full));
    expect(getPendingCommissionBatches(probe).map(item => item.id)).toEqual(["batch2", "batch1"]);
    expect(getCommissionBatchReceiptReservations(probe)).toEqual(getCommissionBatchReceiptReservations(full));
    expect(getCommissionBatchReceiptReservations(probe).size).toBe(3);
    expect(repository.loadSnapshot).not.toHaveBeenCalled();
    expect(repository.saveSnapshot).not.toHaveBeenCalled();
  });

  it("distinguishes an empty scan from missing state and reads the latest committed version every time", async () => {
    await expect(repository.loadCommissionScanSnapshot()).resolves.toMatchObject({
      __runtimeVersion: 7, commissionRecords: [], auditLogs: [],
    });
    await db.exec("update alpha_exchange.runtime_meta set version = 8");
    await insert("audit_logs", [issued("new", "pending")]);
    const next = await repository.loadCommissionScanSnapshot();
    expect(next.__runtimeVersion).toBe(8);
    expect(pendingCommissionCheckouts(next).map(item => item.id)).toEqual(["new"]);
    await db.exec("delete from alpha_exchange.runtime_meta");
    await expect(repository.loadCommissionScanSnapshot()).rejects.toThrow("Commission scan state is unavailable");
    expect(query).toHaveBeenCalledTimes(3);
    expect(repository.loadSnapshot).not.toHaveBeenCalled();
  });

  it("rejects incomplete results and propagates database errors without downloading the full snapshot", async () => {
    query.mockResolvedValueOnce({ rows: [{ version: "9", commissions: [] }] });
    await expect(repository.loadCommissionScanSnapshot()).rejects.toThrow("Commission scan state is unavailable");
    query.mockRejectedValueOnce(new Error("scan query failed"));
    await expect(repository.loadCommissionScanSnapshot()).rejects.toThrow("scan query failed");
    expect(query).toHaveBeenCalledTimes(2);
    expect(repository.loadSnapshot).not.toHaveBeenCalled();
    expect(repository.saveSnapshot).not.toHaveBeenCalled();
  });
});
