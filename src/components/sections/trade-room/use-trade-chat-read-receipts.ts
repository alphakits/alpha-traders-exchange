"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { TradeChatMessage } from "@/types/alpha-exchange";
import { runClientRequest } from "@/lib/client-request-deadline";

export type TradeChatReceipt = Pick<TradeChatMessage, "id" | "readByUserIds" | "seenAt" | "deliveredAt">;

/** Batch only messages actually shown in the foreground, never unseen new arrivals. */
export function observeTradeChatReadReceipts(container: HTMLElement, requestId: string, unreadIds: readonly string[], onReceipts: (receipts: TradeChatReceipt[]) => void, nativeActive = { current: true }) {
  const unread = new Set(unreadIds);
  const acknowledged = new Set<string>();
  let stopped = false;
  let pending: AbortController | null = null;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  const flush = async () => {
    if (stopped || pending || !nativeActive.current || document.visibilityState !== "visible" || !document.hasFocus()) return;
    const bounds = container.getBoundingClientRect();
    // Mobile keyboards can cover the layout viewport without resizing innerHeight.
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0, viewportLeft = viewport?.offsetLeft ?? 0;
    const top = Math.max(viewportTop, bounds.top), bottom = Math.min(viewportTop + (viewport?.height ?? window.innerHeight), bounds.bottom);
    const left = Math.max(viewportLeft, bounds.left), right = Math.min(viewportLeft + (viewport?.width ?? window.innerWidth), bounds.right);
    const messageIds = [...container.querySelectorAll<HTMLElement>("[data-trade-message-id]")].filter(node => {
      const id = node.dataset.tradeMessageId ?? "";
      if (!unread.has(id) || acknowledged.has(id)) return false;
      const rect = node.getBoundingClientRect();
      return rect.height > 0 && Math.min(bottom, rect.bottom) - Math.max(top, rect.top) >= Math.min(48, rect.height)
        && Math.min(right, rect.right) > Math.max(left, rect.left);
    }).map(node => node.dataset.tradeMessageId!).slice(0, 100);
    if (!messageIds.length) return;
    const controller = new AbortController();
    pending = controller;
    try {
      const payload = await runClientRequest(controller, 10_000, async (signal) => {
        const response = await fetch(`/api/alpha-exchange/trade-room/${encodeURIComponent(requestId)}/read`, {
          method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
          body: JSON.stringify({ messageIds }), signal,
        });
        if (!response.ok) return null;
        return await response.json() as { messages: TradeChatReceipt[] };
      });
      if (stopped || controller.signal.aborted || !Array.isArray(payload?.messages)) return;
      const receipts = payload.messages.filter(receipt => messageIds.includes(receipt.id));
      receipts.forEach(receipt => acknowledged.add(receipt.id));
      onReceipts(receipts);
    } catch { /* A later visible pass retries; reading never blocks the trade. */ }
    finally { pending = null; }
  };
  const schedule = () => {
    if (scheduled || stopped) return;
    scheduled = setTimeout(() => { scheduled = undefined; void flush(); }, 150);
  };
  const nativeState = (event: Event) => {
    nativeActive.current = (event as CustomEvent<{ active: boolean }>).detail?.active !== false;
    schedule();
  };
  window.addEventListener("scroll", schedule, { capture: true, passive: true });
  window.addEventListener("resize", schedule);
  window.addEventListener("focus", schedule);
  window.addEventListener("online", schedule);
  window.addEventListener("alpha-native-app-state", nativeState);
  document.addEventListener("visibilitychange", schedule);
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", schedule);
  viewport?.addEventListener("scroll", schedule);
  const retry = setInterval(schedule, 5000);
  schedule();
  return () => {
    stopped = true; pending?.abort(); clearTimeout(scheduled); clearInterval(retry);
    window.removeEventListener("scroll", schedule, true);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("focus", schedule);
    window.removeEventListener("online", schedule);
    window.removeEventListener("alpha-native-app-state", nativeState);
    document.removeEventListener("visibilitychange", schedule);
    viewport?.removeEventListener("resize", schedule);
    viewport?.removeEventListener("scroll", schedule);
  };
}

export function useTradeChatReadReceipts({ container, requestId, actorId, enabled, messages, onReceipts }: {
  container: RefObject<HTMLDivElement | null>; requestId: string; actorId: string; enabled: boolean;
  messages: readonly TradeChatMessage[]; onReceipts: (receipts: TradeChatReceipt[]) => void;
}) {
  const nativeActive = useRef(true);
  useEffect(() => {
    const rememberState = (event: Event) => { nativeActive.current = (event as CustomEvent<{ active: boolean }>).detail?.active !== false; };
    window.addEventListener("alpha-native-app-state", rememberState);
    return () => window.removeEventListener("alpha-native-app-state", rememberState);
  }, []);
  const unreadIds = JSON.stringify(messages.filter(message => message.kind === "user" && message.senderUserId !== actorId
    && !message.deletedAt && !message.readByUserIds.includes(actorId)).map(message => message.id));
  useEffect(() => {
    const ids = JSON.parse(unreadIds) as string[];
    if (!enabled || !ids.length || !container.current) return;
    return observeTradeChatReadReceipts(container.current, requestId, ids, onReceipts, nativeActive);
  }, [actorId, container, enabled, onReceipts, requestId, unreadIds]);
}
