"use client";

import { CreateListingLabel } from "@/components/ui/create-listing-label";
import { useCallback } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import { navigateToPageSection, revealPageSection } from "@/lib/page-section-navigation";

type CreateListingQuickLinkProps = {
  className: string;
  label: string;
};

export function CreateListingQuickLink({ className, label }: CreateListingQuickLinkProps) {
  const router = useRouter();
  const pathname = usePathname();

  const handleClick = useCallback(() => {
    if (typeof window === "undefined") return;
    if (pathname.endsWith("/usdt-exchange") || pathname.endsWith("/dashboard/seller")) {
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#create-listing`);
      revealPageSection("create-listing");
      return;
    }
    navigateToPageSection(router, "/usdt-exchange#create-listing");
  }, [pathname, router]);

  return (
    <button type="button" onClick={handleClick} className={`${className} seller-cta cursor-pointer`}>
      <CreateListingLabel>{label}</CreateListingLabel>
    </button>
  );
}
