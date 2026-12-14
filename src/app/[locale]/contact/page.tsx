import { brandText } from "@/components/ui/currency-text";
import { buildPageMetadata } from "@/lib/seo";
import { ContactForm } from "@/components/sections/contact/contact-form";
import { AtSign, MessageCircle, Music2 } from "lucide-react";
import { getOfficialOwnerWhatsAppUrl } from "@/lib/official-contact";
import { Link } from "@/i18n/navigation";

const INSTAGRAM_URL = "https://www.instagram.com/mark_jozen/";
const TIKTOK_URL = "https://www.tiktok.com/@mark_jozen";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return buildPageMetadata({
    locale: locale as "ar" | "en",
    title: locale === "ar" ? "تواصل معنا" : "Contact",
    description: locale === "ar" ? "تواصل مع فريق Alpha Traders." : "Contact Alpha Traders team.",
    path: "/contact",
  });
}

export default async function ContactPage({ params, searchParams }: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ topic?: string | string[] }>;
}) {
  const { locale: rawLocale } = await params;
  const locale = rawLocale === "ar" ? "ar" : "en";
  const query = await searchParams;
  const isDataExport = query?.topic === "account-data-export";
  const isAr = locale === "ar";
  const whatsappUrl = getOfficialOwnerWhatsAppUrl();

  return (
    <section className="section-container page-shell">
      <h1 className="page-title">{isDataExport ? (isAr ? "طلب بيانات الحساب" : "Request account data") : (isAr ? "تواصل معنا" : "Contact")}</h1>
      <p className="page-subtitle">
        {brandText(isDataExport
          ? (isAr
            ? "اطلب نسخة من بيانات حسابك باستخدام البريد الإلكتروني المسجل فيه. سيتحقق فريق الدعم من ملكية الحساب ويرتّب تسليم البيانات بأمان."
            : "Request a copy of your account data using the email registered to your account. Support will verify account ownership and arrange secure delivery.")
          : (isAr ? "راسل فريق Alpha Traders للاستفسارات والشراكات التعليمية." : "Reach the Alpha Traders team for inquiries and educational partnerships."))}
      </p>
      {isDataExport ? <Link href="/settings?tab=account" locale={locale} className="mt-4 inline-flex min-h-11 items-center text-sm text-[#A9D8F3] underline underline-offset-4">
        {isAr ? "العودة إلى إعدادات الحساب" : "Back to account settings"}
      </Link> : null}
      <div className={`mt-6 flex flex-wrap gap-3 ${isAr ? "md:justify-end" : ""}`}>
        {whatsappUrl ? <a
          href={whatsappUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#25D366] px-5 text-sm font-medium text-black transition hover:-translate-y-0.5 hover:opacity-90"
        >
          <MessageCircle className="h-4 w-4" />
          {isAr ? "تواصل عبر واتساب" : "Contact on WhatsApp"}
        </a> : null}
        <a
          href={INSTAGRAM_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-white/20 bg-transparent px-5 text-sm font-medium text-white transition hover:-translate-y-0.5 hover:border-[#C9A227] hover:text-[#C9A227]"
        >
          <AtSign className="h-4 w-4" />
          {isAr ? "تابعنا على إنستغرام" : "Follow on Instagram"}
        </a>
        <a
          href={TIKTOK_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-white/20 bg-transparent px-5 text-sm font-medium text-white transition hover:-translate-y-0.5 hover:border-[#C9A227] hover:text-[#C9A227]"
        >
          <Music2 className="h-4 w-4" />
          {isAr ? "تيك توك: @mark_jozen" : "TikTok: @mark_jozen"}
        </a>
      </div>
      <ContactForm
        key={isDataExport ? "account-data-export" : "contact"}
        locale={locale}
        initialValues={isDataExport ? {
          subject: isAr ? "طلب تصدير بيانات حساب Alpha Traders" : "Alpha Traders account data export request",
          message: isAr
            ? "أطلب نسخة من البيانات الشخصية المرتبطة بحساب Alpha Traders المسجل بالبريد الإلكتروني المذكور أعلاه."
            : "I request a copy of the personal information associated with the Alpha Traders account registered to the email address above.",
        } : undefined}
      />
    </section>
  );
}
