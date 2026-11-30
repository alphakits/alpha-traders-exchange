import type { AnchorHTMLAttributes } from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AccountRankCard } from "./account-rank-card";

vi.mock("@/i18n/navigation", () => ({ Link: ({ locale, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { locale?: string }) => <a lang={locale} {...props}>{children}</a> }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const buyer = (id: string) => ({ id, role: "buyer" as const, sellerStatus: "buyer" as const });
const rankResponse = (userId: string, key: string, audience = "buyer") => Response.json({ userId, rank: { key, audience } });

describe("current-account rank identity", () => {
  it("uses neutral styling until confirmed and shares one request across desktop and mobile cards", async () => {
    let resolve!: (response: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>(done => { resolve = done; }));
    vi.stubGlobal("fetch", fetchMock);
    const user = { ...buyer("shared-buyer"), fullName: "Private Name" };
    const { container } = render(<><AccountRankCard user={user} locale="en" /><AccountRankCard user={user} locale="en" compact /></>);
    expect(container.textContent).not.toContain("Private Name");
    expect(container.textContent).not.toContain("Bronze");
    expect(container.querySelectorAll('[data-account-rank="neutral"]')).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => resolve(rankResponse(user.id, "gold")));
    expect(screen.getByText("Gold Buyer")).toBeTruthy();
    expect(container.querySelectorAll('[data-account-rank="gold"]')).toHaveLength(2);
    expect(container.textContent).not.toContain("Seller");
  });

  it("hides the previous rank immediately on account change and rejects a late old-session response", async () => {
    const resolvers: Array<(response: Response) => void> = [];
    const signals: AbortSignal[] = [];
    vi.stubGlobal("fetch", vi.fn((_url, init) => {
      signals.push(init.signal);
      return new Promise<Response>(resolve => { resolvers.push(resolve); });
    }));
    const { container, rerender } = render(<AccountRankCard user={buyer("switch-a")} locale="en" />);
    rerender(<AccountRankCard user={buyer("switch-b")} locale="en" />);
    expect(signals[0].aborted).toBe(true);
    await act(async () => resolvers[0](rankResponse("switch-a", "elite")));
    expect(container.querySelector('[data-account-rank="neutral"]')).toBeTruthy();
    expect(screen.queryByText("Alpha Elite Buyer")).toBeNull();
    // A response authenticated as A cannot decorate B, even if its request was started for B.
    await act(async () => resolvers[1](rankResponse("switch-a", "elite")));
    expect(container.querySelector('[data-account-rank="neutral"]')).toBeTruthy();
  });

  it("clears rank and aborts a pending response when sign-out is confirmed", async () => {
    let resolve!: (response: Response) => void;
    let signal!: AbortSignal;
    vi.stubGlobal("fetch", vi.fn((_url, init) => { signal = init.signal; return new Promise<Response>(done => { resolve = done; }); }));
    const { container } = render(<AccountRankCard user={buyer("signout-buyer")} locale="en" />);
    act(() => window.dispatchEvent(new Event("alpha-auth-signed-out")));
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(rankResponse("signout-buyer", "diamond")));
    expect(container.querySelector('[data-account-rank="neutral"]')).toBeTruthy();
    expect(screen.queryByText("Diamond Buyer")).toBeNull();
  });

  it("keeps owner authority separate and does not fetch a volume rank", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<AccountRankCard user={{ id: "owner-account", role: "owner", sellerStatus: "approved_seller" }} locale="en" />);
    expect(container.querySelector('[data-account-rank="owner"]')).toBeTruthy();
    expect(screen.getByText("Owner")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the canonical rank badge in Arabic and preserves the public AT identifier direction", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(rankResponse("arabic-buyer", "silver")));
    const { container } = render(<AccountRankCard user={buyer("arabic-buyer")} locale="ar" />);
    await waitFor(() => expect(screen.getByText("مشتري فضي")).toBeTruthy());
    expect(container.querySelector('.public-account-id[dir="ltr"]')).toBeTruthy();
    expect(container.textContent).not.toContain("بائع");
  });
});
