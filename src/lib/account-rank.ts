import type { CSSProperties } from "react";
import { getInterfaceAccess, type InterfaceSessionUser } from "@alpha-traders/contracts";
import { resolveBuyerPrestigeRank } from "@/lib/buyer-rank";
import { normalizeSellerLevel, type SellerLevel } from "@/types/alpha-exchange";

/** Presentation only. None of these fields grant access to an action or workspace. */
export type AccountEarnedRank = { audience: "buyer" | "seller"; key: SellerLevel };
export type AccountRankResponse = { userId: string; rank: AccountEarnedRank | null };
export type RankSurfaceAuthority = "owner" | "admin";
export type RankSurfaceTone = SellerLevel | RankSurfaceAuthority | "neutral";

const RANK_ACCENTS: Record<RankSurfaceTone, string> = {
  bronze: "#cd896e", silver: "#c7cbd1", gold: "#ffd43b", diamond: "#55e3ff", elite: "#c09aff",
  owner: "#dfc884", admin: "#a7c5df", neutral: "#9eacbf",
};

export function resolveRankSurface({ rank, authority }: { rank?: string | null; authority?: RankSurfaceAuthority } = {}) {
  const tone: RankSurfaceTone = authority ?? normalizeSellerLevel(rank) ?? "neutral";
  return { tone, style: { "--account-rank-accent": RANK_ACCENTS[tone] } as CSSProperties };
}

/** Canonical status determines the identity audience; a rank never determines the role. */
export function accountRankAudience(user: InterfaceSessionUser | null | undefined): AccountEarnedRank["audience"] | null {
  const access = getInterfaceAccess(user);
  if (access.administration) return null;
  if (access.sellerWorkspace) return "seller";
  return access.buyer ? "buyer" : null;
}

export function accountRankFromStats(audience: AccountEarnedRank["audience"], stats: {
  kind: "buyer" | "seller";
  sellerLevel?: string;
  lifetimeCompletedVolumeUsdt: number;
}): AccountEarnedRank | null {
  if (audience === "seller") {
    // The profile service already applies earned progress, retained floors and authorized overrides.
    const key = stats.kind === "seller" ? normalizeSellerLevel(stats.sellerLevel) : null;
    return key ? { audience, key } : null;
  }
  if (stats.kind !== "buyer" || !Number.isFinite(stats.lifetimeCompletedVolumeUsdt) || stats.lifetimeCompletedVolumeUsdt < 0) return null;
  return { audience, key: resolveBuyerPrestigeRank(stats.lifetimeCompletedVolumeUsdt) };
}

export function parseAccountRankResponse(value: unknown, userId: string, audience: AccountEarnedRank["audience"]): AccountEarnedRank | null {
  if (!value || typeof value !== "object") return null;
  const payload = value as Partial<AccountRankResponse>;
  if (payload.userId !== userId || !payload.rank || payload.rank.audience !== audience) return null;
  const key = normalizeSellerLevel(payload.rank.key);
  return key ? { audience, key } : null;
}
