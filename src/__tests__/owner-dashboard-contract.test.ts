// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ session: vi.fn(), dashboard: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  getCurrentSessionUserForAuthorization: mocks.session,
  getCurrentSessionToken: vi.fn().mockResolvedValue(null),
  clearUserSession: vi.fn(),
  AUTH_COOKIE_NAME: "session", AUTH_PHONE_VERIFIED_COOKIE_NAME: "phone", AUTH_VERIFIED_COOKIE_NAME: "verified",
}));
vi.mock("@/lib/alpha-exchange-store", () => ({ getAdminPrepDashboardData: mocks.dashboard }));
import { GET } from "@/app/api/alpha-exchange/admin-prep/route";
import { readOwnerDashboardJson } from "@/lib/owner-dashboard-read";
import { isOwnerDashboardSnapshot } from "@/lib/owner-dashboard-snapshot";

beforeEach(() => vi.clearAllMocks());

describe("owner dashboard route and browser response contract", () => {
  it("passes the plain snapshot through the real HTTP route, JSON reader, and UI guard without an extra wrapper", async () => {
    const ownerId = "contract-owner";
    const snapshot = {
      summary: { usersCount: 253 },
      users: Array.from({ length: 253 }, (_, index) => ({ id: "contract-user-" + index })),
      approvedSellers: [{ id: "contract-user-3" }],
      purchaseRequests: Array.from({ length: 260 }, (_, index) => ({
        id: "contract-request-" + index,
        chatMessages: [{ id: "message-" + index, message: "Read-only contract fixture" }],
      })),
      commissionRecords: [], auditLogs: [], notifications: [],
    };
    mocks.session.mockResolvedValue({ id: ownerId, role: "owner", roles: ["owner"], emailVerified: true });
    mocks.dashboard.mockResolvedValue(snapshot);
    const fetcher = vi.fn(async () => GET(new Request("https://example.test/api/alpha-exchange/admin-prep")));
    const read = await readOwnerDashboardJson("/api/alpha-exchange/admin-prep", fetcher as typeof fetch);
    expect(mocks.dashboard).toHaveBeenCalledWith(ownerId);
    expect(fetcher).toHaveBeenCalledWith("/api/alpha-exchange/admin-prep", expect.objectContaining({
      credentials: "same-origin", cache: "no-store", signal: expect.any(AbortSignal),
    }));
    expect(read).toMatchObject({ ok: true, status: 200 });
    expect(read.payload).toEqual(snapshot);
    expect(isOwnerDashboardSnapshot(read.payload)).toBe(true);
    expect(isOwnerDashboardSnapshot(read)).toBe(false);
    expect((read.payload as typeof snapshot).purchaseRequests).toHaveLength(260);
  });
});
