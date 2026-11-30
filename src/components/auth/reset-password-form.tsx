"use client";

import { fetchClientJson } from "@/lib/client-request-deadline";

import { ActionFeedback, useActionFeedbackState } from "@/components/ui/action-feedback";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AUTH_WEAK_PASSWORD_COPY } from "@/lib/auth-provider-errors";

export function ResetPasswordForm({ locale }: { locale: "ar" | "en" }) {
  const isAr = locale === "ar";
  const searchParams = useSearchParams();
  const [tokenHash, setTokenHash] = useState(() => searchParams.get("token_hash") ?? searchParams.get("token") ?? "");
  const [tokenType, setTokenType] = useState(() => searchParams.get("type") ?? "recovery");
  const [accessToken, setAccessToken] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  const [authCode, setAuthCode] = useState(() => searchParams.get("code") ?? "");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage, errorMessageFeedbackKey] = useActionFeedbackState<string | null>(null);
  const hasToken = useMemo(
    () => Boolean(tokenHash.trim() || authCode.trim() || (accessToken.trim() && refreshToken.trim())),
    [accessToken, authCode, refreshToken, tokenHash],
  );

  useEffect(() => {
    const codeFromQuery = searchParams.get("code");
    if (codeFromQuery) setAuthCode(codeFromQuery);

    const rawHash = window.location.hash?.startsWith("#") ? window.location.hash.slice(1) : "";
    if (!rawHash) return;
    const hashParams = new URLSearchParams(rawHash);
    const hashToken = hashParams.get("token_hash") ?? hashParams.get("token");
    const hashType = hashParams.get("type");
    const hashAccessToken = hashParams.get("access_token");
    const hashRefreshToken = hashParams.get("refresh_token");

    if (hashToken) setTokenHash(hashToken);
    if (hashType) setTokenType(hashType);
    if (hashAccessToken) setAccessToken(hashAccessToken);
    if (hashRefreshToken) setRefreshToken(hashRefreshToken);
  }, [searchParams]);

  function localizeResetError(message?: string, code?: string) {
    if (code === "WEAK_PASSWORD") return AUTH_WEAK_PASSWORD_COPY[locale];
    if (code === "PASSWORD_UNCHANGED") return isAr
      ? "اختر كلمة مرور مختلفة عن كلمة المرور الحالية."
      : "Choose a different password from your current password.";
    const normalized = String(message ?? "").toLowerCase();
    if (normalized.includes("invalid") || normalized.includes("expired")) {
      return isAr
        ? "رابط إعادة التعيين غير صالح أو منتهي الصلاحية. اطلب رابطًا جديدًا."
        : "This reset link is invalid or expired. Request a new password reset link.";
    }
    if (normalized.includes("match")) {
      return isAr ? "كلمتا المرور غير متطابقتين." : "Passwords do not match.";
    }
    if (normalized.includes("at least 8")) {
      return isAr ? "يجب أن تتكون كلمة المرور من 8 أحرف على الأقل." : "Password must be at least 8 characters.";
    }
    return isAr ? "تعذر تحديث كلمة المرور." : "Unable to update password.";
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    if (isSubmitting || !hasToken) return;
    if (password.length < 8) {
      setErrorMessage(isAr ? "يجب أن تتكون كلمة المرور من 8 أحرف على الأقل." : "Password must be at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage(isAr ? "كلمتا المرور غير متطابقتين." : "Passwords do not match.");
      return;
    }
    setIsSubmitting(true);
    try {
      const { response, payload } = await fetchClientJson<{
        error?: string; message?: string; code?: string;
        recoverySession?: { accessToken: string; refreshToken: string };
      }>("/api/auth/reset/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tokenHash,
          type: tokenType,
          accessToken,
          refreshToken,
          code: authCode,
          password,
          confirmPassword,
          locale,
        }),
      }, 30_000);
      if (!response.ok) {
        if (payload.recoverySession?.accessToken && payload.recoverySession?.refreshToken) {
          setAccessToken(payload.recoverySession.accessToken);
          setRefreshToken(payload.recoverySession.refreshToken);
          setTokenHash("");
          setAuthCode("");
        }
        setErrorMessage(localizeResetError(payload.error, payload.code));
        return;
      }
      setPassword("");
      setConfirmPassword("");
      window.location.replace(`/${locale}/login?reset=success`);
    } catch {
      setErrorMessage(isAr ? "تعذر الاتصال بالخادم. حاول مرة أخرى." : "Unable to reach the server. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="section-container page-shell">
      <div className="surface-panel mx-auto w-full max-w-xl p-6 md:p-8">
        <h1 className="page-title">{isAr ? "إعادة تعيين كلمة المرور" : "Reset Password"}</h1>
        <p className="mt-2 text-sm text-[#9CA3AF]">
          {isAr
            ? "أنشئ كلمة مرور جديدة وآمنة لحسابك."
            : "Create a new secure password for your account."}
        </p>

        {!hasToken ? (
          <div className="mt-6 rounded-2xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm text-amber-100">
            {isAr
              ? "رابط إعادة التعيين غير صالح أو منتهي الصلاحية. اطلب رابطًا جديدًا."
              : "This reset link is invalid or expired. Request a new password reset link."}
          </div>
        ) : (
          <form className="mt-6 grid gap-3" onSubmit={handleSubmit}>
            <Input
              aria-label={isAr ? "كلمة المرور الجديدة" : "New Password"}
              placeholder={isAr ? "كلمة المرور الجديدة" : "New Password"}
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <Input
              aria-label={isAr ? "تأكيد كلمة المرور الجديدة" : "Confirm New Password"}
              placeholder={isAr ? "تأكيد كلمة المرور الجديدة" : "Confirm New Password"}
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting ? (isAr ? "جارٍ التحديث..." : "Updating...") : (isAr ? "تحديث كلمة المرور" : "Update Password")}
            </Button>
          </form>
        )}

        {errorMessage ? <ActionFeedback revealKey={errorMessageFeedbackKey} as="p" role="alert" className="mt-3 text-sm text-rose-300">{errorMessage}</ActionFeedback> : null}
        <p className="mt-5 text-sm text-[#9CA3AF]">
          <Link href="/forgot-password" className="text-[#C9A227] hover:underline">
            {isAr ? "طلب رابط جديد" : "Request a new reset link"}
          </Link>
        </p>
      </div>
    </section>
  );
}
