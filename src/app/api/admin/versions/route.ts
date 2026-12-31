import { adminContentFailure, privateAdminResponse } from "@/lib/admin-response";
import { NextRequest, NextResponse } from "next/server";
import { resolveAdminIdentity } from "@/lib/admin-auth";
import { readVersions } from "@/lib/admin-store";

export async function GET(request: NextRequest) {
  try {
    await resolveAdminIdentity(request);
    const versions = await readVersions();
    return privateAdminResponse(NextResponse.json({ versions }));
  } catch (error) {
    return adminContentFailure(error, "versions");
  }
}
