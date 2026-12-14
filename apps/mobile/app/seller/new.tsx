import { MoneyInput } from "../../src/components/money-input";
import { BrandedText as Text } from "../../src/components/branded-text";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Pressable, StyleSheet, TextInput, View } from "react-native";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import * as Crypto from "expo-crypto";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MobileSellerListingCreateRequest, MobileSellerListingUpdateRequest, MobileSupportedNetwork } from "@alpha-traders/contracts";
import { MINIMUM_LISTING_USDT, effectiveListingMinimum, getCardlessCashAmountOptions, normalizeListingPrice, getListingBankSelectionLimit, sellerFeeResponsibilityNotice, isFxPairUsable, maximumIlsListingPrice, listingMaximumTracksAvailableAmount } from "@alpha-traders/contracts";
import { colors, radius, spacing, typography } from "@alpha-traders/design-tokens";
import {
  createMobileSellerListing,
  deleteMobileSellerListing,
  getMobileSellerBankAccounts,
  getMobileSellerListing,
  updateMobileSellerListing,
} from "../../src/api/mobile-api";
import { useAuth } from "../../src/auth/auth-context";
import { canUseSellerTools } from "../../src/auth/seller-access";
import { GoldButton } from "../../src/components/gold-button";
import { NativePageShell } from "../../src/components/native-page-shell";
import { listingStatusKey } from "../../src/i18n/messages";
import { useLocale } from "../../src/i18n/locale-context";
import {
  financialNumber,
  formatFinancialNumber,
  formatFinancialText,
  formatUsd,
  priceForUsdInput,
  currencyPriceFromUsdInput,
} from "../../src/finance/financial-display";
import { useUsdDisplayReference } from "../../src/finance/use-usd-display-rate";

const NETWORKS: MobileSupportedNetwork[] = ["TRC20", "ERC20", "BEP20", "SOL"];
const PAYMENT_METHODS = [
  "Bank Transfer",
  "Face-to-Face (Meet in Person)",
  "Cardless ATM Withdrawal",
] as const;
const BANKS = [
  ["Bank Leumi", "بنك لئومي"],
  ["Bank Hapoalim", "بنك هبوعليم"],
  ["Mizrahi-Tefahot", "بنك مزراحي طفحوت"],
  ["Discount", "بنك ديسكونت"],
  ["First International", "البنك الدولي الأول"],
  ["Yahav", "بنك ياهف"],
  ["Mercantile", "بنك مركنتيل"],
  ["Massad", "بنك مساد"],
  ["Jerusalem", "بنك القدس"],
  ["ONE ZERO", "بنك ONE ZERO"],
] as const;
const CHANGE_REASONS: MobileSellerListingUpdateRequest["changeReason"][] = [
  "Changed available balance",
  "Price updated",
  "Network issue",
  "Personal reason",
  "Other",
];

function cleanNumber(value: string) {
  return value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
}

function optionLabel(method: typeof PAYMENT_METHODS[number], isAr: boolean) {
  if (!isAr) return method;
  if (method === "Bank Transfer") return "تحويل بنكي";
  if (method === "Cardless ATM Withdrawal") return "سحب بلا بطاقة";
  return "لقاء شخصي";
}

export default function NewSellerListingScreen() {
  const params = useLocalSearchParams<{ listingId?: string | string[] }>();
  const listingId = Array.isArray(params.listingId) ? params.listingId[0] ?? "" : params.listingId ?? "";
  const isEditing = Boolean(listingId);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { status, user, requestWithSession } = useAuth();
  const { locale, isRTL, t } = useLocale();
  const { rate: usdIlsRate, available: marketReferenceAvailable, quote: marketQuote } = useUsdDisplayReference();
  const isAr = locale === "ar";
  const canSell = canUseSellerTools(user);
  const [availableAmount, setAvailableAmount] = useState("");
  const [price, setPrice] = useState("");
  const [priceEdited, setPriceEdited] = useState(false);
  const [minimumTrade, setMinimumTrade] = useState(String(MINIMUM_LISTING_USDT));
  const [maximumTrade, setMaximumTrade] = useState("");
  const [maximumTradeFollowsAmount, setMaximumTradeFollowsAmount] = useState(true);
  const [network, setNetwork] = useState<MobileSupportedNetwork>("TRC20");
  const [paymentMethods, setPaymentMethods] = useState<string[]>([]);
  const [banks, setBanks] = useState<string[]>([]);
  const [bankAccountId, setBankAccountId] = useState("");
  const [sellerDescription, setSellerDescription] = useState("");
  const [responseTime, setResponseTime] = useState("5 min");
  const [acceptedCommission, setAcceptedCommission] = useState(false);
  const [changeReason, setChangeReason] = useState<MobileSellerListingUpdateRequest["changeReason"]>("Changed available balance");
  const [changeExplanation, setChangeExplanation] = useState("");
  const [error, setError] = useState("");
  const initializedListingRef = useRef("");
  const publishAttemptRef = useRef<{ signature: string; id: string } | null>(null);

  const bankAccountsQuery = useQuery({
    enabled: status === "authenticated" && canSell,
    queryKey: ["mobile-seller-bank-accounts", user?.id ?? "anonymous", locale],
    queryFn: ({ signal }) => requestWithSession((tokens, requestLocale) =>
      getMobileSellerBankAccounts(tokens, requestLocale, signal)),
    staleTime: 30_000,
  });
  const listingQuery = useQuery({
    enabled: status === "authenticated" && canSell && isEditing,
    queryKey: ["mobile-seller-listing", user?.id ?? "anonymous", listingId, locale],
    queryFn: ({ signal }) => requestWithSession((tokens, requestLocale) =>
      getMobileSellerListing(tokens, requestLocale, listingId, signal)),
  });

  useEffect(() => {
    const listing = listingQuery.data?.listing;
    if (!marketReferenceAvailable || !listing || initializedListingRef.current === listing.id) return;
    initializedListingRef.current = listing.id;
    setAvailableAmount(formatFinancialNumber(listing.availableAmount, { maximumFractionDigits: 6 }));
    setPrice(priceForUsdInput(listing.price, listing.currency, usdIlsRate));
    setPriceEdited(false);
    setMinimumTrade(formatFinancialNumber(effectiveListingMinimum(listing.minimumTrade) ?? listing.minimumTrade, { maximumFractionDigits: 6 }));
    setMaximumTrade(formatFinancialNumber(listing.maximumTrade, { maximumFractionDigits: 6 }));
    setMaximumTradeFollowsAmount(listingMaximumTracksAvailableAmount(listing));
    setNetwork(listing.network);
    setPaymentMethods([...listing.paymentMethods]);
    setBanks(listing.bankName?.split(",").map((bank) => bank.trim()).filter(Boolean) ?? []);
    setBankAccountId(listing.bankAccountId ?? "");
    setSellerDescription(listing.sellerDescription);
    setResponseTime(listing.responseTime);
    setAcceptedCommission(true);
  }, [listingQuery.data?.listing, usdIlsRate, marketReferenceAvailable]);
  const requiresBankSelection = paymentMethods.includes("Bank Transfer")
    || paymentMethods.includes("Cardless ATM Withdrawal");
  const bankLimit = getListingBankSelectionLimit(paymentMethods);
  const requiresPayoutAccount = paymentMethods.includes("Bank Transfer");
  const selectedPayoutAccount = bankAccountsQuery.data?.bankAccounts.find((account) => account.id === bankAccountId);

  const payload = useMemo<MobileSellerListingCreateRequest>(() => ({
    availableAmount: financialNumber(availableAmount).toString(),
    // Refreshing FX must not silently reprice an existing ILS listing.
    price: isEditing && !priceEdited && listingQuery.data?.listing.currency === "ILS"
      ? listingQuery.data.listing.price
      : currencyPriceFromUsdInput(price, "ILS", usdIlsRate),
    currency: "ILS",
    network,
    paymentMethods,
    bankAccountId: requiresPayoutAccount ? bankAccountId : undefined,
    bankName: requiresBankSelection ? banks.join(", ") : undefined,
    minimumTrade: financialNumber(minimumTrade).toString(),
    maximumTrade: financialNumber(maximumTrade).toString(),
    sellerDescription,
    responseTime,
    expirationHours: 24,
    acceptedCommissionPolicy: acceptedCommission,
  }), [acceptedCommission, availableAmount, bankAccountId, banks, maximumTrade, minimumTrade, network, paymentMethods, price, requiresBankSelection, requiresPayoutAccount, responseTime, sellerDescription, usdIlsRate, isEditing, priceEdited, listingQuery.data?.listing]);
  const maximumListingPrice = marketReferenceAvailable ? maximumIlsListingPrice(usdIlsRate) : 0;

  const atmUnavailable = useMemo(() => {
    if (!payload.paymentMethods.includes("Cardless ATM Withdrawal")) return false;
    const rate = normalizeListingPrice(payload.price);
    const cap = Math.min(Number(payload.maximumTrade), Number(payload.availableAmount));
    if (!rate || !(cap > 0) || Number(payload.minimumTrade) > cap) return false;
    return getCardlessCashAmountOptions(rate, payload.minimumTrade, cap, true, true).length === 0;
  }, [payload]);
  const atmOnlyBlocked = atmUnavailable && paymentMethods.length === 1;

  const mutation = useMutation({
    mutationFn: () => {
      if (isEditing) {
        return requestWithSession((tokens, requestLocale) => updateMobileSellerListing(tokens, requestLocale, listingId, {
          ...payload,
          changeReason,
          changeExplanation: changeExplanation.trim(),
        }));
      }
      const signature = JSON.stringify([user?.id, payload]);
      if (publishAttemptRef.current?.signature !== signature) {
        publishAttemptRef.current = { signature, id: Crypto.randomUUID() };
      }
      const publication = { ...payload, clientOperationId: publishAttemptRef.current.id };
      return requestWithSession((tokens, requestLocale) => createMobileSellerListing(tokens, requestLocale, publication));
    },
    onSuccess: async ({ listing }) => {
      publishAttemptRef.current = null;
      const isPublished = listing.status === "active" && listing.approvalStatus === "approved";
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["mobile-seller-listings"] }),
        queryClient.invalidateQueries({ queryKey: ["mobile-marketplace"] }),
        queryClient.invalidateQueries({ queryKey: ["mobile-marketplace-listing"] }),
        queryClient.invalidateQueries({ queryKey: ["mobile-seller-listing"] }),
      ]);
      Alert.alert(
        isEditing ? (isAr ? "تم تحديث العرض" : "Listing updated")
          : isPublished ? (isAr ? "تم نشر العرض" : "Listing published") : (isAr ? "تم حفظ العرض" : "Listing saved"),
        isPublished
          ? (isAr ? "تم نشر عرضك في السوق." : "Your listing is live in the marketplace.")
          : (isAr ? `حالة عرضك الحالية: ${t(listingStatusKey(listing.status))}.` : `Current listing status: ${t(listingStatusKey(listing.status))}.`),
        [{ text: isAr ? "فتح مساحة البائع" : "Open seller workspace", onPress: () => router.replace("/(tabs)/seller") }],
      );
    },
    onError: (mutationError) => setError(mutationError instanceof Error ? formatFinancialText(mutationError.message, usdIlsRate) : (isAr ? "تعذّر حفظ العرض." : "The listing could not be saved.")),
  });
  const deleteMutation = useMutation({
    mutationFn: () => requestWithSession((tokens, requestLocale) => deleteMobileSellerListing(tokens, requestLocale, listingId, {
      changeReason,
      changeExplanation: changeExplanation.trim(),
    })),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["mobile-seller-listings"] }),
        queryClient.invalidateQueries({ queryKey: ["mobile-marketplace"] }),
      ]);
      router.replace("/(tabs)/seller");
    },
    onError: (mutationError) => setError(mutationError instanceof Error ? mutationError.message : (isAr ? "تعذر حذف العرض." : "The listing could not be removed.")),
  });

  if (status !== "authenticated" || !user) return <Redirect href="/(public)/login" />;
  if (!canSell) return <Redirect href="/seller-application" />;

  function toggleMethod(method: typeof PAYMENT_METHODS[number]) {
    setPaymentMethods((current) => current.includes(method)
      ? current.filter((item) => item !== method)
      : [...current, method]);
    setError("");
  }

  function toggleBank(bank: string) {
    if (!banks.includes(bank) && banks.length >= bankLimit) {
      setError(isAr ? `اختر حتى ${bankLimit} بنوك. أزل أحد البنوك لتغييره.` : `Choose up to ${bankLimit} banks. Remove one to change your selection.`);
      return;
    }
    setBanks(current => current.includes(bank) ? current.filter(item => item !== bank) : [...current, bank]);
    setError("");
  }

  function validateAndSubmit() {
    if (!marketReferenceAvailable || !isFxPairUsable(marketQuote)) { setError(isAr ? "بانتظار سعر USD/ILS محدّث" : "Waiting for a fresh USD/ILS quote"); return; }
    if (financialNumber(payload.price) > maximumListingPrice) {
      setError(isAr ? `أقصى سعر للعرض: ₪${maximumListingPrice.toFixed(2)}` : `Maximum listing price: ₪${maximumListingPrice.toFixed(2)}`);
      return;
    }
    const amount = financialNumber(availableAmount);
    const listingPrice = financialNumber(price);
    const minimum = financialNumber(minimumTrade);
    const maximum = financialNumber(maximumTrade);
    const payoutIncluded = !selectedPayoutAccount || banks.includes(selectedPayoutAccount.bankName);
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(listingPrice) || listingPrice <= 0) {
      setError(isAr ? "أدخل كمية USDT وسعرًا صالحين." : "Enter a valid USDT amount and price.");
      return;
    }
    if (amount < MINIMUM_LISTING_USDT || minimum < MINIMUM_LISTING_USDT || maximum < MINIMUM_LISTING_USDT) {
      setError(isAr ? `الحد الأدنى للعرض وللصفقة هو ${MINIMUM_LISTING_USDT} USDT.` : `Listings and trades must be at least ${MINIMUM_LISTING_USDT} USDT.`);
      return;
    }
    if (!Number.isFinite(minimum) || minimum < 0 || !Number.isFinite(maximum) || maximum <= 0 || maximum < minimum || maximum > amount) {
      setError(isAr ? "تحقق من الحد الأدنى والأقصى للصفقة." : "Check the minimum and maximum trade amounts.");
      return;
    }
    if (atmOnlyBlocked) return;
    if (!paymentMethods.length) {
      setError(isAr ? "اختر طريقة دفع واحدة على الأقل." : "Choose at least one payment method.");
      return;
    }
    if (requiresBankSelection && (!banks.length || banks.length > bankLimit)) {
      setError(isAr ? `اختر من بنك واحد إلى ${bankLimit} بنوك مدعومة.` : `Choose between one and ${bankLimit} supported banks.`);
      return;
    }
    if (requiresPayoutAccount && (!bankAccountId || !payoutIncluded)) {
      setError(isAr ? "اختر حساب الاستلام وتأكد أن بنكه ضمن البنوك المدعومة." : "Choose a payout account and include its bank in the supported banks.");
      return;
    }
    if (!isEditing && !acceptedCommission) {
      setError(isAr ? "يجب الموافقة على سياسة العمولة: 1% على المشتري + 1% على البائع = 2% إجمالاً." : "You must accept the commission policy: 1% buyer + 1% seller = 2% total.");
      return;
    }
    if (isEditing && changeExplanation.trim().length < 5) {
      setError(isAr ? "اختر سببًا وأضف شرحًا من 5 أحرف على الأقل." : "Choose a reason and add an explanation of at least 5 characters.");
      return;
    }
    setError("");
    mutation.mutate();
  }

  function requestDelete() {
    if (changeExplanation.trim().length < 5) {
      setError(isAr ? "اختر سببًا وأضف شرحًا من 5 أحرف على الأقل قبل الحذف." : "Choose a reason and add an explanation of at least 5 characters before removing the listing.");
      return;
    }
    Alert.alert(
      isAr ? "حذف العرض؟" : "Remove listing?",
      isAr ? "سيُغلق العرض ويُحفظ السبب في سجل المراجعة." : "The listing will be closed and the reason retained in the audit trail.",
      [
        { text: isAr ? "إلغاء" : "Cancel", style: "cancel" },
        { text: isAr ? "حذف" : "Remove", style: "destructive", onPress: () => deleteMutation.mutate() },
      ],
    );
  }

  return (
    <NativePageShell
      authenticated
      title={isEditing ? (isAr ? "تعديل العرض" : "Edit Listing") : (isAr ? "إنشاء عرض" : "Create Listing")}
      subtitle={isEditing
        ? (isAr ? "حدّث تفاصيل عرضك." : "Update your listing details.")
        : (isAr ? "حدّد الكمية والسعر وطرق الدفع." : "Set your amount, price, and payment methods.")}
    >
      {isEditing && listingQuery.isLoading ? <Text style={styles.helper}>{isAr ? "جارٍ تحميل العرض..." : "Loading listing..."}</Text> : null}
      <View style={styles.form}>
        <View style={styles.field}>
          <Text style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "كمية USDT المتاحة *" : "Available USDT *"}</Text>
          <MoneyInput
            keyboardType="decimal-pad"
            onChangeText={(value) => {
              const next = cleanNumber(value);
              setAvailableAmount(next);
              if (maximumTradeFollowsAmount) setMaximumTrade(next);
              setError("");
            }}
            placeholder="1,000"
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.gold}
            style={[styles.input, isRTL && styles.rtlInput]}
            value={availableAmount}
          />
        </View>
        <View style={styles.field}>
          <Text style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "السعر لكل USDT بالدولار *" : "Price per USDT (USD) *"}</Text>
          <MoneyInput keyboardType="decimal-pad" onChangeText={(value) => { setPrice(cleanNumber(value)); setPriceEdited(true); setError(""); }} placeholder="1.05" placeholderTextColor={colors.textMuted} selectionColor={colors.gold} style={[styles.input, isRTL && styles.rtlInput]} value={price} />
          {marketReferenceAvailable ? <Text style={[styles.helper, isRTL && styles.rtlText]}>
            {isAr ? "مرجع USD/ILS" : "USD/ILS reference"}: ₪{usdIlsRate.toFixed(5)} · {isAr ? "أقصى سعر للعرض" : "Maximum listing price"}: ₪{maximumListingPrice.toFixed(2)}
          </Text> : null}
          {marketReferenceAvailable && price ? <Text style={[styles.helper, isRTL && styles.rtlText]}>{isAr ? "سعر العرض بالشيكل" : "Listing price in ILS"}: ₪{payload.price}</Text> : null}
          {availableAmount && price ? <Text style={[styles.helper, isRTL && styles.rtlText]}>{isAr ? "القيمة الإجمالية" : "Live total"}: {formatUsd(financialNumber(availableAmount) * financialNumber(price))}</Text> : null}
        </View>
        <Text style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "الشبكة *" : "Network *"}</Text>
        <View style={[styles.options, isRTL && styles.rowReverse]}>
          {NETWORKS.map((item) => <Option key={item} label={item} selected={network === item} onPress={() => setNetwork(item)} />)}
        </View>
        <Text style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "طرق الدفع *" : "Payment methods *"}</Text>
        <View style={styles.optionColumn}>
          {PAYMENT_METHODS.map((method) => <Option key={method} label={optionLabel(method, isAr)} selected={paymentMethods.includes(method)} onPress={() => toggleMethod(method)} />)}
        </View>
        <View style={[styles.doubleRow, isRTL && styles.rowReverse]}>
          <View style={styles.flexField}>
            <Text monetary style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "أدنى صفقة *" : "Minimum trade *"}</Text>
            <MoneyInput keyboardType="decimal-pad" onChangeText={(value) => { setMinimumTrade(cleanNumber(value)); setError(""); }} placeholder={String(MINIMUM_LISTING_USDT)} placeholderTextColor={colors.textMuted} selectionColor={colors.gold} style={[styles.input, isRTL && styles.rtlInput]} value={minimumTrade} />
          </View>
          <View style={styles.flexField}>
            <Text monetary style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "أقصى صفقة *" : "Maximum trade *"}</Text>
            <MoneyInput keyboardType="decimal-pad" onChangeText={(value) => {
              const maximumTrade = cleanNumber(value);
              setMaximumTrade(maximumTrade);
              setMaximumTradeFollowsAmount(listingMaximumTracksAvailableAmount({ availableAmount, maximumTrade }));
              setError("");
            }} placeholder="1,000" placeholderTextColor={colors.textMuted} selectionColor={colors.gold} style={[styles.input, isRTL && styles.rtlInput]} value={maximumTrade} />
          </View>
        </View>
        {atmUnavailable ? (
          <Text accessibilityRole="alert" style={[styles.warning, isRTL && styles.rtlText]}>
            {atmOnlyBlocked
              ? (isAr ? "لا يوجد مبلغ سحب بمضاعفات 100 شيكل يناسب حدودك بعد عمولة المشتري 1%. عدّل الحدود أو أضف طريقة دفع أخرى." : "No ₪100 withdrawal step fits your limits after the 1% buyer fee. Adjust the limits or add another payment method.")
              : (isAr ? "لا يوجد مبلغ سحب يناسب حدودك بهذا السعر بعد عمولة المشتري 1%. تبقى طرق الدفع الأخرى متاحة." : "No ATM withdrawal fits your limits at this price after the 1% buyer fee. Other payment methods remain available.")}
          </Text>
        ) : null}
        {requiresBankSelection ? (
          <View style={styles.subsection}>
            <Text style={[styles.label, isRTL && styles.rtlText]}>{isAr ? `البنوك المدعومة (حتى ${bankLimit}) *` : `Supported banks (up to ${bankLimit}) *`}</Text>
            <View style={styles.optionColumn}>
              {BANKS.map(([english, arabic]) => <Option key={english} label={isAr ? arabic : english} selected={banks.includes(english)} onPress={() => toggleBank(english)} />)}
            </View>
          </View>
        ) : null}
        {requiresPayoutAccount ? (
          <View style={styles.subsection}>
            <Text style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "حساب استلام الدفع *" : "Payout bank account *"}</Text>
            {bankAccountsQuery.data?.bankAccounts.length ? (
              <View style={styles.optionColumn}>
                {bankAccountsQuery.data.bankAccounts.map((account) => (
                  <Option
                    key={account.id}
                    label={`${account.bankName} · ${account.maskedAccountNumber}${account.isDefault ? (isAr ? " · افتراضي" : " · Default") : ""}`}
                    selected={bankAccountId === account.id}
                    onPress={() => {
                      if (!banks.includes(account.bankName) && banks.length >= bankLimit) {
                        setError(isAr ? "أزل أحد البنوك لإضافة بنك حساب الاستلام." : "Remove one supported bank to add this payout bank.");
                        return;
                      }
                      setBankAccountId(account.id);
                      if (!banks.includes(account.bankName)) setBanks(current => [...current, account.bankName]);
                      setError("");
                    }}
                  />
                ))}
              </View>
            ) : (
              <>
                <Text style={[styles.warning, isRTL && styles.rtlText]}>{isAr ? "أضف حسابًا بنكيًا قبل نشر عرض تحويل بنكي." : "Add a bank account before publishing a bank-transfer listing."}</Text>
                <GoldButton onPress={() => router.push("/seller/bank-accounts")} variant="outline">{isAr ? "إدارة الحسابات البنكية" : "Manage bank accounts"}</GoldButton>
              </>
            )}
          </View>
        ) : null}
        <View style={styles.field}>
          <Text style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "وقت الاستجابة" : "Response time"}</Text>
          <TextInput maxLength={100} onChangeText={setResponseTime} placeholder="5 min" placeholderTextColor={colors.textMuted} selectionColor={colors.gold} style={[styles.input, isRTL && styles.rtlInput]} value={responseTime} />
        </View>
        <View style={styles.field}>
          <Text style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "وصف البائع (اختياري)" : "Seller description (optional)"}</Text>
          <TextInput maxLength={2000} multiline onChangeText={setSellerDescription} placeholder={isAr ? "أخبر المشترين عن شروطك" : "Tell buyers about your terms"} placeholderTextColor={colors.textMuted} selectionColor={colors.gold} style={[styles.input, styles.textarea, isRTL && styles.rtlInput]} textAlignVertical="top" value={sellerDescription} />
        </View>
        {isEditing ? (
          <View style={styles.subsection}>
            <Text style={[styles.label, isRTL && styles.rtlText]}>{isAr ? "سبب التعديل *" : "Reason for change *"}</Text>
            <View style={styles.optionColumn}>
              {CHANGE_REASONS.map((reason) => <Option key={reason} label={reason} selected={changeReason === reason} onPress={() => setChangeReason(reason)} />)}
            </View>
            <TextInput
              maxLength={500}
              multiline
              onChangeText={(value) => { setChangeExplanation(value); setError(""); }}
              placeholder={isAr ? "اشرح سبب التعديل" : "Explain why this listing is changing"}
              placeholderTextColor={colors.textMuted}
              selectionColor={colors.gold}
              style={[styles.input, styles.textarea, isRTL && styles.rtlInput]}
              textAlignVertical="top"
              value={changeExplanation}
            />
          </View>
        ) : (
          <Pressable onPress={() => { setAcceptedCommission((value) => !value); setError(""); }} style={[styles.commission, isRTL && styles.rowReverse]}>
            <View style={[styles.checkbox, acceptedCommission && styles.checkboxSelected]}><Text style={styles.check}>{acceptedCommission ? "✓" : ""}</Text></View>
            <View style={styles.commissionCopy}>
              <Text style={[styles.commissionTitle, isRTL && styles.rtlText]}>{isAr ? "1% على المشتري + 1% على البائع = 2% إجمالاً" : "1% buyer + 1% seller = 2% total"}</Text>
              <Text style={[styles.helper, { color: colors.commissionNotice }, isRTL && styles.rtlText]}>{sellerFeeResponsibilityNotice(locale)}</Text>
            </View>
          </Pressable>
        )}
        {error ? <Text accessibilityRole="alert" style={[styles.error, isRTL && styles.rtlText]}>{error}</Text> : null}
        <Text style={[styles.reference, isRTL && styles.rtlText]}>{marketReferenceAvailable ? `USD / ILS: ₪${usdIlsRate.toFixed(5)}` : (isAr ? "بانتظار سعر USD/ILS محدّث" : "Waiting for a fresh USD/ILS quote")}</Text>
        <GoldButton disabled={atmOnlyBlocked || !marketReferenceAvailable || (isEditing && !listingQuery.data)} loading={mutation.isPending} onPress={validateAndSubmit}>
          {isEditing ? (isAr ? "حفظ التعديلات" : "Save changes") : (isAr ? "نشر العرض" : "Publish listing")}
        </GoldButton>
        {isEditing ? (
          <GoldButton disabled={mutation.isPending} loading={deleteMutation.isPending} onPress={requestDelete} variant="outline">
            {isAr ? "حذف العرض" : "Remove listing"}
          </GoldButton>
        ) : null}
      </View>
    </NativePageShell>
  );
}

function Option({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={({ pressed }) => [styles.option, selected && styles.optionSelected, pressed && styles.pressed]}>
      <Text style={[styles.optionText, selected && styles.optionTextSelected]}>{selected ? "✓ " : ""}{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  form: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.lg, borderWidth: 1, gap: spacing.lg, padding: spacing.lg },
  field: { gap: spacing.sm },
  flexField: { flex: 1, gap: spacing.sm, minWidth: 130 },
  label: { color: colors.text, fontSize: typography.small, fontWeight: "900" },
  input: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, color: colors.text, fontSize: typography.body, minHeight: 50, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  textarea: { minHeight: 110 },
  options: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  optionColumn: { gap: spacing.sm },
  option: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, minHeight: 46, justifyContent: "center", paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  optionSelected: { backgroundColor: "rgba(41,121,255,0.13)", borderColor: "#6CAEFF" },
  optionText: { color: colors.textMuted, fontSize: typography.small, fontWeight: "700" },
  optionTextSelected: { color: colors.text },
  doubleRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  subsection: { backgroundColor: "rgba(0,0,0,0.25)", borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, gap: spacing.md, padding: spacing.md },
  helper: { color: colors.textMuted, fontSize: typography.caption, lineHeight: 18 },
  warning: { color: colors.warning, fontSize: typography.small, lineHeight: 20 },
  commission: { alignItems: "flex-start", backgroundColor: "rgba(216,180,74,0.08)", borderColor: colors.borderGold, borderRadius: radius.md, borderWidth: 1, flexDirection: "row", gap: spacing.md, padding: spacing.md },
  checkbox: { alignItems: "center", borderColor: colors.borderGold, borderRadius: 5, borderWidth: 1, height: 24, justifyContent: "center", width: 24 },
  checkboxSelected: { backgroundColor: colors.gold },
  check: { color: colors.background, fontWeight: "900" },
  commissionCopy: { flex: 1, gap: spacing.xs },
  commissionTitle: { color: colors.commissionNotice, fontSize: typography.small, fontWeight: "900" },
  reference: { color: colors.textMuted, fontSize: typography.small, lineHeight: 20 },
  error: { color: colors.danger, fontSize: typography.small, fontWeight: "700", lineHeight: 20 },
  pressed: { opacity: 0.72 },
  rowReverse: { flexDirection: "row-reverse" },
  rtlInput: { textAlign: "right", writingDirection: "rtl" },
  rtlText: { textAlign: "right", writingDirection: "rtl" },
});
