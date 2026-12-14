"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { InterfaceSessionUser } from "@alpha-traders/contracts";
import { accountRankAudience, parseAccountRankResponse, type AccountEarnedRank } from "@/lib/account-rank";

type Snapshot = { rank: AccountEarnedRank | null; pending: boolean };
type Entry = { snapshot: Snapshot; expiresAt: number; listeners: Set<() => void>; controller?: AbortController };
const EMPTY: Snapshot = { rank: null, pending: false };
const entries = new Map<string, Entry>();
const CACHE_MS = 60_000;

function publish(entry: Entry, snapshot: Snapshot) {
  entry.snapshot = snapshot;
  entry.listeners.forEach(listener => listener());
}

function loadRank(entry: Entry, userId: string, audience: AccountEarnedRank["audience"]) {
  if (entry.controller || entry.expiresAt > Date.now()) return;
  const controller = new AbortController();
  entry.controller = controller;
  publish(entry, { rank: entry.snapshot.rank, pending: true });
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  void (async () => {
    try {
      const response = await fetch("/api/auth/account-rank", { credentials: "include", cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error("Rank unavailable");
      const payload: unknown = await response.json();
      if (controller.signal.aborted || entry.controller !== controller) return;
      const rank = parseAccountRankResponse(payload, userId, audience);
      entry.expiresAt = Date.now() + CACHE_MS;
      publish(entry, { rank, pending: false });
    } catch {
      if (entry.controller !== controller) return;
      entry.expiresAt = Date.now() + 10_000;
      publish(entry, { rank: entry.snapshot.rank, pending: false });
    } finally {
      window.clearTimeout(timeout);
      if (entry.controller === controller) entry.controller = undefined;
    }
  })();
}

/** Shared across desktop/mobile cards; no request on each menu toggle or authentication refresh. */
export function useAccountRank(user: (InterfaceSessionUser & { id: string }) | null | undefined) {
  const audience = accountRankAudience(user);
  const userId = user?.id;
  const key = userId && audience ? `${userId}:${audience}` : null;
  const subscribe = useCallback((listener: () => void) => {
    if (!key || !userId || !audience) return () => {};
    let entry = entries.get(key);
    if (!entry) {
      // Keep only a small, browser-memory cache. No persisted or cross-account financial data.
      for (const [cachedKey, cached] of entries) {
        if (!cached.listeners.size && cached.expiresAt <= Date.now()) entries.delete(cachedKey);
      }
      entry = { snapshot: EMPTY, expiresAt: 0, listeners: new Set() };
      entries.set(key, entry);
    }
    const current = entry;
    current.listeners.add(listener);
    loadRank(current, userId, audience);
    const resume = () => {
      if (document.visibilityState !== "hidden") loadRank(current, userId, audience);
    };
    const clear = () => {
      current.controller?.abort();
      current.controller = undefined;
      current.expiresAt = 0;
      publish(current, EMPTY);
    };
    const refresh = () => { current.expiresAt = 0; resume(); };
    window.addEventListener("focus", resume);
    window.addEventListener("alpha-profile-updated", refresh);
    window.addEventListener("alpha-auth-signed-out", clear);
    return () => {
      current.listeners.delete(listener);
      window.removeEventListener("focus", resume);
      window.removeEventListener("alpha-profile-updated", refresh);
      window.removeEventListener("alpha-auth-signed-out", clear);
      if (!current.listeners.size && current.controller) {
        current.controller.abort();
        current.controller = undefined;
        current.snapshot = { rank: current.snapshot.rank, pending: false };
      }
    };
  }, [key, userId, audience]);
  const getSnapshot = useCallback(() => key ? entries.get(key)?.snapshot ?? EMPTY : EMPTY, [key]);
  return useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);
}
