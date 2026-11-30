"use client";

import { ChevronRight, Crown, ShieldCheck } from "lucide-react";
import { getInterfaceAccess } from "@alpha-traders/contracts";
import { Link } from "@/i18n/navigation";
import type { ClientSessionUser } from "@/lib/client-session-user";
import { publicAccountId } from "@/lib/public-account-identity";
import { resolveRankSurface } from "@/lib/account-rank";
import { rankIdentityLabel } from "@/lib/rank-identity";
import { cn } from "@/lib/utils";
import { PublicAccountId } from "@/components/ui/public-account-id";
import { RankBadge } from "@/components/ui/rank-badge";
import { useAccountRank } from "@/components/ui/use-account-rank";

type AccountRankUser = Pick<ClientSessionUser, "id" | "role" | "roles" | "sellerStatus">;

/** The current account only. Public AT identity never falls back to a private name or its initials. */
export function AccountRankCard({ user, locale, compact = false, className }: {
  user: AccountRankUser;
  locale: "en" | "ar";
  compact?: boolean;
  className?: string;
}) {
  const access = getInterfaceAccess(user);
  const { rank } = useAccountRank(user);
  const authority = access.owner ? "owner" : access.administration ? "admin" : undefined;
  const surface = resolveRankSurface({ rank: rank?.key, authority });
  const isAr = locale === "ar";
  const publicId = publicAccountId(user);
  const profileLabel = isAr ? "الملف الشخصي" : "Profile";
  const roleLabel = access.owner ? (isAr ? "المالك" : "Owner")
    : access.administration ? (isAr ? "الإدارة" : "Administrator")
      : user.sellerStatus === "suspended" ? (isAr ? "بائع موقوف" : "Suspended seller")
        : access.approvedSeller ? (isAr ? "بائع معتمد" : "Approved seller")
          : access.pendingSeller ? (isAr ? "بانتظار موافقة البائع" : "Seller application pending")
            : access.buyer ? (isAr ? "مشتري" : "Buyer")
              : access.student ? (isAr ? "طالب" : "Student") : (isAr ? "حسابك" : "Your account");

  return (
    <Link href="/profile" locale={locale} aria-label={`${publicId} · ${rank ? rankIdentityLabel(rank.key, locale, rank.audience) : roleLabel} · ${profileLabel}`}
      className={cn("account-rank-card", compact && "account-rank-card--compact", className)}
      data-account-rank={surface.tone} style={surface.style}>
      <span className="account-rank-avatar" aria-hidden="true">
        {authority === "owner" ? <Crown /> : authority === "admin" ? <ShieldCheck /> : "AT"}
      </span>
      <span className="account-rank-card__identity">
        <PublicAccountId value={publicId} audience={rank?.audience ?? "buyer"} rank={rank?.key} className="account-rank-card__id" />
        {!compact ? <span className="account-rank-card__caption">
          {rank ? <RankBadge rank={rank.key} locale={locale} audience={rank.audience} className="account-rank-card__badge" /> : roleLabel}
          {rank && (access.pendingSeller || user.sellerStatus === "suspended") ? <span className="account-rank-card__status">{roleLabel}</span> : null}
        </span> : null}
      </span>
      {!compact ? <span className="account-rank-card__tail"><span>{profileLabel}</span><ChevronRight aria-hidden="true" /></span> : null}
    </Link>
  );
}
