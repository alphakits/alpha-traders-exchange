"use client";

import { useEffect, useState } from "react";
import { Copy, MessageCircle, Share2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { GuideLocale, PublicGuideSlug } from "@/lib/israel-guides";

const labels = {
  he: ["שיתוף המדריך בוואטסאפ", "העתקת קישור", "הקישור הועתק", "אפשר להעתיק את הקישור מכאן"],
  ar: ["شارك الدليل على واتساب", "انسخ الرابط", "تم نسخ الرابط", "يمكنك نسخ الرابط من هنا"],
  en: ["Share guide on WhatsApp", "Copy link", "Link copied", "Select and copy the link below"],
};

type ShareProps = { title: string; locale: GuideLocale; slug: PublicGuideSlug };

export function GuideShare({locale, slug, title}: ShareProps) {
  // The WhatsApp link works in the initial HTML. Clipboard and native sharing need JavaScript.
  const [canShare, setCanShare] = useState<boolean | null>(null);
  useEffect(() => { setCanShare(typeof navigator.share === "function"); }, []);
  const [feedback, setFeedback] = useState<"copied" | "manual" | null>(null);
  const [share, copy, copied, manual] = labels[locale];
  // Only share the fixed public address. Never include the visitor's query,
  // account, calculator values or private preview host.
  const url = `https://www.alphatraders.co.il/${locale}/${slug}`;
  async function shareUrl() {
    setFeedback(null);
    try {
      await navigator.share({ title, url });
    } catch (error) {
      // Cancelling the system share sheet is intentional. Never send or
      // automatically copy a link on dismissal.
      if (!(error && typeof error === "object" && "name" in error && error.name === "AbortError")) setFeedback("manual");
    }
  }
  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback("copied");
    } catch {
      setFeedback("manual");
    }
  }
  return <div>
    <div className="flex flex-wrap gap-3">
      <a className={buttonVariants({ variant: "secondary" })} rel="noreferrer noopener" target="_blank"
        href={`https://wa.me/?text=${encodeURIComponent(title + "\n" + url)}`}>
        <MessageCircle size={17} aria-hidden />{share}
      </a>
      {canShare && <button type="button" className={buttonVariants({ variant: "secondary" })} onClick={shareUrl}>
        <Share2 size={16} aria-hidden />{locale === "he" ? "אפשרויות שיתוף" : locale === "ar" ? "خيارات المشاركة" : "More share options"}
      </button>}
      {canShare !== null && <button type="button" className={buttonVariants({ variant: "secondary" })} onClick={copyUrl}>
        <Copy size={16} aria-hidden />{copy}
      </button>}
    </div>
    <p role="status" className="mt-2 text-sm text-gray-300">{feedback === "copied" ? copied : feedback === "manual" ? manual : ""}</p>
    {feedback === "manual" && <input readOnly aria-label={manual} dir="ltr" value={url}
      onFocus={event => event.currentTarget.select()} className="w-full rounded-lg border border-white/30 bg-black p-3" />}
  </div>;
}
