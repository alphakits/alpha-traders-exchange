"use client";

import { fetchClientJson } from "@/lib/client-request-deadline";
import { brandText } from "@/components/ui/currency-text";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useLocale } from "next-intl";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOptionalCanonicalSession } from "@/components/auth/canonical-session-provider";
import { EMAIL_VERIFICATION_UNCONFIRMED_COPY } from "@/lib/auth-provider-errors";

export default function VerifyEmailPage() {
  const locale = useLocale();
  const isAr = locale === "ar";
  const sessionUser = useOptionalCanonicalSession()?.user;
  const searchParams = useSearchParams();
  const intents = searchParams.getAll("intent");
  const intent = intents.length === 1 && (intents[0] === "learn" || intents[0] === "mentorship") ? intents[0] : undefined;
  const destination = intent === "mentorship" ? "learn-with-mark" : "academy";
  const signIn = intent ? `/login?${new URLSearchParams({ redirectTo: `/${locale}/${destination}` })}` : "/login";
  const token = searchParams.get("token") ?? "";
  const tokenHash = searchParams.get("token_hash") ?? "";
  const tokenType = searchParams.get("type") ?? "signup";
  const [email, setEmail] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(Boolean(token || tokenHash));
  const resendPending = useRef(false);
  const [isResending, setIsResending] = useState(false);
  const [isVerified, setIsVerified] = useState(false);
  const attemptedVerificationRef = useRef<string | null>(null);

  useEffect(() => {
    async function verify() {
      if (!token && !tokenHash) return;
      const attemptKey = `${token}\u0000${tokenHash}\u0000${tokenType}\u0000${locale}`;
      if (attemptedVerificationRef.current === attemptKey) return;
      attemptedVerificationRef.current = attemptKey;
      setIsVerified(false);
      setIsVerifying(true);
      setErrorMessage(null);
      setStatusMessage(null);
      try {
        const { response, payload } = await fetchClientJson<{ ok?: boolean; message?: string }>("/api/auth/verify-email", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Locale": locale },
          body: JSON.stringify({ token, tokenHash, type: tokenType }),
        }, 30_000);
        if (attemptedVerificationRef.current !== attemptKey) return;
        if (!response.ok || payload?.ok !== true) {
          if (response.status >= 500 || response.ok) {
            setErrorMessage(EMAIL_VERIFICATION_UNCONFIRMED_COPY[isAr ? "ar" : "en"]);
            return;
          }
          if (response.status === 429) {
            setErrorMessage(isAr ? "انتظر قليلًا قبل المحاولة مجددًا." : "Please wait before trying again.");
            return;
          }
          setErrorMessage(isAr ? "فشل التحقق من البريد." : "We couldn’t verify this link.");
          return;
        }
        setIsVerified(true);
        setStatusMessage(isAr ? "تم التحقق من البريد الإلكتروني بنجاح." : "Email verified successfully.");
      } catch {
        if (attemptedVerificationRef.current !== attemptKey) return;
        setErrorMessage(EMAIL_VERIFICATION_UNCONFIRMED_COPY[isAr ? "ar" : "en"]);
      } finally {
        if (attemptedVerificationRef.current === attemptKey) setIsVerifying(false);
      }
    }
    verify();
  }, [token, tokenHash, tokenType, isAr, locale]);

  useEffect(() => {
    if (!isVerified) return;
    const timer = window.setTimeout(() => {
      window.location.assign(`/${locale}${signIn}`);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [isVerified, locale, signIn]);

  async function handleResend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (resendPending.current) return;
    resendPending.current = true;
    setIsResending(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const { response, payload } = await fetchClientJson<{ message?: string }>("/api/auth/verify-email/resend", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Locale": locale },
        body: JSON.stringify({ email: email.trim().toLowerCase(), intent }),
      }, 30_000);
      if (response.status === 429) {
        setErrorMessage(isAr ? "انتظر قليلًا قبل طلب رابط جديد." : "Please wait before requesting another link.");
        return;
      }
      if (!response.ok || typeof payload?.message !== "string" || !payload.message.trim()) {
        setErrorMessage(isAr ? "فشل إرسال بريد التحقق." : "Failed to resend verification email.");
        return;
      }
      setStatusMessage(isAr
        ? "إذا كان الحساب موجودًا وغير موثق، تحقّق من بريدك والرسائل غير المرغوب فيها وافتح أحدث رابط."
        : "If verification is pending, check your inbox and spam folder and open the newest link.");
    } catch {
      setErrorMessage(isAr ? "تعذر الاتصال بالخادم. حاول مرة أخرى." : "Unable to reach the server. Please try again.");
    } finally {
      resendPending.current = false;
      setIsResending(false);
    }
  }

  return (
    <section className="section-container page-shell">
      <div className="surface-panel mx-auto w-full max-w-xl p-6 md:p-8">
        <h1 className="page-title">{isAr ? "تأكيد البريد الإلكتروني" : "Verify Email"}</h1>
        <p className="mt-2 text-sm text-[#9CA3AF]">
          {brandText(isAr
            ? "تحقق من بريدك الإلكتروني لتفعيل حساب Alpha Traders."
            : "Verify your email to activate your Alpha Traders account.")}
        </p>

        {!isVerified && !isVerifying ? (
          <form className="mt-6 grid gap-3" onSubmit={handleResend}>
            <p className="text-sm text-[#D1D5DB]">{isAr
              ? "أدخل البريد الذي استخدمته عند التسجيل لطلب رابط جديد. إذا سبق أن فعّلت الحساب، سجّل الدخول."
              : "Enter your signup email to request a new link. If you already verified your email, sign in."}</p>
            <Input
              aria-label={isAr ? "البريد الإلكتروني" : "Email"}
              placeholder={isAr ? "البريد الإلكتروني" : "Email"}
              type="email"
              dir="ltr"
              maxLength={254}
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <Button type="submit" disabled={isResending}>
              {isResending
                ? (isAr ? "جارٍ الإرسال..." : "Sending...")
                : (isAr ? "إعادة إرسال بريد التحقق" : "Resend verification email")}
            </Button>
          </form>
        ) : (
          <div className="mt-6 text-sm text-[#D1D5DB]">
            {isVerifying
              ? (isAr ? "جارٍ التحقق من الرابط..." : "Verifying your link...")
              : null}
          </div>
        )}

        {errorMessage ? <p className="mt-4 text-sm text-rose-300" role="status" aria-live="polite">{errorMessage}</p> : null}
        {statusMessage ? <p className="mt-4 text-sm text-emerald-300" role="status" aria-live="polite">{statusMessage}</p> : null}

        <p className="mt-6 text-sm text-[#9CA3AF]">
          <Link href={sessionUser ? "/profile" : signIn} className="text-[#C9A227] hover:underline">
            {sessionUser ? (isAr ? "العودة إلى حسابي" : "Back to My Account") : (isAr ? "العودة إلى تسجيل الدخول" : "Back to Sign In")}
          </Link>
        </p>
      </div>
    </section>
  );
}
