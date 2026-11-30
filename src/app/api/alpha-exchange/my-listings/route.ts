import { NextRequest, NextResponse } from "next/server";
import { isCommissionRecipientCutoverActive } from "@/lib/commission-tron-storage";
import { getCommissionQaModeStatus, getCommissionQaResetStatus, getSellerListingWorkspaceData } from "@/lib/alpha-exchange-store";
import { requireApiSellerWorkspaceActor } from "@/lib/api-auth";
import { getCommissionWalletConfiguration } from "@/lib/commission-config";

export async function GET(request: NextRequest) {
  const { user, unauthorized } = await requireApiSellerWorkspaceActor();
  if (!user) return unauthorized;
  const VALID_STATUSES = new Set(["all", "draft", "active", "paused", "matched", "in_trade", "expired", "completed", "cancelled", "closed"]);
  const statusParam = request.nextUrl.searchParams.get("status") ?? "all";
  const status = VALID_STATUSES.has(statusParam) ? statusParam : "all";
  const commissionId = request.nextUrl.searchParams.get("commissionId")?.trim() || undefined;
  const { listings, summary, commissionStatus } = await getSellerListingWorkspaceData({
    sellerId: user.id,
    status,
    commissionId,
  });
  const walletConfiguration = getCommissionWalletConfiguration();
  const legacyPaymentInstructionsRetired = await isCommissionRecipientCutoverActive();
  if (legacyPaymentInstructionsRetired || commissionStatus.payableRecords.some(record => record.onchainCheckoutRequired)) {
    // Older web clients share this network list across every selectable invoice.
    for (const rail of Object.values(walletConfiguration)) {
      rail.available = false;
      rail.error = "Open Seller Commission Checkout for this invoice’s payment instructions.";
    }
  }
  return NextResponse.json({
    listings,
    summary,
    commissionStatus: { ...commissionStatus, legacyPaymentInstructionsRetired },
    commissionWalletConfiguration: walletConfiguration,
    qaCommissionModeEnabled: getCommissionQaModeStatus(),
    qaCommissionResetEnabled: getCommissionQaResetStatus(),
  }, { headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" } });
}
