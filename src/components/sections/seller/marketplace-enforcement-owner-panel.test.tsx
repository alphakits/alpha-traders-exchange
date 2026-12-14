import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarketplaceEnforcementOwnerPanel } from "@/components/sections/seller/marketplace-enforcement-owner-panel";
import { readOwnerPendingOperations } from "@/lib/owner-pending-operation";

vi.mock("@/lib/recovery-fee-payments", () => ({ recoveryFeeCollectionAvailable: true }));
vi.mock("@/components/ui/use-action-dialog", () => ({ useActionDialog: () => ({ actionDialog: null, confirmAction: async () => true }) }));
const record = { id: "case-1", sellerId: "seller-1", violationNumber: 1, status: "active" as const,
  feeAmount: 150, feeCurrency: "USDT" as const, reason: "Synthetic compliance reason", issuedByUserId: "owner-1",
  issuedAt: "2026-11-28T00:00:00Z", createdAt: "2026-11-28T00:00:00Z", updatedAt: "2026-11-28T00:00:00Z",
  recoveryPaymentStatus: "awaiting_verification" as const };
const restricted = { restricted: true, blockReason: "Synthetic restriction", activeRecord: record, latestRecord: record, recentAuditEntries: [], totalCases: 1 };
const cleared = { restricted: false, blockReason: null, latestRecord: { ...record, status: "resolved_paid" as const, recoveryPaymentStatus: "confirmed_paid" as const }, recentAuditEntries: [], totalCases: 1 };
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };

describe("MarketplaceEnforcementOwnerPanel action recovery", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(window, "prompt").mockReturnValue("Synthetic audit reason");
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("applies canonical paid status immediately and prevents rapid duplicate requests", async () => {
    const reply = deferred<Response>();
    const fetcher = vi.fn(async () => reply.promise);
    vi.stubGlobal("fetch", fetcher);
    render(<MarketplaceEnforcementOwnerPanel locale="en" sellerId="seller-1" initialStatus={restricted} />);
    const button = screen.getByRole("button", { name: "Mark Paid (Manual)" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await act(async () => reply.resolve(Response.json({ enforcement: cleared })));
    expect(await screen.findByText("✅ Action applied and saved.")).toBeTruthy();
    expect(screen.getByText("No active restriction")).toBeTruthy();
    expect(readOwnerPendingOperations()).toEqual([]);
    expect(screen.queryByRole("button", { name: /verify current state/i })).toBeNull();
  });

  it("recovers a lost response through the seller profile without repeating the write", async () => {
    const fetcher = vi.fn(async (_url, init?: RequestInit) => {
      if (init?.method === "POST") throw new Error("Response lost");
      return Response.json({ profile: { sellerId: "seller-1", ownerTools: { marketplaceEnforcement: cleared } } });
    });
    vi.stubGlobal("fetch", fetcher);
    render(<MarketplaceEnforcementOwnerPanel locale="en" sellerId="seller-1" initialStatus={restricted} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark Paid (Manual)" }));
    await waitFor(() => expect(screen.getByText("✅ Seller status updated.")).toBeTruthy(), { timeout: 3000 });
    expect(readOwnerPendingOperations()).toEqual([]);
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  });

  it("does not treat another seller's receipt as confirmation", async () => {
    const wrong = { ...cleared, latestRecord: { ...cleared.latestRecord, sellerId: "other-seller" } };
    const fetcher = vi.fn(async (_url, init?: RequestInit) => init?.method === "POST"
      ? Response.json({ enforcement: wrong })
      : Response.json({ profile: { sellerId: "other-seller", ownerTools: { marketplaceEnforcement: wrong } } }));
    vi.stubGlobal("fetch", fetcher);
    render(<MarketplaceEnforcementOwnerPanel locale="en" sellerId="seller-1" initialStatus={restricted} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark Paid (Manual)" }));
    expect(await screen.findByText(/Checking the latest status automatically/)).toBeTruthy();
    expect(screen.getByText("Current restriction")).toBeTruthy();
    expect(readOwnerPendingOperations()).toHaveLength(1);
    expect(screen.queryByText("✅ Action applied and saved.")).toBeNull();
  });

  it("shows an immediate Arabic confirmation for the canonical action", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ enforcement: cleared })));
    render(<MarketplaceEnforcementOwnerPanel locale="ar" sellerId="seller-1" initialStatus={restricted} />);
    fireEvent.click(screen.getByRole("button", { name: "تحديد كمدفوع (يدوي)" }));
    expect(await screen.findByText("✅ تم تطبيق الإجراء وحفظه.")).toBeTruthy();
    expect(screen.getByText("لا يوجد تقييد نشط")).toBeTruthy();
    expect(readOwnerPendingOperations()).toEqual([]);
  });

  it("locks issuance before asynchronous evidence reading, so repeated submits issue one fee", async () => {
    const readers: Array<{ result: string; onload?: () => void }> = [];
    class PendingReader {
      result = "data:image/png;base64,c3ludGhldGlj";
      onload?: () => void;
      onerror?: () => void;
      onabort?: () => void;
      readAsDataURL() { readers.push(this); }
      abort() { this.onabort?.(); }
    }
    vi.stubGlobal("FileReader", PendingReader);
    const fetcher = vi.fn(async () => Response.json({ enforcement: restricted }));
    vi.stubGlobal("fetch", fetcher);
    render(<MarketplaceEnforcementOwnerPanel locale="en" sellerId="seller-1"
      initialStatus={{ restricted: false, blockReason: null, recentAuditEntries: [], totalCases: 0 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Issue Recovery Fee" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Internal admin notes" }), { target: { value: "Synthetic owner decision" } });
    const input = document.querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File(["synthetic"], "evidence.png", { type: "image/png" })] } });
    const form = document.querySelector("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect(readers).toHaveLength(1));
    expect(fetcher).not.toHaveBeenCalled();
    await act(async () => { readers[0].onload?.(); });
    expect(await screen.findByText("✅ Action applied and saved.")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
