import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { OwnerAccountControls } from "./owner-account-controls";
import { availableOwnerAccountCommands, executeOwnerAccountCommand, matchesOwnerAccountCommandState } from "@/lib/owner-account-command";

const target = { id: "seller-test", fullName: "AT-123456 (Test Seller)", role: "approved_seller", roles: ["buyer", "approved_seller"], sellerStatus: "approved_seller", disabled: false };
const suspended = { ...target, role: "buyer", roles: ["buyer"], sellerStatus: "suspended" };
beforeEach(() => {
  sessionStorage.clear();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", { configurable: true, value() { this.open = true; } });
  Object.defineProperty(HTMLDialogElement.prototype, "close", { configurable: true, value() { this.open = false; } });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("routes seller removal through seller enforcement, never generic role changes", async () => {
  expect(availableOwnerAccountCommands(target)).toEqual(["disable", "suspend", "revoke_seller"]);
  const fetcher = vi.fn().mockResolvedValue(Response.json({ enforcement: { latestRecord: { sellerId: target.id, status: "revoked" } } }));
  const result = await executeOwnerAccountCommand(target, "revoke_seller", "Outside-platform trading", undefined, fetcher);
  expect(result.outcome).toBe("saved");
  expect(fetcher.mock.calls[0][0]).toBe(`/api/alpha-exchange/admin/sellers/${target.id}/enforcement`);
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ action: "revoke_seller", reason: "Outside-platform trading" });
  expect(matchesOwnerAccountCommandState({ ...target, sellerStatus: "buyer" }, "revoke_seller")).toBe(false);
  expect(matchesOwnerAccountCommandState({ ...suspended, sellerStatus: "buyer" }, "revoke_seller")).toBe(true);
});
it("protects owners, separates disabled accounts, and does not bypass seller approval", () => {
  expect(availableOwnerAccountCommands({ ...target, roles: ["owner"], disabled: true })).toEqual([]);
  expect(availableOwnerAccountCommands({ ...suspended, disabled: true })).not.toContain("reactivate");
  expect(availableOwnerAccountCommands(suspended)).toContain("reactivate");
  expect(matchesOwnerAccountCommandState({ ...target, disabled: undefined }, "reactivate")).toBe(false);
});
it.each([401, 403, 400, 408, 500])("does not claim a save on HTTP %s", async (status) => {
  const fetcher = vi.fn().mockResolvedValue(new Response("{}", { status }));
  const result = await executeOwnerAccountCommand(target, "suspend", "Reason", undefined, fetcher);
  expect(result.outcome).toBe(status >= 500 || status === 408 || status === 400 ? "unknown" : "rejected");
  expect(fetcher).toHaveBeenCalledOnce();
});
it("never displays controls to non-owners", () => {
  render(<OwnerAccountControls locale="en" target={target} isOwner={false} onRefresh={vi.fn()} />);
  expect(screen.queryByRole("button")).toBeNull();
});
it("acknowledges a save immediately and closes without requiring another verification click", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ seller: suspended }));
  vi.stubGlobal("fetch", fetcher);
  const refresh = vi.fn().mockResolvedValue(suspended);
  render(<OwnerAccountControls locale="en" target={target} isOwner onRefresh={refresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Manage account" }));
  fireEvent.change(screen.getByLabelText("Action"), { target: { value: "suspend" } });
  fireEvent.change(screen.getByLabelText("Reason (required for the audit record)"), { target: { value: "Rule violation" } });
  const form = screen.getByRole("dialog").querySelector("form")!;
  fireEvent.submit(form); fireEvent.submit(form);
  await screen.findByText("✅ Change saved.");
  expect(fetcher).toHaveBeenCalledOnce();
  expect(refresh).toHaveBeenCalledOnce();
  expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
  expect(screen.queryByRole("button", { name: "Refresh account" })).toBeNull();
});
it("keeps an acknowledged save successful when the dashboard refresh fails", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ success: true }));
  vi.stubGlobal("fetch", fetcher);
  const dismiss = vi.fn();
  render(<OwnerAccountControls locale="en" target={target} isOwner onRefresh={vi.fn().mockRejectedValue(new Error("Offline"))} onDismiss={dismiss} />);
  fireEvent.click(screen.getByRole("button", { name: "Manage account" }));
  fireEvent.change(screen.getByLabelText("Reason (required for the audit record)"), { target: { value: "Reason" } });
  fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  await screen.findByText("✅ Change saved.");
  expect(fetcher).toHaveBeenCalledOnce();
  expect(dismiss).toHaveBeenCalledOnce();
  expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
  expect((screen.getByRole("button", { name: "Manage account" }) as HTMLButtonElement).disabled).toBe(false);
});
it("recovers a lost response using only automatic canonical reads", async () => {
  const fetcher = vi.fn().mockRejectedValue(new Error("Connection lost"));
  vi.stubGlobal("fetch", fetcher);
  const onRefresh = vi.fn().mockResolvedValue({ ...target, disabled: true });
  render(<OwnerAccountControls locale="en" target={target} isOwner onRefresh={onRefresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Manage account" }));
  fireEvent.change(screen.getByLabelText("Reason (required for the audit record)"), { target: { value: "Test action" } });
  fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  await screen.findByText("✅ Account updated.");
  expect(fetcher).toHaveBeenCalledOnce();
  expect(onRefresh).toHaveBeenCalledOnce();
  expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)).toEqual([]);
});
it("keeps a mismatched or unavailable account read from falsely claiming success", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Connection lost")));
  const onRefresh = vi.fn().mockResolvedValue({ ...target, id: "different-account", disabled: true });
  render(<OwnerAccountControls locale="en" target={target} isOwner onRefresh={onRefresh} />);
  fireEvent.click(screen.getByRole("button", { name: "Manage account" }));
  fireEvent.change(screen.getByLabelText("Reason (required for the audit record)"), { target: { value: "Test action" } });
  fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);
  await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  expect(screen.queryByText("✅ Account updated.")).toBeNull();
  expect(JSON.parse(sessionStorage.getItem("alpha-owner-pending-operations-v1")!)[0].outcome).toBe("unknown");
  expect(screen.queryByRole("button", { name: "Refresh account" })).toBeNull();
});
