// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ auth: vi.fn(), pool: vi.fn(), snapshot: vi.fn(), owner: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireApiOwner: mocks.auth }));
vi.mock("@/lib/auth", () => ({ getCurrentSessionToken: vi.fn() }));
vi.mock("@/lib/postgres-runtime", () => ({ getRuntimePostgresPool: mocks.pool }));
vi.mock("@/lib/intelligence/access", () => ({ intelligenceOwner: mocks.owner }));
vi.mock("@/lib/intelligence/snapshot", () => ({ snapshot: mocks.snapshot }));
import { GET } from "./route";

const request = () => new Request("https://example.test/api/admin/intelligence");
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ALPHA_INTELLIGENCE_ENABLED", "true");
  mocks.auth.mockResolvedValue({ user: { id: "owner" } });
  mocks.owner.mockReturnValue(true);
  mocks.pool.mockReturnValue({});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("timestamps the private owner response after reading the snapshot", async () => {
  vi.useFakeTimers().setSystemTime(new Date("2026-12-20T12:00:00Z"));
  const sent = Date.now() + 2_500;
  mocks.snapshot.mockImplementation(async () => {
    vi.setSystemTime(sent);
    return { events: [] };
  });
  const result = await GET(request());
  expect(result.status).toBe(200);
  expect(result.headers.get("X-Alpha-News-Time")).toBe(String(sent));
  expect(result.headers.get("Cache-Control")).toBe("private, no-store, max-age=0");
  expect(result.headers.get("Vary")).toBe("Cookie");
  expect(await result.json()).toEqual({ events: [] });
});

it("does not return a clock sample on denied or unavailable reads", async () => {
  mocks.owner.mockReturnValueOnce(false);
  const denied = await GET(request());
  expect(denied.status).toBe(403);
  expect(mocks.snapshot).not.toHaveBeenCalled();
  expect(denied.headers.has("X-Alpha-News-Time")).toBe(false);
  mocks.snapshot.mockRejectedValueOnce(new Error("Unavailable"));
  const offline = await GET(request());
  expect(offline.status).toBe(503);
  expect(offline.headers.has("X-Alpha-News-Time")).toBe(false);
});
