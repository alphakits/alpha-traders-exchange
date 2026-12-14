// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { APPROVED_TRON_CHECKOUT_RECIPIENTS } from "./commission-config";
import { commissionRecipientCutoverAt } from "./commission-tron-storage";

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  for (const key of ["VERCEL", "VERCEL_ENV", "RAILWAY_PROJECT_ID", "RAILWAY_ENVIRONMENT_ID",
    "DATABASE_URL", "SUPABASE_DB_URL", "SUPABASE_SERVICE_ROLE_KEY", "ALPHA_EXCHANGE_TRUST_WALLET_TRC20_RECEIVE_ADDRESS",
    "ALPHA_EXCHANGE_TRUST_WALLET_TRC20_ACTIVATED_AT"]) vi.stubEnv(key, undefined);
  vi.stubEnv("ALPHA_E2E_TEST_SUPPORT", "1");
  vi.stubEnv("ALPHA_E2E_LOOPBACK_ONLY", "1");
  vi.stubEnv("ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY", "1");
});
afterEach(() => vi.unstubAllEnvs());

it("reads the configured local cutover in the explicitly isolated browser fixture", async () => {
  await expect(commissionRecipientCutoverAt()).resolves.toBeNull();
  const activation = "2024-01-02T03:04:05.000Z";
  vi.stubEnv("ALPHA_EXCHANGE_TRUST_WALLET_TRC20_RECEIVE_ADDRESS", APPROVED_TRON_CHECKOUT_RECIPIENTS[0]);
  vi.stubEnv("ALPHA_EXCHANGE_TRUST_WALLET_TRC20_ACTIVATED_AT", activation);
  await expect(commissionRecipientCutoverAt()).resolves.toBe(Date.parse(activation));
});

it.each([
  ["ALPHA_E2E_TEST_SUPPORT", undefined], ["ALPHA_E2E_LOOPBACK_ONLY", undefined],
  ["ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY", undefined], ["VERCEL", "1"],
  ["VERCEL_ENV", "preview"], ["RAILWAY_PROJECT_ID", "deployment"], ["RAILWAY_ENVIRONMENT_ID", "deployment"],
  ["DATABASE_URL", "configured"], ["SUPABASE_DB_URL", "configured"], ["SUPABASE_SERVICE_ROLE_KEY", "configured"],
] as const)("requires persisted policy when %s changes the fixture boundary", async (key, value) => {
  vi.stubEnv(key, value);
  await expect(commissionRecipientCutoverAt(null)).rejects.toThrow("Fee routing policy is unavailable");
});
