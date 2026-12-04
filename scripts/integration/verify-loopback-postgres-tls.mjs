import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { requireAuditDatabaseUrl } from "./audit-database-url.mjs";

const target = requireAuditDatabaseUrl(process.env.ALPHA_OWNER_COMMISSION_TEST_DATABASE_URL ?? "");
const ca = process.env.SUPABASE_DB_CA;
assert(ca?.includes("-----BEGIN CERTIFICATE-----"), "The isolated database CA is required.");
const clientOptions = { connectionString: target.toString(), connectionTimeoutMillis: 1000 };

async function readTlsState(trustedCa) {
  const client = new pg.Client({ ...clientOptions, ssl: { rejectUnauthorized: true, ca: trustedCa } });
  try {
    await client.connect();
    const result = await client.query("SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()");
    return result.rows[0]?.ssl === true;
  } finally { await client.end(); }
}

// A concurrent server reload can acknowledge the signal before serving with TLS.
const deadline = Date.now() + 10000;
for (;;) {
  try {
    assert(await readTlsState(ca), "The guarded audit database must negotiate TLS.");
    break;
  } catch (error) {
    if (Date.now() >= deadline) throw error;
    await delay(200);
  }
}
await assert.rejects(() => readTlsState(undefined), error =>
  ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SELF_SIGNED_CERT_IN_CHAIN", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY"].includes(error.code));
console.log("Verified TLS on the disposable PostgreSQL service; an untrusted connection was rejected.");
