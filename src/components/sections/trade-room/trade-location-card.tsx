"use client";

import { useTradeRoomLocale } from "@/components/sections/trade-room/trade-room-locale";
import { roomText } from "@/lib/trade-room-copy";
import { MapPin, Navigation } from "lucide-react";
import { readTradeChatLocation, tradeLocationMapLinks } from "@alpha-traders/contracts";

export function TradeLocationCard({ location: value, isAr, preview = false }: { location: unknown; isAr: boolean; preview?: boolean }) {
  const roomLocale = useTradeRoomLocale(isAr ? "ar" : "en");
  const location = readTradeChatLocation(value);
  if (!location) return null;
  const title = location.source === "current"
    ? (roomText(roomLocale, isAr ? "الموقع وقت الإرسال" : "Location at time of sharing", "Location at time of sharing"))
    : (roomText(roomLocale, isAr ? "نقطة اللقاء" : "Meeting point", "Meeting point"));
  const coordinates = <div>
    <p className="font-semibold">{title}</p>
    <p className="text-xs text-gray-400">
      <bdi dir="ltr">{location.latitude.toFixed(6)}, {location.longitude.toFixed(6)}</bdi>
      {location.accuracyMeters !== undefined ? <span className="ms-2">
        {roomText(roomLocale, isAr ? "الدقة التقريبية" : "Approx. accuracy", "Approx. accuracy")}: {location.accuracyMeters} {roomText(roomLocale, isAr ? "م" : "m", "m")}
      </span> : null}
    </p>
  </div>;
  const pin = <MapPin className="h-5 w-5 shrink-0 text-[#E8C766]" aria-hidden="true" />;
  const links = tradeLocationMapLinks(location);
  const wazeLabel = roomText(roomLocale, isAr ? "فتح بـWaze" : "Open in Waze", "Open in Waze");

  return <section data-testid="trade-location-card" dir={roomLocale === "en" ? "ltr" : "rtl"} aria-label={title}
    className="my-2 overflow-hidden rounded-xl border border-[#C9A227]/30 bg-[#C9A227]/5">
    {preview ? <div className="flex items-start gap-2 p-3">{pin}{coordinates}</div> : <>
      <a href={links.waze} aria-label={wazeLabel} rel="noreferrer" referrerPolicy="no-referrer"
        className="exchange-action-primary flex items-start gap-2 p-3 focus-visible:outline-offset-[-3px]">
        {pin}
        <div className="space-y-1">
          {coordinates}
          <span className="inline-flex items-center gap-1 text-sm font-semibold">
            <Navigation className="h-4 w-4" aria-hidden="true" />{wazeLabel}
          </span>
        </div>
      </a>
      <a href={links.google} rel="noreferrer" referrerPolicy="no-referrer"
        className="exchange-action-secondary flex min-h-11 items-center border-t border-white/10 px-3 text-sm">Google Maps</a>
    </>}
  </section>;
}
