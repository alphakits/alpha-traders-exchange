"use client";

import { useEffect, useState } from "react";
import { Copy, Eye, EyeOff } from "lucide-react";
import { localizeCardlessWithdrawalMessage } from "@alpha-traders/contracts";
import { Button } from "@/components/ui/button";
import { roomText, type TradeRoomCopyKey } from "@/lib/trade-room-copy";
import { useTradeRoomLocale } from "./trade-room-locale";

export function CopyTradeField({ label, value, direction = "ltr", onCopied }: {
  label: string;
  value: string | undefined;
  direction?: "ltr" | "auto";
  onCopied?: () => void;
}) {
  const locale = useTradeRoomLocale("en");
  const t = (en: TradeRoomCopyKey, ar: string) => roomText(locale, locale === "ar" ? ar : en, en);
  const [feedback, setFeedback] = useState<{ value: string; ok: boolean } | null>(null);
  const currentFeedback = feedback?.value === value ? feedback : null;
  return <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/20 px-3 py-2">
    <div className="min-w-0 flex-1"><dt className="text-xs text-[#D1D5DB]">{label}</dt>
      <dd className="mt-1 break-all font-medium text-white"><bdi dir={direction}>{value || t("Not available", "غير متاح")}</bdi></dd></div>
    <Button type="button" variant="exchange-secondary" className="min-h-11 shrink-0" disabled={!value} aria-label={`${t("Copy", "نسخ")}: ${label}`}
      onClick={async () => {
        if (!value) return;
        try {
          await navigator.clipboard.writeText(value);
          setFeedback({ value, ok: true }); onCopied?.();
        } catch { setFeedback({ value, ok: false }); }
      }}><Copy className="h-4 w-4" aria-hidden="true" />{t("Copy", "نسخ")}</Button>
    {currentFeedback ? <p role={currentFeedback.ok ? "status" : "alert"} className={`w-full text-xs ${currentFeedback.ok ? "text-emerald-300" : "text-amber-200"}`}>
      {currentFeedback.ok ? t("Copied. Check the pasted value before paying.", "تم النسخ. راجع القيمة بعد لصقها وقبل الدفع.") : t("Copy failed. Select and copy the displayed value manually.", "تعذر النسخ. حدد القيمة المعروضة وانسخها يدويًا.")}
    </p> : null}
  </div>;
}

/** Disclosure is local and temporary; authorization/redaction remains server-owned. */
export function ProtectedWithdrawalDetails({ message, showOnAcceptance = false }: { message: string; showOnAcceptance?: boolean }) {
  const locale = useTradeRoomLocale("en");
  const t = (en: TradeRoomCopyKey, ar: string) => roomText(locale, locale === "ar" ? ar : en, en);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    setVisible(showOnAcceptance && document.visibilityState === "visible");
    const conceal = () => { if (document.visibilityState === "hidden") setVisible(false); };
    document.addEventListener("visibilitychange", conceal);
    return () => document.removeEventListener("visibilitychange", conceal);
  }, [message, showOnAcceptance]);
  return <div className="space-y-2" data-testid="protected-withdrawal-details">
    <Button type="button" variant="exchange-secondary" className="min-h-11 max-w-full whitespace-normal text-start" aria-expanded={visible} onClick={() => setVisible(value => !value)}>
      {visible ? <EyeOff className="h-4 w-4 shrink-0" aria-hidden="true" /> : <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />}
      {visible ? t("Hide protected withdrawal details", "إخفاء بيانات السحب المحمية") : t("Show protected withdrawal details", "عرض بيانات السحب المحمية")}
    </Button>
    {visible ? <p dir="auto" className="whitespace-pre-wrap break-words text-sm">{localizeCardlessWithdrawalMessage(message, locale)}</p>
      : <p className="text-xs text-[#D1D5DB]">{t("Hidden on this screen. Reveal only when needed; never share these details outside the protected trade.", "مخفية على هذه الشاشة. أظهرها عند الحاجة فقط؛ لا تشاركها خارج الصفقة المحمية.")}</p>}
  </div>;
}
