import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContactForm } from "@/components/sections/contact/contact-form";

const request = {
  name: "Synthetic Audit User",
  email: "synthetic-support@example.test",
  subject: "Alpha Traders account data export request",
  message: "I request a copy of the personal information associated with my account.",
};

const copy = {
  en: { form: "Send us a message", send: "Send Message", success: "Message received!", unconfirmed: "We could not confirm receipt. Your message may already have been saved. Check with support before sending it again." },
  ar: { form: "أرسل لنا رسالة", send: "إرسال الرسالة", success: "تم استلام رسالتك!", unconfirmed: "لم نتمكن من تأكيد الاستلام. ربما تم حفظ رسالتك بالفعل. تحقّق مع الدعم قبل إرسالها مرة أخرى." },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function submit(locale: "en" | "ar" = "en") {
  const view = render(<ContactForm locale={locale} initialValues={request} />);
  fireEvent.submit(screen.getByRole("form", { name: copy[locale].form }));
  return view;
}

function expectPreserved(locale: "en" | "ar") {
  expect(screen.queryByText(copy[locale].success)).toBeNull();
  for (const value of Object.values(request)) expect(screen.getByDisplayValue(value)).toBeTruthy();
  expect((screen.getByRole("button", { name: copy[locale].send }) as HTMLButtonElement).disabled).toBe(false);
}

describe("Contact request delivery confirmation", () => {
  it.each(["en", "ar"] as const)("confirms %s delivery only with the API's saved-request receipt", async locale => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    submit(locale);
    expect(await screen.findByText(copy[locale].success)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ ...request, locale });
  });

  it.each([{}, { ok: false }, { ok: "true" }, null, [true]])("does not acknowledge an invalid successful receipt: %j", async payload => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(payload));
    vi.stubGlobal("fetch", fetchMock);
    submit();
    expect(await screen.findByText(copy.en.unconfirmed)).toBeTruthy();
    expectPreserved("en");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("preserves an explicit storage rejection without reporting receipt", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "service_unavailable" }, { status: 503 })));
    submit();
    expect(await screen.findByText("Something went wrong. Please try again.")).toBeTruthy();
    expectPreserved("en");
  });

  it.each([500, 503])("does not encourage another send after an ambiguous HTTP %i server outcome", async status => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ error: "server_error" }, { status }));
    vi.stubGlobal("fetch", fetchMock);
    submit();
    expect(await screen.findByText(copy.en.unconfirmed)).toBeTruthy();
    expect(screen.queryByText("Something went wrong. Please try again.")).toBeNull();
    expectPreserved("en");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each(["en", "ar"] as const)("treats malformed JSON as unconfirmed %s delivery", async locale => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>Unavailable</html>", { status: 200 })));
    submit(locale);
    expect(await screen.findByText(copy[locale].unconfirmed)).toBeTruthy();
    expectPreserved(locale);
  });

  it.each([
    ["en", "response"], ["en", "body"], ["ar", "response"], ["ar", "body"],
  ] as const)("recovers a stalled %s %s without replaying it or accepting a late receipt", async (locale, stage) => {
    vi.useFakeTimers();
    let release!: (value: unknown) => void;
    let signal: AbortSignal | undefined;
    const stalled = new Promise<unknown>(resolve => { release = resolve; });
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      signal = init.signal;
      return stage === "response" ? await stalled : { ok: true, status: 200, json: () => stalled };
    });
    vi.stubGlobal("fetch", fetchMock);
    submit(locale);
    await act(async () => { await vi.advanceTimersByTimeAsync(15_001); });
    expect(screen.getByText(copy[locale].unconfirmed)).toBeTruthy();
    expect(signal?.aborted).toBe(true);
    expectPreserved(locale);
    expect(fetchMock).toHaveBeenCalledOnce();
    await act(async () => { release(stage === "response" ? Response.json({ ok: true }) : { ok: true }); });
    expect(screen.getByText(copy[locale].unconfirmed)).toBeTruthy();
    expectPreserved(locale);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("cancels a pending form read when navigation unmounts the form", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async (_url, init) => {
      signal = init.signal;
      return new Promise(() => {});
    }));
    const view = submit();
    await waitFor(() => expect(signal).toBeDefined());
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
