import type { QueryClient } from "@tanstack/react-query";

const PRIVATE_QUERY_ROOTS = new Set([
  "mobile-academy",
  "mobile-academy-lesson",
  "mobile-notifications",
  "mobile-profile",
  "mobile-seller-listings",
  "mobile-trade",
  "mobile-trades",
]);

const OPTIONAL_SESSION_QUERY_ROOTS = new Set([
  "mobile-marketplace",
  "mobile-marketplace-listing",
  "mobile-seller-profile",
]);

/** A request changes the buyer's eligibility across every listing, even other sellers' listings. */
export function refreshMobileBuyerActions(client: QueryClient, userId: string) {
  for (const root of OPTIONAL_SESSION_QUERY_ROOTS) {
    void client.invalidateQueries({
      queryKey: [root, userId],
      refetchType: root === "mobile-marketplace-listing" ? "none" : "active",
    });
  }
}

export function isPrivateMobileQueryKey(queryKey: readonly unknown[]) {
  const root = String(queryKey[0] ?? "");
  if (PRIVATE_QUERY_ROOTS.has(root)) return true;
  return OPTIONAL_SESSION_QUERY_ROOTS.has(root) && queryKey[1] !== "public";
}
