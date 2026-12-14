// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import type { Pool } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { getAlphaExchangeRepository } from "./alpha-exchange-repository";
import { updateCommissionPaymentStatus, invalidateAlphaExchangeStoreCache } from "./alpha-exchange-store";
import { applyOwnerCommissionResolution } from "./commission-owner-resolution";
import { assertOwnerCommissionStorageReady } from "./commission-owner-resolution-runtime";
import { createCommissionCheckoutWorkflow } from "./commission-checkout-workflow";
import { PLATFORM_RECEIVING_ADDRESSES } from "./platform-receiving-addresses";
import type { AlphaExchangeDb } from "@/types/alpha-exchange";

const connection = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("./postgres-runtime", () => ({ getRuntimePostgresPool: () => connection.pool }));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); connection.pool = null; invalidateAlphaExchangeStoreCache(); });

test("durable owner decisions, rollback, current V3 paid, private role permissions, partial successor and late receipt integrity", async () => {
  const db = new PGlite();
  async function query(input: string | { text: string; values?: unknown[] }, args?: unknown[]) {
    const sql = typeof input === "string" ? input : input.text, values = typeof input === "string" ? args : input.values;
    let result;
    try { result = await db.query(sql, values); } catch (error) {
      if (values?.length || !(error instanceof Error) || !error.message.includes("multiple commands")) throw error;
      result = (await db.exec(sql)).at(-1);
    }
    return { rows: result?.rows ?? [], rowCount: result?.affectedRows ?? 0 };
  }
  connection.pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  vi.stubEnv("ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY", "0");
  vi.stubEnv("ALPHA_EXCHANGE_COMMISSION_CHECKOUT_V1", "1");
  const start = Date.now(), born = new Date(start - 10_000).toISOString(), now = new Date(start).toISOString();
  const policy = { version: 3, id: "owner_wallet_usdt_v3" };
  const repository = await getAlphaExchangeRepository();
  try {
    await repository.ensureReady();
    const directory = path.join(process.cwd(), "supabase", "migrations"), files = await fs.readdir(directory);
    const prefixes = ["20260925154330", "20260925163055", "20261003200429", "20261004220600", "20261006212854",
      "20261011145639", "20261011205852", "20261016130658", "20261017211725", "20261017212857",
      "20261127000100", "20261127020000", "20261127020100", "20261127025900", "20261127030000"];
    for (const prefix of prefixes) {
      const name = files.find(value => value.startsWith(prefix + "_"));
      if (!name) throw Error("Missing baseline migration " + prefix);
      await db.exec(await fs.readFile(path.join(directory, name), "utf8"));
    }
    const selection = files.find(value => value.endsWith("_owner_checkout_network_selection.sql"))!;
    await db.exec(await fs.readFile(path.join(directory, selection), "utf8"));
    await db.query("UPDATE alpha_exchange.commission_recipient_policy SET retired_at=$1", [new Date(start - 60_000).toISOString()]);
    await db.query("UPDATE alpha_exchange.commission_evm_rail_policy SET enabled_at=$1", [new Date(start - 60_000).toISOString()]);
    await expect(assertOwnerCommissionStorageReady()).rejects.toThrow("temporarily unavailable");
    await db.exec("CREATE ROLE owner_resolution_writer NOLOGIN BYPASSRLS; CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; GRANT USAGE ON SCHEMA alpha_exchange TO owner_resolution_writer; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA alpha_exchange TO owner_resolution_writer; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA alpha_exchange TO owner_resolution_writer;");
    const migration = files.find(value => value.endsWith("_owner_commission_resolution.sql"))!;
    await db.exec(await fs.readFile(path.join(directory, migration), "utf8"));
    expect((await db.query("SELECT has_function_privilege('owner_resolution_writer','alpha_exchange.valid_owner_commission_resolution(jsonb)','EXECUTE') writer, has_function_privilege('anon','alpha_exchange.valid_owner_commission_resolution(jsonb)','EXECUTE') anon, has_function_privilege('authenticated','alpha_exchange.owner_checkout_successor(jsonb,jsonb)','EXECUTE') authenticated")).rows[0])
      .toEqual({ writer: true, anon: false, authenticated: false });
    await db.exec("SET ROLE owner_resolution_writer");
    await assertOwnerCommissionStorageReady();
    async function user(id: string, role: string) {
      const payload = { id, email: id + "@example.test", role, sellerStatus: "approved_seller", availabilityStatus: "available", onlineStatus: "online", createdAt: born, updatedAt: born };
      await db.query("INSERT INTO alpha_exchange.users(id,email,role,seller_status,availability_status,online_status,created_at,updated_at,sort_index,payload) VALUES($1,$2,$3,'approved_seller','available','online',$4,$4,0,$5)", [id, payload.email, role, born, payload]);
    }
    await user("owner", "owner"); await user("seller", "approved_seller");
    async function fee(id: string, amount: number) {
      const payload = { id, sellerId: "seller", source: "admin_manual", issuedByUserId: "owner", paymentStatus: "pending",
        rate: 0, grossAmount: 0, commissionAmount: amount, createdAt: born, updatedAt: born, checkoutPolicy: policy };
      await db.query("INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,created_at,updated_at,sort_index,payload) VALUES($1,'seller','pending',$2,$2,0,$3)", [id, born, payload]);
    }
    const operation = (tail: string) => "11111111-1111-4111-8111-" + tail.padStart(12, "0");
    async function decision(id: string, outcome: "paid" | "waived", tail: string) {
      const snapshot = await repository.loadSnapshot();
      applyOwnerCommissionResolution(snapshot, { commissionId: id, actorUserId: "owner", operationId: operation(tail), outcome, reason: "Synthetic owner decision" }, now);
      return snapshot;
    }
    const save = (snapshot: AlphaExchangeDb, selectedTables: ("commissions" | "audit_logs")[] = ["commissions", "audit_logs"]) =>
      repository.saveSnapshot(snapshot, { selectedTables });
    await fee("existing-v3", 40);
    const paid = await updateCommissionPaymentStatus({ commissionId: "existing-v3", actorUserId: "owner", paymentStatus: "paid",
      paymentVerificationStatus: "verified", reason: "Owner confirmed payment offline", clientOperationId: operation("1") });
    expect(paid).toMatchObject({ paymentStatus: "paid", paymentVerificationStatus: "verified", paymentProvider: "owner_manual", ownerResolution: { outcome: "paid" } });
    expect(paid.paymentSignature).toBeUndefined();
    expect(await updateCommissionPaymentStatus({ commissionId: "existing-v3", actorUserId: "owner", paymentStatus: "paid",
      reason: "Owner confirmed payment offline", clientOperationId: operation("1") })).toMatchObject({ ownerResolution: { operationId: operation("1") } });
    expect((await db.query("SELECT count(*)::int AS count FROM alpha_exchange.notifications")).rows[0]).toEqual({ count: 1 });
    await expect(db.query("INSERT INTO alpha_exchange.commission_batch_receipt_reservations(signature_key,batch_id,seller_id,commission_ids,approved_by_user_id,created_at) VALUES($1,'late-manual','seller',ARRAY['existing-v3'],'owner',$2)", ["a".repeat(64), now]))
      .rejects.toThrow("Owner-resolved commission");
    await expect(db.query("UPDATE alpha_exchange.commissions SET payment_status='pending',payload=payload || '{\"paymentStatus\":\"pending\"}'::jsonb WHERE id='existing-v3'")).rejects.toThrow("immutable");
    await fee("rollback", 5);
    let draft = await decision("rollback", "waived", "2");
    await expect(save(draft, ["commissions"])).rejects.toThrow("journal");
    await expect(save(draft, ["audit_logs"])).rejects.toThrow("commit together");
    expect((await db.query("SELECT payment_status FROM alpha_exchange.commissions WHERE id='rollback'")).rows[0]).toEqual({ payment_status: "pending" });
    expect((await db.query("SELECT count(*)::int AS count FROM alpha_exchange.audit_logs WHERE id=$1", [draft.commissionRecords.find(row => row.id === "rollback")!.ownerResolution!.id])).rows[0]).toEqual({ count: 0 });
    await db.query("UPDATE alpha_exchange.users SET role='admin',payload=payload || '{\"role\":\"admin\"}'::jsonb WHERE id='owner'");
    await expect(save(draft)).rejects.toThrow("owner authorization");
    await db.query("UPDATE alpha_exchange.users SET role='owner',payload=payload || '{\"role\":\"owner\"}'::jsonb WHERE id='owner'");
    await db.query("INSERT INTO alpha_exchange.commission_batch_receipt_reservations(signature_key,batch_id,seller_id,commission_ids,approved_by_user_id,created_at) VALUES($1,'reserved-first','seller',ARRAY['rollback'],'owner',$2)", ["b".repeat(64), now]);
    await expect(save(draft)).rejects.toThrow("reserved commission");
    // Keep the reserved synthetic fee out of this separate partial-group seller.
    await user("partial", "approved_seller");
    for (const [id, amount] of [["remaining", 40], ["removed", 0.5]] as const) {
      const payload = { id, sellerId: "partial", source: "trade", paymentStatus: "pending", commissionAmount: amount, rate: 0, grossAmount: 0, createdAt: born, updatedAt: born, checkoutPolicy: policy };
      await db.query("INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,created_at,updated_at,sort_index,payload) VALUES($1,'partial','pending',$2,$2,0,$3)", [id, born, payload]);
    }
    const service = createCommissionCheckoutWorkflow({ read: () => repository.loadSnapshot(),
      atomic: async mutation => { const snapshot = await repository.loadSnapshot(); const result = mutation(snapshot); await repository.saveSnapshot(snapshot, { selectedTables: ["commissions", "audit_logs", "notifications"] }); return result; },
      ownerNetworkChangesEnabled: true, ownerNetworks: async () => ["TRC20"], prepareOwnerRoute: async () => ({ version: 2, network: "TRC20", recipient: PLATFORM_RECEIVING_ADDRESSES.TRC20 }),
      destination: () => PLATFORM_RECEIVING_ADDRESSES.TRC20, verify: async () => ({ verified: true }), now: () => start + 1_000, random: () => 0 });
    const original = await service.issue({ sellerId: "partial", network: "TRC20" });
    draft = await decision("removed", "waived", "3");
    await save(draft);
    expect(await service.state("partial")).toMatchObject({ status: "ready", checkout: null, pendingCount: 1, totalDueUsdt: 40, lastPayment: null });
    const successor = await service.issue({ sellerId: "partial", network: "TRC20" });
    expect(Math.abs(successor.expectedMicros - original.dueMicros)).toBeGreaterThan(2_000_000);
    expect(successor.commissions.map(row => row.id)).toEqual(["remaining"]);
    const late = { network: "TRC20" as const, recipient: PLATFORM_RECEIVING_ADDRESSES.TRC20, signature: "c".repeat(64), amountMicros: original.expectedMicros, timestamp: start + 1_000 };
    expect(await service.reconcile({ deposits: [late], deadline: start + 60_000 })).toMatchObject({ verified: 0 });
    const direct = { kind: "commission_checkout_settled_v1", checkoutId: successor.id, checkout: successor, receipt: late };
    await expect(db.query("INSERT INTO alpha_exchange.commission_batch_receipt_reservations(signature_key,batch_id,seller_id,commission_ids,approved_by_user_id,created_at,checkout_settlement) VALUES($1,$2,'partial',ARRAY['remaining'],'partial',$3,$4)", [late.signature, successor.id, now, direct]))
      .rejects.toThrow("Retired invoice receipt");
    expect(await service.reconcile({ deposits: [late, { ...late, signature: "d".repeat(64), amountMicros: successor.expectedMicros }], deadline: start + 60_000 })).toMatchObject({ verified: 1 });
    expect((await service.state("partial")).carriedShortfallUsdt).toBe((40_000_000 - successor.expectedMicros) / 1e6);
    const final = await repository.loadSnapshot();
    expect(final.commissionRecords.find(row => row.id === "removed")?.paymentStatus).toBe("waived");
    expect(final.commissionRecords.find(row => row.id === "remaining")?.paymentStatus).toBe("paid");
    await expect(decision("remaining", "waived", "4")).rejects.toThrow("settled commission");
    expect(await service.reconcile({ deposits: [{ ...late, signature: "e".repeat(64) }], deadline: start + 60_000 })).toMatchObject({ verified: 0 });
  } finally { await db.close(); }
}, 120_000);
