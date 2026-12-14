import { NextResponse } from "next/server";
import {
  getAdminPrepDashboardData,
  getOwnerDashboardOverviewData,
} from "@/lib/alpha-exchange-store";
import { requireApiOwner } from "@/lib/api-auth";
import { OwnerDashboardOverviewAccessError } from "@/lib/owner-dashboard-overview-read-model";

export async function GET(request: Request) {
  const { user, unauthorized } = await requireApiOwner();
  if (!user) return unauthorized;

  const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };
  const views = request ? new URL(request.url).searchParams.getAll("view") : [];
  const overview = views.length === 1 && views[0] === "overview";
  try {
    return NextResponse.json(overview ? await getOwnerDashboardOverviewData(user.id) : await getAdminPrepDashboardData(user.id), { headers });
  } catch (error) {
    if (error instanceof OwnerDashboardOverviewAccessError) return NextResponse.json({ error: "Owner access required." }, { status: 403, headers });
    throw error;
  }
}
