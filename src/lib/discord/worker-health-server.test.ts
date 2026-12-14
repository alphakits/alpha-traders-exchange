// @vitest-environment node

import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { DiscordDiagnostics } from "@/lib/discord/diagnostics";
import { createDiscordWorkerAuthHeaders } from "@/lib/discord/worker-health-auth";
import { createDiscordWorkerHealthServer } from "@/lib/discord/worker-health-server";
import type { ProductionHealthSnapshot } from "@/lib/production-health-worker";

const healthSecret = "w".repeat(32);
const now = 1_700_000_000_000;
const nonce = "123e4567-e89b-42d3-a456-426614174000";
const diagnostics: DiscordDiagnostics = {
  status: "healthy",
  connected: true,
  readyState: "ready",
  botUsername: "test-bot",
  guildName: "Test Guild",
  guildId: "5".repeat(18),
  apiLatencyMs: 38,
  connectionUptimeMs: 900,
  error: null,
};
const servers: ReturnType<typeof createDiscordWorkerHealthServer>[] = [];

async function startServer() {
  const server = createDiscordWorkerHealthServer({
    service: { getDiagnostics: () => diagnostics },
    healthSecret,
    now: () => now,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return `http://127.0.0.1:${port}`;
}

const resourceDiagnostics = {
  status: "ready" as const,
  totalCount: 13,
  readyCount: 13,
  missingCount: 0,
  errorCode: null,
};

afterEach(async () => {
  await Promise.all(servers.splice(0).map(
    (server) => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  ));
});

describe("Discord worker health server", () => {
  it("serves cached public monitoring evidence without changing worker liveness or private readiness", async () => {
    const snapshot: ProductionHealthSnapshot = {
      schemaVersion: 1, source: "railway-worker", intervalSeconds: 300, maximumGapSeconds: 900,
      historyPersistence: "healthy",
      status: "verification_limited", continuousSinceUtc: null, latest: null, history: [],
    };
    const getSnapshot = vi.fn(() => snapshot);
    const server = createDiscordWorkerHealthServer({
      service: { getDiagnostics: () => diagnostics }, healthSecret, now: () => now,
      productionHealth: { getSnapshot },
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const response = await fetch(`${origin}/health/public-production`);
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual(snapshot);
    expect(getSnapshot).toHaveBeenCalledOnce();
    expect((await fetch(`${origin}/health/live`)).status).toBe(200);
    expect((await fetch(`${origin}/health/ready`)).status).toBe(401);
    expect((await fetch(`${origin}/health/ready`, {
      headers: createDiscordWorkerAuthHeaders(healthSecret, () => now, () => nonce),
    })).status).toBe(200);
    snapshot.status = "healthy";
    expect((await fetch(`${origin}/health/public-production`)).status).toBe(200);
    expect((await fetch(`${origin}/health/public-production`, { method: "POST" })).status).toBe(404);
    expect(getSnapshot).toHaveBeenCalledTimes(2);
  });

  it("exposes generic unauthenticated liveness without Discord data", async () => {
    const baseUrl = await startServer();
    const response = await fetch(`${baseUrl}/health/live`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "alive" });
  });

  it("requires a fresh valid signature for detailed readiness", async () => {
    const baseUrl = await startServer();
    expect((await fetch(`${baseUrl}/health/ready`)).status).toBe(401);

    const headers = createDiscordWorkerAuthHeaders(
      healthSecret,
      () => now,
      () => nonce,
    );
    const authorized = await fetch(`${baseUrl}/health/ready`, { headers });
    expect(authorized.status).toBe(200);
    expect(await authorized.json()).toMatchObject({
      ...diagnostics,
      requiredPrivilegedIntents: ["GuildMembers"],
      deployment: {
        source: "local",
      },
    });

    const replayed = await fetch(`${baseUrl}/health/ready`, { headers });
    expect(replayed.status).toBe(401);
  });

  it("returns 503 for authenticated degraded readiness", async () => {
    const server = createDiscordWorkerHealthServer({
      service: {
        getDiagnostics: () => ({
          ...diagnostics,
          status: "degraded",
          connected: false,
          readyState: "reconnecting",
        }),
      },
      healthSecret,
      now: () => now,
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const headers = createDiscordWorkerAuthHeaders(
      healthSecret,
      () => now,
      () => nonce,
    );

    expect(
      (await fetch(`http://127.0.0.1:${port}/health/ready`, { headers })).status,
    ).toBe(503);
  });

  it("exposes aggregate resource readiness and degrades without leaking IDs", async () => {
    const server = createDiscordWorkerHealthServer({
      service: { getDiagnostics: () => diagnostics },
      resources: {
        getDiagnostics: () => ({
          ...resourceDiagnostics,
          status: "degraded",
          readyCount: 5,
          missingCount: 8,
          errorCode: "missing_channel_permissions",
        }),
      },
      healthSecret,
      now: () => now,
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const headers = createDiscordWorkerAuthHeaders(
      healthSecret,
      () => now,
      () => nonce,
    );

    const response = await fetch(`http://127.0.0.1:${port}/health/ready`, {
      headers,
    });
    const payload = await response.json();
    expect(response.status).toBe(503);
    expect(payload.resources).toEqual({
      status: "degraded",
      totalCount: 13,
      readyCount: 5,
      missingCount: 8,
      errorCode: "missing_channel_permissions",
    });
    expect(payload.resources.readyCount + payload.resources.missingCount)
      .toBe(payload.resources.totalCount);
    expect(JSON.stringify(payload.resources)).not.toMatch(/\d{17,20}/);
  });

  it("exposes only safe aggregate market intelligence diagnostics", async () => {
    const server = createDiscordWorkerHealthServer({
      service: { getDiagnostics: () => diagnostics },
      marketIntelligence: {
        getDiagnostics: () => ({
          status: "ready",
          activeCount: 3,
          pendingCount: 0,
          deadCount: 0,
          lastSuccessAt: "2026-08-08T05:00:00.000Z",
          errorCode: null,
        }),
      },
      healthSecret,
      now: () => now,
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const headers = createDiscordWorkerAuthHeaders(
      healthSecret,
      () => now,
      () => nonce,
    );

    const response = await fetch(`http://127.0.0.1:${port}/health/ready`, {
      headers,
    });
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.marketIntelligence).toEqual({
      status: "ready",
      activeCount: 3,
      pendingCount: 0,
      deadCount: 0,
      lastSuccessAt: "2026-08-08T05:00:00.000Z",
      errorCode: null,
    });
    expect(JSON.stringify(payload.marketIntelligence)).not.toMatch(
      /embed|displayName|messageId|channelId|seller/i,
    );
  });

  it("includes aggregate C4 readiness without member or interaction identifiers", async () => {
    const server = createDiscordWorkerHealthServer({
      service: { getDiagnostics: () => diagnostics },
      notifications: {
        getDiagnostics: () => ({
          status: "ready",
          pendingCount: 2,
          deadCount: 0,
          suppressedCount: 1,
          lastDeliveredAt: "2026-08-08T05:00:00.000Z",
          errorCode: null,
        }),
      },
      commands: {
        getDiagnostics: () => ({
          status: "ready",
          registeredCount: 7,
          definitionHash: "a".repeat(64),
          lastReconciledAt: "2026-08-08T05:00:00.000Z",
          errorCode: null,
        }),
      },
      healthSecret,
      now: () => now,
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const headers = createDiscordWorkerAuthHeaders(
      healthSecret,
      () => now,
      () => nonce,
    );

    const response = await fetch(`http://127.0.0.1:${port}/health/ready`, {
      headers,
    });
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.notifications).toMatchObject({
      pendingCount: 2,
      suppressedCount: 1,
    });
    expect(payload.commands).toMatchObject({ registeredCount: 7 });
    expect(JSON.stringify({
      notifications: payload.notifications,
      commands: payload.commands,
    })).not.toMatch(/\d{17,20}|discordUserId|interactionId|token|email|wallet/i);
  });
});
