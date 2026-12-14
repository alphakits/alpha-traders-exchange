import { NextResponse } from "next/server";
import { requireApiOwner } from "@/lib/api-auth";
import { getOwnerDashboardChatAttachment } from "@/lib/alpha-exchange-store";
import { isOwnerDashboardAttachmentId, OwnerDashboardAttachmentError } from "@/lib/owner-dashboard-media";

type RouteContext = { params: Promise<{ requestId: string; messageId: string }> };
const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(_request: Request, context: RouteContext) {
  const { user, unauthorized } = await requireApiOwner();
  if (!user) return unauthorized;
  const { requestId, messageId } = await context.params;
  if (!isOwnerDashboardAttachmentId(requestId) || !isOwnerDashboardAttachmentId(messageId)) {
    return NextResponse.json({ error: "Attachment not found." }, { status: 404, headers: PRIVATE_HEADERS });
  }
  try {
    const attachment = await getOwnerDashboardChatAttachment({ requestId, messageId, actorUserId: user.id });
    return new NextResponse(new Uint8Array(attachment.buffer), {
      status: 200,
      headers: {
        ...PRIVATE_HEADERS,
        "Content-Type": attachment.mimeType,
        "Content-Length": String(attachment.buffer.byteLength),
        "Content-Disposition": `inline; filename="${attachment.fileName}"`,
      },
    });
  } catch (error) {
    const status = error instanceof OwnerDashboardAttachmentError ? error.status : 503;
    return NextResponse.json({
      error: status === 403 ? "Owner access required." : status === 404 ? "Attachment not found." : "Attachment temporarily unavailable.",
    }, { status, headers: PRIVATE_HEADERS });
  }
}
