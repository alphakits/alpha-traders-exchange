import type { AnchorHTMLAttributes, ImgHTMLAttributes } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ pathname: "/trade-room/trade-123" }));
vi.mock("@/i18n/navigation", () => ({
  usePathname: () => navigation.pathname,
  Link: ({ locale, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { locale?: string }) => {
    void locale;
    return <a {...props} />;
  },
}));
vi.mock("next/image", () => ({
  default: ({ priority, ...props }: ImgHTMLAttributes<HTMLImageElement> & { priority?: boolean }) => {
    void priority;
    // eslint-disable-next-line @next/next/no-img-element
    return <img {...props} alt={props.alt ?? ""} />;
  },
}));

import { SiteHeaderFrame } from "./site-header-frame";
import { SiteFooterVisibility } from "./site-footer-visibility";
import { isFocusedTradeRoomPath } from "@/lib/focused-trade-room-path";
import { Link } from "@/i18n/navigation";

afterEach(cleanup);

function Shell({ locale = "en" }: { locale?: "en" | "ar" }) {
  return <>
    <SiteHeaderFrame locale={locale}
      brand={<Link href="/">Full brand</Link>}
      accountControls={<><button>Notifications</button><Link href="/profile">Profile</Link></>}
      navigation={<nav aria-label="Primary navigation">Home Academy News</nav>}
      tradeStatus={<aside>Your active trades</aside>}
      announcement={<aside>Mentorship offer</aside>}
    />
    <main>Current trade</main>
    <SiteFooterVisibility><footer>Full site footer</footer></SiteFooterVisibility>
  </>;
}

describe("focused room shell", () => {
  it.each(["/trade-room/trade-123", "/en/trade-room/trade-123", "/ar/trade-room/trade-123/", "/en/trade-room/trade-123?view=history&roomLanguage=he"])("focuses the actual detail path %s", path => {
    expect(isFocusedTradeRoomPath(path)).toBe(true);
  });

  it.each(["/", "/trade-room", "/en/trade-room/", "/en/trades", "/en/login?redirectTo=/en/trade-room/trade-123", "/en/trade-room/trade-123/extra", "/en/trade-room-fake/trade-123", "https://elsewhere.test/en/trade-room/trade-123", null])("keeps the full shell outside room details: %s", path => {
    expect(isFocusedTradeRoomPath(path)).toBe(false);
  });

  it.each(["en", "ar"] as const)("keeps account access and a clear exchange return in %s without promotional rows", locale => {
    navigation.pathname = `/${locale}/trade-room/trade-123`;
    const { container } = render(<Shell locale={locale} />);
    expect(screen.getByRole("button", { name: "Notifications" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Profile" }).getAttribute("href")).toBe("/profile");
    expect(screen.getByRole("link", { name: locale === "ar" ? "العودة إلى السوق" : "Back to Exchange" }).getAttribute("href")).toBe("/usdt-exchange");
    expect(container.querySelector("header[data-focused-trade-room=true]")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Primary navigation" })).toBeNull();
    expect(screen.queryByText("Mentorship offer")).toBeNull();
    expect(screen.queryByText("Your active trades")).toBeNull();
    expect(screen.queryByRole("contentinfo")).toBeNull();
  });

  it("restores the normal header and footer when a retained layout navigates out of the room", () => {
    navigation.pathname = "/en/trade-room/trade-123";
    const { rerender } = render(<Shell />);
    navigation.pathname = "/en/usdt-exchange";
    rerender(<Shell />);
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBeTruthy();
    expect(screen.getByText("Full brand")).toBeTruthy();
    expect(screen.getByText("Mentorship offer")).toBeTruthy();
    expect(screen.getByText("Your active trades")).toBeTruthy();
    expect(screen.getByRole("contentinfo")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Back to Exchange" })).toBeNull();
    navigation.pathname = "/ar/trade-room/another";
    rerender(<Shell locale="ar" />);
    expect(screen.queryByRole("contentinfo")).toBeNull();
    expect(screen.getByRole("link", { name: "العودة إلى السوق" })).toBeTruthy();
  });
});
