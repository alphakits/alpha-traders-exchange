"use client";

import { useId, type ReactNode } from "react";
import { ArrowUpRight, Award, BadgeCheck, Check, ChevronDown, LockKeyhole, Shield, Sparkles, Star, UserRound } from "lucide-react";
import { formatMoneyAmount, sellerRatingDisplay } from "@alpha-traders/contracts";
import { RankEmblem } from "@/components/ui/rank-badge";
import type { SellerAccountStats } from "@/lib/alpha-exchange-store";
import { BUYER_PRESTIGE_TIERS, buyerRankLabel, type BuyerRankSummary } from "@/lib/buyer-rank";
import { rankIdentityLabel } from "@/lib/rank-identity";
import { SELLER_LEVELS, type SellerLevel } from "@/types/alpha-exchange";
import { cn } from "@/lib/utils";

export type SellerWelcomeSummary = Pick<SellerAccountStats,
  "sellerLevel" | "nextLevel" | "progressToNextLevelPercent" | "amountToNextLevelUsdt" |
  "lifetimeCompletedVolumeUsdt" | "completedTrades" | "averageRating" | "totalReviews"
>;

type WelcomeBaseProps = {
  locale: "en" | "ar";
  name: string;
  identity?: ReactNode;
  actions?: ReactNode;
  workspace?: ReactNode;
  error?: boolean;
  headingLevel?: 1 | 2;
  className?: string;
};

export type ExchangeWelcomeSignatureProps = WelcomeBaseProps & (
  | { role: "approved_seller"; summary?: SellerWelcomeSummary | null; onActiveTrades?: never }
  | { role: "buyer"; summary?: BuyerRankSummary | null; onActiveTrades?: () => void }
);

function countText(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value.toLocaleString("en-US", { maximumFractionDigits: 6 })
    : "—";
}

/** Presentation only. Account ownership, ranks, permissions and actions are supplied by the existing callers. */
export function ExchangeWelcomeSignature(props: ExchangeWelcomeSignatureProps) {
  const { locale, name, identity, actions, workspace, error = false, headingLevel = 1, className } = props;
  const isAr = locale === "ar";
  const isSeller = props.role === "approved_seller";
  const id = useId();
  const titleId = id + "-welcome-title";
  const ladderId = id + "-rank-ladder";
  const Heading = headingLevel === 2 ? "h2" : "h1";
  const seller = props.role === "approved_seller" ? props.summary : null;
  const buyer = props.role === "buyer" ? props.summary : null;
  const summary = props.summary;
  const suppliedRank = seller?.sellerLevel ?? buyer?.key;
  const rank = suppliedRank && SELLER_LEVELS.includes(suppliedRank) ? suppliedRank : undefined;
  const nextRank = seller?.nextLevel ?? buyer?.nextRank;
  const remaining = seller?.amountToNextLevelUsdt ?? buyer?.remainingVolumeUsdt;
  const rawProgress = seller?.progressToNextLevelPercent ?? buyer?.progressPercent;
  const progress = summary
    ? nextRank ? Math.max(0, Math.min(100, Number.isFinite(rawProgress) ? rawProgress! : 0)) : 100
    : null;
  const displayedProgress = progress === null ? null
    : nextRank && typeof remaining === "number" && remaining > 0 ? Math.min(99, Math.round(progress)) : Math.round(progress);
  const total = typeof summary?.lifetimeCompletedVolumeUsdt === "number" && Number.isFinite(summary.lifetimeCompletedVolumeUsdt) && summary.lifetimeCompletedVolumeUsdt >= 0
    ? formatMoneyAmount(summary.lifetimeCompletedVolumeUsdt) : "—";
  const completed = countText(summary?.completedTrades);
  const rating = seller ? sellerRatingDisplay(seller, isAr) : null;
  const activeTrades = buyer ? countText(buyer.activeTrades) : "—";
  const tierKeys: readonly SellerLevel[] = isSeller ? SELLER_LEVELS : BUYER_PRESTIGE_TIERS.map(tier => tier.rank);
  const rankIndex = rank ? tierKeys.indexOf(rank) : -1;
  const labelFor = (level: SellerLevel) => isSeller
    ? rankIdentityLabel(level, locale, "seller")
    : buyerRankLabel(level, isAr);
  const rankLabel = rank ? labelFor(rank)
    : error ? (isAr ? "الرتبة غير متاحة" : "Rank unavailable") : (isAr ? "جارٍ تحميل الرتبة" : "Loading rank");
  const staleText = isAr ? "تعذر التحديث. تظهر آخر بيانات تم تحميلها." : "Could not refresh. Showing your last loaded progress.";
  const loadingText = isAr
    ? (isSeller ? "جارٍ تحميل إجمالي مبيعاتك ورتبتك…" : "جارٍ تحميل إجمالي مشترياتك ورتبتك…")
    : (isSeller ? "Loading your sales total and rank…" : "Loading your purchase total and rank…");
  const initialErrorText = isAr
    ? "تعذر تحميل بيانات حسابك. أعد تحميل الصفحة للمحاولة مجدداً."
    : "Your account progress could not be loaded. Refresh the page to try again.";

  return (
    <section
      className={cn("exchange-welcome-signature", workspace && "exchange-welcome-signature--workspace", className)}
      data-account-role={props.role}
      dir={isAr ? "rtl" : "ltr"}
      aria-labelledby={titleId}
    >
      <div className="exchange-welcome-signature__layout">
        <div className="exchange-welcome-signature__main">
          <div className="exchange-welcome-signature__topline">
            <span className="exchange-welcome-signature__brand"><Sparkles aria-hidden="true" /><bdi dir="ltr">ALPHA EXCHANGE</bdi></span>
            <span className={cn("exchange-welcome-signature__role", isSeller && "exchange-welcome-signature__role--seller")}>
              {isSeller ? <BadgeCheck aria-hidden="true" /> : <UserRound aria-hidden="true" />}
              {isSeller ? (isAr ? "بائع معتمد" : "Approved Seller") : (isAr ? "حساب المشتري" : "Buyer Account")}
            </span>
          </div>

          <div className="exchange-welcome-signature__hero">
            <div className="exchange-welcome-signature__greeting">
              <Heading id={titleId}>
                <span className="exchange-welcome-signature__welcome">{isAr ? "مرحباً بعودتك،" : "Welcome back,"}</span>
                {" "}
                <span className="exchange-welcome-signature__name-line">
                  <bdi dir="auto" className="exchange-welcome-signature__name">{name}</bdi>
                  <span className="exchange-welcome-signature__wave" aria-hidden="true">👋</span>
                </span>
              </Heading>
              {identity ? <div className="exchange-welcome-signature__identity">{identity}</div> : null}
            </div>
            <div className="exchange-welcome-signature__portrait">
              <span className={cn("exchange-welcome-signature__crest", !rank && "exchange-welcome-signature__crest--unknown")} data-rank={rank} aria-hidden="true">
                {rank ? <RankEmblem rank={rank} /> : <Shield />}
                {rank ? <span className="exchange-welcome-signature__glint" /> : null}
              </span>
              <span className="exchange-welcome-signature__rank">{rankLabel}</span>
            </div>
          </div>

          <dl className="exchange-welcome-signature__stats" aria-label={isAr ? "نشاط حسابك" : "Your account activity"}>
            <div className="exchange-welcome-signature__stat">
              <dt>
                {isSeller ? (isAr ? "إجمالي المبيعات" : "Total sold") : (isAr ? "إجمالي المشتريات" : "Total bought")}
                {isSeller ? <span className="exchange-welcome-signature__private"><LockKeyhole aria-hidden="true" />{isAr ? "خاص" : "Private"}</span> : null}
              </dt>
              <dd className="exchange-welcome-signature__value-line">
                <bdi dir="ltr" className={cn("exchange-welcome-signature__value currency-money currency-usdt", total.length > 9 && "exchange-welcome-signature__value--long")}>{total}</bdi>
                <bdi dir="ltr" className="exchange-welcome-signature__unit currency-usdt">USDT</bdi>
              </dd>
              <dd className="exchange-welcome-signature__stat-note">
                {summary ? <><bdi dir="ltr">{completed}</bdi>{" "}{isSeller ? (isAr ? "صفقات مكتملة" : "completed trades") : (isAr ? "عمليات شراء مكتملة" : "completed purchases")}</> : (isAr ? "سجل الصفقات" : "Completed trade history")}
              </dd>
            </div>
            <div className="exchange-welcome-signature__stat">
              {isSeller ? (
                <>
                  <dt><Star className="exchange-welcome-signature__rating-star" aria-hidden="true" />{isAr ? "التقييم" : "Rating"}</dt>
                  <dd className="exchange-welcome-signature__value-line">
                    <bdi dir="ltr" className="exchange-welcome-signature__value">{rating?.value ?? "—"}</bdi>
                    {rating && rating.value !== "—" ? <bdi dir="ltr" className="exchange-welcome-signature__unit">/ 5</bdi> : null}
                  </dd>
                  <dd className="exchange-welcome-signature__stat-note">{rating?.label ?? (isAr ? "تقييم المشترين" : "Buyer rating")}</dd>
                </>
              ) : (
                <>
                  <dt>{isAr ? "الصفقات النشطة" : "Active trades"}</dt>
                  <dd className="exchange-welcome-signature__value-line">
                    {buyer && props.role === "buyer" && props.onActiveTrades ? (
                      <button type="button" className="exchange-welcome-signature__active-trades" onClick={props.onActiveTrades} aria-label={isAr ? `فتح الصفقات النشطة: ${activeTrades}` : `Open active trades: ${activeTrades}`}>
                        <bdi dir="ltr" className="exchange-welcome-signature__value">{activeTrades}</bdi><ArrowUpRight aria-hidden="true" />
                      </button>
                    ) : <bdi dir="ltr" className="exchange-welcome-signature__value">{activeTrades}</bdi>}
                  </dd>
                  <dd className="exchange-welcome-signature__stat-note">{buyer ? (buyer.activeTrades > 0 ? (isAr ? "قيد التنفيذ" : "In progress") : (isAr ? "لا توجد صفقات نشطة" : "No active trades")) : (isAr ? "نشاط الصفقات" : "Trade activity")}</dd>
                </>
              )}
            </div>
          </dl>

          {summary && rank && displayedProgress !== null ? (
            <div className="exchange-welcome-signature__progress">
              <div className="exchange-welcome-signature__progress-top">
                <Award aria-hidden="true" />
                <span>{nextRank ? (isAr ? "الرتبة التالية" : "Next") : (isAr ? "أعلى رتبة" : "Top tier reached")}</span>
                <strong>{labelFor(nextRank ?? rank)}</strong>
                <bdi dir="ltr" className="exchange-welcome-signature__percent">{displayedProgress}%</bdi>
              </div>
              <div className="exchange-welcome-signature__track" role="progressbar" aria-label={isSeller ? (isAr ? "تقدم رتبة البائع" : "Seller rank progress") : (isAr ? "تقدم رتبة المشتري" : "Buyer rank progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={displayedProgress}>
                <span className="exchange-welcome-signature__fill" style={{ width: String(progress) + "%" }} />
              </div>
              <div className="exchange-welcome-signature__progress-bottom">
                <span className="exchange-welcome-signature__remaining">
                  {nextRank ? <><strong><bdi dir="ltr" className="currency-money currency-usdt">{typeof remaining === "number" && Number.isFinite(remaining) && remaining >= 0 ? formatMoneyAmount(remaining) : "—"} USDT</bdi></strong>{" "}{isAr ? "للوصول إلى " : "to "}{labelFor(nextRank)}</> : (isAr ? "وصلت إلى أعلى رتبة" : "Highest tier achieved")}
                </span>
                <details className="exchange-welcome-signature__details">
                  <summary aria-controls={ladderId}><span>{isAr ? "جميع الرتب" : "All ranks"}</span><ChevronDown aria-hidden="true" /></summary>
                  <ol id={ladderId} className="exchange-welcome-signature__ladder" aria-label={isSeller ? (isAr ? "رحلة رتب البائع" : "Seller rank ladder") : (isAr ? "رحلة رتب المشتري" : "Buyer rank ladder")}>
                    {tierKeys.map((tier, index) => (
                      <li key={tier} className={cn(index === rankIndex && "is-current", index > rankIndex && "is-locked")} aria-current={index === rankIndex ? "step" : undefined}>
                        <RankEmblem rank={tier} />
                        <span className="exchange-welcome-signature__tier-name">{rankIdentityLabel(tier, locale)}</span>
                        <span className="exchange-welcome-signature__tier-status">
                          {index === rankIndex ? (isAr ? "الحالية" : "Current") : index > rankIndex ? <LockKeyhole aria-label={isAr ? "لم يتم الوصول بعد" : "Not reached yet"} /> : <Check aria-label={isAr ? "تم الوصول" : "Achieved"} />}
                        </span>
                      </li>
                    ))}
                  </ol>
                </details>
              </div>
            </div>
          ) : null}

          {!summary || error ? <p className="exchange-welcome-signature__status" role="status" aria-busy={!summary && !error}>{summary ? staleText : error ? initialErrorText : loadingText}</p> : null}
          {actions ? <div className="exchange-welcome-signature__actions">{actions}</div> : null}
        </div>
        {workspace ? <div className="exchange-welcome-signature__workspace">{workspace}</div> : null}
      </div>
    </section>
  );
}
