"use client";

import type { ComponentProps } from "react";
import { getInterfaceAccess } from "@alpha-traders/contracts";
import { useOptionalCanonicalSession } from "@/components/auth/canonical-session-provider";
import { CreateListingLabel } from "@/components/ui/create-listing-label";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

/** For otherwise public navigation surfaces: never advertise seller tools to buyers. */
export function CreateListingLink({ children, className, ...props }: ComponentProps<typeof Link>) {
  const session = useOptionalCanonicalSession();
  if (!getInterfaceAccess(session?.user).canSell) return null;

  return (
    <Link {...props} className={cn("seller-cta inline-flex items-center justify-center", className)}>
      <CreateListingLabel>{children}</CreateListingLabel>
    </Link>
  );
}
