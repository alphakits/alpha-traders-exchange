import type { AnchorHTMLAttributes } from "react";
import { Link } from "@/i18n/navigation";
import type { AppLocale } from "@/i18n/routing";

export function TradeRoomEntryLink({ documentHref, locale, href, prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & {
  documentHref?: string; locale: AppLocale; href: string; prefetch?: boolean;
}) {
  if (documentHref) return <a href={documentHref} {...props} />;
  return <Link href={href} locale={locale} prefetch={prefetch} {...props} />;
}
