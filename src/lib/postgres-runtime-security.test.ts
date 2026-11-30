// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attachDatabasePool: vi.fn(),
  pool: { on: vi.fn() },
  poolConstructor: vi.fn(),
}));

vi.mock("@vercel/functions", () => ({
  attachDatabasePool: mocks.attachDatabasePool,
}));

vi.mock("pg", () => ({
  Pool: function PoolMock(config: unknown) {
    mocks.poolConstructor(config);
    return mocks.pool;
  },
}));

import { getRuntimePostgresPool } from "@/lib/postgres-runtime";

const originalNodeEnv = process.env.NODE_ENV;

function setNodeEnv(value: string | undefined) {
  Object.defineProperty(process.env, "NODE_ENV", {
    configurable: true,
    enumerable: true,
    writable: true,
    value,
  });
}

describe("PostgreSQL runtime TLS", () => {
  beforeEach(() => {
    // Exercise PostgreSQL when the browser build inherits its local fixture flag.
    vi.stubEnv("ALPHA_EXCHANGE_FORCE_INMEMORY_REPOSITORY", undefined);
  });

  afterEach(() => {
    delete (globalThis as typeof globalThis & {
      __alphaTradersRuntimeDbPool?: unknown;
    }).__alphaTradersRuntimeDbPool;
    delete process.env.SUPABASE_DB_URL;
    delete process.env.SUPABASE_DB_SSL;
    delete process.env.SUPABASE_DB_CA;
    vi.unstubAllEnvs();
    setNodeEnv(originalNodeEnv);
    vi.clearAllMocks();
  });

  it("forbids disabling database TLS verification in production", () => {
    setNodeEnv("production");
    process.env.SUPABASE_DB_URL = "postgresql://user:pass@pooler.example.com/db";
    process.env.SUPABASE_DB_SSL = "false";
    expect(() => getRuntimePostgresPool()).toThrow(/cannot be disabled/i);
    expect(mocks.poolConstructor).not.toHaveBeenCalled();
  });

  it("verifies the server certificate and accepts an explicit provider CA", () => {
    setNodeEnv("production");
    process.env.SUPABASE_DB_URL = "postgresql://user:pass@pooler.example.com/db?ssl=no-verify&sslmode=no-verify&uselibpqcompat=true";
    process.env.SUPABASE_DB_CA = "test-provider-ca";
    getRuntimePostgresPool();
    expect(mocks.poolConstructor).toHaveBeenCalledWith(expect.objectContaining({
      connectionString: "postgresql://user:pass@pooler.example.com/db",
      ssl: {
        rejectUnauthorized: true,
        ca: "test-provider-ca",
      },
      max: 5,
      idleTimeoutMillis: 5_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 10_000,
      query_timeout: 12_000,
    }));
    expect(mocks.attachDatabasePool).toHaveBeenCalledWith(mocks.pool);
  });

  it.each(["0", "no-verify"])(
    "strips the pg ssl=%s connection-string TLS bypass",
    (ssl) => {
      setNodeEnv("production");
      process.env.SUPABASE_DB_URL =
        `postgresql://user:pass@pooler.example.com/db?ssl=${ssl}`;
      getRuntimePostgresPool();
      expect(mocks.poolConstructor).toHaveBeenCalledWith(expect.objectContaining({
        connectionString: "postgresql://user:pass@pooler.example.com/db",
        ssl: { rejectUnauthorized: true },
      }));
    },
  );
});
