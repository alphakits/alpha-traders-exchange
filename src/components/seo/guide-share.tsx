"use client";

import { useState } from "react";
import { Copy, MessageCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { GuideLocale, GuideSlug } from "@/lib/israel-guides";

const labels = {
  he: ["שיתוף המדריך בוואטסאפ", "העתקת קישור", "הקישור הועתק", "אפשר להעתיק את הקישור מכאן"],
  ar: ["شارك الدليل على واتساب", "انسخ الرابط", "تم نسخ الرابط", "يمكنك نسخ الرابط من هنا"],
  en: ["Share guide on WhatsApp", "Copy link", "Link copied", "Select and copy the link below"],
};

export function GuideShare({locale, slug, title}: {locale: GuideLocale; slug: GuideSlug; title: string}) {
  const [feedback, setFeedback] = useState<"copied" | "manual" | null>(null);
  const [share, copy, copied, manual] = labels[locale];
  // Only share the fixed public address. Never include the visitor's query,
  // account, calculator values or private preview host.
  const url = `https://www.alphatraders.co.il/${locale}/${slug}`;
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
      <button type="button" className={buttonVariants({ variant: "secondary" })} onClick={copyUrl}>
        <Copy size={16} aria-hidden />{copy}
      </button>
    </div>
    <p role="status" className="mt-2 text-sm text-gray-300">{feedback === "copied" ? copied : feedback === "manual" ? manual : ""}</p>
    {feedback === "manual" && <input readOnly aria-label={manual} dir="ltr" value={url}
      onFocus={event => event.currentTarget.select()} className="w-full rounded-lg border border-white/30 bg-black p-3" />}
  </div>;
}
