import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FooterNewsletterSignup } from "./footer-newsletter-signup";

const email = "reader@example.test";
const unconfirmed = /could not confirm receipt/i;

function submit() {
  const input = screen.getByLabelText("Newsletter email address") as HTMLInputElement;
  fireEvent.change(input, { target: { value: email } });
  fireEvent.submit(screen.getByRole("form", { name: "Subscribe" }));
  return input;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("newsletter request delivery confirmation", () => {
  it.each([{}, { ok: false }, null])("preserves the email and reports uncertainty for a malformed successful receipt %j", async payload => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => payload }));
    render(<FooterNewsletterSignup locale="en" />);
    const input = submit();
    await waitFor(() => expect(screen.getByText(unconfirmed)).toBeTruthy());
    expect(input.value).toBe(email);
    expect(screen.queryByText("Subscription request received.")).toBeNull();
  });

  it("confirms the actual receipt and then clears the submitted email", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<FooterNewsletterSignup locale="en" />);
    const input = submit();
    await waitFor(() => expect(screen.getByText("Subscription request received.")).toBeTruthy());
    expect(input.value).toBe("");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["response", "body"])("bounds a stalled %s without retrying or dropping the email", async stage => {
    vi.useFakeTimers();
    const never = new Promise<never>(() => {});
    const fetchMock = vi.fn().mockReturnValue(stage === "response" ? never : Promise.resolve({ ok: true, status: 200, json: () => never }));
    vi.stubGlobal("fetch", fetchMock);
    render(<FooterNewsletterSignup locale="en" />);
    const input = submit();
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.getByText(unconfirmed)).toBeTruthy();
    expect(input.value).toBe(email);
    expect((screen.getByRole("button", { name: "Subscribe" }) as HTMLButtonElement).disabled).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("prevents repeated submits and editing the email while a request is in flight", () => {
    const fetchMock = vi.fn().mockReturnValue(new Promise<never>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    render(<FooterNewsletterSignup locale="en" />);
    const input = submit();
    fireEvent.submit(screen.getByRole("form", { name: "Subscribe" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(input.disabled).toBe(true);
  });

  it("cancels the pending request when the footer is removed", () => {
    const fetchMock = vi.fn().mockReturnValue(new Promise<never>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    const view = render(<FooterNewsletterSignup locale="en" />);
    submit();
    const signal = (fetchMock.mock.calls[0][1] as RequestInit).signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });

  it.each([500, 502, 503, 504])("reports an ambiguous HTTP %s outcome without inviting a duplicate request", async status => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({ error: "server_error" }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<FooterNewsletterSignup locale="en" />);
    const input = submit();
    await waitFor(() => expect(screen.getByText(unconfirmed)).toBeTruthy());
    expect(input.value).toBe(email);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Subscription request received.")).toBeNull();
  });

  it("keeps explicit server rejection distinct from a confirmed request", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({ error: "service_unavailable" }) }));
    render(<FooterNewsletterSignup locale="en" />);
    const input = submit();
    await waitFor(() => expect(screen.getByText("We could not submit your request. Please try again.")).toBeTruthy());
    expect(input.value).toBe(email);
    expect(screen.queryByText("Subscription request received.")).toBeNull();
  });
});
