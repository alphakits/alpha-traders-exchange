import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TradeOwnerActions } from "./trade-owner-actions";
import type { PurchaseRequest, TradeDisputeCase } from "@/types/alpha-exchange";

const trade = (status: PurchaseRequest["status"] = "accepted") => ({ id: "trade-1", status, timeline: [] } as unknown as PurchaseRequest);
const disabled = (name: string) => (screen.getByRole("button", { name }) as HTMLButtonElement).disabled;
beforeEach(() => sessionStorage.clear());
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); sessionStorage.clear(); });
const snapshot = () => Response.json({ request: trade("completed"), hasOpenDispute: false, ownerHistory: { disputes: [] } });

describe("owner trade actions", () => {
  it("allows the owner to complete agreed amounts while withdrawing an unaccepted proposal", () => {
    const request = { ...trade(), termsProposal: { status: "pending" } } as PurchaseRequest;
    render(<TradeOwnerActions locale="en" isOwner request={request} onUpdated={vi.fn()} />);
    expect(disabled("Mark as completed")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Mark as completed" }));
    expect(screen.getByText((_, element) => element?.tagName === "P" && Boolean(element.textContent?.includes("current agreed amounts")))).toBeTruthy();
  });
  it.each(["completed", "review_open", "locked"] as const)("keeps controls visible on %s and allows closing without completing twice", status => {
    render(<TradeOwnerActions locale="en" isOwner request={trade(status)} onUpdated={vi.fn()} />);
    expect(disabled("Mark as completed")).toBe(true);
    expect(disabled("Force close trade")).toBe(false);
    expect(disabled("Unlock Review")).toBe(false);
    expect(screen.getByText(/Already completed/)).toBeTruthy();
  });

  it.each(["pending", "accepted", "payment_sent", "funds_received", "usdt_release_pending", "usdt_sent"] as const)("allows owner completion and cancellation at %s", status => {
    render(<TradeOwnerActions locale="en" isOwner request={trade(status)} onUpdated={vi.fn()} />);
    expect(disabled("Mark as completed")).toBe(false);
    expect(disabled("Cancel trade")).toBe(false);
    expect(disabled("Unlock Review")).toBe(true);
  });

  it.each([false, true])("confirms completion once even when the parent refresh fails (refresh failure: %s)", async refreshFailure => {
    let resolve!: (value: Response) => void;
    const fetchMock = vi.fn().mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; })).mockImplementation(async () => snapshot());
    vi.stubGlobal("fetch", fetchMock);
    const updated = vi.fn();
    if (refreshFailure) updated.mockRejectedValue(new Error("Overview unavailable"));
    render(<TradeOwnerActions locale="en" isOwner request={trade()} onUpdated={updated} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark as completed" }));
    expect(disabled("Confirm action")).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Reason" }), { target: { value: "  Delivery verified  " } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm action" }));
    fireEvent.click(screen.getByRole("button", { name: "Saving…" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/alpha-exchange/admin/purchase-requests/trade-1/force-complete", expect.objectContaining({ method: "POST", body: JSON.stringify({ reason: "Delivery verified" }) }));
    resolve(Response.json({ success: true }));
    await waitFor(() => expect(updated).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("status").textContent).toContain("Action saved");
    if (refreshFailure) expect((await screen.findByRole("alert")).textContent).toContain("Action saved. The surrounding page will refresh");
    expect(fetchMock.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
  });

  it("recovers an interrupted closure automatically using the exact canonical trade", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("Connection interrupted"))
      .mockImplementation(async () => Response.json({ request: { ...trade("review_open"), closedAt: "2026-11-28T00:00:00Z" }, hasOpenDispute: false }));
    vi.stubGlobal("fetch", fetchMock);
    const updated = vi.fn();
    render(<TradeOwnerActions locale="en" isOwner request={trade("review_open")} onUpdated={updated} />);
    fireEvent.click(screen.getByRole("button", { name: "Force close trade" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Owner reviewed history" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm action" }));
    await waitFor(() => expect(updated).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe("/api/alpha-exchange/trade-room/trade-1?view=history");
    expect(fetchMock.mock.calls[1][1].method).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Verify current state" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("No action was repeated");
  });

  it("keeps owner actions available during a dispute and supports separate resolution", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ dispute: { id: "dispute-1", status: "resolved" } })).mockImplementation(async () => snapshot());
    vi.stubGlobal("fetch", fetchMock);
    const updated = vi.fn();
    const dispute = { id: "dispute-1", reason: "Check payment", status: "open" } as TradeDisputeCase;
    render(<TradeOwnerActions locale="en" isOwner request={trade()} openDispute={dispute} onUpdated={updated} />);
    expect(disabled("Mark as completed")).toBe(false);
    expect(disabled("Cancel trade")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Resolve Dispute" }));
    fireEvent.change(screen.getByLabelText("Resolution notes"), { target: { value: "Payment verified" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm action" }));
    await waitFor(() => expect(updated).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith("/api/alpha-exchange/admin/disputes/dispute-1/resolve", expect.objectContaining({ body: JSON.stringify({ resolutionNotes: "Payment verified" }) }));
  });

  it("keeps Arabic controls available and does not offer owner closure to ordinary admins", () => {
    render(<TradeOwnerActions locale="ar" isOwner={false} request={trade("completed")} onUpdated={vi.fn()} />);
    expect(disabled("إغلاق الصفقة إجباريًا")).toBe(true);
    expect(disabled("فتح التقييم")).toBe(false);
  });
  it("allows Arabic owner cancellation after a cardless code was shared and verifies the cancelled result", async () => {
    const request = { ...trade(), sensitivePaymentKind: "cardless_code", sensitivePaymentSharedAt: "2026-10-05T13:00:00Z" } as PurchaseRequest;
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ success: true })).mockResolvedValueOnce(Response.json({ request: { ...request, status: "cancelled", closedAt: "2026-10-05T13:01:00Z" }, hasOpenDispute: false }));
    vi.stubGlobal("fetch", fetchMock);
    const updated = vi.fn();
    render(<TradeOwnerActions locale="ar" isOwner request={request} onUpdated={updated} />);
    expect(disabled("إلغاء الصفقة")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "إلغاء الصفقة" }));
    fireEvent.change(screen.getByRole("textbox", { name: "السبب" }), { target: { value: "رفض البنك السحب ولم يستلم البائع الأموال" } });
    fireEvent.click(screen.getByRole("button", { name: "تأكيد الإجراء" }));
    await waitFor(() => expect(updated).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/alpha-exchange/admin/purchase-requests/trade-1/force-close");
    await waitFor(() => expect(disabled("إلغاء الصفقة")).toBe(true));
  });
  it("retains stage and dispute restrictions for an ordinary admin", () => {
    render(<TradeOwnerActions locale="en" isOwner={false} request={trade("payment_sent")} openDispute={{ id: "open", status: "open" } as TradeDisputeCase} onUpdated={vi.fn()} />);
    expect(disabled("Mark as completed")).toBe(true);
    expect(disabled("Force close trade")).toBe(true);
  });
});


describe("automatic trade action recovery", () => {
  function confirmCompletion() {
    fireEvent.click(screen.getByRole("button", { name: "Mark as completed" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Verified delivery" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm action" }));
  }
  it("finishes a confirmed action even when a following read fails", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ success: true })).mockRejectedValue(new Error("Offline"));
    vi.stubGlobal("fetch", fetchMock);
    const updated = vi.fn();
    render(<TradeOwnerActions locale="en" isOwner request={trade()} onUpdated={updated} />);
    confirmCompletion();
    await screen.findByText("✅ Action saved.");
    expect(updated).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem("alpha-pending-trade-action:trade-1")).toBeNull();
    expect(disabled("Cancel trade")).toBe(false);
    expect(disabled("Mark as completed")).toBe(true);
    expect(screen.queryByRole("button", { name: "Verify current state" })).toBeNull();
    expect(fetchMock.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
  });
  it("clears a confirmed action after unmount without updating an unmounted page", async () => {
    let finish!: (response: Response) => void;
    const fetchMock = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    vi.stubGlobal("fetch", fetchMock);
    const updated = vi.fn();
    const view = render(<TradeOwnerActions locale="en" isOwner request={trade()} onUpdated={updated} />);
    confirmCompletion(); view.unmount(); finish(Response.json({ success: true }));
    await waitFor(() => expect(sessionStorage.getItem("alpha-pending-trade-action:trade-1")).toBeNull());
    expect(updated).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("does not infer completion from an unchanged or wrong canonical trade", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("Lost reply"))
      .mockResolvedValue(Response.json({ request: { id: "different", status: "completed" }, hasOpenDispute: false }));
    vi.stubGlobal("fetch", fetchMock);
    const updated = vi.fn();
    render(<TradeOwnerActions locale="en" isOwner request={trade()} onUpdated={updated} />);
    confirmCompletion();
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, options]) => options.method !== "POST").length).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    expect(updated).not.toHaveBeenCalled();
    expect(disabled("Mark as completed")).toBe(true);
    expect(sessionStorage.getItem("alpha-pending-trade-action:trade-1")).toContain('"outcome":"unknown"');
    expect(screen.queryByRole("button", { name: "Verify current state" })).toBeNull();
  });
  it("resolves a lost reply automatically and never repeats the write", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("Lost reply")).mockImplementation(async () => snapshot());
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeOwnerActions locale="en" isOwner request={trade()} onUpdated={vi.fn()} />);
    confirmCompletion();
    await screen.findByText("✅ Trade updated automatically. No action was repeated.");
    expect(sessionStorage.getItem("alpha-pending-trade-action:trade-1")).toBeNull();
    expect(fetchMock.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
  });
  it("blocks further writes when automatic readback reports access loss", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new Error("Lost reply")).mockResolvedValue(Response.json({}, { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<TradeOwnerActions locale="en" isOwner request={trade()} onUpdated={vi.fn()} />);
    confirmCompletion();
    await screen.findByText(/Trade access is no longer available/);
    expect(screen.queryByRole("button", { name: "Mark as completed" })).toBeNull();
    expect(fetchMock.mock.calls.filter(([, options]) => options.method === "POST")).toHaveLength(1);
  });
  it("automatically retires a legacy saved marker without blocking controls", async () => {
    sessionStorage.setItem("alpha-pending-trade-action:trade-1", JSON.stringify({ id: "old-receipt", action: "force-complete", outcome: "saved" }));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline")));
    render(<TradeOwnerActions locale="en" isOwner request={trade("completed")} onUpdated={vi.fn()} />);
    expect(sessionStorage.getItem("alpha-pending-trade-action:trade-1")).toBeNull();
    expect(disabled("Force close trade")).toBe(false);
    expect(screen.queryByRole("button", { name: "Verify current state" })).toBeNull();
  });
  it("sends nothing if recovery storage is unavailable", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Storage unavailable"); });
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    render(<TradeOwnerActions locale="en" isOwner request={trade()} onUpdated={vi.fn()} />);
    confirmCompletion();
    await screen.findByRole("alert");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
