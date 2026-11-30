import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountNotificationPreferences } from "./account-notification-preferences";

const session = vi.hoisted(() => ({ user: { id: "account-a" } as { id: string } | null, isResolving: false }));
vi.mock("@/components/auth/canonical-session-provider", () => ({ useCanonicalSession: () => session }));

const endpoint = "/api/alpha-exchange/notification-preferences";
const unconfirmed = "Notification changes could not be confirmed. Reload saved preferences before making another change.";
const loaded = { preferences: { inApp: true, email: false, sms: false, browserPush: false } };
const response = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const submit = () => fireEvent.submit(screen.getByRole("checkbox", { name: "Email" }).closest("form")!);
const patchCalls = (fetcher: ReturnType<typeof vi.fn>) => fetcher.mock.calls.filter(([, init]) => init?.method === "PATCH");

beforeEach(() => { session.user = { id: "account-a" }; session.isResolving = false; });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("profile notification confirmation and recovery", () => {
  it.each([{}, null, { preferences: { inApp: true, email: false } }, { preferences: { inApp: true, email: "true" } }])(
    "blocks further saves after an unconfirmed HTTP-success payload %j", async payload => {
      const fetcher = vi.fn().mockResolvedValueOnce(response(loaded)).mockResolvedValueOnce(response(payload));
      vi.stubGlobal("fetch", fetcher);
      render(<AccountNotificationPreferences locale="en" />);
      fireEvent.click(await screen.findByRole("checkbox", { name: "Email" }));
      submit();
      await screen.findByText(unconfirmed);
      expect(screen.queryByText("Notification preferences updated.")).toBeNull();
      expect((screen.getByRole("button", { name: "Save Preferences" }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole("checkbox", { name: "Email" }).closest("fieldset") as HTMLFieldSetElement).disabled).toBe(true);
      submit();
      await act(async () => { window.dispatchEvent(new Event("alpha-notification-preferences-changed")); });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(patchCalls(fetcher)).toHaveLength(1);
      expect(screen.getByRole("button", { name: "Reload saved preferences" })).toBeTruthy();
    },
  );

  it("accepts only the confirmed changed field and applies other canonical channel values", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(loaded))
      .mockResolvedValueOnce(response({ preferences: { inApp: false, email: true, sms: true } }));
    vi.stubGlobal("fetch", fetcher);
    render(<AccountNotificationPreferences locale="en" />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Email" }));
    submit();
    await screen.findByText("Notification preferences updated.");
    expect((screen.getByRole("checkbox", { name: "In-app" }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: "Email" }) as HTMLInputElement).checked).toBe(true);
    expect(patchCalls(fetcher)).toHaveLength(1);
    expect(fetcher).toHaveBeenLastCalledWith(endpoint, expect.objectContaining({
      body: JSON.stringify({ email: true }), headers: expect.objectContaining({ "x-alpha-expected-user-id": "account-a" }),
    }));
  });

  it.each(["response", "body"])("bounds a stalled initial %s and offers a read-only retry", async stage => {
    vi.useFakeTimers();
    const never = new Promise<never>(() => {});
    const fetcher = vi.fn().mockReturnValue(stage === "response" ? never : Promise.resolve({ ok: true, status: 200, json: () => never }));
    vi.stubGlobal("fetch", fetcher);
    render(<AccountNotificationPreferences locale="en" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.getByText("Could not load notification preferences. Please try again.")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(["response", "body"])("bounds a stalled save %s and reloads without replaying it", async stage => {
    const never = new Promise<never>(() => {});
    const fetcher = vi.fn().mockResolvedValueOnce(response(loaded))
      .mockImplementationOnce(() => stage === "response" ? never : Promise.resolve({ ok: true, status: 200, json: () => never }))
      .mockResolvedValueOnce(response({ preferences: { inApp: true, email: false } }));
    vi.stubGlobal("fetch", fetcher);
    render(<AccountNotificationPreferences locale="en" />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Email" }));
    vi.useFakeTimers();
    submit();
    submit();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.getByText(unconfirmed)).toBeTruthy();
    expect(patchCalls(fetcher)).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Reload saved preferences" })); });
    expect((screen.getByRole("checkbox", { name: "Email" }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("button", { name: "Save Preferences" }) as HTMLButtonElement).disabled).toBe(false);
    expect(patchCalls(fetcher)).toHaveLength(1);
    expect(fetcher.mock.calls[2][1]?.method).not.toBe("PATCH");
  });

  it("keeps a failed reload from allowing another unknown write", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(loaded)).mockResolvedValueOnce(response({}, 503)).mockResolvedValueOnce(response({}, 503));
    vi.stubGlobal("fetch", fetcher);
    render(<AccountNotificationPreferences locale="en" />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Email" }));
    submit();
    await screen.findByText(unconfirmed);
    fireEvent.click(screen.getByRole("button", { name: "Reload saved preferences" }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    await screen.findByText(unconfirmed);
    expect((screen.getByRole("button", { name: "Save Preferences" }) as HTMLButtonElement).disabled).toBe(true);
    expect(patchCalls(fetcher)).toHaveLength(1);
  });

  it("ignores an old account's delayed read after switching accounts", async () => {
    const old = deferred<Response>();
    const fetcher = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(response({ preferences: { inApp: false, email: true } }));
    vi.stubGlobal("fetch", fetcher);
    const view = render(<AccountNotificationPreferences locale="en" />);
    const oldSignal = (fetcher.mock.calls[0][1] as RequestInit).signal;
    session.user = { id: "account-b" };
    view.rerender(<AccountNotificationPreferences locale="en" />);
    const checkbox = await screen.findByRole("checkbox", { name: "Email" }) as HTMLInputElement;
    await act(async () => { old.resolve(response(loaded)); });
    expect(oldSignal?.aborted).toBe(true);
    expect(checkbox.checked).toBe(true);
    expect(fetcher.mock.calls[1][1]?.headers).toEqual({ "x-alpha-expected-user-id": "account-b" });
  });

  it("ignores an old account's save receipt and reloads the new account independently", async () => {
    const old = deferred<Response>();
    const fetcher = vi.fn().mockResolvedValueOnce(response(loaded)).mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(response({ preferences: { inApp: false, email: false } }));
    vi.stubGlobal("fetch", fetcher);
    const view = render(<AccountNotificationPreferences locale="en" />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Email" }));
    submit();
    const oldSignal = (fetcher.mock.calls[1][1] as RequestInit).signal;
    session.user = { id: "account-b" };
    view.rerender(<AccountNotificationPreferences locale="en" />);
    await screen.findByRole("checkbox", { name: "Email" });
    await act(async () => { old.resolve(response({ preferences: { inApp: true, email: true } })); });
    expect(oldSignal?.aborted).toBe(true);
    expect(screen.queryByText("Notification preferences updated.")).toBeNull();
    expect((screen.getByRole("checkbox", { name: "Email" }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole("button", { name: "Save Preferences" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not permit a new mutation while the session is resolving", async () => {
    const fetcher = vi.fn().mockResolvedValue(response(loaded));
    vi.stubGlobal("fetch", fetcher);
    const view = render(<AccountNotificationPreferences locale="en" />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Email" }));
    session.isResolving = true;
    view.rerender(<AccountNotificationPreferences locale="en" />);
    const save = screen.queryByRole("button", { name: "Save Preferences" }) as HTMLButtonElement | null;
    if (save) { expect(save.disabled).toBe(true); fireEvent.submit(save.closest("form")!); }
    expect(patchCalls(fetcher)).toHaveLength(0);
  });

  it("cancels an in-flight save when the component unmounts", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response(loaded)).mockReturnValueOnce(new Promise<never>(() => {}));
    vi.stubGlobal("fetch", fetcher);
    const view = render(<AccountNotificationPreferences locale="en" />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Email" }));
    submit();
    const signal = (fetcher.mock.calls[1][1] as RequestInit).signal;
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
