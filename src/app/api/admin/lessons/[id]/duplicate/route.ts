import { adminContentFailure, privateAdminResponse } from "@/lib/admin-response";
import { NextRequest, NextResponse } from "next/server";
import { resolveAdminIdentity } from "@/lib/admin-auth";
import { duplicateLesson } from "@/lib/admin-store";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const identity = await resolveAdminIdentity(request);
    const { id } = await params;
    const lesson = await duplicateLesson(id, identity.role);
    return privateAdminResponse(NextResponse.json({ lesson }));
  } catch (error) {
    return adminContentFailure(error, "duplicate");
  }
}
