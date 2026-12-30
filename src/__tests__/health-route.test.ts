// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkRuntimeDatabaseHealth: vi.fn(),
}));

vi.mock("@/lib/database-health", () => ({
  checkRuntimeDatabaseHealth: mocks.checkRuntimeDatabaseHealth,
}));

import { GET } from "@/app/api/health/route";

describe("GET /api/health", () => {
  beforeEach(() => {
    mocks.checkRuntimeDatabaseHealth.mockReset();
  });

  it("returns the stable healthy response contract", async () => {
    mocks.checkRuntimeDatabaseHealth.mockResolvedValue({ status: "ok", durationMs: 18 });

    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
    expect(response.headers.get("server-timing")).toMatch(/^health;dur=\d+, db;dur=18$/);
    expect(response.headers.get("x-health-route-ms")).toMatch(/^\d+$/);
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      checks: { database: "ok" },
      responseTimeMs: 18,
    });
  });

  it("returns 503 when the database readiness probe fails", async () => {
    mocks.checkRuntimeDatabaseHealth.mockResolvedValue({
      status: "error",
      durationMs: 4_001,
      reason: "timeout",
    });

    const response = await GET();

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("10");
    await expect(response.json()).resolves.toMatchObject({
      status: "degraded",
      checks: { database: "error" },
      responseTimeMs: 4_001,
    });
  });

  it("shares an in-flight outage probe but immediately rechecks after it settles", async () => {
    mocks.checkRuntimeDatabaseHealth.mockResolvedValueOnce({ status: "error", durationMs: 100 })
      .mockResolvedValueOnce({ status: "ok", durationMs: 10 });
    const wave = await Promise.all(Array.from({ length: 20 }, () => GET()));
    expect(wave.every(response => response.status === 503)).toBe(true);
    expect(mocks.checkRuntimeDatabaseHealth).toHaveBeenCalledOnce();
    const recovered = await GET();
    expect(recovered.status).toBe(200);
    expect(recovered.headers.has("Retry-After")).toBe(false);
    expect(mocks.checkRuntimeDatabaseHealth).toHaveBeenCalledTimes(2);
  });
});
