"use client";

import { roomText, type TradeRoomCopyKey } from "@/lib/trade-room-copy";
import { useTradeRoomLocale } from "./trade-room-locale";

type TradeRoomParticipantsProps = {
  /** Already authorized by the room API. Do not pass raw user or listing names. */
  counterpart: {
    buyerName: string;
    sellerName: string;
    buyerPublicId?: string;
    sellerPublicId?: string;
  };
  viewerRole: "buyer" | "seller" | "observer";
};

/** Keep both participants visible without opening trade details or exposing private identity. */
export function TradeRoomParticipants({ counterpart, viewerRole }: TradeRoomParticipantsProps) {
  const locale = useTradeRoomLocale("en");
  const t = (en: TradeRoomCopyKey, ar: string) => roomText(locale, locale === "ar" ? ar : en, en);
  const roles = viewerRole === "buyer" ? ["seller", "buyer"] as const : ["buyer", "seller"] as const;

  return <dl data-testid="trade-room-participants" className="grid min-w-0 grid-cols-2 gap-2 sm:col-span-2">
    {roles.map(role => {
      const own = viewerRole === role;
      const name = (role === "buyer" ? counterpart.buyerName : counterpart.sellerName).trim();
      const publicId = role === "buyer" ? counterpart.buyerPublicId : counterpart.sellerPublicId;
      const label = name || publicId || t("Not available", "غير متاح");
      const showPublicId = Boolean(name && publicId && !name.includes(publicId));
      return <div key={role} data-testid={`trade-participant-${role}`} data-own={own ? "true" : undefined}
        className={`min-w-0 rounded-lg border px-3 py-2 ${own ? "border-white/10 bg-white/[0.02]" : "border-emerald-400/25 bg-emerald-500/[0.06]"}`}>
        <dt className="flex flex-wrap items-center gap-x-1.5 text-xs leading-5 text-[#D1D5DB]">
          <span>{role === "buyer" ? t("Buyer", "المشتري") : t("Seller", "البائع")}</span>
          {own ? <span className="text-[#9CA3AF]">· {t("Your account", "حسابك")}</span> : null}
        </dt>
        <dd className={`break-words text-base font-semibold leading-6 [overflow-wrap:anywhere] ${own ? "text-[#D1D5DB]" : "text-white"}`}>
          <bdi dir="auto">{label}</bdi>
          {showPublicId ? <bdi dir="ltr" className="block text-xs font-normal text-[#9CA3AF]">{publicId}</bdi> : null}
        </dd>
      </div>;
    })}
  </dl>;
}
