"use client";

import { CreateListingLabel } from "@/components/ui/create-listing-label";
import { ArrowRight, type LucideIcon } from "lucide-react";
import { currencyText } from "@/components/ui/currency-text";
import { cn } from "@/lib/utils";

export type ExchangeWorkspaceAction = {
  key: string;
  title: string;
  subtitle: string;
  stat: string;
  onClick: () => void;
  icon: LucideIcon;
  tone?: "gold" | "blue" | "green" | "amber";
};

export function ExchangeWorkspaceNavigation({ cards, isAr, integrated = false, compact = false, ready = true }: {
  cards: ExchangeWorkspaceAction[];
  isAr: boolean;
  integrated?: boolean;
  compact?: boolean;
  ready?: boolean;
}) {
  return (
    <div id="workspace-summary" inert={!ready} aria-busy={!ready || undefined} className={integrated ? "min-w-0 scroll-mt-24" : "mt-5 scroll-mt-24"}>
      <h2 className="text-lg font-semibold text-white md:text-xl">{isAr ? "مساحة العمل" : "Your workspace"}</h2>
      <div dir={compact ? "ltr" : undefined} className={cn("mt-3 grid gap-2", compact ? "grid-cols-2" : integrated ? "min-[360px]:grid-cols-2 xl:grid-cols-3" : "min-[360px]:grid-cols-2 xl:grid-cols-4")}>
        {cards.filter((card) => !integrated || card.key !== "create-listing").map((card) => {
          const Icon = card.icon;
          const statIsAction = ["create-listing", "public-profile", "buyer-profile", "account-settings", "marketplace-compliance"].includes(card.key);
          const toneClass = card.tone === "gold"
            ? "border-[#A9D8F3]/35 bg-[#A9D8F3]/8"
            : card.tone === "blue"
              ? "border-[#6CAEFF]/35 bg-[#6CAEFF]/10"
              : card.tone === "green"
                ? "border-emerald-500/35 bg-emerald-500/10"
                : "border-amber-500/35 bg-amber-500/10";
          if (card.key === "create-listing") {
            return (
              <button
                key={card.key}
                type="button"
                dir={compact ? (isAr ? "rtl" : "ltr") : undefined}
                onClick={card.onClick}
                aria-label={`${card.title}: ${compact ? `${card.stat}. ` : ""}${card.subtitle}`}
                className={cn("alpha-task-tile seller-cta seller-cta-tile flex w-full flex-col p-3", compact ? "min-h-[88px]" : "min-h-[96px]")}
              >
                <CreateListingLabel>{card.title}</CreateListingLabel>
                <span className="seller-cta-subtitle">{currencyText(card.subtitle)}</span>
                <span className="seller-cta-stat">{currencyText(card.stat)}</span>
              </button>
            );
          }
          return (
            <button
              key={card.key}
              type="button"
              dir={compact ? (isAr ? "rtl" : "ltr") : undefined}
              onClick={card.onClick}
              aria-label={`${card.title}: ${compact ? `${card.stat}. ` : ""}${card.subtitle}`}
              className={cn("alpha-task-tile flex w-full flex-col rounded-2xl border p-3 text-start transition-colors hover:border-[#A9D8F3]/50", card.key === "commission" && "commission-surface", integrated && "min-w-0 [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#A9D8F3]", compact || integrated ? "min-h-[88px]" : "min-h-[96px]", toneClass)}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-5 text-white">{currencyText(card.title)}</p>
                  {["commission", "marketplace-compliance", "trades", "create-listing"].includes(card.key) ? <p className="mt-1 text-sm leading-5 text-[#C8CDD5]">{currencyText(card.subtitle)}</p> : null}
                </div>
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-black/20">
                  <Icon aria-hidden="true" className="h-4 w-4 text-[#A9D8F3]" />
                </span>
              </div>
              <p className={cn("mt-auto pt-2 font-semibold", statIsAction ? "inline-flex items-center gap-1 text-sm text-[#A9D8F3]" : "text-xl tracking-tight text-white")}>
                {currencyText(card.stat)}
                {statIsAction ? <ArrowRight className={cn("h-4 w-4", isAr && "rotate-180")} aria-hidden="true" /> : null}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
}
