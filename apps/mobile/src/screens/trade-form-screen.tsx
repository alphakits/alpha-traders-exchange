import { getPriceOfferBounds, validatePriceOffer } from "@alpha-traders/contracts";
import { MoneyInput } from "../components/money-input";
import { BrandedText as Text } from "../components/branded-text";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useIsFocused, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  calculateFiatAmount, calculateTradeBuyerFiatFee, calculateTradePaymentTotal, getCardlessWithdrawalBankOptions, isCardlessWithdrawalBank, parseCardlessWithdrawalDetails, validateCardlessIlsAmount, calculateCardlessUsdtAmount, getPurchaseMinimumTrade, getCardlessCashAmountOptions,
  type CardlessVerificationKind, type MobileSupportedNetwork,
  getWalletAddressValidationError,
  normalizeLocalizedDecimalInput,
  normalizeTradeAmountInput,
  type MobileBuyerRequestConflict,
  type MobileTradeDetailResponse,
} from "@alpha-traders/contracts";
import { colors, radius, spacing, typography } from "@alpha-traders/design-tokens";
import {
  createMobileTrade,
  getMobileMarketplaceListing,
  MobileApiError,
} from "../api/mobile-api";
import { useAuth } from "../auth/auth-context";
import { refreshMobileBuyerActions } from "../query/private-query-cache";
import { GoldButton } from "../components/gold-button";
import { BuyerRequestNotice } from "../components/buyer-request-notice";
import { useLocale } from "../i18n/locale-context";
import { mobilePaymentMethodLabel } from "../trades/trade-labels";
import {
  currencyPriceFromUsdInput,
  financialNumber,
  formatCurrencyAmountAsUsd,
  formatFinancialNumber,
  formatFinancialText,
  formatUsd,
  priceForUsdInput,
  formatUsdtNumber,
} from "../finance/financial-display";
import { useUsdDisplayRate } from "../finance/use-usd-display-rate";

function numericValue(value: string) {
  return financialNumber(value);
}

const PRICE_INPUT_OPTIONS = { maximumFractionDigits: 4, maximumWholeDigits: 9 } as const;

function canonicalListingPrice(value: string) {
  const match = value.trim().match(/^(?:0|[1-9]\d{0,6})(?:\.(\d{1,6}))?$/);
  if (!match) return value;
  const [wholePart, decimalPart = ""] = value.trim().split(".");
  let cents = Number(wholePart) * 100 + Number(decimalPart.slice(0, 2).padEnd(2, "0"));
  if ((decimalPart[2] ?? "0") >= "5") cents += 1;
  return (cents / 100).toFixed(2);
}

export function TradeFormScreen({
  listingId,
  mode,
}: {
  listingId: string;
  mode: "buy" | "offer";
}) {
  const router = useRouter();
  const isFocused = useIsFocused();
  const queryClient = useQueryClient();
  const { user, requestWithSession } = useAuth();
  const { locale, isRTL, t } = useLocale();
  const usdIlsRate = useUsdDisplayRate();
  const listingKey = ["mobile-marketplace-listing", user?.id ?? "public", listingId, locale] as const;
  const market = useQuery({
    enabled: Boolean(listingId && user && isFocused),
    queryKey: listingKey,
    queryFn: ({ signal }) => requestWithSession((tokens, requestLocale) =>
      getMobileMarketplaceListing(listingId, requestLocale, signal, tokens)),
    staleTime: 0,
    refetchInterval: isFocused ? 15_000 : false,
  });
  const listing = market.data?.listings[0];
  const [manualAmount, setAmount] = useState("");
  const [walletAddress, setWalletAddress] = useState("");
  const [receivingNetwork, setReceivingNetwork] = useState<MobileSupportedNetwork | null>(null);
  const [withdrawalBank, setWithdrawalBank] = useState("");
  const [withdrawalCode, setWithdrawalCode] = useState("");
  const [verificationKind, setVerificationKind] = useState<CardlessVerificationKind>("id_number");
  const [verificationValue, setVerificationValue] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [offeredPrice, setOfferedPrice] = useState("");
  const [safetyAcknowledged, setSafetyAcknowledged] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formScope = `${user?.id ?? "anonymous"}:${listingId}:${mode}`;
  // Each visit owns its pending work, even when the user returns to the same
  // listing. A response or queued press from an older visit must stay there.
  const activeFormScopeRef = useRef({ key: formScope });
  if (activeFormScopeRef.current.key !== formScope) activeFormScopeRef.current = { key: formScope };
  const renderedFormScope = activeFormScopeRef.current;
  const submissionScopeRef = useRef<typeof renderedFormScope | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!user) {
      router.replace({
        pathname: "/(public)/login",
        params: { listingId, tradeMode: mode },
      });
    }
  }, [listingId, mode, router, user]);

  useEffect(() => {
    setAmount("");
    setWalletAddress("");
    setReceivingNetwork(null); setWithdrawalBank(""); setWithdrawalCode(""); setVerificationValue(""); setCashAmount("");
    setPaymentMethod("");
    setOfferedPrice("");
    setSafetyAcknowledged(false);
    setIsSubmitting(false);
    setError(null);
  }, [formScope]);

  useEffect(() => {
    if (!listing) return;
    setAmount((current) => current || normalizeTradeAmountInput(String(getPurchaseMinimumTrade(listing.minimumTrade))));
    setPaymentMethod((current) => current || listing.paymentMethods[0] || "");
    if (mode === "offer") {
      const listingPrice = numericValue(canonicalListingPrice(listing.price));
      const defaultOfferPrice = Math.max(0.01, listingPrice - 0.01).toFixed(2);
      setOfferedPrice((current) => current || priceForUsdInput(defaultOfferPrice, listing.currency, usdIlsRate));
    }
  }, [listing, mode, usdIlsRate]);

  const isCardless = paymentMethod === "Cardless ATM Withdrawal";
  const paymentMethodAvailable = Boolean(listing?.paymentMethods.includes(paymentMethod));
  const chosenNetwork = receivingNetwork ?? listing?.network ?? "TRC20";
  const isFaceToFace = paymentMethod === "Face-to-Face (Meet in Person)";
  const canonicalOfferPrice = listing
    ? currencyPriceFromUsdInput(offeredPrice, listing.currency, usdIlsRate)
    : "0.00";
  const cardlessPrice = listing ? mode === "offer" ? canonicalOfferPrice : canonicalListingPrice(listing.price) : "";
  // Derive ATM quantity on this render so an offer edit, refresh or method
  // switch can never submit the previous conversion.
  const amount = isCardless ? (calculateCardlessUsdtAmount(cashAmount, cardlessPrice, true) ?? "") : manualAmount;
  const tradeValue = calculateFiatAmount(String(numericValue(amount)), cardlessPrice) ?? "0.00";
  const buyerFee = calculateTradeBuyerFiatFee(String(numericValue(amount)), cardlessPrice) ?? "0.00";
  const buyerTotal = calculateTradePaymentTotal(String(numericValue(amount)), cardlessPrice, true) ?? "0.00";
  const offerRangeUsd = listing?.currency === "ILS"
    ? (() => {
        const bounds = getPriceOfferBounds(canonicalListingPrice(listing.price));
        if (!bounds) return "";
        const minimumOffer = bounds.minimumPrice;
        const maximumOffer = bounds.maximumPrice;
        return `${formatUsd(priceForUsdInput(minimumOffer, listing.currency, usdIlsRate), 4)}–${formatUsd(priceForUsdInput(maximumOffer, listing.currency, usdIlsRate), 4)}`;
      })()
    : "";
  const walletValidationError = listing
    ? getWalletAddressValidationError(chosenNetwork, walletAddress)
    : null;
  const walletIsInvalid = Boolean(walletAddress.trim() && walletValidationError);
  const walletGuidance = chosenNetwork === "ERC20" || chosenNetwork === "BEP20"
    ? t("evmWalletHint")
    : chosenNetwork === "TRC20"
      ? t("tronWalletHint")
      : t("solWalletHint");
  const minimum = listing ? getPurchaseMinimumTrade(listing.minimumTrade) : 0;
  const maximum = listing ? Math.min(numericValue(listing.maximumTrade || listing.availableAmount), numericValue(listing.availableAmount)) : 0;
  const amountRange = `${formatUsdtNumber(minimum)}–${formatUsdtNumber(maximum)} USDT`;
  const value = numericValue(amount);
  const withinRange = value > 0 && value >= minimum && value <= maximum;
  const feasible = Number.isFinite(minimum) && maximum >= minimum;
  const correction = value < minimum ? minimum : maximum;
  const correctionText = formatUsdtNumber(correction);
  const cashOptions = useMemo(() => isCardless
    ? getCardlessCashAmountOptions(cardlessPrice, minimum, maximum, true) : [],
  [isCardless, cardlessPrice, minimum, maximum]);
  const cashRange = cashOptions.length === 0 ? "" : cashOptions.length === 1
    ? `₪${cashOptions[0]!.ilsAmount}`
    : `₪${cashOptions[0]!.ilsAmount}–₪${cashOptions[cashOptions.length - 1]!.ilsAmount}`;
  const conflict = listing?.actions?.buyerRequestConflict;
  const actionAllowed = !conflict && (mode === "offer" ? listing?.actions?.canMakeOffer : listing?.actions?.canBuyNow);
  const formIsValid = useMemo(() => {
    if (!listing || !actionAllowed || listing.seller.isCurrentUser || !user || !paymentMethodAvailable || walletValidationError) return false;
    if (!withinRange || Number(buyerTotal) <= 0) return false;
    if (isFaceToFace && !safetyAcknowledged) return false;
    if (isCardless && (!isCardlessWithdrawalBank(withdrawalBank) || !parseCardlessWithdrawalDetails({ withdrawalCode, verificationKind, verificationValue }).ok
      || !validateCardlessIlsAmount(cashAmount, buyerTotal))) return false;
    if (mode === "offer") {
      if (listing.currency !== "ILS"
        || !validatePriceOffer(canonicalListingPrice(listing.price), canonicalOfferPrice).ok) return false;
    }
    return true;
  }, [actionAllowed, buyerTotal, withdrawalBank, cashAmount, withdrawalCode, verificationKind, verificationValue, isCardless, withinRange, canonicalOfferPrice, isFaceToFace, listing, mode, paymentMethodAvailable, safetyAcknowledged, user, walletValidationError]);

  const goBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/market");
  }, [router]);

  async function submit() {
    const operationScope = renderedFormScope;
    if (!mountedRef.current || activeFormScopeRef.current !== operationScope || submissionScopeRef.current === operationScope) return;
    // A native press queued before a refresh must not use the previous terms.
    const current = queryClient.getQueryData<typeof market.data>(listingKey)?.listings[0];
    if (!listing || current !== listing) return;
    if (listing.expiresAt && !(Date.parse(listing.expiresAt) > Date.now())) {
      setError(t("currentListingUnavailable"));
      return;
    }
    if (!user || !formIsValid) {
      setError(t("invalidTradeForm"));
      return;
    }
    // State disables the next render; the ref also blocks already queued taps.
    submissionScopeRef.current = operationScope;
    const submittingUserId = user.id;
    setError(null);
    setIsSubmitting(true);
    try {
      const response = await requestWithSession((tokens, requestLocale) => createMobileTrade(tokens, requestLocale, {
        feePolicyVersion: "buyer_seller_1pct_v1",
        listingId: listing.id,
        usdtAmount: numericValue(amount).toString(),
        receivingWalletAddress: walletAddress.trim(), receivingNetwork: chosenNetwork,
        ...(isCardless ? { bankName: withdrawalBank, cardlessWithdrawalCode: withdrawalCode, cardlessVerificationKind: verificationKind, cardlessVerificationValue: verificationValue, cardlessIlsAmount: cashAmount } : {}),
        paymentMethod,
        priceMode: mode === "offer" ? "buyer_offer" : "listing_price",
        offeredPrice: mode === "offer"
          ? canonicalOfferPrice
          : undefined,
        safetyAcknowledged,
      }));
      if (!mountedRef.current || activeFormScopeRef.current !== operationScope) return;
      const tradeQueryKey = ["mobile-trade", submittingUserId, response.trade.id, locale] as const;
      const initialDetail: MobileTradeDetailResponse = {
        requestId: response.requestId,
        trade: {
          ...response.trade,
          counterpartyDisplayName: listing.seller.displayName,
          receivingWalletAddress: walletAddress.trim(),
          timeline: [{
            type: mode === "offer" ? "price_offer_submitted" : "request_submitted",
            createdAt: response.trade.createdAt,
          }],
          messages: [],
          hasBuyerEvidence: false,
          hasSellerEvidence: false,
          deadlineAt: null,
          timeRemainingSeconds: null,
          hasOpenDispute: false,
          actions: {
            canAccept: false,
            canDecline: false,
            canCancel: true,
            canViewBankDetails: false,
            canMarkPaymentSent: false,
            canUploadPaymentEvidence: false,
            canConfirmFunds: false,
            canBeginRelease: false,
            canMarkUsdtSent: false,
            canUploadReleaseEvidence: false,
            canConfirmReceived: false,
            canCompleteFaceToFace: false,
            canOpenDispute: false,
            canSubmitReview: false,
            canRespondToReview: false,
          },
        },
      };
      queryClient.setQueryData(tradeQueryKey, initialDetail);
      void queryClient.invalidateQueries({ queryKey: tradeQueryKey, refetchType: "none" });
      void queryClient.invalidateQueries({ queryKey: ["mobile-trades"] });
      refreshMobileBuyerActions(queryClient, submittingUserId);
      router.replace({ pathname: "/trade/[requestId]", params: { requestId: response.trade.id } });
    } catch (caught) {
      if (mountedRef.current && activeFormScopeRef.current === operationScope) {
        if (caught instanceof MobileApiError && (
          caught.code === "ACTIVE_TRADE_EXISTS" || caught.code === "PURCHASE_REQUEST_ALREADY_SUBMITTED"
        )) {
          void queryClient.invalidateQueries({ queryKey: ["mobile-trades", submittingUserId] });
          refreshMobileBuyerActions(queryClient, submittingUserId);
          if (caught.code === "PURCHASE_REQUEST_ALREADY_SUBMITTED" && !caught.purchaseRequestId) {
            router.replace("/(tabs)/trades");
            return;
          }
          // The server can reject a queued purchase after another device wins the last slot.
          const buyerRequestConflict: MobileBuyerRequestConflict = caught.code === "ACTIVE_TRADE_EXISTS"
            ? { reason: "limit" }
            : { reason: "same_seller", requestId: caught.purchaseRequestId! };
          queryClient.setQueryData<typeof market.data>(listingKey, current => current && ({
            ...current,
            listings: current.listings.map(row => ({
              ...row,
              actions: { ...row.actions, canBuyNow: false, canMakeOffer: false, buyerRequestConflict },
            })),
          }));
          return;
        }
        setError(caught instanceof MobileApiError ? formatFinancialText(caught.message, usdIlsRate) : t("genericError"));
      }
    } finally {
      if (submissionScopeRef.current === operationScope) submissionScopeRef.current = null;
      if (mountedRef.current && activeFormScopeRef.current === operationScope) setIsSubmitting(false);
    }
  }

  if (market.isLoading || !user) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <ActivityIndicator accessibilityLabel={t("loading")} color={colors.gold} size="large" style={styles.loader} />
      </SafeAreaView>
    );
  }

  if (market.isError && !market.data) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.unavailable}>
          <Text accessibilityRole="alert" style={[styles.title, isRTL && styles.rtlText]}>
            {market.error instanceof Error ? market.error.message : t("genericError")}
          </Text>
          <GoldButton onPress={() => void market.refetch()}>{t("refresh")}</GoldButton>
          <GoldButton onPress={goBack} variant="outline">{t("back")}</GoldButton>
        </View>
      </SafeAreaView>
    );
  }

  if (!listing || listing.seller.isCurrentUser || !actionAllowed || !feasible) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.unavailable}>
          {conflict ? <BuyerRequestNotice conflict={conflict} replace /> : (
            <Text accessibilityRole="alert" style={[styles.title, isRTL && styles.rtlText]}>
              {listing?.seller.isCurrentUser ? t("ownListingTradeBlocked") : t("currentListingUnavailable")}
            </Text>
          )}
          <GoldButton onPress={goBack} variant="outline">{t("back")}</GoldButton>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.content}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Pressable accessibilityRole="button" disabled={isSubmitting} onPress={goBack} style={styles.backButton}>
          <Text style={styles.backLabel}>{isRTL ? "›" : "‹"} {t("back")}</Text>
        </Pressable>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={[styles.title, isRTL && styles.rtlText]}>{mode === "offer" ? t("offerTitle") : t("buyTitle")}</Text>
          <Text style={[styles.seller, isRTL && styles.rtlText]}>{listing.seller.displayName} · {chosenNetwork}</Text>
        </View>

        <View style={styles.priceCard}>
          <Text style={[styles.label, isRTL && styles.rtlText]}>{t("listingPrice")}</Text>
          <Text monetary style={[styles.price, isRTL && styles.rtlText]}>{formatCurrencyAmountAsUsd(listing.price, listing.currency, usdIlsRate, 4)}</Text>
        </View>

        <View style={styles.form}>
          <View style={styles.field}>
            <Text style={[styles.label, isRTL && styles.rtlText]}>{t("tradeAmount")}</Text>
            <MoneyInput
              accessibilityHint={`${t("amountHint")}: ${amountRange}`}
              accessibilityLabel={t("tradeAmount")}
              editable={!isSubmitting && !isCardless}
              inputMode="decimal"
              onChangeText={(value) => setAmount(normalizeTradeAmountInput(value))}
              placeholder={isCardless ? "—" : String(minimum)}
              placeholderTextColor={colors.textMuted}
              style={[styles.input, isRTL && styles.inputRtl]}
              value={amount}
            />
            <Text style={[styles.hint, isRTL && styles.rtlText]}>{t("amountHint")}: {amountRange}</Text>
            {!isCardless && Boolean(amount) && !withinRange ? (
              <View style={styles.field}>
                <Text accessibilityRole="alert" style={[styles.fieldError, isRTL && styles.rtlText]}>
                  {value < minimum
                    ? (locale === "ar" ? `الحد الأدنى لهذا العرض هو ${correctionText} USDT.` : `The minimum for this listing is ${correctionText} USDT.`)
                    : (locale === "ar" ? `الحد الأقصى المتاح هو ${correctionText} USDT.` : `The available maximum is ${correctionText} USDT.`)}
                </Text>
                <GoldButton variant="outline" disabled={isSubmitting} onPress={() => { setAmount(String(correction)); setError(null); }}>
                  {locale === "ar" ? `استخدم ${correctionText} USDT` : `Use ${correctionText} USDT`}
                </GoldButton>
              </View>
            ) : null}
          </View>

          {mode === "offer" ? (
            <View style={styles.field}>
              <Text style={[styles.label, isRTL && styles.rtlText]}>{t("offerPrice")}</Text>
              <MoneyInput
                accessibilityHint={`${t("priceOfferHint")} ${offerRangeUsd}`.trim()}
                accessibilityLabel={t("offerPrice")}
                editable={!isSubmitting}
                inputMode="decimal"
                onChangeText={(value) => setOfferedPrice(normalizeLocalizedDecimalInput(value, PRICE_INPUT_OPTIONS))}
                placeholder="0.00"
                placeholderTextColor={colors.textMuted}
                style={[styles.input, isRTL && styles.inputRtl]}
                value={offeredPrice}
              />
              <Text style={[styles.hint, isRTL && styles.rtlText]}>{t("priceOfferHint")} {offerRangeUsd}</Text>
            </View>
          ) : null}

          <View style={styles.field}>
            <Text style={[styles.label, isRTL && styles.rtlText]}>{t("selectPayment")}</Text>
            <View accessibilityRole="radiogroup" style={styles.options}>
              {listing.paymentMethods.map((method) => (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: paymentMethod === method, disabled: isSubmitting }}
                  disabled={isSubmitting}
                  key={method}
                  onPress={() => {
                    setPaymentMethod(method);
                    setSafetyAcknowledged(false);
                  }}
                  style={[styles.option, paymentMethod === method && styles.optionSelected]}
                >
                  <Text style={[styles.optionLabel, paymentMethod === method && styles.optionLabelSelected]}>
                    {mobilePaymentMethodLabel(method, locale)}
                  </Text>
                </Pressable>
              ))}
            </View>
            {paymentMethod && !paymentMethodAvailable ? (
              <Text accessibilityRole="alert" style={[styles.error, isRTL && styles.rtlText]}>
                {isRTL ? "غيّر البائع طرق الدفع المتاحة. اختر طريقة متاحة للمتابعة." : "The seller changed the available payment methods. Select an available method to continue."}
              </Text>
            ) : null}
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>{locale === "ar" ? "شبكة الاستلام (يراها البائع قبل القبول)" : "Receiving network (shown before seller accepts)"}</Text>
            {Array.from(new Set([listing.network, "TRC20", "BEP20"] as MobileSupportedNetwork[])).map((network) => <Pressable key={network} disabled={isSubmitting} onPress={() => { setReceivingNetwork(network); setWalletAddress(""); }} style={[styles.option, chosenNetwork === network && styles.optionSelected]} accessibilityRole="radio" accessibilityState={{ checked: chosenNetwork === network }}><Text style={styles.optionLabel}>{network}</Text></Pressable>)}
            <Text style={[styles.label, isRTL && styles.rtlText]}>{t("receivingWallet")} · {chosenNetwork}</Text>
            <TextInput
              accessibilityLabel={`${t("receivingWallet")} · ${chosenNetwork}`}
              accessibilityHint={walletGuidance}
              aria-invalid={walletIsInvalid}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isSubmitting}
              multiline
              onChangeText={setWalletAddress}
              placeholder={t("walletPlaceholder")}
              placeholderTextColor={colors.textMuted}
              style={[styles.input, styles.walletInput, walletIsInvalid && styles.inputInvalid, isRTL && styles.inputRtl]}
              value={walletAddress}
            />
            <Text style={[
              walletIsInvalid ? styles.fieldError : styles.hint,
              isRTL && styles.rtlText,
            ]}>
              {walletIsInvalid ? t("walletInvalidForNetwork") : walletGuidance}
            </Text>
          </View>

          {isCardless ? <View style={styles.field}>
            <Text style={styles.label}>{locale === "ar" ? "مبلغ السحب بمضاعفات 100 شيكل، يشمل عمولتك 1%" : "ATM cash total in ₪100 steps, including your 1% fee"}</Text>
            <MoneyInput accessibilityLabel="Withdrawal amount ILS" placeholder={cashRange || "ILS"} placeholderTextColor={colors.textMuted} keyboardType="number-pad" value={cashAmount} onChangeText={setCashAmount} style={styles.input} editable={!isSubmitting && Boolean(cashRange)} />
            {cashRange ? (
              <Text style={[cashAmount && !withinRange ? styles.fieldError : styles.hint, isRTL && styles.rtlText]}>
                {locale === "ar" ? `أدخل مبلغ السحب ${cashRange} لتبقى الكمية ضمن حدود العرض ${amountRange}.`
                  : `Enter ${cashRange} to stay within the seller’s limits of ${amountRange}.`}
              </Text>
            ) : (
              <Text accessibilityRole="alert" style={[styles.fieldError, isRTL && styles.rtlText]}>
                {locale === "ar" ? "لا يوجد مبلغ سحب ضمن حدود العرض بهذا السعر. جرّب سعرًا أو طريقة دفع أخرى." : "No ATM cash total fits these limits at this price. Try another price or payment method."}
              </Text>
            )}
            <Text style={styles.label}>{locale === "ar" ? "البنك الذي أصدرت منه رمز السحب *" : "Bank that issued your withdrawal code *"}</Text>
            <View accessibilityRole="radiogroup">
              {getCardlessWithdrawalBankOptions().map((bank) => (
                <Pressable key={bank.code} disabled={isSubmitting} accessibilityRole="radio" accessibilityState={{ checked: withdrawalBank === bank.name, disabled: isSubmitting }} onPress={() => setWithdrawalBank(bank.name)} style={[styles.option, withdrawalBank === bank.name && styles.optionSelected]}>
                  <Text style={styles.optionLabel}>{locale === "ar" ? bank.nameAr : bank.name}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.hint}>{locale === "ar" ? "سيظهر البنك للبائع ليعرف من أي صراف آلي يسحب المبلغ." : "The seller will see which bank’s ATM to visit."}</Text>
            <Text style={styles.label}>{locale === "ar" ? "جهّز السحب من البنك أولاً. البيانات مخفية حتى يقبل البائع." : "Prepare the bank withdrawal first. Details stay hidden until seller acceptance."}</Text>
            <TextInput accessibilityLabel={locale === "ar" ? "رمز السحب" : "Withdrawal code"} placeholder={locale === "ar" ? "رمز السحب" : "Withdrawal code"} placeholderTextColor={colors.textMuted} keyboardType="number-pad" maxLength={12} value={withdrawalCode} onChangeText={setWithdrawalCode} style={styles.input} editable={!isSubmitting} />
            {(["id_number", "date_of_birth"] as const).map((kind) => <Pressable key={kind} onPress={() => { setVerificationKind(kind); setVerificationValue(""); }} style={[styles.option, verificationKind === kind && styles.optionSelected]} accessibilityRole="radio" accessibilityState={{ checked: verificationKind === kind }}><Text style={styles.optionLabel}>{kind === "id_number" ? (locale === "ar" ? "رقم الهوية" : "ID number") : (locale === "ar" ? "تاريخ الميلاد" : "Date of birth")}</Text></Pressable>)}
            <TextInput accessibilityLabel={verificationKind === "date_of_birth" ? "DD/MM/YYYY" : "ID number"} placeholder={verificationKind === "date_of_birth" ? "DD/MM/YYYY" : (locale === "ar" ? "رقم الهوية" : "ID number")} placeholderTextColor={colors.textMuted} keyboardType={verificationKind === "date_of_birth" ? "default" : "number-pad"} value={verificationValue} onChangeText={setVerificationValue} style={styles.input} editable={!isSubmitting} />
          </View> : null}
          {isFaceToFace ? (
            <View style={styles.safetyCard}>
              <Text style={[styles.safetyTitle, isRTL && styles.rtlText]}>{t("faceSafetyTitle")}</Text>
              <Text style={[styles.safetyBody, isRTL && styles.rtlText]}>{t("faceSafetyBody")}</Text>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: safetyAcknowledged, disabled: isSubmitting }}
                disabled={isSubmitting}
                onPress={() => setSafetyAcknowledged((value) => !value)}
                style={[styles.checkRow, isRTL && styles.rowReverse]}
              >
                <View style={[styles.checkbox, safetyAcknowledged && styles.checkboxChecked]}>
                  <Text style={styles.checkmark}>{safetyAcknowledged ? "✓" : ""}</Text>
                </View>
                <Text style={[styles.checkLabel, isRTL && styles.rtlText]}>{t("acknowledgeSafety")}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        <View style={styles.totalCard}>
          <Text style={[styles.label, isRTL && styles.rtlText]}>{t("estimatedTotal")}</Text>
          <Text monetary style={[styles.total, isRTL && styles.rtlText]}>{formatFinancialNumber(buyerTotal, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {listing?.currency}</Text>
          {numericValue(amount) > 0 && Number(buyerTotal) <= 0 ? <Text style={styles.error}>{isRTL ? "زد الكمية حتى يبلغ إجمالي الدفع 0.01 على الأقل بعملة العرض." : "Increase the amount until the payment total is at least 0.01 in the listing currency."}</Text> : null}
          <Text style={[styles.fee, isRTL && styles.rtlText]}>
            {isRTL ? `قيمة الصفقة: ${formatFinancialNumber(tradeValue, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${listing?.currency} · عمولتك كمشتري (1٪): ${formatFinancialNumber(buyerFee, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${listing?.currency}` : `Trade value: ${formatFinancialNumber(tradeValue, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${listing?.currency} · Your buyer fee (1%): ${formatFinancialNumber(buyerFee, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${listing?.currency}`}
          </Text>
          <Text style={[styles.fee, isRTL && styles.rtlText]}>{t("feeIncluded")}</Text>
          <Text style={[styles.hint, isRTL && styles.rtlText]}>{t("serviceFeeNote")}</Text>
        </View>

        {error ? <Text accessibilityRole="alert" style={[styles.error, isRTL && styles.rtlText]}>{error}</Text> : null}
        <GoldButton disabled={!formIsValid} loading={isSubmitting} onPress={() => void submit()}>
          {mode === "offer" ? t("submitOffer") : t("submitBuy")}
        </GoldButton>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { backgroundColor: "transparent", flex: 1 },
  loader: { flex: 1 },
  content: { gap: spacing.lg, padding: spacing.lg, paddingBottom: spacing.hero },
  backButton: { alignSelf: "flex-start", justifyContent: "center", minHeight: 44, paddingHorizontal: spacing.sm },
  backLabel: { color: colors.goldBright, fontSize: typography.body, fontWeight: "800" },
  heading: { gap: spacing.sm },
  title: { color: colors.text, fontSize: typography.title, fontWeight: "900" },
  seller: { color: colors.textMuted, fontSize: typography.small },
  priceCard: { backgroundColor: "rgba(216, 180, 74, 0.10)", borderColor: colors.borderGold, borderRadius: radius.lg, borderWidth: 1, gap: spacing.xs, padding: spacing.lg },
  price: { color: colors.goldBright, fontSize: typography.title, fontWeight: "900" },
  form: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.lg, borderWidth: 1, gap: spacing.xl, padding: spacing.lg },
  field: { gap: spacing.sm },
  label: { color: colors.text, fontSize: typography.small, fontWeight: "800" },
  input: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, color: colors.text, fontSize: typography.body, minHeight: 52, paddingHorizontal: spacing.lg },
  inputRtl: { textAlign: "right", writingDirection: "rtl" },
  inputInvalid: { borderColor: colors.danger },
  walletInput: { minHeight: 82, paddingTop: spacing.md, textAlignVertical: "top" },
  hint: { color: colors.textMuted, fontSize: typography.caption, lineHeight: 17 },
  fieldError: { color: colors.danger, fontSize: typography.small, lineHeight: 20 },
  options: { gap: spacing.sm },
  option: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, minHeight: 46, justifyContent: "center", paddingHorizontal: spacing.md },
  optionSelected: { backgroundColor: "rgba(216, 180, 74, 0.12)", borderColor: colors.gold },
  optionLabel: { color: colors.textMuted, fontSize: typography.small, fontWeight: "700" },
  optionLabelSelected: { color: colors.goldBright },
  safetyCard: { backgroundColor: "rgba(231, 184, 75, 0.08)", borderColor: colors.warning, borderRadius: radius.md, borderWidth: 1, gap: spacing.sm, padding: spacing.md },
  safetyTitle: { color: colors.warning, fontSize: typography.body, fontWeight: "900" },
  safetyBody: { color: colors.textMuted, fontSize: typography.small, lineHeight: 20 },
  checkRow: { alignItems: "center", flexDirection: "row", gap: spacing.md },
  rowReverse: { flexDirection: "row-reverse" },
  checkbox: { alignItems: "center", borderColor: colors.borderGold, borderRadius: 6, borderWidth: 1, height: 24, justifyContent: "center", width: 24 },
  checkboxChecked: { backgroundColor: colors.gold, borderColor: colors.gold },
  checkmark: { color: colors.background, fontSize: typography.body, fontWeight: "900" },
  checkLabel: { color: colors.text, flex: 1, fontSize: typography.small, lineHeight: 20 },
  totalCard: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.lg, borderWidth: 1, gap: spacing.sm, padding: spacing.lg },
  total: { color: colors.goldBright, fontSize: typography.title, fontWeight: "900" },
  fee: { color: colors.commissionNotice, fontSize: typography.small, fontWeight: "700", lineHeight: 22 },
  error: { color: colors.danger, fontSize: typography.small, lineHeight: 20 },
  unavailable: { flex: 1, gap: spacing.lg, justifyContent: "center", padding: spacing.xl },
  rtlText: { textAlign: "right", writingDirection: "rtl" },
});
