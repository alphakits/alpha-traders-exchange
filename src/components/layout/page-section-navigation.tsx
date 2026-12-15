"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { cancelPageSectionNavigation, consumePageSectionNavigationRequest, isPageSectionNavigationFocus, pageSectionId, preparePageSectionNavigation, revealPageSection } from "@/lib/page-section-navigation";

/** Native hash scrolling runs before streamed and dynamically imported panels mount. */
export function PageSectionNavigation() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? "";

  const restoredListingIntent = useRef(false);

  useLayoutEffect(() => {
    restoredListingIntent.current = false;
    if (!/^\/(en|ar)\/usdt-exchange$/.test(pathname)) return;
    let current = true;
    // Let destination layout effects and deliberate focus settle in this commit.
    // A matching explicit click can reveal its form without waiting for paint.
    queueMicrotask(() => {
      if (!current || window.location.pathname !== pathname || window.location.hash !== "#create-listing") return;
      if (!consumePageSectionNavigationRequest()) return;
      restoredListingIntent.current = true;
      revealPageSection("create-listing");
    });
    return () => { current = false; };
  }, [pathname, search]);

  useEffect(() => {
    let frame: number | undefined;
    const interactionEvents = ["pointerdown", "keydown", "wheel", "touchmove", "focusin"] as const;
    const cancelInitialRestore = (event?: Event) => {
      // A router may refocus the initiating header or focus the requested
      // section before this frame. Neither cancels that explicit request.
      if (event?.type === "focusin" && isPageSectionNavigationFocus(event.target)) return;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = undefined;
      for (const event of interactionEvents) document.removeEventListener(event, cancelInitialRestore, true);
    };
    const revealHash = () => {
      cancelInitialRestore();
      const id = pageSectionId(window.location.hash);
      if (id) revealPageSection(id);
      else cancelPageSectionNavigation();
    };
    // An empty initial hash has nothing to restore. Cancelling here can erase
    // a workspace action while its dynamically loaded target is mounting.
    // Actual hash/history changes still cancel an obsolete pending section.
    frame = window.requestAnimationFrame(() => {
      cancelInitialRestore();
      const requestedSection = consumePageSectionNavigationRequest();
      if (requestedSection) {
        revealPageSection(requestedSection);
        return;
      }
      if (restoredListingIntent.current) return;
      // Hydration can finish after the user has already focused a tab or field.
      // Initial URL restoration must yield; explicit links/history still work.
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) return;
      if (pageSectionId(window.location.hash)) revealHash();
    });
    for (const event of interactionEvents) document.addEventListener(event, cancelInitialRestore, { capture: true, passive: true });
    window.addEventListener("hashchange", revealHash);
    window.addEventListener("popstate", revealHash);
    return () => {
      cancelInitialRestore();
      window.removeEventListener("hashchange", revealHash);
      window.removeEventListener("popstate", revealHash);
      // The shared controller owns its route, interruption listeners and
      // bounded lifetime. A streamed remount or a delayed pathname update
      // must not cancel an explicit request it already consumed.
    };
  }, [pathname, search]);

  useEffect(() => {
    const revealSamePageLink = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || !url.hash) return;
      if (url.pathname !== window.location.pathname || url.search !== window.location.search) {
        preparePageSectionNavigation(url.href);
        return;
      }
      // Next Link uses pushState for same-page links, which emits no hashchange.
      // Its normal navigation still owns the URL, history, and access checks.
      const id = pageSectionId(url.hash);
      if (id) revealPageSection(id);
    };
    document.addEventListener("click", revealSamePageLink);
    return () => document.removeEventListener("click", revealSamePageLink);
  }, []);

  return null;
}
