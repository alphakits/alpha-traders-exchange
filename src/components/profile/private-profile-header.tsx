import type { ReactNode } from "react";
import Image from "next/image";
import { LockKeyhole } from "lucide-react";
import { currencyText } from "@/components/ui/currency-text";
import { cn } from "@/lib/utils";
import { SellerRankIdentity } from "@/components/profile/seller-rank-identity";
import { RankRadiance } from "@/components/ui/rank-badge";
import { PublicAccountId } from "@/components/ui/public-account-id";
import { resolveRankSurface, type RankSurfaceAuthority } from "@/lib/account-rank";

/** The account holder's private header. Member public profiles use AT identity; the owner is public. */
export function PrivateProfileHeader({
  locale,
  fullName,
  publicOwner = false,
  sellerRank,
  buyerRank,
  authority,
  publicId,
  avatarUrl,
  coverUrl,
  coverClassName,
  avatarClassName,
  nameClassName,
  coverActions,
  photoActions,
  compact = false,
  children,
}: {
  locale: "en" | "ar";
  fullName: string;
  publicOwner?: boolean;
  sellerRank?: string;
  buyerRank?: string;
  authority?: RankSurfaceAuthority;
  publicId: string;
  avatarUrl?: string;
  coverUrl?: string;
  coverClassName?: string;
  avatarClassName?: string;
  nameClassName?: string;
  coverActions?: ReactNode;
  photoActions?: ReactNode;
  compact?: boolean;
  children?: ReactNode;
}) {
  const isAr = locale === "ar";
  const name = fullName.trim() || publicId;
  const surface = resolveRankSurface({ rank: sellerRank ?? buyerRank, authority: publicOwner ? "owner" : authority });

  return (
    <div data-private-profile-header data-account-rank={surface.tone} style={surface.style} className={cn("account-rank-profile", compact && "profile-compact-header")}>
      <div className={cn("profile-cover account-rank-profile__cover relative h-36 border-b border-white/10 bg-gradient-to-r md:h-44", coverClassName, sellerRank && "seller-prestige-cover")}>
        {coverUrl ? <Image src={coverUrl} alt={isAr ? "صورة الغلاف" : "Cover"} fill unoptimized className="object-cover opacity-90" /> : null}
        <div className="account-rank-profile__shade absolute inset-0" />
        <RankRadiance rank={publicOwner ? "owner" : sellerRank} />
        {sellerRank && !compact ? <SellerRankIdentity rank={sellerRank} locale={locale} owner={publicOwner} /> : null}
        <div className="absolute end-3 top-3 flex flex-wrap gap-2">{coverActions}</div>
      </div>

      <div className="profile-header-body relative px-5 pb-5 md:px-8">
        <div className="profile-photo-row flex items-start justify-between gap-3">
          <div className={cn("profile-avatar relative -mt-12 h-24 w-24 shrink-0 overflow-hidden rounded-2xl border bg-[#08090C]", avatarClassName)}>
            {avatarUrl ? (
              <Image src={avatarUrl} alt={isAr ? "الصورة الشخصية" : "Profile"} width={112} height={112} unoptimized className="h-full w-full object-cover" />
            ) : (
              <div className="account-rank-profile__avatar-fallback flex h-full w-full items-center justify-center text-3xl font-semibold">{currencyText(name.charAt(0).toUpperCase())}</div>
            )}
          </div>
          {photoActions ? <div className="flex min-w-0 flex-1 flex-wrap justify-end gap-2 pt-3">{photoActions}</div> : null}
        </div>

        <div className="profile-header-identity mt-4 min-w-0">
          <p className={cn("text-2xl font-semibold leading-tight text-white [overflow-wrap:anywhere] md:text-3xl", nameClassName)}>
            <bdi dir="auto">{currencyText(name)}</bdi>
          </p>
          {publicOwner ? <p className="mt-2 text-xs text-red-200">{isAr ? "ملف المالك العام" : "Public owner profile"}</p> : <>
          <p className="mt-2 flex items-center gap-1.5 text-xs leading-relaxed text-[#A6AFBE]">
            <LockKeyhole aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-[#8E9CAF]" />
            <span>{isAr ? "اسمك يبقى خاصًا بك." : "Your name stays private."}</span>
          </p>
          <div className="mt-3 inline-flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-white/10 bg-white/[0.025] px-3 py-2">
            <span className="text-xs text-[#A6AFBE]">{isAr ? "معرّف AT العام" : "Public AT ID"}</span>
            <PublicAccountId value={publicId} audience={sellerRank ? "seller" : "buyer"} rank={sellerRank} />
          </div>
          </>}
          {!compact ? children : null}
        </div>
        {compact && children ? <div className="profile-header-meta min-w-0">{children}</div> : null}
      </div>
    </div>
  );
}
