// Only a listing ID travels through sign-in and verification. Never accept a return URL here.
export function buyerListingId(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
}

export function buyerSetupPath(value?: string) {
  const id = buyerListingId(value);
  return `/onboarding?mode=buyer${id ? `&listing=${id}` : ""}`;
}

export function buyerMarketPath(value?: string) {
  const id = buyerListingId(value);
  return id ? `/usdt-exchange?buyerListing=${id}` : "/usdt-exchange";
}
