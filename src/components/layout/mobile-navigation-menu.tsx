"use client";

import { Menu, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from "react";

type MobileNavigationMenuProps = {
  children: ReactNode;
  label: string;
  title?: string;
  closeLabel?: string;
  headerActions?: ReactNode;
  desktopVisible?: boolean;
  navigationKey?: string;
};

/** A small, anchored menu. The native dialog supplies focus containment and
 * an inert backdrop without expanding the panel to the size of the phone. */
export function MobileNavigationMenu({
  children, label, title = "Menu", closeLabel = "Close menu", headerActions,
  desktopVisible = false, navigationKey,
}: MobileNavigationMenuProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const revealedLink = useRef<HTMLAnchorElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const dialogId = useId();
  const titleId = useId();

  const closeMenu = useCallback((restoreFocus = true) => {
    dialogRef.current?.close();
    setIsOpen(false);
    revealedLink.current = null;
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const positionMenu = useCallback(() => {
    const trigger = triggerRef.current;
    const dialog = dialogRef.current;
    if (!trigger || !dialog) return;
    const bounds = trigger.getBoundingClientRect();
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const viewportTop = window.visualViewport?.offsetTop ?? 0;
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const width = Math.min(352, viewportWidth - 28);
    const isRtl = getComputedStyle(trigger).direction === "rtl";
    const left = Math.max(14, Math.min(isRtl ? bounds.left : bounds.right - width, viewportWidth - width - 14));
    // Landscape keeps an outside edge; portrait also leaves the bottom bar visible.
    const top = viewportHeight <= 560 ? viewportTop + 8 : Math.max(viewportTop + 8, bounds.bottom + 8);
    const bottomNav = document.querySelector<HTMLElement>("[data-mobile-bottom-navigation]");
    const bottomSpace = viewportHeight <= 560 ? 16 : Math.max(24, (bottomNav?.getBoundingClientRect().height ?? 0) + 12);
    const available = Math.max(120, viewportTop + viewportHeight - top - bottomSpace);
    dialog.style.setProperty("--menu-top", `${top}px`);
    dialog.style.setProperty("--menu-left", `${left}px`);
    dialog.style.setProperty("--menu-height", `${Math.min(viewportHeight * (viewportHeight <= 560 ? 1 : 0.7), available)}px`);
  }, []);

  const revealActiveLink = useCallback(() => {
    const panel = panelRef.current;
    if (!dialogRef.current?.open || !panel) return;
    const link = panel.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
    if (!link || link === revealedLink.current) return;
    const bounds = panel.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (!bounds.height || !item.height) return;
    if (item.top < bounds.top || item.bottom > bounds.bottom) {
      panel.scrollTop += (item.top + item.bottom - bounds.top - bounds.bottom) / 2;
    }
    revealedLink.current = link;
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    positionMenu();
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
    revealActiveLink();
    window.addEventListener("resize", positionMenu);
    window.visualViewport?.addEventListener("resize", positionMenu);
    window.visualViewport?.addEventListener("scroll", positionMenu);
    return () => {
      window.removeEventListener("resize", positionMenu);
      window.visualViewport?.removeEventListener("resize", positionMenu);
      window.visualViewport?.removeEventListener("scroll", positionMenu);
    };
  }, [isOpen, positionMenu, revealActiveLink]);

  useEffect(revealActiveLink, [children, revealActiveLink]);
  // Layouts persist across client navigation and account switching.
  useEffect(() => { closeMenu(false); }, [navigationKey, closeMenu]);

  const dismissAfterNavigation = (event: MouseEvent<HTMLDialogElement>) => {
    if (!(event.target instanceof Element)) return;
    if (event.target === dialogRef.current) {
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      }
      return;
    }
    // Keep logout visible while its revocation request runs, including errors.
    if (event.target.closest("[data-menu-navigation]")) return;
    if (event.target.closest("a[href]")) closeMenu();
  };

  return (
    <div className={desktopVisible ? "alpha-mobile-menu" : "alpha-mobile-menu xl:hidden"}>
      <button ref={triggerRef} type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={isOpen}
        aria-controls={dialogId} onClick={() => setIsOpen(true)} className="alpha-menu-trigger">
        <Menu aria-hidden="true" className="h-[18px] w-[18px]" />
      </button>
      <dialog ref={dialogRef} id={dialogId} aria-labelledby={titleId} aria-modal="true" className="alpha-menu-panel whitespace-normal"
        onClickCapture={(event) => {
          // Release the modal before Create Listing reveals and focuses its form.
          if (event.target instanceof Element && event.target.closest("[data-menu-navigation]")) closeMenu(false);
        }}
        onClick={dismissAfterNavigation} onCancel={(event) => { event.preventDefault(); closeMenu(); }}
        onClose={() => {
          // A previous native close event can arrive after a rapid reopen.
          if (!dialogRef.current?.open) { setIsOpen(false); revealedLink.current = null; }
        }}>
        <div className="alpha-menu-heading">
          <h2 id={titleId}>{title}</h2>
          <div className="alpha-menu-heading-actions">
            {headerActions}
            <button type="button" className="alpha-menu-icon-button" onClick={() => closeMenu()} aria-label={closeLabel}>
              <X aria-hidden="true" className="h-[18px] w-[18px]" />
            </button>
          </div>
        </div>
        <div ref={panelRef} className="alpha-menu-scroll">{children}</div>
      </dialog>
    </div>
  );
}
