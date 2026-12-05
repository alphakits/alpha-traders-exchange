import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  requireApiAdmin: vi.fn(),
  requireMobileApiUser: vi.fn(),
  checkSharedRateLimit: vi.fn(),
  getMarketplaceListingById: vi.fn(),
  reviewMarketplaceListingByOwner: vi.fn(),
  adminOverrideMarketplaceListing: vi.fn(),
  deleteMarketplaceListingForSeller: vi.fn(),
  approveSellerApplicationByAdmin: vi.fn(),
  rejectSellerApplicationByAdmin: vi.fn(),
  getOwnerPendingListingsDashboardData: vi.fn(),
  getPendingSellerApplicationsForAdmin: vi.fn(),
  prepareListingReviewEmails: vi.fn(),
  logEvent: vi.fn(),
}));

vi.mock("next/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/server")>(),
  after: mocks.after,
}));
vi.mock("@/lib/api-auth", () => ({ requireApiAdmin: mocks.requireApiAdmin }));
vi.mock("@/lib/mobile-api-auth", () => ({ requireMobileApiUser: mocks.requireMobileApiUser }));
vi.mock("@/lib/rate-limit", () => ({ checkSharedRateLimit: mocks.checkSharedRateLimit }));
vi.mock("@/lib/alpha-exchange-store", () => ({
  getMarketplaceListingById: mocks.getMarketplaceListingById,
  reviewMarketplaceListingByOwner: mocks.reviewMarketplaceListingByOwner,
  adminOverrideMarketplaceListing: mocks.adminOverrideMarketplaceListing,
  deleteMarketplaceListingForSeller: mocks.deleteMarketplaceListingForSeller,
  approveSellerApplicationByAdmin: mocks.approveSellerApplicationByAdmin,
  rejectSellerApplicationByAdmin: mocks.rejectSellerApplicationByAdmin,
  getOwnerPendingListingsDashboardData: mocks.getOwnerPendingListingsDashboardData,
  getPendingSellerApplicationsForAdmin: mocks.getPendingSellerApplicationsForAdmin,
}));
vi.mock("@/lib/marketplace-email-events", () => ({
  prepareListingReviewEmails: mocks.prepareListingReviewEmails,
}));
vi.mock("@/lib/structured-logging", () => ({ logEvent: mocks.logEvent }));

import { PATCH } from "@/app/api/alpha-exchange/admin/listings/[listingId]/route";
import { POST } from "@/app/api/mobile/v1/admin/overview/route";

type Channel = "web" | "mobile";
type Decision = "approve" | "reject" | "request_changes";
const owner = { id: "owner-review-test", role: "owner", roles: ["owner"] };
const committedListing = { id: "listing-review-test", sellerId: "seller-review-test", status: "active", approvalStatus: "approved", ownerReviewedAt: "2026-12-01T10:00:00Z" };
const deliver = vi.fn(async () => undefined);
const requestId = "listing-review-test-request";

function send(channel: Channel, decision: Decision = "approve") {
  const reason = "Reviewed listing details";
  const headers = {
    "content-type": "application/json",
    "x-request-id": requestId,
    "x-app-version": "1.2.0",
    "x-device-id": "listing-review-test-device",
    "x-platform": "ios",
  };
  if (channel === "web") {
    return PATCH(new NextRequest("http://localhost/api/alpha-exchange/admin/listings/listing-review-test", {
      method: "PATCH", headers, body: JSON.stringify({ action: decision, reason }),
    }), { params: Promise.resolve({ listingId: committedListing.id }) });
  }
  return POST(new NextRequest("http://localhost/api/mobile/v1/admin/overview", {
    method: "POST", headers,
    body: JSON.stringify({ target: "listing", id: committedListing.id, decision, reason }),
  }));
}

async function expectCommittedResponse(response: Response, channel: Channel) {
  expect(response.status).toBe(200);
  const payload = await response.json();
  if (channel === "web") {
    expect(payload).toEqual({ listing: committedListing });
  } else {
    expect(payload).toEqual({
      pendingListings: [],
      pendingSellerApplications: [],
      metrics: { pendingListings: 0, pendingSellerApplications: 0, activeTrades: 0, totalListings: 1 },
      requestId,
    });
  }
  expect(mocks.reviewMarketplaceListingByOwner).toHaveBeenCalledOnce();
}

beforeEach(() => {
  vi.resetAllMocks();
  deliver.mockResolvedValue(undefined);
  mocks.requireApiAdmin.mockResolvedValue({ user: owner, unauthorized: null });
  mocks.requireMobileApiUser.mockResolvedValue({ user: owner, unauthorized: null });
  mocks.checkSharedRateLimit.mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  mocks.getMarketplaceListingById.mockResolvedValue({ ...committedListing, status: "draft" });
  mocks.reviewMarketplaceListingByOwner.mockResolvedValue(committedListing);
  mocks.getOwnerPendingListingsDashboardData.mockResolvedValue({
    pendingListings: [], allListings: [committedListing], purchaseRequests: [],
  });
  mocks.getPendingSellerApplicationsForAdmin.mockResolvedValue([]);
  mocks.prepareListingReviewEmails.mockResolvedValue(deliver);
});

describe.each(["web", "mobile"] as const)("%s listing review post-commit reliability", (channel) => {
  it("keeps a redundant approval of a seller-published listing from sending a second announcement", async () => {
    mocks.reviewMarketplaceListingByOwner.mockResolvedValueOnce({ ...committedListing, ownerReviewedAt: undefined });
    const response = await send(channel);
    expect(response.status).toBe(200);
    expect(mocks.prepareListingReviewEmails).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it.each(["approve", "reject"] as const)("prepares %s mail synchronously and schedules the original delivery exactly once", async (decision) => {
    const response = await send(channel, decision);
    await expectCommittedResponse(response, channel);

    expect(mocks.reviewMarketplaceListingByOwner).toHaveBeenCalledWith({
      listingId: committedListing.id, ownerUserId: owner.id, decision, reason: "Reviewed listing details",
    });
    expect(mocks.prepareListingReviewEmails).toHaveBeenCalledOnce();
    expect(mocks.prepareListingReviewEmails).toHaveBeenCalledWith({
      decision, listing: committedListing, reason: "Reviewed listing details",
    });
    expect(mocks.after).toHaveBeenCalledExactlyOnceWith(deliver);
    expect(mocks.reviewMarketplaceListingByOwner.mock.invocationCallOrder[0]).toBeLessThan(mocks.prepareListingReviewEmails.mock.invocationCallOrder[0]);
    expect(mocks.prepareListingReviewEmails.mock.invocationCallOrder[0]).toBeLessThan(mocks.after.mock.invocationCallOrder[0]);
    expect(deliver).not.toHaveBeenCalled();
    expect(mocks.logEvent).not.toHaveBeenCalled();

    // Simulate the framework's post-response callback, without any real delivery.
    await mocks.after.mock.calls[0][0]();
    expect(deliver).toHaveBeenCalledOnce();
    expect(mocks.prepareListingReviewEmails).toHaveBeenCalledOnce();
    expect(mocks.reviewMarketplaceListingByOwner).toHaveBeenCalledOnce();
  });

  it.each([
    ["approve", "prepare"], ["reject", "prepare"],
    ["approve", "schedule"], ["reject", "schedule"],
  ] as const)("keeps committed %s successful when notification %s fails", async (decision, stage) => {
    const privateFailure = new Error("private recipient@example.test and private request payload");
    privateFailure.name = "Untrusted private error name";
    if (stage === "prepare") mocks.prepareListingReviewEmails.mockRejectedValueOnce(privateFailure);
    else mocks.after.mockImplementationOnce(() => { throw privateFailure; });

    await expectCommittedResponse(await send(channel, decision), channel);
    expect(mocks.prepareListingReviewEmails).toHaveBeenCalledOnce();
    expect(mocks.after).toHaveBeenCalledTimes(stage === "schedule" ? 1 : 0);
    expect(deliver).not.toHaveBeenCalled();
    expect(mocks.logEvent).toHaveBeenCalledExactlyOnceWith("error", {
      event: "listing_review_email_schedule",
      outcome: "failed",
      reason: "post_commit_notification_preparation_failed",
      metadata: { channel, decision, errorType: "Error" },
    });
    expect(JSON.stringify(mocks.logEvent.mock.calls)).not.toMatch(/recipient@|private request|Untrusted/);
  });

  it("does not serialize a thrown non-Error notification failure", async () => {
    mocks.prepareListingReviewEmails.mockRejectedValueOnce({ email: "private@example.test", token: "private-token" });

    await expectCommittedResponse(await send(channel), channel);
    expect(mocks.logEvent).toHaveBeenCalledExactlyOnceWith("error", {
      event: "listing_review_email_schedule",
      outcome: "failed",
      reason: "post_commit_notification_preparation_failed",
      metadata: { channel, decision: "approve", errorType: "UnknownError" },
    });
    expect(mocks.after).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });

  it("retains request_changes without preparing or scheduling mail", async () => {
    await expectCommittedResponse(await send(channel, "request_changes"), channel);
    expect(mocks.reviewMarketplaceListingByOwner).toHaveBeenCalledWith(expect.objectContaining({ decision: "request_changes" }));
    expect(mocks.prepareListingReviewEmails).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.logEvent).not.toHaveBeenCalled();
  });

  it.each(["approve", "reject"] as const)("does not turn a genuine %s mutation failure into success", async (decision) => {
    mocks.reviewMarketplaceListingByOwner.mockRejectedValueOnce(new Error("Review unavailable"));
    const response = await send(channel, decision);

    expect(response.status).toBe(400);
    expect(mocks.reviewMarketplaceListingByOwner).toHaveBeenCalledOnce();
    expect(mocks.prepareListingReviewEmails).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.getOwnerPendingListingsDashboardData).not.toHaveBeenCalled();
    expect(mocks.logEvent.mock.calls.some(([, payload]) => payload.event === "listing_review_email_schedule")).toBe(false);
  });

  it.each([401, 403])("preserves an authorization denial (%s) before any review or notification", async (status) => {
    const unauthorized = NextResponse.json({ error: "Authorization required" }, { status });
    if (channel === "web") mocks.requireApiAdmin.mockResolvedValueOnce({ user: null, unauthorized });
    else mocks.requireMobileApiUser.mockResolvedValueOnce({ user: null, unauthorized });

    const response = await send(channel);
    expect(response).toBe(unauthorized);
    expect(response.status).toBe(status);
    expect(mocks.getMarketplaceListingById).not.toHaveBeenCalled();
    expect(mocks.reviewMarketplaceListingByOwner).not.toHaveBeenCalled();
    expect(mocks.prepareListingReviewEmails).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
    expect(mocks.getOwnerPendingListingsDashboardData).not.toHaveBeenCalled();
  });
});

describe("existing listing review route boundaries", () => {
  it("preserves the web route's existing authorized admin workflow", async () => {
    mocks.requireApiAdmin.mockResolvedValueOnce({
      user: { id: "admin-review-test", role: "admin", roles: ["admin"] }, unauthorized: null,
    });
    await expectCommittedResponse(await send("web"), "web");
    expect(mocks.reviewMarketplaceListingByOwner).toHaveBeenCalledWith(expect.objectContaining({ ownerUserId: "admin-review-test" }));
  });

  it("continues to reject a plain admin from the native owner-only review", async () => {
    mocks.requireMobileApiUser.mockResolvedValueOnce({
      user: { id: "admin-review-test", role: "admin", roles: ["admin"] }, unauthorized: null,
    });
    expect((await send("mobile")).status).toBe(403);
    expect(mocks.checkSharedRateLimit).not.toHaveBeenCalled();
    expect(mocks.reviewMarketplaceListingByOwner).not.toHaveBeenCalled();
    expect(mocks.prepareListingReviewEmails).not.toHaveBeenCalled();
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it.each([false, true])("retains a separate native final overview failure after commit (email failure: %s)", async (emailFails) => {
    mocks.getOwnerPendingListingsDashboardData.mockRejectedValueOnce(new Error("Overview unavailable"));
    if (emailFails) mocks.prepareListingReviewEmails.mockRejectedValueOnce(new Error("Recipient lookup unavailable"));

    const response = await send("mobile");
    expect(response.status).toBe(400);
    expect(mocks.reviewMarketplaceListingByOwner).toHaveBeenCalledOnce();
    expect(mocks.prepareListingReviewEmails).toHaveBeenCalledOnce();
    expect(mocks.after).toHaveBeenCalledTimes(emailFails ? 0 : 1);
    expect(mocks.getOwnerPendingListingsDashboardData).toHaveBeenCalledOnce();
    expect(mocks.logEvent).toHaveBeenCalledWith("error", expect.objectContaining({
      event: "mobile_admin_review", outcome: "failed", reason: "invalid_or_unavailable",
    }));
  });
});
