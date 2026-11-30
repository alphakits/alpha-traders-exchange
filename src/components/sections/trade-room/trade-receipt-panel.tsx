"use client";

import { useTradeRoomLocale } from "@/components/sections/trade-room/trade-room-locale";

import { roomText } from "@/lib/trade-room-copy";

import { currencyText } from "@/components/ui/currency-text";
import { receiptNotice, tradeReceiptDisplayRows, type TradeCompletionReceipt } from "@alpha-traders/contracts";

export function TradeReceiptPanel({ receipt, requestId, locale }: { receipt: TradeCompletionReceipt; requestId: string; locale: "ar" | "en" }) {
  const roomLocale = useTradeRoomLocale(locale);
  const isAr = roomLocale === "ar";
  const href = `/api/alpha-exchange/purchase-requests/${encodeURIComponent(requestId)}/receipt?format=html&locale=${roomLocale}`;
  return <section id="trade-receipt" aria-labelledby="trade-receipt-title" dir={roomLocale === "en" ? "ltr" : "rtl"} className="scroll-mt-28 rounded-2xl border border-[#C9A227]/30 bg-[#0B0B0B] p-4 sm:p-5">
    <h2 id="trade-receipt-title" className="text-lg font-semibold text-white">{roomText(roomLocale, isAr ? "إيصال الصفقة" : "Trade receipt", "Trade receipt")}</h2>
    <p className="mt-2 text-sm text-[#9CA3AF]">{roomText(roomLocale, isAr ? "سجل خاص بالمشتري والبائع وإدارة المنصة المخولة." : "Private to the buyer, seller and authorized platform management.", "Private to the buyer, seller and authorized platform management.")}</p>
    <dl className="mt-4 grid gap-x-6 sm:grid-cols-2">{tradeReceiptDisplayRows(receipt, roomLocale).map(([label, value, isMoney]) => <div key={label} className="min-w-0 border-b border-white/10 py-3">
      <dt className={isMoney ? "currency-money text-xs" : "text-xs text-[#9CA3AF]"}>{currencyText(label)}</dt><dd dir="auto" className={`mt-1 break-words text-sm font-medium ${isMoney ? "currency-money" : "text-white"}`}>{isMoney ? currencyText(value, { preserveMoneyPrecision: true }) : currencyText(value, { groupNumbers: false })}</dd>
    </div>)}</dl>
    <p className="mt-4 text-xs leading-relaxed text-[#9CA3AF]">{currencyText(receiptNotice(receipt, roomLocale))}</p>
    <div className="mt-4 flex flex-wrap gap-3">
      <a href={href} target="_blank" rel="noopener noreferrer" className="exchange-action-secondary inline-flex min-h-11 items-center rounded-xl px-4 py-2 text-sm">{roomText(roomLocale, isAr ? "فتح / طباعة الإيصال" : "Open / print receipt", "Open / print receipt")}</a>
      <a href={`${href}&download=1`} download className="exchange-action-secondary inline-flex min-h-11 items-center rounded-xl px-4 py-2 text-sm">{roomText(roomLocale, isAr ? "تنزيل الإيصال" : "Download receipt", "Download receipt")}</a>
    </div>
  </section>;
}
