import type { PurchaseRequest } from "@/types/alpha-exchange";

export function ownerDashboardAttachmentHref(requestId: string, messageId: string) {
  return `/api/alpha-exchange/admin/trades/${encodeURIComponent(requestId)}/messages/${encodeURIComponent(messageId)}/attachment`;
}

/** Identifiers are exact database keys, never filenames or external URLs. */
export function isOwnerDashboardAttachmentId(value: string) {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value);
}

export class OwnerDashboardAttachmentError extends Error {
  constructor(public readonly status: 403 | 404) {
    super(status === 403 ? "Owner access required." : "Attachment not found.");
    this.name = "OwnerDashboardAttachmentError";
  }
}

/**
 * Run only after the existing owner sanitization. Preserve the complete history
 * and replace validated inline image bytes with an authenticated reference.
 * Canonical records and the full Trade Room response never pass through this.
 */
export function ownerDashboardPurchaseRequests(requests: PurchaseRequest[]): PurchaseRequest[] {
  return requests.map(request => ({
    ...request,
    ...(request.messages ? {
      messages: request.messages.map(message =>
        typeof message.imageUrl === "string"
          && /^data:image\/(?:jpeg|png|webp);base64,/i.test(message.imageUrl.trimStart().slice(0, 32))
          ? { ...message, imageUrl: ownerDashboardAttachmentHref(request.id, message.id) }
          : message),
    } : {}),
  }));
}
