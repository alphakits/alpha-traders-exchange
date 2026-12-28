"use client";

import { currencyText } from "@/components/ui/currency-text";
import { useEffect, useState } from "react";
import { RefreshCcw } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { reloadAfterSessionRecovery, reloadCurrentPage } from "@/lib/page-recovery";

export function SessionUnavailable({ locale }: { locale: "ar" | "en" }) {
  const isAr = locale === "ar";
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let disposed = false;
    let attempts = 0;
    let retryTimer: ReturnType<typeof setTimeout>;
    let controller: AbortController | undefined;

    const check = async () => {
      if (disposed || controller) return;
      if (document.visibilityState === "hidden" || navigator.onLine === false) {
        retryTimer = setTimeout(check, 5_000);
        return;
      }
      attempts += 1;
      controller = new AbortController();
      const timeout = setTimeout(() => controller?.abort(), 30_000);
      try {
        // Only re-read the session. Trade actions must never be retried here.
        const response = await fetch("/api/auth/me", {
          cache: "no-store", credentials: "include", signal: controller.signal,
        });
        if (response.ok) {
          const payload: unknown = await response.json();
          if (payload && typeof payload === "object" && "user" in payload && !disposed) {
            if (reloadAfterSessionRecovery()) {
              disposed = true;
              setChecking(false);
              return;
            }
          }
        }
      } catch {
        // Read retries use bounded backoff, including offline/timeouts.
      } finally {
        clearTimeout(timeout);
        controller = undefined;
      }
      if (disposed) return;
      retryTimer = setTimeout(check, Math.min(1_000 * 2 ** Math.min(attempts, 5), 30_000));
    };
    const resume = () => {
      if (disposed || controller || document.visibilityState === "hidden" || navigator.onLine === false) return;
      clearTimeout(retryTimer);
      retryTimer = setTimeout(check, 0);
    };
    retryTimer = setTimeout(check, 1_000);
    window.addEventListener("online", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      controller?.abort();
      window.removeEventListener("online", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);

  return (
    <section dir={isAr ? "rtl" : "ltr"} className="flex min-h-[80vh] items-center justify-center px-4 text-white">
      <div className="surface-panel-subtle w-full max-w-lg space-y-5 p-8 text-center">
        <p className="text-xs font-semibold tracking-widest text-[#F3D889]">{isAr ? "ALPHA TRADERS | تحديث الخدمة" : "ALPHA TRADERS | SERVICE UPDATE"}</p>
        <h1 className="text-2xl font-semibold">{isAr ? "الصيانة جارية" : "Maintenance in progress"}</h1>
        <p role="status" aria-live="polite" className="text-sm leading-relaxed text-white/70">
          {checking
            ? (isAr ? "نعمل على استعادة الوصول الكامل إلى المنصّة. يتم التحقق من الاتصال تلقائيًا. شكرًا لصبركم." : "We are working to restore full platform access. This page checks the connection automatically. Thank you for your patience.")
            : (isAr ? "يرجى إعادة تحميل الصفحة للتحقق من توفر الخدمة." : "Please reload this page to check service availability.")}
        </p>
        <p className="text-sm leading-relaxed text-white/70">{currencyText(isAr ? "إذا كانت لديك صفقة مفتوحة، لا تُنشئ صفقة بديلة ولا تعِد إرسال الدفعة خلال فترة الصيانة." : "If you have an open trade, do not create a replacement trade or resend payment during maintenance.")}</p>
        <button type="button" onClick={reloadCurrentPage} className={buttonVariants()}>
          <RefreshCcw className="h-4 w-4" aria-hidden="true" />
          {isAr ? "إعادة تحميل الصفحة" : "Reload this page"}
        </button>
      </div>
    </section>
  );
}
