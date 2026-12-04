import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompletedTradeCorrection, OwnerCorrectionAuditDetail } from "./completed-trade-correction";

const request = { id: "request-337", usdtAmount: "10000", timeline: [] };
const before = {
  usdtAmount: "10000", fiatAmount: "35249.00", buyerFeeUsdt: "100", sellerFeeUsdt: "100", commissionUsdt: "200",
  listingAvailableUsdt: "15000", listingStatus: "active", sellerLifetimeVolumeUsdt: "52881.34828", sellerRank: "gold",
  buyerLifetimeVolumeUsdt: "10490.719626", buyerRank: "bronze",
};
const after = {
  ...before, usdtAmount: "5390", fiatAmount: "18999.21", buyerFeeUsdt: "53.9", sellerFeeUsdt: "53.9", commissionUsdt: "107.8",
  listingAvailableUsdt: "19610", sellerLifetimeVolumeUsdt: "48271.34828", sellerRank: "silver", buyerLifetimeVolumeUsdt: "5880.719626",
};
const preview = { requestId: request.id, currency: "ILS", before, after, outstandingUsdt: "107.8", creditUsdt: "0" };
const success = { ok: true, preview, previewHash: "exact-preview-hash" };
const fetcher = vi.fn();
const onUpdated = vi.fn();
const post = (index: number) => JSON.parse(fetcher.mock.calls[index][1].body);
const response = (body: unknown, status = 200) => Response.json(body, { status });
function start() {
  const view = render(<CompletedTradeCorrection request={request} locale="en" onUpdated={onUpdated} />);
  fireEvent.click(screen.getByRole("button", { name: "Correct completed trade" }));
  fireEvent.change(screen.getByLabelText("Reason for the audit log"), { target: { value: "Confirmed partial sale" } });
  return view;
}
async function previewAmount() {
  fetcher.mockResolvedValueOnce(response(success));
  fireEvent.change(screen.getByLabelText("USDT sold"), { target: { value: "5390" } });
  fireEvent.click(screen.getByRole("button", { name: "Preview correction" }));
  await screen.findByRole("button", { name: "Confirm correction" });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => { vi.unstubAllGlobals(); });
describe("owner correction controls", () => {
  it("previews buyer and seller effects at full precision before sending the reviewed terms exactly once", async () => {
    start();
    await previewAmount();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe("/api/alpha-exchange/admin/trades/request-337/correction");
    expect(post(0)).toEqual({ mode: "preview", operationId: expect.any(String), usdtAmount: "5390", reason: "Confirmed partial sale" });
    expect(within(screen.getByRole("row", { name: /Seller lifetime volume/ })).getByText("48,271.34828 USDT")).toBeTruthy();
    expect(within(screen.getByRole("row", { name: /Buyer lifetime volume/ })).getByText("5,880.719626 USDT")).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Confirm correction" });
    fetcher.mockResolvedValueOnce(response(success));
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await screen.findByText("Correction saved in the audit history.");
    expect(post(1)).toEqual({ ...post(0), mode: "apply", previewHash: success.previewHash });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(onUpdated).toHaveBeenCalledTimes(1);
  });

  it("requires another preview after a conflict and preserves the editable input", async () => {
    start();
    await previewAmount();
    fetcher.mockResolvedValueOnce(response({ code: "correction_conflict", error: "Payment state changed." }, 409));
    fireEvent.click(screen.getByRole("button", { name: "Confirm correction" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Payment state changed.");
    expect(screen.queryByRole("button", { name: "Confirm correction" })).toBe(null);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "USDT sold" }).value).toBe("5390");
    expect(onUpdated).not.toHaveBeenCalled();
  });

  it("retains the same id, terms, and hash when acknowledgement of a save is lost", async () => {
    start();
    await previewAmount();
    fetcher.mockRejectedValueOnce(new Error("network unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Confirm correction" }));
    const retry = await screen.findByRole("button", { name: "Retry the same correction" });
    expect(screen.queryByRole("button", { name: "Edit correction" })).toBe(null);
    fetcher.mockResolvedValueOnce(response({ ...success, replayed: true }));
    fireEvent.click(retry);
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    expect(post(2)).toEqual(post(1));
  });

  it("reconciles a fee-only correction by operation even when another correction follows it", async () => {
    const { rerender } = start();
    fireEvent.change(screen.getByRole("combobox", { name: "Seller fee" }), { target: { value: "fixed" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Seller fee (USDT)" }), { target: { value: "0" } });
    const feeOnly = { ...success, preview: { ...preview, after: { ...before, sellerFeeUsdt: "0", commissionUsdt: "100" } } };
    fetcher.mockResolvedValueOnce(response(feeOnly));
    fireEvent.click(screen.getByRole("button", { name: "Preview correction" }));
    const confirm = await screen.findByRole("button", { name: "Confirm correction" });
    expect(post(0)).toEqual({ mode: "preview", operationId: expect.any(String), sellerFee: { mode: "fixed", value: "0" }, reason: "Confirmed partial sale" });
    fetcher.mockResolvedValueOnce(response(feeOnly));
    fireEvent.click(confirm);
    await screen.findByRole("button", { name: "Refresh trade details" });
    rerender(<CompletedTradeCorrection request={{ ...request, completedTradeCorrectionId: "older" }} locale="en" onUpdated={onUpdated} />);
    const open = screen.getByRole<HTMLButtonElement>("button", { name: "Correct completed trade" });
    expect(open.disabled).toBe(true);
    rerender(<CompletedTradeCorrection request={{ ...request, completedTradeCorrectionId: "newer", timeline: [{
      type: "completed_trade_corrected", id: `timeline-correction-${post(0).operationId}`, actorUserId: "owner",
      actorRole: "owner", createdAt: "2026-12-04T10:00:00Z", message: "Recorded",
    }] }} locale="en" onUpdated={onUpdated} />);
    expect(open.disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "Refresh trade details" })).toBe(null);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("never confirms an unrelated trade and only renders the matching owner audit details", async () => {
    start();
    fetcher.mockResolvedValueOnce(response({ ...success, preview: { ...preview, requestId: "other-trade" } }));
    fireEvent.change(screen.getByLabelText("USDT sold"), { target: { value: "5390" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview correction" }));
    await screen.findByRole("alert");
    expect(screen.queryByRole("button", { name: "Confirm correction" })).toBe(null);
    const audit = { kind: "completed_trade_correction_v1", summary: preview };
    const { rerender } = render(<OwnerCorrectionAuditDetail requestId="other-trade" value={audit} locale="ar" />);
    expect(screen.queryByText("عرض تفاصيل التصحيح")).toBe(null);
    rerender(<OwnerCorrectionAuditDetail requestId={request.id} value={audit} locale="ar" />);
    expect(screen.getByText("عرض تفاصيل التصحيح")).toBeTruthy();
  });
});
