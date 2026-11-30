// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import type { Pool } from "pg";
import { PGlite } from "@electric-sql/pglite";
import { getAlphaExchangeRepository } from "./alpha-exchange-repository";
import { invalidateAlphaExchangeStoreCache } from "./alpha-exchange-store";
import { createCommissionCheckoutWorkflow, type CheckoutDeposit } from "./commission-checkout-workflow";
import { PLATFORM_RECEIVING_ADDRESSES } from "./platform-receiving-addresses";
import { EVM_USDT_CHECKOUT_NETWORKS } from "./commission-evm-route";
import { evmScope } from "./commission-evm-observer";

const connection = vi.hoisted(() => ({ pool: null as Pool | null }));
vi.mock("./postgres-runtime", () => ({ getRuntimePostgresPool: () => connection.pool }));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); connection.pool = null; invalidateAlphaExchangeStoreCache(); });

test("production-schema rail repair preserves balances, receipt identity, contenders and private writer permissions", async () => {
  const db = new PGlite();
  const sqlErrors: string[] = [];
  async function query(input: string | { text: string; values?: unknown[] }, args?: unknown[]) {
    const sql = typeof input === "string" ? input : input.text;
    const values = typeof input === "string" ? args : input.values;
    try {
      let result;
      try { result = await db.query(sql, values); } catch (error) {
        if (values?.length || !(error instanceof Error) || !error.message.includes("multiple commands")) throw error;
        result = (await db.exec(sql)).at(-1);
      }
      return { rows: result?.rows ?? [], rowCount: result?.affectedRows ?? 0 };
    } catch (error) { sqlErrors.push((error as Error).message); throw error; }
  }
  connection.pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
  vi.stubEnv("ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY", "0");
  vi.stubEnv("ALPHA_EXCHANGE_COMMISSION_CHECKOUT_V1", "1");
  const start = Math.floor(Date.now() / 1000) * 1000 - 600_000;
  let now = start;
  const iso = (time: number) => new Date(time).toISOString();
  const policy = { version: 3, id: "owner_wallet_usdt_v3" };
  const blockHash = (n: number) => "0x" + n.toString(16).padStart(64, "0");
  const tronRoute = { version: 2 as const, network: "TRC20" as const, recipient: PLATFORM_RECEIVING_ADDRESSES.TRC20 };
  const bepRoute = { version: 3 as const, network: "BEP20" as const, ...EVM_USDT_CHECKOUT_NETWORKS.BEP20,
    recipient: PLATFORM_RECEIVING_ADDRESSES.BEP20, fromBlock: 100, fromBlockHash: blockHash(100) };
  const repository = await getAlphaExchangeRepository();
  try {
    await repository.ensureReady();
    const directory = path.join(process.cwd(), "supabase", "migrations");
    const files = await fs.readdir(directory);
    const prefixes = ["20260925154330", "20260925163055", "20261003200429", "20261004220600", "20261006212854",
      "20261011145639", "20261011205852", "20261016130658", "20261017211725", "20261017212857",
      "20261127000100", "20261127020000", "20261127020100", "20261127025900", "20261127030000",
      "20261127162507", "20261127164930", "20261127175130", "20261127232844", "20261128005743"];
    for (const prefix of prefixes) {
      const name = files.find(value => value.startsWith(prefix + "_"));
      if (!name) throw Error("Missing baseline migration " + prefix);
      await db.exec(await fs.readFile(path.join(directory, name), "utf8"));
    }
    await db.query("UPDATE alpha_exchange.commission_recipient_policy SET retired_at=$1", [iso(start - 3_600_000)]);
    await db.query("UPDATE alpha_exchange.commission_evm_rail_policy SET enabled_at=$1", [iso(start - 3_600_000)]);
    await db.exec("CREATE ROLE rail_repair_writer NOLOGIN BYPASSRLS; CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; GRANT USAGE ON SCHEMA alpha_exchange TO rail_repair_writer; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA alpha_exchange TO rail_repair_writer; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA alpha_exchange TO rail_repair_writer;");
    const repairName = files.find(value => value.endsWith("_commission_receiving_rail_attribution.sql"));
    if (!repairName) throw Error("Missing receiving-rail repair");
    const repair = await fs.readFile(path.join(directory, repairName), "utf8");
    async function seed(seller: string, amount: number, extra: Record<string, unknown> = {}) {
      const born = iso(now - 1_000);
      const user = { id: seller, email: seller + "@example.test", role: "approved_seller", sellerStatus: "approved_seller",
        availabilityStatus: "available", onlineStatus: "online", createdAt: born, updatedAt: born };
      await db.query("INSERT INTO alpha_exchange.users(id,email,role,seller_status,availability_status,online_status,created_at,updated_at,sort_index,payload) VALUES($1,$2,'approved_seller','approved_seller','available','online',$3,$3,0,$4)", [seller, user.email, born, user]);
      const fee = { id: "fee-" + seller, sellerId: seller, source: "trade", rate: 0, grossAmount: 0,
        commissionAmount: amount, paymentStatus: "pending", createdAt: born, updatedAt: born, checkoutPolicy: policy, ...extra };
      await db.query("INSERT INTO alpha_exchange.commissions(id,seller_id,payment_status,created_at,updated_at,sort_index,payload) VALUES($1,$2,$3,$4,$5,0,$6)", [fee.id, seller, fee.paymentStatus, fee.createdAt, fee.updatedAt, fee]);
      return fee;
    }
    const service = createCommissionCheckoutWorkflow({ read: () => repository.loadSnapshot(),
      atomic: async mutation => { const snapshot = await repository.loadSnapshot(); const result = mutation(snapshot);
        await repository.saveSnapshot(snapshot, { selectedTables: ["commissions", "audit_logs", "notifications"] }); return result; },
      ownerNetworkChangesEnabled: true, ownerNetworks: async () => ["TRC20", "BEP20"],
      prepareOwnerRoute: async network => network === "TRC20" ? tronRoute : bepRoute,
      destination: network => PLATFORM_RECEIVING_ADDRESSES[network], verify: async () => ({ verified: true }), now: () => now, random: () => 0 });
    const reconcile = (deposit: CheckoutDeposit) => service.reconcile({ deposits: [deposit], deadline: now + 60_000 });
    const bepDeposit = (hash: string, timestamp: number): CheckoutDeposit => ({ ...bepRoute, signature: "0x" + hash,
      receiptKey: "evm:56:" + hash, eventKeys: ["evm:56:" + hash + ":0"], logIndices: [0],
      amountMicros: 6_100_000, timestamp, blockNumber: 101, blockHash: blockHash(101),
      coverage: { scope: evmScope(bepRoute), throughBlock: 102, throughHash: blockHash(102) } });

    // Reproduce the two observed live failures against the installed baseline.
    await seed("historical-erc", 7, { checkoutPolicy: undefined, paymentStatus: "paid", paymentVerificationStatus: "verified",
      paymentNetwork: "ERC20", paymentSignature: "0x" + "a".repeat(64), paidAt: iso(start - 7_200_000), createdAt: iso(start - 8_000_000) });
    await seed("tron-current", 6.988934);
    await service.issue({ sellerId: "tron-current", network: "TRC20" });
    const tronDeposit = { network: "TRC20" as const, recipient: tronRoute.recipient, signature: "b".repeat(64), amountMicros: 7_000_000, timestamp: now + 1_000 };
    now += 2_000;
    expect(await reconcile(tronDeposit)).toMatchObject({ verified: 0, errors: 1 });
    expect(sqlErrors).toContain("Receipt amount belongs to another commission");

    now += 60_000;
    await seed("bep-prior", 6.107198);
    const prior = await service.issue({ sellerId: "bep-prior", network: "BEP20" });
    const priorDeposit = bepDeposit("c".repeat(64), now + 1_000);
    now += 2_000;
    expect(await reconcile(priorDeposit), sqlErrors.join(" | ")).toMatchObject({ verified: 1 });
    const priorPaidAt = now;
    now += 60_000;
    await seed("bep-current", 6.10145);
    await service.issue({ sellerId: "bep-current", network: "BEP20" });
    const currentDeposit = bepDeposit("d".repeat(64), now + 1_000);
    now += 2_000;
    expect(await reconcile(currentDeposit)).toMatchObject({ verified: 0, errors: 1 });
    expect(sqlErrors).toContain("Receipt amount reserved for another checkout");
    expect((await db.query("SELECT alpha_exchange.is_earlier_checkout_received_amount($1,6100000,$2) AS allowed", [prior.id, currentDeposit.timestamp])).rows).toEqual([{ allowed: false }]);

    now += 60_000;
    await seed("other-rail-known", 7);
    await service.issue({ sellerId: "other-rail-known", network: "BEP20" });
    // An owner fee without payment instructions cannot claim a deposit either.
    await seed("owner-unissued", 7);

    // The migration itself changes definitions/grants only, even when repeated.
    const financialTables = ["commissions", "audit_logs", "notifications", "commission_checkouts", "commission_checkout_amount_reservations",
      "commission_batch_receipt_reservations", "commission_evm_receipt_claims", "commission_receipt_hash_namespaces"];
    const financialRows = async () => Promise.all(financialTables.map(async table => (await db.query(`SELECT to_jsonb(t) AS row FROM alpha_exchange.${table} t ORDER BY to_jsonb(t)::text`)).rows));
    const before = await financialRows();
    const existingPermissions = async () => (await db.query("SELECT proname,proacl,prosecdef,proconfig FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='alpha_exchange' AND p.proname IN ('is_earlier_checkout_received_amount','commission_checkout_tolerance_matches','reserve_commission_checkout') ORDER BY proname")).rows;
    const permissionsBefore = await existingPermissions();
    try { await db.exec(repair); await db.exec(repair); }
    catch (error) {
      const detail = error as Error & { position?: string; internalPosition?: string; internalQuery?: string; where?: string };
      throw new Error([detail.message, detail.position, detail.internalPosition, detail.where, detail.internalQuery].filter(Boolean).join(" | "), { cause: error });
    }
    expect(await financialRows()).toEqual(before);
    expect(await existingPermissions()).toEqual(permissionsBefore);
    expect((await db.query("SELECT has_function_privilege('rail_repair_writer','alpha_exchange.commission_references_share_receiving_rail(jsonb,jsonb)','EXECUTE') AS writer, has_function_privilege('anon','alpha_exchange.commission_references_share_receiving_rail(jsonb,jsonb)','EXECUTE') AS anon, has_function_privilege('authenticated','alpha_exchange.commission_reference_receiving_rails(jsonb)','EXECUTE') AS authenticated")).rows).toEqual([{ writer: true, anon: false, authenticated: false }]);
    const functions = await db.query<{ proname: string; prosecdef: boolean; proconfig: string[]; proacl: string[] }>("SELECT proname,prosecdef,proconfig,proacl FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='alpha_exchange' AND p.proname IN ('commission_reference_receiving_rails','commission_references_share_receiving_rail','is_earlier_checkout_received_amount','commission_checkout_tolerance_matches','reserve_commission_checkout')");
    expect(functions.rows).toHaveLength(5);
    for (const fn of functions.rows) {
      expect(fn.prosecdef).toBe(false);
      expect(fn.proconfig).toContain("search_path=pg_catalog, alpha_exchange");
      if (fn.proname !== "reserve_commission_checkout") expect((fn.proacl ?? []).some(grant => grant.startsWith("=X/"))).toBe(false);
    }
    await db.exec("SET ROLE rail_repair_writer");
    expect((await db.query("SELECT alpha_exchange.is_earlier_checkout_received_amount($1,6100000,$2) AS allowed", [prior.id, currentDeposit.timestamp])).rows).toEqual([{ allowed: true }]);
    for (const timestamp of [priorPaidAt - 1, priorPaidAt]) {
      expect((await db.query("SELECT alpha_exchange.is_earlier_checkout_received_amount($1,6100000,$2) AS allowed", [prior.id, timestamp])).rows).toEqual([{ allowed: false }]);
    }
    expect((await db.query("SELECT alpha_exchange.is_earlier_checkout_received_amount($1,$2,$3) AS allowed", [prior.id, prior.expectedMicros, currentDeposit.timestamp])).rows).toEqual([{ allowed: false }]);
    expect(await reconcile(tronDeposit), sqlErrors.join(" | ")).toMatchObject({ verified: 1 });
    expect(await reconcile(currentDeposit), sqlErrors.join(" | ")).toMatchObject({ verified: 1 });
    expect((await db.query("SELECT checkout_id FROM alpha_exchange.commission_checkout_amount_reservations WHERE amount_micros=6100000")).rows).toEqual([{ checkout_id: prior.id }]);
    expect((await db.query("SELECT chain_id,tx_hash FROM alpha_exchange.commission_evm_receipt_claims ORDER BY tx_hash")).rows).toEqual([{ chain_id: 56, tx_hash: "c".repeat(64) }, { chain_id: 56, tx_hash: "d".repeat(64) }]);
    expect(await reconcile(currentDeposit)).toMatchObject({ verified: 0 });

    // Same-chain transaction identity still cannot be assigned to a new group.
    now += 60_000;
    await seed("bep-next", 6.10145);
    const next = await service.issue({ sellerId: "bep-next", network: "BEP20" });
    await expect(db.query("INSERT INTO alpha_exchange.commission_evm_receipt_claims SELECT chain_id,tx_hash,$1,recipient,block_number,block_hash,coverage_through,coverage_hash,log_indices,received_micros,token_contract FROM alpha_exchange.commission_evm_receipt_claims WHERE tx_hash=$2", [next.id, "d".repeat(64)])).rejects.toThrow(/duplicate key/);
    expect(await reconcile({ ...currentDeposit, timestamp: now + 1_000 })).toMatchObject({ verified: 0 });

    // Same-recipient contenders, unknown destinations, and pre-issuance receipts remain blocked.
    now += 60_000;
    await seed("tron-contender", 30.1);
    const contender = await service.issue({ sellerId: "tron-contender", network: "TRC20" });
    await seed("tron-target", 30.2);
    const target = await service.issue({ sellerId: "tron-target", network: "TRC20" });
    const ambiguous = { ...tronDeposit, signature: "e".repeat(64), amountMicros: 30_150_000, timestamp: now + 1_000 };
    now += 2_000;
    const ambiguousResult = await reconcile(ambiguous);
    expect(ambiguousResult.verified).toBe(0);
    expect(ambiguousResult.review).toBeGreaterThan(0);
    expect((await db.query("SELECT alpha_exchange.commission_checkout_tolerance_matches($1,$2) AS allowed", [target, ambiguous])).rows).toEqual([{ allowed: false }]);
    expect((await db.query("SELECT alpha_exchange.commission_checkout_tolerance_matches($1,$2) AS allowed", [target, { ...ambiguous, timestamp: Date.parse(target.createdAt) - 1 }])).rows).toEqual([{ allowed: false }]);
    expect((await db.query("SELECT alpha_exchange.commission_references_share_receiving_rail($1,$2) AS shared", [contender, target])).rows).toEqual([{ shared: true }]);
    expect((await db.query("SELECT alpha_exchange.commission_references_share_receiving_rail($1,$2) AS shared", [{ onchainRoute: { network: "TRC20", recipient: "invalid" } }, target])).rows).toEqual([{ shared: true }]);
    expect((await db.query("SELECT alpha_exchange.commission_references_share_receiving_rail($1,$2) AS shared", [{ checkoutPolicy: policy, paymentStatus: "paid", paymentVerificationStatus: "verified", paymentNetwork: "TRC20" }, target])).rows).toEqual([{ shared: true }]);
    const final = await repository.loadSnapshot();
    expect(final.commissionRecords.find(row => row.id === "fee-tron-current")?.paymentStatus).toBe("paid");
    expect(final.commissionRecords.find(row => row.id === "fee-bep-current")?.paymentStatus).toBe("paid");
    expect(final.commissionRecords.find(row => row.id === "fee-tron-target")?.paymentStatus).toBe("pending");
    expect(final.commissionRecords.find(row => row.id === "fee-tron-contender")?.paymentStatus).toBe("pending");
    expect((await db.query("SELECT count(*)::int AS count FROM alpha_exchange.commission_batch_receipt_reservations")).rows).toEqual([{ count: 3 }]);
  } finally { await db.close(); }
}, 120_000);
