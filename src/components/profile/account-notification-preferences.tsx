"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { BellRing } from "lucide-react";
import { ActionFeedback, useActionFeedbackState } from "@/components/ui/action-feedback";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useCanonicalSession } from "@/components/auth/canonical-session-provider";
import { fetchClientJson } from "@/lib/client-request-deadline";

const pushPreferenceKeys = ["browserPushTradeUpdates", "browserPushChatMessages", "browserPushListings", "browserPushFeedback"] as const;
type PushPreferenceKey = (typeof pushPreferenceKeys)[number];
type Preferences = { inApp: boolean; email: boolean } & Partial<Record<PushPreferenceKey, boolean>>;
const tradeFocusedPreferences: Record<PushPreferenceKey, boolean> = {
  browserPushTradeUpdates: true,
  browserPushChatMessages: false,
  browserPushListings: false,
  browserPushFeedback: false,
};

function preferencesFromPayload(payload: unknown): Preferences | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("preferences" in payload)) return null;
  const value = payload.preferences;
  if (!value || typeof value !== "object" || Array.isArray(value)
    || !("inApp" in value) || typeof value.inApp !== "boolean"
    || !("email" in value) || typeof value.email !== "boolean") return null;
  const result: Preferences = { inApp: value.inApp, email: value.email };
  for (const key of pushPreferenceKeys) {
    if (key in value && typeof (value as Record<string, unknown>)[key] === "boolean") {
      result[key] = (value as Record<string, boolean>)[key];
    }
  }
  return result;
}

export function AccountNotificationPreferences({ locale }: { locale: "ar" | "en" }) {
  const { user, isResolving } = useCanonicalSession();
  return <AccountNotificationPreferencesForUser key={user?.id ?? "signed-out"} locale={locale} userId={user?.id} isResolving={isResolving} />;
}

function AccountNotificationPreferencesForUser({ locale, userId, isResolving }: { locale: "ar" | "en"; userId?: string; isResolving: boolean }) {
  const isAr = locale === "ar";
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [needsReload, setNeedsReload] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [message, setMessage, feedbackKey] = useActionFeedbackState<string | null>(null);
  const dirty = useRef<Partial<Preferences>>({});
  const saveScope = useRef<AbortController | null>(null);
  const readScope = useRef<AbortController | null>(null);
  const savePending = useRef(false);
  const reloadRequired = useRef(false);
  const explicitReload = useRef(false);
  const refreshPending = useRef(false);
  const hasLoaded = useRef(false);
  const unconfirmed = isAr
    ? "تعذر تأكيد تغييرات الإشعارات. أعد تحميل التفضيلات المحفوظة قبل إجراء تغيير آخر."
    : "Notification changes could not be confirmed. Reload saved preferences before making another change.";

  useEffect(() => {
    dirty.current = {};
    setPreferences(null); setSaving(false);
    const controller = new AbortController();
    saveScope.current = controller;
    const onSignedOut = () => {
      controller.abort(); readScope.current?.abort(); savePending.current = false;
      setPreferences(null); setSaving(false); setLoading(false);
    };
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<{ source?: string }>).detail?.source === "account-profile" || reloadRequired.current || controller.signal.aborted) return;
      if (savePending.current) { refreshPending.current = true; return; }
      setLoadAttempt(value => value + 1);
    };
    window.addEventListener("alpha-auth-signed-out", onSignedOut);
    window.addEventListener("alpha-notification-preferences-changed", onChanged);
    return () => {
      controller.abort();
      readScope.current?.abort();
      window.removeEventListener("alpha-auth-signed-out", onSignedOut);
      window.removeEventListener("alpha-notification-preferences-changed", onChanged);
    };
  }, [userId]);

  useEffect(() => {
    const controller = new AbortController();
    readScope.current = controller;
    async function load() {
      if (isResolving || saveScope.current?.signal.aborted) return;
      if (!userId) { setLoading(false); return; }
      if (reloadRequired.current && !explicitReload.current) return;
      if (savePending.current) { refreshPending.current = true; return; }
      const recovering = reloadRequired.current;
      explicitReload.current = false;
      setLoading(true);
      if (!recovering) setMessage(null);
      try {
        const { response, payload } = await fetchClientJson<unknown>("/api/alpha-exchange/notification-preferences", {
          cache: "no-store", credentials: "same-origin", signal: controller.signal, headers: { "x-alpha-expected-user-id": userId },
        });
        const canonical = preferencesFromPayload(payload);
        if (!response.ok || !canonical) throw new Error("load");
        if (controller.signal.aborted || saveScope.current?.signal.aborted) return;
        hasLoaded.current = true;
        reloadRequired.current = false;
        setNeedsReload(false);
        setPreferences({ ...canonical, ...dirty.current });
        setMessage(null);
      } catch {
        if (controller.signal.aborted || saveScope.current?.signal.aborted) return;
        if (hasLoaded.current) { reloadRequired.current = true; setNeedsReload(true); }
        setMessage(recovering ? unconfirmed : isAr ? "تعذر تحميل تفضيلات الإشعارات. حاول مرة أخرى." : "Could not load notification preferences. Please try again.");
      } finally {
        if (!controller.signal.aborted && !saveScope.current?.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [isAr, loadAttempt, setMessage, userId, isResolving, unconfirmed]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const scope = saveScope.current;
    if (!preferences || saving || loading || isResolving || savePending.current || reloadRequired.current || !userId || !scope || scope.signal.aborted) return;
    const changes = { ...dirty.current };
    if (!Object.keys(changes).length) return;
    savePending.current = true;
    readScope.current?.abort();
    setSaving(true);
    setMessage(null);
    try {
      const { response, payload } = await fetchClientJson<unknown>("/api/alpha-exchange/notification-preferences", {
        method: "PATCH",
        credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json", "x-alpha-expected-user-id": userId },
        signal: scope.signal,
        // Saving one choice must not overwrite a channel enabled elsewhere.
        body: JSON.stringify(changes),
      });
      if (scope.signal.aborted) return;
      const canonical = preferencesFromPayload(payload);
      if (!response.ok || !canonical || !Object.entries(changes).every(([key, value]) => canonical[key as keyof Preferences] === value)) throw new Error("unconfirmed");
      dirty.current = {};
      setPreferences(canonical);
      window.dispatchEvent(new CustomEvent("alpha-notification-preferences-changed", { detail: { source: "account-profile" } }));
      setMessage(isAr ? "تم تحديث تفضيلات الإشعارات." : "Notification preferences updated.");
    } catch {
      if (!scope.signal.aborted) {
        reloadRequired.current = true; refreshPending.current = false;
        setNeedsReload(true); setMessage(unconfirmed);
      }
    } finally {
      if (!scope.signal.aborted) {
        savePending.current = false;
        setSaving(false);
        if (refreshPending.current && !reloadRequired.current) { refreshPending.current = false; setLoadAttempt(value => value + 1); }
      }
    }
  }

  function reload() {
    dirty.current = {};
    explicitReload.current = true;
    setLoadAttempt(value => value + 1);
  }

  return (
    <Card id="notification-preferences" className="scroll-mt-24 border-white/10 bg-[#0B0B0B]/95">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <BellRing className="h-4 w-4 text-[#C9A227]" aria-hidden="true" />
          {isAr ? "تفضيلات الإشعارات" : "Notification Preferences"}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Button type="button" size="sm" variant="secondary" className="mb-4" onClick={() => {
          window.dispatchEvent(new Event("alpha-notification-settings"));
          window.setTimeout(() => document.getElementById("notification-setup")?.scrollIntoView({ block: "center" }), 500);
        }}>{isAr ? "إعداد إشعارات هذا الجهاز" : "Set up device alerts"}</Button>
        <form onSubmit={save} className="space-y-3">
          {preferences ? (
            <fieldset disabled={saving || loading || needsReload || isResolving} className="grid gap-3 sm:grid-cols-2">
              {(["inApp", "email"] as const).map((channel) => (
                <label key={channel} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-[#D1D5DB]">
                  <span>{channel === "inApp" ? (isAr ? "داخل التطبيق" : "In-app") : (isAr ? "البريد الإلكتروني" : "Email")}</span>
                  <input type="checkbox" className="h-4 w-4 accent-[#C9A227]" checked={preferences[channel]} onChange={(event) => {
                    dirty.current[channel] = event.target.checked;
                    setPreferences({ ...preferences, [channel]: event.target.checked });
                  }} />
                </label>
              ))}
            </fieldset>
          ) : !userId && !isResolving ? <p role="status" className="text-sm text-[#9CA3AF]">{isAr ? "سجّل الدخول لإدارة تفضيلات الإشعارات." : "Sign in to manage notification preferences."}</p>
            : !message ? <p role="status" className="text-sm text-[#9CA3AF]">{isAr ? "جارٍ تحميل التفضيلات…" : "Loading preferences…"}</p> : null}
          {preferences && pushPreferenceKeys.every(key => typeof preferences[key] === "boolean") ? (
            <fieldset disabled={saving || loading || needsReload || isResolving} className="space-y-3 rounded-xl border border-white/10 p-3">
              <legend className="px-1 text-sm font-semibold text-[#D1D5DB]">{isAr ? "إشعارات المتصفح" : "Browser alerts"}</legend>
              <p className="text-sm text-[#9CA3AF]">{isAr ? "اختر إشعارات موقع Alpha Traders على المتصفح أو تطبيق الموقع المثبّت. استخدم إعداد إشعارات هذا الجهاز لتوصيله." : "Choose alerts from the Alpha Traders website on this browser or its installed Home Screen app. Use Set up device alerts to connect it."}</p>
              <Button type="button" size="sm" variant="secondary" onClick={() => {
                for (const key of pushPreferenceKeys) dirty.current[key] = tradeFocusedPreferences[key];
                setPreferences({ ...preferences, ...tradeFocusedPreferences });
              }}>{isAr ? "التركيز على الصفقات والطلبات" : "Focus on trades and requests"}</Button>
              <p className="text-xs text-[#9CA3AF]">{isAr ? "يبقي تحديثات صفقاتك والردود على طلباتك، ويوقف تنبيهات الدردشة والإعلانات الجديدة وتذكيرات التقييم. احفظ التفضيلات لتطبيق اختيارك." : "Keeps your trade updates and request responses. Turns off chat alerts, new listing announcements and feedback reminders. Save Preferences to apply your choice."}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {pushPreferenceKeys.map(key => {
                  const labels: Record<PushPreferenceKey, string> = {
                    browserPushTradeUpdates: isAr ? "تحديثات الصفقات والردود على طلباتي" : "Trade updates and my request responses",
                    browserPushChatMessages: isAr ? "رسائل غرفة التداول" : "Trade Room messages",
                    browserPushListings: isAr ? "إعلانات البيع والطلبات الجديدة" : "New listings and requests",
                    browserPushFeedback: isAr ? "تذكيرات التقييم" : "Feedback reminders",
                  };
                  return <label key={key} className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 p-3 text-sm text-[#D1D5DB]">
                    <span>{labels[key]}</span>
                    <input type="checkbox" className="h-4 w-4 accent-[#C9A227]" checked={preferences[key] === true} onChange={event => {
                      dirty.current[key] = event.target.checked;
                      setPreferences({ ...preferences, [key]: event.target.checked });
                    }} />
                  </label>;
                })}
              </div>
            </fieldset>
          ) : null}
          {message ? <ActionFeedback revealKey={feedbackKey} autoReveal={Boolean(preferences)} role="status" className="text-sm text-[#FDE68A]">{message}</ActionFeedback> : null}
          {preferences ? (
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" variant="secondary" disabled={saving || loading || needsReload || isResolving}>{saving ? (isAr ? "جارٍ الحفظ…" : "Saving…") : (isAr ? "حفظ التفضيلات" : "Save Preferences")}</Button>
              {needsReload ? <Button type="button" size="sm" variant="secondary" disabled={loading || isResolving} onClick={reload}>{isAr ? "إعادة تحميل التفضيلات المحفوظة" : "Reload saved preferences"}</Button> : null}
            </div>
          ) : message && userId && !isResolving ? (
            <Button type="button" size="sm" variant="secondary" disabled={loading} onClick={reload}>{isAr ? "إعادة المحاولة" : "Retry"}</Button>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
