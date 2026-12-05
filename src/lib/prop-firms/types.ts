export type Localized = { en: string; ar: string };
export const text = (en: string, ar: string): Localized => ({ en, ar });
export type GuideSource = { title: string; url: string };
export type AccountTier = {
  size: number;
  targets: number[];
  maxLoss: number;
  dailyLoss?: number;
  contracts?: number;
  price?: number;
  noActivationPrice?: number;
  minPayout: number;
  buffer: number;
  dailyProfit?: number;
  caps?: number[];
};
export type PayoutRule = {
  mode: "topstep" | "above-buffer" | "dashboard";
  share: number;
  shares?: number[];
  days: number;
  calendarDays?: number;
  consistency?: number;
  strictConsistency?: boolean;
  maxPayouts?: number;
  positiveCycleRequired?: boolean;
};
export type FirmProgram = {
  id: string;
  name: string;
  tagline: Localized;
  tiers: AccountTier[];
  evaluationDays: Localized;
  evaluationConsistency: Localized;
  drawdown: Localized;
  pricing: Localized;
  priceCurrency?: "USD" | "EUR";
  pricePeriod?: "monthly";
  activation: Localized;
  funded: Localized[];
  payoutDetails: Localized[];
  cautions: Localized[];
  payout: PayoutRule;
  sources: GuideSource[];
  legacy?: boolean;
};
export type PropFirm = {
  slug: string;
  name: string;
  short: string;
  accent: string;
  market: Localized;
  description: Localized;
  website: string;
  programs: FirmProgram[];
  faqs: { question: Localized; answer: Localized }[];
  receiving: Localized[];
  important: Localized[];
  sources: GuideSource[];
};
export const REVIEWED_ON = "2026-12-05";

export function reviewedDate(locale: "en" | "ar") {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(REVIEWED_ON));
}

export function usd(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}
