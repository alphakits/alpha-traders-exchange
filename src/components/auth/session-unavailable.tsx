"use client";

import { currencyText } from "@/components/ui/currency-text";
import { useEffect, useState } from "react";
import { RefreshCcw } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { reloadAfterSessionRecovery, reloadCurrentPage } from "@/lib/page-recovery";
import { serviceLanguages, serviceUpdate, type ServiceLocale } from "@/lib/service-update";

export function SessionUnavailable({ locale }: { locale: "ar" | "en" }) {
  const [language, setLanguage] = useState<ServiceLocale>(locale);
  const copy = serviceUpdate[language];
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
          if (payload && typeof payload === "object" && "user" in payload && !disposed
            && (payload.user === null || (typeof payload.user === "object" && "id" in payload.user
              && typeof payload.user.id === "string" && payload.user.id.trim()))) {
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
    <section lang={language} dir={language === "en" ? "ltr" : "rtl"} className="flex min-h-[80vh] items-center justify-center px-4 text-white">
      <div className="surface-panel-subtle w-full max-w-lg space-y-5 p-8 text-center">
        <p dir="ltr" className="text-sm font-semibold tracking-widest text-[#F3D889]">ALPHA TRADERS</p>
        <h1 className="text-2xl font-semibold">{copy.title}</h1>
        <p role="status" aria-live="polite" className="text-sm leading-relaxed text-white/70">
          {checking ? copy.checking : copy.retry}
        </p>
        <p className="text-sm leading-relaxed text-white/85">{currencyText(copy.trade)}</p>
        <button type="button" onClick={reloadCurrentPage} className={buttonVariants()}>
          <RefreshCcw className="h-4 w-4" aria-hidden="true" />
          {copy.retry}
        </button>
        <div className="flex flex-wrap justify-center gap-2">
          {serviceLanguages.map(lang => (
            <button key={lang} type="button" lang={lang} aria-pressed={language === lang}
              onClick={() => setLanguage(lang)} className="rounded-lg px-3 py-2 text-sm aria-pressed:text-[#F3D889]">
              {serviceUpdate[lang].language}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
