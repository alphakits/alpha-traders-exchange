import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { FormEvent } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { TradeRoomLocaleProvider } from "./trade-room-locale";
import { TradeRoomMobileNavigation } from "./trade-room-mobile-navigation";

afterEach(cleanup);

it.each([
  ["en", "Trade room navigation", "Current step", "Chat", "ltr"],
  ["ar", "التنقل في غرفة التداول", "الخطوة الحالية", "المحادثة", "rtl"],
  ["he", "ניווט בחדר העסקה", "השלב הנוכחי", "צ'אט", "rtl"],
] as const)("offers two named navigation controls in %s without submitting a surrounding form", (locale, name, action, chat, direction) => {
  const onAction = vi.fn();
  const onChat = vi.fn();
  const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
  render(<TradeRoomLocaleProvider locale={locale}>
    <form onSubmit={onSubmit}>
      <section id="action-required" tabIndex={-1}>Step</section>
      <section id="chat" tabIndex={-1}>Messages</section>
      <TradeRoomMobileNavigation onAction={onAction} onChat={onChat} />
    </form>
  </TradeRoomLocaleProvider>);
  const navigation = screen.getByRole("navigation", { name });
  expect(navigation.getAttribute("dir")).toBe(direction);
  const stepButton = within(navigation).getByRole("button", { name: action });
  const chatButton = within(navigation).getByRole("button", { name: chat });
  expect(within(navigation).getAllByRole("button")).toHaveLength(2);
  for (const button of [stepButton, chatButton]) {
    expect(document.getElementById(button.getAttribute("aria-controls")!)).not.toBeNull();
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
  }
  expect(onAction).toHaveBeenCalledOnce();
  expect(onChat).toHaveBeenCalledOnce();
  expect(onSubmit).not.toHaveBeenCalled();
});
