import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OwnerPendingListingsDashboard } from "@/components/admin/owner-pending-listings-dashboard";
import { readOwnerPendingOperations } from "@/lib/owner-pending-operation";

vi.mock("@/components/ui/user-presence", () => ({ UserPresence: () => null }));
const listing = { id: "listing-1", sellerId: "seller-1", sellerDisplayName: "Synthetic seller",
  status: "draft", approvalStatus: "pending_approval", availableAmount: 100, price: 3.7,
  currency: "ILS", network: "TRC20", paymentMethods: [], paymentMethod: "bank_transfer", photos: [],
  createdAt: "2026-11-28T00:00:00Z", updatedAt: "2026-11-28T00:00:00Z" };
const queue = (rows = [listing]) => ({ pendingListings: rows.filter(row => row.approvalStatus === "pending_approval"),
  allListings: rows, purchaseRequests: [] });
const approved = { ...listing, status: "active", approvalStatus: "approved" };
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };

describe("OwnerPendingListingsDashboard actions", () => {
  beforeEach(() => { sessionStorage.clear(); });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("renders the owner review queue fully in Arabic", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(queue([]))));
    render(<OwnerPendingListingsDashboard locale="ar" />);
    expect(await screen.findByRole("heading", { name: "العروض المعلّقة (مراجعة المالك)" })).toBeTruthy();
    expect(await screen.findByText("لا توجد عروض معلّقة للمراجعة.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Pending Listings (Owner Review)" })).toBeNull();
  });

  it("retains seller history counts when requests contain only the approval summary fields", async () => {
    const purchaseRequests = ["completed", "completed", "pending", "pending", "accepted", "locked", "review_open"]
      .map((status, index) => ({ id: `own-${index}`, sellerId: "seller-1", status }));
    purchaseRequests.push({ id: "other-completed", sellerId: "other-seller", status: "completed" });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...queue(), purchaseRequests })));
    render(<OwnerPendingListingsDashboard />);
    fireEvent.click(await screen.findByRole("button", { name: "View Seller History" }));
    expect(screen.getByText(/^Completed Trades:/).textContent).toBe("Completed Trades: 2");
    expect(screen.getByText(/^Pending Requests:/).textContent).toBe("Pending Requests: 2");
  });

  it("applies a canonical approval immediately when the later refresh fails", async () => {
    let reads = 0;
    const fetcher = vi.fn(async (_url, init?: RequestInit) => {
      if (init?.method === "PATCH") return Response.json({ listing: approved });
      if (++reads === 1) return Response.json(queue());
      throw new Error("Synthetic read outage");
    });
    vi.stubGlobal("fetch", fetcher);
    render(<OwnerPendingListingsDashboard />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Listing approved.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(readOwnerPendingOperations()).toEqual([]);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /verify current state/i })).toBeNull();
  });

  it("sends one request for rapid repeated clicks while the mutation is pending", async () => {
    const saved = deferred<Response>();
    const fetcher = vi.fn(async (_url, init?: RequestInit) => init?.method === "PATCH" ? saved.promise : Response.json(queue()));
    vi.stubGlobal("fetch", fetcher);
    render(<OwnerPendingListingsDashboard />);
    const button = await screen.findByRole("button", { name: "Approve" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await act(async () => saved.resolve(Response.json({ listing: approved })));
  });

  it("automatically reconciles a lost response with a read without replaying the mutation", async () => {
    let written = false;
    const fetcher = vi.fn(async (_url, init?: RequestInit) => {
      if (init?.method === "PATCH") { written = true; throw new Error("Response lost"); }
      return Response.json(queue(written ? [approved] : [listing]));
    });
    vi.stubGlobal("fetch", fetcher);
    render(<OwnerPendingListingsDashboard />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText(/Checking the latest listing status automatically/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).toBeNull(), { timeout: 3000 });
    expect(readOwnerPendingOperations()).toEqual([]);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });

  it("keeps the listing visible when a same-ID response still has the old approval state", async () => {
    const fetcher = vi.fn(async (_url, init?: RequestInit) => init?.method === "PATCH"
      ? Response.json({ listing })
      : Response.json(queue()));
    vi.stubGlobal("fetch", fetcher);
    render(<OwnerPendingListingsDashboard />);
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText(/Checking the latest listing status automatically/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("Listing approved.")).toBeNull();
    expect(readOwnerPendingOperations()).toHaveLength(1);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
  });

  it("keeps the rejection reason requirement before any mutation", async () => {
    const fetcher = vi.fn(async () => Response.json(queue()));
    vi.stubGlobal("fetch", fetcher);
    render(<OwnerPendingListingsDashboard />);
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
    expect(await screen.findByText("Reason is required for reject/request changes.")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
