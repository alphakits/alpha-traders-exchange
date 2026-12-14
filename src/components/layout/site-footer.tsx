import type { AppLocale } from "@/i18n/routing";
import { getOfficialOwnerWhatsAppUrl } from "@/lib/official-contact";
import { SiteFooterContent } from "@/components/layout/site-footer-content";
import { SiteFooterVisibility } from "@/components/layout/site-footer-visibility";

export async function SiteFooter({ locale }: { locale: AppLocale }) {
  return <SiteFooterVisibility><SiteFooterContent locale={locale} whatsappUrl={getOfficialOwnerWhatsAppUrl()} /></SiteFooterVisibility>;
}
