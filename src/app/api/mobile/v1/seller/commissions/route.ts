import { NextRequest } from "next/server";
import { isCommissionRecipientCutoverActive } from "@/lib/commission-tron-storage";
import {
  getSellerCommissionStatus,
  submitSellerCommissionWalletPayment,
} from "@/lib/alpha-exchange-store";
import {
  COMMISSION_NETWORKS,
  resolveCommissionWalletForNetwork,
  type CommissionNetworkId,
} from "@/lib/commission-config";
import { requireMobileApiUser } from "@/lib/mobile-api-auth";
import {
  createMobileRequestId,
  mobileError,
  mobileJson,
  parseMobileClientMetadata,
  readMobileJsonBody,
  resolveMobileLocale,
} from "@/lib/mobile-api";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import { logEvent } from "@/lib/structured-logging";
import { compareMobileAppVersions } from "@/lib/mobile-version-policy";
import { hasRole } from "@/lib/roles";

const RESOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const TRON_TX_ID_PATTERN = /^[A-Fa-f0-9]{64}$/;
const EXACT_COMMISSION_AMOUNT_MIN_APP_VERSION = "1.2.0";

function isCommissionNetwork(value: string): value is CommissionNetworkId {
  return value === "TRC20" || value === "BEP20";
}

function paymentNetworks(checkoutRequired: boolean, locale: string) {
  return COMMISSION_NETWORKS.map((network) => {
    if (checkoutRequired) return {
      network: network.id, label: network.label, available: false,
      error: locale === "ar" ? "افتح صفحة دفع العمولات على موقع Alpha Traders لعرض تعليمات هذه الفاتورة."
        : "Open Seller Commission Checkout on the Alpha Traders website for this invoice’s payment instructions.",
    };
    const resolved = resolveCommissionWalletForNetwork(network.id);
    return resolved.available
      ? {
          network: network.id,
          label: network.label,
          available: true,
          walletAddress: resolved.walletAddress,
        }
      : {
          network: network.id,
          label: network.label,
          available: false,
          error: resolved.error,
        };
  });
}

async function responsePayload(sellerId: string, locale: string) {
  const [status, retired] = await Promise.all([getSellerCommissionStatus(sellerId), isCommissionRecipientCutoverActive()]);
  return {
    status: status.status,
    pendingCount: status.pendingCount,
    legacyPaymentInstructionsRetired: retired,
    checkoutPath: "/" + (locale === "ar" ? "ar" : "en") + "/seller/commission-checkout",
    totalAmountDue: status.totalAmountDue,
    // `amountDue` existed before exact per-payment suffixes were introduced.
    // Keep old installed clients safe by returning the exact transfer amount
    // in that field as well as the new explicit `paymentAmountDue` field.
    payableRecords: status.payableRecords.map((record) => ({
      ...record,
      amountDue: record.paymentAmountDue ?? record.amountDue,
    })),
    paymentNetworks: paymentNetworks(retired || status.payableRecords.some(record => record.onchainCheckoutRequired === true), locale),
  };
}

async function requireSeller(request: NextRequest, requestId: string) {
  const locale = resolveMobileLocale(request);
  const metadata = parseMobileClientMetadata(request);
  if (!metadata) return { response: mobileError("DEVICE_HEADERS_REQUIRED", requestId, locale, 400) };
  const versionComparison = compareMobileAppVersions(metadata.appVersion, EXACT_COMMISSION_AMOUNT_MIN_APP_VERSION);
  if (versionComparison === null || versionComparison < 0) {
    return { response: mobileError("APP_UPDATE_REQUIRED", requestId, locale, 426) };
  }
  const auth = await requireMobileApiUser(request, requestId, metadata);
  if (!auth.user) return { response: auth.unauthorized };
  // Paying an already-issued obligation is remediation, not permission to
  // publish or accept new trades. Keep it available to legacy approved and
  // suspended accounts while all seller operations remain verification-gated.
  const canSettleCommission = auth.user.sellerStatus === "approved_seller"
    || hasRole(auth.user, "pending_seller_approval")
    || hasRole(auth.user, "admin")
    || hasRole(auth.user, "owner")
    || auth.user.sellerStatus === "suspended";
  if (!canSettleCommission) return { response: mobileError("SELLER_ROLE_REQUIRED", requestId, locale, 403) };
  return { user: auth.user };
}

export async function GET(request: NextRequest) {
  const requestId = createMobileRequestId(request);
  const locale = resolveMobileLocale(request);
  try {
    const auth = await requireSeller(request, requestId);
    if (auth.response) return auth.response;
    return mobileJson(await responsePayload(auth.user.id, locale), requestId);
  } catch (error) {
    logEvent("error", {
      event: "mobile_seller_commissions",
      outcome: "failed",
      reason: "service_unavailable",
      metadata: { errorType: error instanceof Error ? error.name : typeof error, requestId },
    });
    return mobileError("SERVICE_UNAVAILABLE", requestId, locale, 503);
  }
}

export async function POST(request: NextRequest) {
  const requestId = createMobileRequestId(request);
  const locale = resolveMobileLocale(request);
  try {
    const auth = await requireSeller(request, requestId);
    if (auth.response) return auth.response;
    const rate = await checkSharedRateLimit({
      headers: request.headers,
      key: "mobile:seller-commission-pay",
      identifier: auth.user.id,
      maxRequests: 20,
      windowMs: 60_000,
    });
    if (!rate.allowed) return mobileError("RATE_LIMITED", requestId, locale, 429, { retryAfterSeconds: rate.retryAfterSeconds });
    const body = await readMobileJsonBody(request);
    const commissionId = String(body?.commissionId ?? "").trim();
    const network = String(body?.network ?? "").trim().toUpperCase();
    const paymentSignature = String(body?.paymentSignature ?? "").trim();
    if (!RESOURCE_ID_PATTERN.test(commissionId) || !isCommissionNetwork(network) || !(network === "BEP20" ? /^0x[a-fA-F0-9]{64}$/ : TRON_TX_ID_PATTERN).test(paymentSignature)) {
      return mobileError("INVALID_REQUEST", requestId, locale, 400);
    }
    const submission = await submitSellerCommissionWalletPayment({
      sellerUserId: auth.user.id,
      commissionId,
      network,
      payerWalletAddress: "",
      paymentSignature,
    });
    return mobileJson({
      ...await responsePayload(auth.user.id, locale),
      verification: submission.verification,
    }, requestId);
  } catch (error) {
    logEvent("error", {
      event: "mobile_seller_commission_payment",
      outcome: "failed",
      reason: "verification_failed",
      metadata: { errorType: error instanceof Error ? error.name : typeof error, requestId },
    });
    return mobileError("INVALID_REQUEST", requestId, locale, 400);
  }
}
