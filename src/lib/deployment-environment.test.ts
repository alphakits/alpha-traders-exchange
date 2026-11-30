// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDeploymentEnvironment, hasRailwayPublicIngress } from "./deployment-environment";
import { isProductionSecurityRuntime, allowsLocalTestSupportRequest } from "./runtime-safety";
import { resolveClientIp } from "./client-ip";
import { checkRateLimit } from "./rate-limit";
import { validateUsdtReleaseConfig } from "./usdt-release-config";
import { runEnvValidation } from "./env-validation";


afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const railway = { RAILWAY_PROJECT_ID: "test-project", RAILWAY_ENVIRONMENT_ID: "test-environment" };
function hosted(extra: Record<string, string> = {}) {
  for (const [key, value] of Object.entries({ NODE_ENV: "production", VERCEL: "", VERCEL_ENV: "", ...railway,
    ALPHA_TRUSTED_INGRESS: "railway-public", ALPHA_DEPLOYMENT_ENV: "preview", ...extra })) vi.stubEnv(key, value);
}

describe("Railway deployment boundaries", () => {
  it.each([undefined, "", "staging", "Production", "preview"])("keeps non-production stage %s restricted", stage => {
    expect(getDeploymentEnvironment({ ...railway, ALPHA_DEPLOYMENT_ENV: stage })).toBe("preview");
  });
  it("requires explicit production and refuses mixed hosting identities", () => {
    expect(getDeploymentEnvironment({ ...railway, ALPHA_DEPLOYMENT_ENV: "production" })).toBe("production");
    expect(getDeploymentEnvironment({ ...railway, ALPHA_DEPLOYMENT_ENV: "production", VERCEL_ENV: "production" })).toBe("preview");
    expect(hasRailwayPublicIngress({ ...railway, ALPHA_TRUSTED_INGRESS: "railway-public", VERCEL: "1" })).toBe(false);
    expect(getDeploymentEnvironment({ VERCEL_ENV: "production" })).toBe("production");
    expect(getDeploymentEnvironment({})).toBeUndefined();
  });
  it.each(["RAILWAY_PROJECT_ID", "RAILWAY_ENVIRONMENT_ID"])("never downgrades a hosted process with %s", key => {
    hosted({ RAILWAY_PROJECT_ID: "", RAILWAY_ENVIRONMENT_ID: "", [key]: "hosted",
      ALPHA_E2E_TEST_SUPPORT: "1", ALPHA_E2E_LOOPBACK_ONLY: "1", SUPABASE_DB_URL: "", DATABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" });
    expect(isProductionSecurityRuntime()).toBe(true);
    expect(allowsLocalTestSupportRequest({ nextUrl: new URL("http://localhost/api/testing/state") })).toBe(false);
  });
  it("uses only Railway's normalized real IP despite forged alternative headers", () => {
    hosted();
    expect(resolveClientIp(new Headers({ "x-real-ip": "::ffff:8.8.8.8", "x-vercel-forwarded-for": "1.1.1.1",
      "x-forwarded-for": "9.9.9.9, 1.1.1.1", "cf-connecting-ip": "4.4.4.4" }))).toBe("8.8.8.8");
  });
  it.each(["", "8.8.8.8, 1.1.1.1", "256.1.1.1", "8.8.8.8:443"])("never falls back from malformed trusted IP %s", value => {
    hosted();
    expect(resolveClientIp(new Headers({ "x-real-ip": value, "x-forwarded-for": "8.8.8.8", "x-vercel-forwarded-for": "1.1.1.1" }))).toBe("unknown");
  });
  it.each<Record<string, string>>([{ ALPHA_TRUSTED_INGRESS: "" }, { RAILWAY_PROJECT_ID: "" }, { VERCEL: "1" }])("fails closed without an unambiguous configured edge: %j", extra => {
    hosted(extra);
    expect(resolveClientIp(new Headers({ "x-real-ip": "8.8.8.8", "x-vercel-forwarded-for": "1.1.1.1" }))).toBe("unknown");
  });
  it("forged forwarding headers cannot reset a Railway rate-limit bucket", () => {
    hosted();
    const input = { key: "railway-spoofed-header", maxRequests: 1, windowMs: 60_000 };
    expect(checkRateLimit({ ...input, headers: new Headers({ "x-real-ip": "8.8.8.8", "x-vercel-forwarded-for": "1.1.1.1" }) }).allowed).toBe(true);
    expect(checkRateLimit({ ...input, headers: new Headers({ "x-real-ip": "8.8.8.8", "x-vercel-forwarded-for": "2.2.2.2" }) }).allowed).toBe(false);
    expect(checkRateLimit({ ...input, headers: new Headers({ "x-real-ip": "9.9.9.9" }) }).allowed).toBe(true);
  });
  it("never treats a Railway process with leaked build-phase flags as a local build", () => {
    hosted({ NEXT_PHASE: "phase-production-build", NEXT_PUBLIC_SUPABASE_URL: "", NEXT_PUBLIC_SUPABASE_ANON_KEY: "" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => runEnvValidation()).toThrow(/Environment validation failed/);
  });
  it("requires approved recipients before a Railway preview can enable request email", () => {
    const errors = validateUsdtReleaseConfig({ ...railway, ALPHA_USDT_REQUEST_EMAIL_DELIVERY_ENABLED: "1",
      RESEND_API_KEY: "synthetic", EMAIL_FROM: "sender@example.test" });
    expect(errors.some(error => error.includes("ALPHA_EMAIL_STAGING_ALLOWLIST"))).toBe(true);
  });
});
