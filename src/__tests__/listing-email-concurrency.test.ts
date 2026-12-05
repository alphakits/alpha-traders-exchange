import { beforeEach, expect, it, vi } from "vitest";
import type { MarketplaceListing } from "@/types/alpha-exchange";

const mocks = vi.hoisted(() => ({ after: vi.fn(), seller: vi.fn(), recipients: vi.fn(), send: vi.fn() }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/alpha-exchange-store", () => ({ findUserById: mocks.seller, getListingBroadcastEmailRecipients: mocks.recipients }));
vi.mock("@/lib/marketplace-email-delivery", () => ({ sendMarketplaceEmail: mocks.send }));
import { prepareListingPublicationEmails, prepareListingReviewEmails, scheduleListingPublicationEmails } from "@/lib/marketplace-email-events";

beforeEach(() => vi.resetAllMocks());

it.each(["direct publish", "legacy review"])("prioritizes the seller and sends %s announcements without a concurrent provider burst", async mode => {
  const seller = { id: "seller", fullName: "Seller", email: "seller@example.com", preferredLocale: "en" };
  const buyers = ["buyer-a", "buyer-b"].map((id) => ({ id, fullName: id, email: `${id}@example.com`, preferredLocale: "en" }));
  mocks.seller.mockResolvedValue(seller);
  mocks.recipients.mockResolvedValue(buyers);
  let active = 0;
  let peak = 0;
  mocks.send.mockImplementation(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active -= 1;
    return { ok: true };
  });
  const listing = { id: "listing-1", sellerId: seller.id, availableAmount: "100", network: "TRC20", price: "3.5", currency: "ILS" } as MarketplaceListing;
  const deliver = mode === "direct publish" ? await prepareListingPublicationEmails(listing) : await prepareListingReviewEmails({ decision: "approve", listing });
  expect(mocks.send).not.toHaveBeenCalled();
  await deliver();
  expect(peak).toBe(1);
  expect(mocks.send).toHaveBeenCalledTimes(3);
  expect(mocks.send).toHaveBeenNthCalledWith(1, expect.objectContaining({ event: mode === "direct publish" ? "listing_published" : "listing_approved", to: seller.email }));
  buyers.forEach((buyer, index) => {
    expect(mocks.send).toHaveBeenNthCalledWith(index + 2, expect.objectContaining({
      event: "new_listing_published", to: buyer.email,
      idempotencyKey: `listing-published:${listing.id}:${buyer.id}`,
    }));
  });
});


it("continues delivering to eligible buyers after an individual enqueue fails", async () => {
  const seller = { id: "seller", fullName: "Seller", email: "seller@example.test" };
  const buyer = { id: "buyer", fullName: "Buyer", email: "buyer@example.test" };
  const listing = { id: "published", sellerId: seller.id, availableAmount: "100", network: "TRC20", price: "3.5", currency: "ILS" } as MarketplaceListing;
  mocks.seller.mockResolvedValue(seller);
  mocks.recipients.mockResolvedValue([buyer]);
  mocks.send.mockRejectedValueOnce(new Error("Queue unavailable")).mockResolvedValue({ ok: true });
  scheduleListingPublicationEmails(listing);
  expect(mocks.send).not.toHaveBeenCalled();
  await mocks.after.mock.calls[0][0]();
  expect(mocks.send).toHaveBeenNthCalledWith(2, expect.objectContaining({ event: "new_listing_published", to: buyer.email }));
});

it("isolates post-publication scheduling and preparation failures from the committed listing", async () => {
  const listing = { id: "published", sellerId: "seller" } as MarketplaceListing;
  mocks.after.mockImplementationOnce(() => { throw new Error("Scheduler unavailable"); });
  expect(() => scheduleListingPublicationEmails(listing)).not.toThrow();
  mocks.seller.mockRejectedValue(new Error("Recipient lookup unavailable"));
  scheduleListingPublicationEmails(listing);
  await expect(mocks.after.mock.calls[1][0]()).resolves.toBeUndefined();
  expect(mocks.send).not.toHaveBeenCalled();
});
