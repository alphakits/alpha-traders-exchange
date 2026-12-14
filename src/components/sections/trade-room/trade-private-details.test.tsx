import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TradeRoomLocaleProvider } from "./trade-room-locale";
import { CopyTradeField, ProtectedWithdrawalDetails } from "./trade-private-details";
import { UserSafetyActions } from "@/components/account/user-safety-actions";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("shows a Hebrew safety-control error instead of an Arabic server error", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "تعذر تحميل إعداد الحظر." }, { status: 503 })));
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
  render(<TradeRoomLocaleProvider locale="he"><UserSafetyActions locale="en" targetUserId="synthetic-user" context="trade" viewerSignedIn /></TradeRoomLocaleProvider>);
  expect(await screen.findByText("לא ניתן לטעון את מצב החסימה.")).toBeTruthy();
  expect(screen.queryByText("تعذر تحميل إعداد الحظر.")).toBeNull();
});

describe.each(["en", "ar", "he"] as const)("private details in %s", locale => {
  it("copies exact banking text only on demand and reports clipboard failures", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<TradeRoomLocaleProvider locale={locale}><dl><CopyTradeField label="Account" value="00012345" /></dl></TradeRoomLocaleProvider>);
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByText("00012345").getAttribute("dir")).toBe("ltr");
    fireEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("00012345"));
    expect(await screen.findByRole("status")).toBeTruthy();
    writeText.mockRejectedValueOnce(new Error("clipboard permission denied"));
    fireEvent.click(screen.getByRole("button"));
    const error = await screen.findByRole("alert");
    expect(error.textContent).not.toContain("permission denied");
    if (locale === "he") expect(error.textContent).toContain("ההעתקה נכשלה");
  });

  it("conceals credentials until explicitly revealed and hides them again on background", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const { container } = render(<TradeRoomLocaleProvider locale={locale}>
      <ProtectedWithdrawalDetails message={"Cardless withdrawal code: 482913\nID number: 012345678"} />
    </TradeRoomLocaleProvider>);
    expect(container.textContent).not.toContain("482913");
    fireEvent.click(screen.getByRole("button"));
    expect(container.textContent).toContain("482913");
    expect(container.textContent).toContain("012345678");
    if (locale === "he") expect(container.textContent).toContain("קוד משיכה");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(container.textContent).not.toContain("482913");
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("false");
  });
});

it("shows the seller's authorized ATM details immediately and conceals them on background", () => {
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const { container } = render(<TradeRoomLocaleProvider locale="en">
    <ProtectedWithdrawalDetails showOnAcceptance message={"Cardless withdrawal code: 482913\nID number: 012345678"} />
  </TradeRoomLocaleProvider>);
  expect(container.textContent).toContain("482913");
  fireEvent.click(screen.getByRole("button"));
  expect(container.textContent).not.toContain("482913");
  fireEvent.click(screen.getByRole("button"));
  visibility.mockReturnValue("hidden");
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(container.textContent).not.toContain("482913");
});
