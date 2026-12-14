import { NextResponse } from "next/server";
import { getCurrentSessionUser } from "@/lib/auth";
import { getPremiumSellerProfile } from "@/lib/alpha-exchange-store";
import { requirePhoneVerificationForTrading } from "@/lib/api-auth";

type RouteContext = {
  params: Promise<{ sellerId: string }>;
};

export async function GET(_: Request, context: RouteContext) {
  try {
    const { sellerId } = await context.params;
    const viewer = await getCurrentSessionUser();
    const phoneVerification = viewer && requirePhoneVerificationForTrading(viewer);
    if (phoneVerification) return phoneVerification;
    const profile = await getPremiumSellerProfile({
      sellerId,
      viewerUserId: viewer?.id,
      viewerRole: viewer?.role,
      viewerEmail: viewer?.email,
      includePrivateData: false,
    });
    if (!profile) {
      return NextResponse.json({ error: "Seller profile not found." }, { status: 404 });
    }
    return NextResponse.json({ profile }, { headers: { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" } });
  } catch {
    return NextResponse.json({ error: "Seller profile temporarily unavailable." }, { status: 503, headers: { "Cache-Control": "private, no-store, max-age=0" } });
  }
}
