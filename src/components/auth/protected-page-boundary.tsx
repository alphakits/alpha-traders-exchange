"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useCanonicalSession } from "@/components/auth/canonical-session-provider";
import { getSignedOutPageDestination, isProtectedPage } from "@/lib/protected-page";
import { phoneVerificationDestinationForPage } from "@/lib/phone-verification-page";
import type { AppLocale } from "@/i18n/routing";
import { getInterfacePageDestination } from "@alpha-traders/contracts";
import { isTradeRoomEntryPath, tradeRoomRequestIdFromPage } from "@/lib/trade-room-entry-path";

type ProtectedPageProps = {
  children: ReactNode;
  locale: AppLocale;
  phoneVerificationRequired?: boolean;
  adultConfirmationRequired?: boolean;
  whatsappVerificationRequired?: boolean;
  fundedRoomAccess?: { requestId: string; userId: string };
};

export function ProtectedPageBoundary({ children, locale, phoneVerificationRequired = false, adultConfirmationRequired = false, whatsappVerificationRequired = false, fundedRoomAccess }: ProtectedPageProps) {
  const pathname = usePathname();
  const { user, isResolving, isRestoring, error, refresh } = useCanonicalSession();
  const protectedPage = isProtectedPage(pathname ?? "/");
  const renderedUserId = useRef(user?.id ?? null);
  const accountChanged = protectedPage && Boolean(user && renderedUserId.current && user.id !== renderedUserId.current);
  // The server room route and APIs authorize the actual participants. A
  // profile role alone cannot revoke access to an already-created trade.
  const roleDestination = user && !isTradeRoomEntryPath(pathname)
    ? getInterfacePageDestination(user, pathname ?? "/", locale) : null;
  const roomId = tradeRoomRequestIdFromPage(pathname);
  const canCheckFundedRoom = Boolean(whatsappVerificationRequired && roomId && user?.emailVerified === true && (!adultConfirmationRequired || user.adultConfirmed === true));
  const hasFundedRoomAccess = canCheckFundedRoom && fundedRoomAccess?.userId === user?.id && fundedRoomAccess?.requestId === roomId;
  const phoneDestination = user && ((phoneVerificationRequired && user.isPhotoVerified !== true && !hasFundedRoomAccess)
    || (adultConfirmationRequired && user.adultConfirmed !== true))
    ? phoneVerificationDestinationForPage(user, pathname ?? "/", locale)
    : null;

  useEffect(() => {
    if (accountChanged) {
      // RSC props and private client state belong to the previous account.
      // Discard both before rendering anything under the new principal.
      window.location.replace(`${pathname}${window.location.search}${window.location.hash}`);
    } else if (user && !renderedUserId.current) {
      renderedUserId.current = user.id;
    }
  }, [accountChanged, pathname, user]);

  useEffect(() => {
    if (protectedPage && !user && !isResolving && !error) {
      // A full replacement also discards stale router data from the old session.
      window.location.replace(getSignedOutPageDestination(`${pathname}${window.location.search}${window.location.hash}`));
    }
  }, [pathname, protectedPage, user, isResolving, error]);

  useEffect(() => {
    if (!phoneDestination || isRestoring || error || !user) return;
    const path = `${pathname}${window.location.search}${window.location.hash}`;
    // A cached layout can belong to another room. Re-enter through the server
    // so the canonical participant and funding state are checked for this URL.
    const destination = canCheckFundedRoom ? path : phoneVerificationDestinationForPage(user, path, locale);
    if (destination) window.location.replace(destination);
  }, [phoneDestination, pathname, user, isRestoring, error, locale, canCheckFundedRoom]);

  useEffect(() => {
    if (roleDestination && !isRestoring && !error) window.location.replace(roleDestination);
  }, [roleDestination, isRestoring, error]);

  if (!accountChanged && !phoneDestination && !roleDestination && (!protectedPage || (user && !isRestoring))) return children;
  // Never mount account components with an anonymous or unresolved principal.
  // A network outage is recoverable and must not be mistaken for a logout.
  return (
    <section className="section-container py-16 text-center" aria-busy={isResolving}>
      <p role="status">{error
        ? (locale === "ar" ? "تعذّر التحقق من حسابك مؤقتًا." : "Your account could not be verified. Please try again.")
        : (locale === "ar" ? "جارٍ التحقق من حسابك…" : "Checking your account…")}</p>
      {error ? (
        <button type="button" className="mt-4 underline" onClick={() => void refresh({ force: true })}>
          {locale === "ar" ? "حاول مرة أخرى" : "Try again"}
        </button>
      ) : null}
    </section>
  );
}
