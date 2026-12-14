import { mobileBuyerRequestMessages, type MobileBuyerRequestConflict } from "@alpha-traders/contracts";
import { colors, typography } from "@alpha-traders/design-tokens";
import { useRouter } from "expo-router";
import { useLocale } from "../i18n/locale-context";
import { BrandedText as Text } from "./branded-text";
import { GoldButton } from "./gold-button";

export function BuyerRequestNotice({ conflict, replace = false }: {
  conflict: MobileBuyerRequestConflict;
  replace?: boolean;
}) {
  const { locale, isRTL, t } = useLocale();
  const router = useRouter();
  function openRequests() {
    const destination = conflict.reason === "same_seller"
      ? { pathname: "/trade/[requestId]" as const, params: { requestId: conflict.requestId } }
      : "/(tabs)/trades" as const;
    if (replace) router.replace(destination);
    else router.push(destination);
  }
  return (
    <>
      <Text accessibilityRole="alert" style={{ color: colors.text, fontSize: typography.body, textAlign: isRTL ? "right" : "left" }}>
        {mobileBuyerRequestMessages[conflict.reason][locale]}
      </Text>
      <GoldButton onPress={openRequests}>{conflict.reason === "same_seller" ? t("openTrade") : t("myTrades")}</GoldButton>
    </>
  );
}
