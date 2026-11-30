import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivePropOffer, OffersDirectory } from "./offers-directory";
import { directoryText as t, propFirmPartners, type PropFirmPartner } from "@/lib/prop-firms/partners";
import type { PropFirmOffer } from "@/lib/prop-firms/offers";

const now = Date.parse("2026-11-30T11:00:00Z");
const partner: PropFirmPartner = { ...propFirmPartners.find(value => value.id === "topstep")!, affiliateStatus: "approved", approvedCode: "ALPHATEST", affiliateUrl: "https://www.topstep.com/?affiliate=alpha-test" };
const offer: PropFirmOffer = {
  id: "ui-test-offer", partnerId: "topstep", status: "published", kind: "discount", title: t("Approved test offer", "عرض الاختبار المعتمد", "הצעת בדיקה מאושרת"),
  terms: t("First eligible purchase only", "أول شراء مؤهل فقط", "רכישה זכאית ראשונה בלבד"), couponCode: "ALPHATEST", affiliateUrl: partner.affiliateUrl!,
  sourceUrl: "https://www.topstep.com/affiliate-terms-and-conditions", verifiedAt: "2026-11-30T10:00:00Z", startsAt: "2026-11-30T10:00:00Z", expiresAt: "2026-11-30T12:00:00Z",
};
beforeEach(() => { vi.spyOn(Date, "now").mockReturnValue(now); window.history.replaceState({}, "", "/en/prop-firm-offers"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("public prop-firm directory", () => {
  it("renders seven truthful cards with official sources and no invented coupons", () => {
    const { container } = render(<OffersDirectory locale="en" initialNow={now} />);
    for (const partner of propFirmPartners) expect(screen.getByRole("heading", { level: 3, name: partner.name })).toBeTruthy();
    expect(screen.getAllByText("No active Alpha code yet")).toHaveLength(7);
    expect(screen.queryByRole("button", { name: "Copy discount code" })).toBeNull();
    expect(container.textContent).not.toMatch(/MARKJOZEN|restoration|14,?000|website/i);
    expect(container.querySelector("main")).toBeNull(); // locale layout already owns the main landmark
    expect(screen.getByRole("link", { name: "Detailed member guides · sign-in required" }).getAttribute("href")).toBe("/en/prop-firms");
  });

  it("filters markets without removing mixed-product firms", () => {
    render(<OffersDirectory locale="en" initialNow={now} />);
    fireEvent.click(screen.getByRole("button", { name: /^Futures/ }));
    expect(screen.getByRole("heading", { name: "Topstep", level: 3 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "FTMO", level: 3 })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "FundingPips", level: 3 })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Forex & CFDs/ }));
    expect(screen.getByRole("heading", { name: "FundingPips", level: 3 })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Topstep", level: 3 })).toBeNull();
  });

  it("scopes Arabic/Hebrew RTL and shares the platform page in the selected language", () => {
    const { container } = render(<OffersDirectory locale="ar" initialNow={now} />);
    expect(container.firstElementChild?.getAttribute("dir")).toBe("rtl");
    expect(container.firstElementChild?.getAttribute("lang")).toBe("ar");
    fireEvent.click(screen.getByRole("button", { name: "עברית" }));
    expect(container.firstElementChild?.getAttribute("lang")).toBe("he");
    expect(container.firstElementChild?.getAttribute("dir")).toBe("rtl");
    expect(new URL(window.location.href).searchParams.get("lang")).toBe("he");
    const whatsappLinks = Array.from(container.querySelectorAll<HTMLAnchorElement>('a[href^="https://wa.me/"]'));
    expect(whatsappLinks.length).toBeGreaterThan(7);
    for (const link of whatsappLinks) {
      const text = new URL(link.href).searchParams.get("text")!;
      expect(text).toContain("https://www.alphatraders.co.il/ar/prop-firm-offers");
      expect(text).not.toContain("affiliate=");
    }
  });

  it("reports clipboard failure without claiming a coupon was copied", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard blocked"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<ActivePropOffer partner={partner} offer={offer} language="en" now={now} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy discount code" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Copy failed"));
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
    expect(writeText).toHaveBeenCalledWith("ALPHATEST");
    expect(screen.getByText("ALPHATEST").tagName).toBe("CODE");
  });

  it("shows copy success only after the clipboard operation resolves", async () => {
    let resolveCopy!: () => void;
    const writeText = vi.fn(() => new Promise<void>(resolve => { resolveCopy = resolve; }));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<ActivePropOffer partner={partner} offer={{ ...offer, kind: "referral" }} language="en" now={now} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy referral code" }));
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
    await act(async () => resolveCopy());
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();
    expect(screen.queryByText("Confirmed discount")).toBeNull();
  });

  it("blocks a purchase or code copy if the offer expires after render", () => {
    const writeText = vi.fn();
    const refresh = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<ActivePropOffer partner={partner} offer={offer} language="en" now={now} onRefresh={refresh} />);
    vi.mocked(Date.now).mockReturnValue(Date.parse(offer.expiresAt!));
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    expect(screen.getByRole("link", { name: "View eligible account" }).dispatchEvent(click)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Copy discount code" }));
    expect(writeText).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it("removes a displayed offer when its deadline arrives without a page reload", () => {
    vi.restoreAllMocks(); vi.useFakeTimers(); vi.setSystemTime(now);
    const shortOffer = { ...offer, expiresAt: new Date(now + 1000).toISOString() };
    render(<OffersDirectory locale="en" initialNow={now} partners={[partner]} offers={[shortOffer]} />);
    expect(screen.getByRole("button", { name: "Copy discount code" })).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1020); });
    expect(screen.queryByRole("button", { name: "Copy discount code" })).toBeNull();
    expect(screen.getByText("No active Alpha code yet")).toBeTruthy();
  });

  it("offers a manual platform-link fallback when sharing clipboard access fails", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("Denied")) } });
    render(<OffersDirectory locale="en" initialNow={now} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy platform link" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Copy failed"));
    expect(screen.getByRole("status").querySelector("a")?.href).toContain("https://www.alphatraders.co.il/en/prop-firm-offers");
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
  });
});
