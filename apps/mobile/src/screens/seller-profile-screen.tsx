import { deriveUserPresence, formatMeasuredResponseTime, sellerRatingDisplay, sellerScoreDisplay } from "@alpha-traders/contracts";
import { BrandedText as Text } from "../components/branded-text";
import { useCallback } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import type { MobileSellerBadge, MobileSellerProfile } from "@alpha-traders/contracts";
import { colors, radius, spacing, typography } from "@alpha-traders/design-tokens";
import { getMobileSellerProfile } from "../api/mobile-api";
import { useAuth } from "../auth/auth-context";
import { SellerRankIdentity, SELLER_PROFILE_TONES } from "../components/seller-rank-identity";
import { GoldButton } from "../components/gold-button";
import { BuyerRequestNotice } from "../components/buyer-request-notice";
import { useLocale } from "../i18n/locale-context";
import { safeRemoteImageUrl } from "../media/safe-media-url";
import { formatCount } from "../finance/financial-display";

type Translator = ReturnType<typeof useLocale>["t"];

function levelLabel(level: MobileSellerProfile["level"], t: Translator) {
  if (level === "elite") return t("levelElite");
  if (level === "diamond") return t("levelDiamond");
  if (level === "gold") return t("levelGold");
  if (level === "silver") return t("levelSilver");
  return t("levelBronze");
}

function badgeLabel(badge: MobileSellerBadge, t: Translator) {
  if (badge === "elite_seller") return t("badgeEliteSeller");
  if (badge === "top_rated") return t("badgeTopRated");
  if (badge === "fast_responder") return t("badgeFastResponder");
  if (badge === "trusted_seller") return t("badgeTrustedSeller");
  if (badge === "most_active") return t("badgeMostActive");
  if (badge === "platinum_seller") return t("badgePlatinumSeller");
  return t("badgeTrades1000");
}

function Metric({ label, value, isRTL }: { label: string; value: string; isRTL: boolean }) {
  return (
    <View style={styles.metric}>
      <Text style={[styles.metricValue, isRTL && styles.rtlText]}>{value}</Text>
      <Text style={[styles.metricLabel, isRTL && styles.rtlText]}>{label}</Text>
    </View>
  );
}

function finiteMetric(value: number) {
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function memberYear(value: string, locale: "ar" | "en") {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-IL" : "en-IL", {
    year: "numeric",
  }).format(date);
}

export function SellerProfileScreen({ listingId }: { listingId: string }) {
  const router = useRouter();
  const { user, requestWithSession } = useAuth();
  const { locale, isRTL, t } = useLocale();
  const query = useQuery({
    enabled: Boolean(listingId),
    queryKey: ["mobile-seller-profile", user?.id ?? "public", listingId, locale],
    queryFn: ({ signal }) => user
      ? requestWithSession((tokens, requestLocale) =>
          getMobileSellerProfile(listingId, requestLocale, signal, tokens))
      : getMobileSellerProfile(listingId, locale, signal),
    staleTime: 15_000,
    refetchInterval: 15_000,
  });

  const goBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(user ? "/(tabs)/market" : "/(public)/marketplace");
  }, [router, user]);

  const startTrade = useCallback((mode: "buy" | "offer") => {
    if (!user) {
      router.push({
        pathname: "/(public)/login",
        params: { listingId, tradeMode: mode },
      });
      return;
    }
    router.push({
      pathname: "/trade/new/[listingId]",
      params: { listingId, mode },
    });
  }, [listingId, router, user]);

  if (query.isLoading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <Pressable accessibilityRole="button" onPress={goBack} style={styles.backButton}>
          <Text style={styles.backLabel}>{isRTL ? "›" : "‹"} {t("back")}</Text>
        </Pressable>
        <ActivityIndicator color={colors.gold} size="large" style={styles.loader} />
      </SafeAreaView>
    );
  }

  if (!query.data?.seller) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.errorState}>
          <Text accessibilityRole="alert" style={[styles.errorTitle, isRTL && styles.rtlText]}>
            {query.error instanceof Error ? query.error.message : t("genericError")}
          </Text>
          <GoldButton onPress={() => void query.refetch()}>{t("refresh")}</GoldButton>
          <GoldButton onPress={goBack} variant="ghost">{t("back")}</GoldButton>
        </View>
      </SafeAreaView>
    );
  }

  const seller = query.data.seller;
  const tone = SELLER_PROFILE_TONES[seller.isOwner ? "owner" : seller.level];
  const joinedYear = memberYear(seller.memberSince, locale);
  const profilePhotoUrl = safeRemoteImageUrl(seller.profilePhotoUrl);
  const rating = sellerRatingDisplay(seller, locale === "ar");
  const score = sellerScoreDisplay(seller, locale === "ar");

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={[styles.topRow, isRTL && styles.rowReverse]}>
          <Pressable accessibilityRole="button" onPress={goBack} style={styles.backButton}>
            <Text style={styles.backLabel}>{isRTL ? "›" : "‹"} {t("back")}</Text>
          </Pressable>
          <Text style={styles.screenLabel}>{t("sellerProfile")}</Text>
        </View>

        <SellerRankIdentity rank={seller.level} owner={seller.isOwner} />
        <View style={[styles.heroCard, { borderColor: tone.border }, isRTL && styles.rowReverse]}>
          <View accessible={false} style={[styles.avatar, { borderColor: tone.accent }]}>
            <Text accessible={false} style={styles.avatarFallback}>{seller.displayName.trim().slice(0, 1).toUpperCase() || "A"}</Text>
            {profilePhotoUrl ? (
              <Image accessible={false} alt="" source={{ uri: profilePhotoUrl }} style={styles.avatarImage} />
            ) : null}
          </View>
          <View style={styles.identity}>
            <View style={[styles.nameRow, isRTL && styles.rowReverse]}>
              <Text accessibilityRole="header" style={[styles.name, isRTL && styles.rtlText]}>{seller.displayName}</Text>
              {seller.isEmailVerified ? <Text style={styles.verified}>✓</Text> : null}
            </View>
            <View style={[styles.statusRow, isRTL && styles.rowReverse]}>
              <View style={[styles.statusDot, deriveUserPresence(seller).online && styles.statusOnline]} />
              <Text style={styles.statusText}>{locale === "ar" ? deriveUserPresence(seller).labelAr : deriveUserPresence(seller).label}</Text>
              <Text style={[styles.levelBadge, { borderColor: tone.border, color: tone.accent, backgroundColor: tone.soft }]}>{levelLabel(seller.level, t)}</Text>
            </View>
            <Text style={[styles.memberSince, isRTL && styles.rtlText]}>{t("memberSince")} {joinedYear}</Text>
          </View>
        </View>

        {seller.isEmailVerified || seller.isPhoneVerified ? (
          <View style={[styles.badges, isRTL && styles.rowReverse]}>
            {seller.isEmailVerified ? <Text style={styles.verificationBadge}>✓ {locale === "ar" ? "بريد موثّق" : "Verified Email"}</Text> : null}
            {seller.isPhoneVerified === true ? <Text style={styles.verificationBadge}>✓ {locale === "ar" ? "هاتف موثّق" : "Verified Phone"}</Text> : null}
          </View>
        ) : null}

        <View style={styles.metricsGrid}>
          <Metric isRTL={isRTL} label={t("completedTrades")} value={formatCount(Math.round(finiteMetric(seller.completedTrades)))} />
          <Metric isRTL={isRTL} label={rating.label} value={rating.value} />
          <Metric isRTL={isRTL} label={t("responseTime")} value={formatMeasuredResponseTime(seller.responseTimeMinutes, locale === "ar", seller.responseSampleCount)} />
          <Metric isRTL={isRTL} label={t("completionRate")} value={`${Math.round(Math.min(100, finiteMetric(seller.completionRate)))}%`} />
          <Metric isRTL={isRTL} label={score.label} value={score.value} />
        </View>

        {seller.badges.length ? (
          <View style={[styles.badges, isRTL && styles.rowReverse]}>
            {seller.badges.map((badge) => (
              <Text key={badge} style={[styles.badge, { borderColor: tone.border, color: tone.accent, backgroundColor: tone.soft }]}>◆ {badgeLabel(badge, t)}</Text>
            ))}
          </View>
        ) : null}

        {seller.bio || seller.languages.length ? (
          <View style={styles.section}>
            <Text accessibilityRole="header" style={[styles.sectionTitle, isRTL && styles.rtlText]}>{t("aboutSeller")}</Text>
            {seller.bio ? <Text style={[styles.sectionBody, isRTL && styles.rtlText]}>{seller.bio}</Text> : null}
            {seller.languages.length ? (
              <Text style={[styles.sectionMeta, isRTL && styles.rtlText]}>
                {t("sellerLanguages")}: {seller.languages.join(" · ")}
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, isRTL && styles.rtlText]}>
            {t("sellerReviews")} ({formatCount(seller.totalReviews)})
          </Text>
          {seller.latestReviews.length ? seller.latestReviews.map((review, index) => (
            <View key={`${review.createdAt}-${index}`} style={styles.review}>
              <View style={[styles.reviewHeader, isRTL && styles.rowReverse]}>
                <Text style={styles.reviewBuyer}>{review.buyerDisplayName}</Text>
                <Text style={styles.reviewRating}>{review.rating.toFixed(1)} ★</Text>
              </View>
              <Text style={[styles.verifiedTrade, isRTL && styles.rtlText]}>✓ {t("verifiedPurchase")}</Text>
              <Text style={[styles.reviewComment, isRTL && styles.rtlText]}>{review.comment}</Text>
              {review.sellerResponse ? (
                <View style={styles.reply}>
                  <Text style={[styles.replyLabel, isRTL && styles.rtlText]}>{t("sellerReply")}</Text>
                  <Text style={[styles.replyBody, isRTL && styles.rtlText]}>{review.sellerResponse.message}</Text>
                </View>
              ) : null}
            </View>
          )) : (
            <Text style={[styles.sectionBody, isRTL && styles.rtlText]}>{t("noSellerReviews")}</Text>
          )}
        </View>

        <View style={styles.actions}>
          {seller.buyerRequestConflict ? <BuyerRequestNotice conflict={seller.buyerRequestConflict} /> : (
            <>
              <GoldButton disabled={!seller.canBuyNow} onPress={() => startTrade("buy")}>
                {seller.isCurrentUser ? t("yourListing") : t("buyNow")}
              </GoldButton>
              <GoldButton disabled={!seller.canMakeOffer} onPress={() => startTrade("offer")} variant="outline">{t("makeOffer")}</GoldButton>
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { backgroundColor: "transparent", flex: 1 },
  content: { gap: spacing.lg, padding: spacing.lg, paddingBottom: spacing.hero },
  topRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
  rowReverse: { flexDirection: "row-reverse" },
  backButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.sm },
  backLabel: { color: colors.goldBright, fontSize: typography.body, fontWeight: "800" },
  screenLabel: { color: colors.textMuted, fontSize: typography.small, fontWeight: "700" },
  loader: { flex: 1 },
  errorState: { flex: 1, gap: spacing.lg, justifyContent: "center", padding: spacing.xl },
  errorTitle: { color: colors.text, fontSize: typography.section, fontWeight: "800", textAlign: "center" },
  heroCard: { alignItems: "center", backgroundColor: colors.surface, borderColor: colors.borderGold, borderRadius: radius.lg, borderWidth: 1, flexDirection: "row", flexWrap: "wrap", gap: spacing.lg, padding: spacing.lg },
  avatar: { alignItems: "center", backgroundColor: colors.surfaceRaised, borderColor: colors.gold, borderRadius: 36, borderWidth: 1.5, height: 72, justifyContent: "center", overflow: "hidden", width: 72 },
  avatarFallback: { color: colors.goldBright, fontSize: 28, fontWeight: "900" },
  avatarImage: { bottom: 0, height: 72, left: 0, position: "absolute", right: 0, top: 0, width: 72 },
  identity: { flex: 1, gap: spacing.sm, minWidth: 180 },
  nameRow: { alignItems: "center", flexDirection: "row", gap: spacing.sm },
  name: { color: colors.text, flexShrink: 1, fontSize: typography.title, fontWeight: "900" },
  verified: { color: colors.success, fontSize: typography.section, fontWeight: "900" },
  statusRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  statusDot: { backgroundColor: colors.textMuted, borderRadius: 5, height: 8, width: 8 },
  statusOnline: { backgroundColor: colors.success },
  statusText: { color: colors.textMuted, fontSize: typography.small },
  levelBadge: { backgroundColor: "rgba(216, 180, 74, 0.12)", borderColor: colors.borderGold, borderRadius: radius.pill, borderWidth: 1, color: colors.goldBright, fontSize: typography.caption, fontWeight: "800", overflow: "hidden", paddingHorizontal: spacing.sm, paddingVertical: 4 },
  memberSince: { color: colors.textMuted, fontSize: typography.caption },
  metricsGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  metric: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, flexBasis: "47%", flexGrow: 1, gap: spacing.xs, minHeight: 86, padding: spacing.md },
  metricValue: { color: colors.goldBright, fontSize: typography.section, fontWeight: "900" },
  metricLabel: { color: colors.textMuted, fontSize: typography.caption, lineHeight: 15 },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  verificationBadge: { color: "#6ee7b7", borderColor: "rgba(16,185,129,0.35)", backgroundColor: "rgba(16,185,129,0.10)", borderWidth: 1, borderRadius: radius.pill, fontSize: typography.caption, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  badge: { backgroundColor: "rgba(216, 180, 74, 0.10)", borderColor: colors.borderGold, borderRadius: radius.pill, borderWidth: 1, color: colors.goldBright, fontSize: typography.caption, fontWeight: "800", overflow: "hidden", paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  section: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.lg, borderWidth: 1, gap: spacing.md, padding: spacing.lg },
  sectionTitle: { color: colors.text, fontSize: typography.section, fontWeight: "900" },
  sectionBody: { color: colors.textMuted, fontSize: typography.body, lineHeight: 24 },
  sectionMeta: { color: colors.goldMuted, fontSize: typography.small, lineHeight: 20 },
  review: { borderTopColor: colors.border, borderTopWidth: 1, gap: spacing.sm, paddingTop: spacing.md },
  reviewHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between" },
  reviewBuyer: { color: colors.text, fontSize: typography.small, fontWeight: "800" },
  reviewRating: { color: colors.goldBright, fontSize: typography.small, fontWeight: "900" },
  verifiedTrade: { color: colors.success, fontSize: typography.caption },
  reviewComment: { color: colors.text, fontSize: typography.body, lineHeight: 23 },
  reply: { backgroundColor: colors.surfaceRaised, borderRadius: radius.sm, gap: spacing.xs, padding: spacing.md },
  replyLabel: { color: colors.goldMuted, fontSize: typography.caption, fontWeight: "800" },
  replyBody: { color: colors.textMuted, fontSize: typography.small, lineHeight: 20 },
  actions: { gap: spacing.md, paddingTop: spacing.sm },
  rtlText: { textAlign: "right", writingDirection: "rtl" },
});
