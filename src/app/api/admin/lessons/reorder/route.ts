import { adminContentFailure, privateAdminResponse } from "@/lib/admin-response";
import { NextRequest, NextResponse } from "next/server";
import { resolveAdminIdentity } from "@/lib/admin-auth";
import { reorderLessons } from "@/lib/admin-store";

export async function POST(request: NextRequest) {
  try {
    const identity = await resolveAdminIdentity(request);
    const body: { items?: Parameters<typeof reorderLessons>[0] } | null = await request.json().catch(() => null);
    if (!Array.isArray(body?.items) || body.items.some(item => typeof item?.id !== "string" || !Number.isFinite(item.order))) {
      return privateAdminResponse(NextResponse.json({ error: "Invalid lesson order." }, { status: 400 }));
    }
    const lessons = await reorderLessons(body.items, identity.role);
    return privateAdminResponse(NextResponse.json({ lessons }));
  } catch (error) {
    return adminContentFailure(error, "reorder");
  }
}
