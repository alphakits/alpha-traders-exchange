import { defineConfig, devices } from "@playwright/test";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { requireAuditDatabaseUrl } from "./scripts/integration/audit-database-url.mjs";

const database = requireAuditDatabaseUrl(process.env.ALPHA_OWNER_COMMISSION_TEST_DATABASE_URL ?? "");
const ca = process.env.SUPABASE_DB_CA;
if (!ca || process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VERCEL || process.env.RAILWAY_PROJECT_ID
  || readdirSync(process.cwd()).some(name => /^\.env(?:\.|$)/.test(name) && name !== ".env.example")) {
  throw new Error("Use an isolated checkout with only the local test database and its trusted certificate.");
}
const port = 3249;
const baseURL = `http://localhost:${port}`;
export default defineConfig({
  testDir: "./e2e", testMatch: "owner-commission-postgres.spec.ts", workers: 1, retries: 0, forbidOnly: true,
  timeout: 90_000, expect: { timeout: 15_000 }, outputDir: "test-results/owner-commission-postgres",
  use: { ...devices["Desktop Chrome"], baseURL, screenshot: "only-on-failure" },
  webServer: {
    command: `node node_modules/next/dist/bin/next start -H 127.0.0.1 -p ${port}`,
    url: `${baseURL}/images/brand/alpha-traders-logo-192.png`, reuseExistingServer: false, timeout: 90_000,
    env: { NODE_ENV: "production", DATABASE_URL: database.toString(), SUPABASE_DB_CA: ca, SUPABASE_DB_SSL: "true",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9", NEXT_PUBLIC_SUPABASE_ANON_KEY: "isolated-browser-fixture",
      SUPABASE_SERVICE_ROLE_KEY: "isolated-browser-fixture", ALPHA_USDT_REQUEST_EMAIL_DELIVERY_ENABLED: "0",
      ALPHA_EXCHANGE_TWILIO_SEND_ENABLED: "false", ALPHA_EXCHANGE_TWILIO_OTP_SEND_ENABLED: "false", TMPDIR: tmpdir(),
      NODE_OPTIONS: `--require="${path.resolve("scripts/integration/owner-commission-loopback.cjs")}"`, NEXT_TELEMETRY_DISABLED: "1" },
  },
});
