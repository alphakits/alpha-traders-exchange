// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { OwnerPendingListingsDashboardData } from "@/lib/owner-pending-listings-read-model";

const mocks = vi.hoisted(() => ({ owner: vi.fn(), mobile: vi.fn(), dashboard: vi.fn(), applications: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({ requireApiOwner: mocks.owner }));
vi.mock("@/lib/mobile-api-auth", () => ({ requireMobileApiUser: mocks.mobile }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  getOwnerPendingListingsDashboardData: mocks.dashboard, getPendingSellerApplicationsForAdmin: mocks.applications,
  approveSellerApplicationByAdmin: vi.fn(), rejectSellerApplicationByAdmin: vi.fn(), reviewMarketplaceListingByOwner: vi.fn(),
}));
vi.mock("@/lib/marketplace-email-events", () => ({ prepareListingReviewEmails: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ checkSharedRateLimit: vi.fn() }));
import { GET as webGet } from "@/app/api/alpha-exchange/admin/pending-listings/route";
import { GET as mobileGet } from "@/app/api/mobile/v1/admin/overview/route";

const owner = { id: "owner", role: "owner", roles: ["owner"] };
const dashboard: OwnerPendingListingsDashboardData = {
  pendingListings: [], allListings: [],
  purchaseRequests: ["pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent", "locked", "review_open", "completed", "cancelled", "declined"]
    .map((status, index) => ({ id: `request-${index}`, sellerId: "seller", status: status as OwnerPendingListingsDashboardData["purchaseRequests"][number]["status"] })),
};
function mobileRequest() {
  return new NextRequest("http://localhost/api/mobile/v1/admin/overview", { headers: {
    "x-request-id": "pending-read-contract", "x-app-version": "1.2.0", "x-device-id": "read-contract-device", "x-platform": "ios",
  } });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.owner.mockResolvedValue({ user: owner }); mocks.mobile.mockResolvedValue({ user: owner });
  mocks.dashboard.mockResolvedValue(dashboard); mocks.applications.mockResolvedValue([]);
});

describe("pending approval response consumers", () => {
  it("returns the typed plain web response with private no-store headers", async () => {
    const response = await webGet();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(dashboard);
    expect(response.headers.get("cache-control")).toBe("private, no-store, max-age=0");
    expect(response.headers.get("vary")).toBe("Cookie");
    expect(mocks.dashboard).toHaveBeenCalledExactlyOnceWith("owner");
  });

  it("keeps all eight active-trade statuses in the mobile overview count", async () => {
    const response = await mobileGet(mobileRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ pendingListings: [], pendingSellerApplications: [],
      metrics: { pendingListings: 0, pendingSellerApplications: 0, activeTrades: 8, totalListings: 0 } });
    expect(mocks.dashboard).toHaveBeenCalledExactlyOnceWith("owner");
  });

  it("does not load the web projection when owner authorization fails", async () => {
    mocks.owner.mockResolvedValue({ unauthorized: new Response(null, { status: 403 }) });
    expect((await webGet()).status).toBe(403);
    expect(mocks.dashboard).not.toHaveBeenCalled();
  });

  it("does not load the mobile projection for a member", async () => {
    mocks.mobile.mockResolvedValue({ user: { id: "buyer", role: "buyer", roles: ["buyer"] } });
    expect((await mobileGet(mobileRequest())).status).toBe(403);
    expect(mocks.dashboard).not.toHaveBeenCalled();
  });
});
