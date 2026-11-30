import { useState } from "react";
import Link from "next/link";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileNavigationMenu } from "@/components/layout/mobile-navigation-menu";
import { installNativeDialogTestShim } from "@/test/native-dialog";

beforeAll(installNativeDialogTestShim);
beforeEach(() => vi.useFakeTimers());
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

function openMenu() {
  const trigger = screen.getByRole("button", { name: "Open menu" });
  trigger.focus();
  fireEvent.click(trigger);
  const dialog = screen.getByRole("dialog", { name: "Menu" }) as HTMLDialogElement;
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(dialog.open).toBe(true);
  return { trigger, dialog };
}
const drainCloseEvents = () => act(async () => { await vi.runOnlyPendingTimersAsync(); });

describe("MobileNavigationMenu", () => {
  it("opens the labelled native modal from the actual trigger", () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, "showModal");
    render(<MobileNavigationMenu label="Open menu"><Link href="/academy">Academy</Link></MobileNavigationMenu>);
    expect(screen.queryByRole("dialog")).toBeNull();
    const { trigger, dialog } = openMenu();
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.getAttribute("aria-controls")).toBe(dialog.id);
    expect(showModal).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Close menu" }));
  });

  it("reveals a destination that becomes active after opening and preserves later manual scrolling", () => {
    const menu = (active: boolean) => <MobileNavigationMenu label="Open menu">
      <Link href="/en/usdt-exchange/requests" aria-current={active ? "page" : undefined}>Buy Requests</Link>
    </MobileNavigationMenu>;
    const { rerender } = render(menu(false));
    const link = screen.getByText("Buy Requests");
    const panel = link.closest<HTMLElement>(".alpha-menu-scroll")!;
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 58, 288, 128));
    vi.spyOn(link, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 168, 260, 44));
    openMenu();
    expect(panel.scrollTop).toBe(0);
    rerender(menu(true));
    expect(panel.scrollTop).toBe(68);
    panel.scrollTop = 8;
    rerender(menu(true));
    expect(panel.scrollTop).toBe(8);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("reveals a clipped active link without replacing the modal's initial keyboard focus", () => {
    render(<MobileNavigationMenu label="Open menu"><Link href="/en/usdt-exchange/requests" aria-current="page">Buy Requests</Link></MobileNavigationMenu>);
    const link = screen.getByText("Buy Requests");
    const panel = link.closest<HTMLElement>(".alpha-menu-scroll")!;
    vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 58, 288, 128));
    vi.spyOn(link, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 168, 260, 44));
    const { dialog } = openMenu();
    expect(panel.scrollTop).toBe(68);
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Close menu" }));
  });

  it("dismisses navigation links and restores focus to the trigger", () => {
    render(<MobileNavigationMenu label="Open menu"><Link href="/academy" onClick={event => event.preventDefault()}>Academy</Link></MobileNavigationMenu>);
    const { trigger, dialog } = openMenu();
    fireEvent.click(within(dialog).getByRole("link", { name: "Academy" }));
    expect(dialog.open).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("dismisses an explicitly marked navigation button and still runs its original action", () => {
    const navigate = vi.fn();
    render(<MobileNavigationMenu label="Open menu"><div data-menu-navigation><button onClick={navigate}>Create Listing</button></div></MobileNavigationMenu>);
    const { dialog } = openMenu();
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Listing" }));
    expect(navigate).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(false);
  });

  it("handles the native Escape cancel event and returns focus", () => {
    render(<MobileNavigationMenu label="Open menu"><Link href="/academy">Academy</Link></MobileNavigationMenu>);
    const { trigger, dialog } = openMenu();
    // Browsers dispatch cancel for Escape; jsdom does not run that key default.
    const escapeCancellation = new Event("cancel", { cancelable: true });
    fireEvent(dialog, escapeCancellation);
    expect(escapeCancellation.defaultPrevented).toBe(true);
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("closes through the visible close button and returns focus", () => {
    render(<MobileNavigationMenu label="Open menu"><Link href="/academy">Academy</Link></MobileNavigationMenu>);
    const { trigger, dialog } = openMenu();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close menu" }));
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps content taps open and dismisses a backdrop tap outside the panel bounds", () => {
    render(<MobileNavigationMenu label="Open menu"><p>Menu content</p><button>Language</button></MobileNavigationMenu>);
    const { trigger, dialog } = openMenu();
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 70, 300, 500));
    fireEvent.click(screen.getByText("Menu content"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Language" }));
    fireEvent.click(dialog, { clientX: 100, clientY: 150 });
    expect(dialog.open).toBe(true);
    // Native modal backdrop pointers are retargeted to the dialog.
    fireEvent.click(dialog, { clientX: 10, clientY: 150 });
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps an asynchronous sign-out request and its error visible", async () => {
    let complete!: () => void;
    const request = new Promise<void>(resolve => { complete = resolve; });
    function LogoutFixture() {
      const [pending, setPending] = useState(false);
      const [failed, setFailed] = useState(false);
      return <><button disabled={pending} onClick={() => { setPending(true); void request.then(() => { setPending(false); setFailed(true); }); }}>{pending ? "Signing out..." : "Sign out"}</button>{failed ? <p role="alert">Sign out failed. Try again.</p> : null}</>;
    }
    render(<MobileNavigationMenu label="Open menu"><LogoutFixture /></MobileNavigationMenu>);
    const { dialog } = openMenu();
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
    expect(within(dialog).getByRole("button", { name: "Signing out..." }).hasAttribute("disabled")).toBe(true);
    expect(dialog.open).toBe(true);
    await act(async () => { complete(); await request; });
    expect(dialog.open).toBe(true);
    expect(within(dialog).getByRole("alert").textContent).toContain("Try again");
  });

  it("closes when the route or account navigation key changes", () => {
    const menu = (key: string) => <MobileNavigationMenu label="Open menu" navigationKey={key}><Link href="/academy">Academy</Link></MobileNavigationMenu>;
    const view = render(menu("en:/:buyer-a"));
    const first = openMenu();
    view.rerender(menu("en:/academy:buyer-a"));
    expect(first.dialog.open).toBe(false);
    expect(first.trigger.getAttribute("aria-expanded")).toBe("false");
    openMenu();
    view.rerender(menu("en:/academy:buyer-b"));
    expect(first.dialog.open).toBe(false);
    expect(first.trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("updates expanded state after an external native close", async () => {
    render(<MobileNavigationMenu label="Open menu"><Link href="/academy">Academy</Link></MobileNavigationMenu>);
    const { trigger, dialog } = openMenu();
    act(() => dialog.close());
    await drainCloseEvents();
    expect(dialog.open).toBe(false);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("does not let an older queued close event reset a newly reopened menu", async () => {
    render(<MobileNavigationMenu label="Open menu"><Link href="/academy">Academy</Link></MobileNavigationMenu>);
    const { trigger, dialog } = openMenu();
    fireEvent.click(within(dialog).getByRole("button", { name: "Close menu" }));
    fireEvent.click(trigger);
    expect(dialog.open).toBe(true);
    await drainCloseEvents();
    expect(dialog.open).toBe(true);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
  });
});
