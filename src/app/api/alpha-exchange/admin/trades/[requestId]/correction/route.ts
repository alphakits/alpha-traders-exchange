import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireApiOwner } from "@/lib/api-auth";
import { getAlphaExchangeRepository } from "@/lib/alpha-exchange-repository";
import { publishCompletedTradeCorrection } from "@/lib/alpha-exchange-store";
import { CorrectionAccessError, CorrectionConflictError } from "@/lib/completed-trade-correction-errors";
import { hasTrustedSameOrigin } from "@/lib/request-origin";
import { readLimitedRequestText, RequestBodyTooLargeError } from "@/lib/request-body";

const headers = { "Cache-Control": "private, no-store, max-age=0", Vary: "Cookie" };
const decimal = z.string().max(28).regex(/^\d+(?:\.\d{1,6})?$/);
const fee = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("default") }).strict(),
  z.object({ mode: z.literal("percent"), value: decimal }).strict(),
  z.object({ mode: z.literal("fixed"), value: decimal }).strict(),
]);
const fields = {
  operationId: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
  usdtAmount: decimal.optional(),
  buyerFee: fee.optional(),
  sellerFee: fee.optional(),
};
const bodySchema = z.discriminatedUnion("mode", [
  z.object({ ...fields, mode: z.literal("preview") }).strict(),
  z.object({ ...fields, mode: z.literal("apply"), previewHash: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
]);
const reject = (status: number, code: string, error: string) => NextResponse.json({ error, code }, { status, headers });

export async function POST(request: NextRequest, context: { params: Promise<{requestId: string}> }) {
  const { user, unauthorized } = await requireApiOwner();
  if (!user) return unauthorized;
  if (!hasTrustedSameOrigin(request)) return reject(403, "invalid_origin", "Open the Trade Room or Owner Dashboard to correct this trade.");
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return reject(415, "invalid_correction", "Send the correction as JSON.");
  }
  let raw: unknown;
  try { raw = JSON.parse(await readLimitedRequestText(request, 8192)); }
  catch (error) {
    return reject(error instanceof RequestBodyTooLargeError ? 413 : 400, "invalid_correction", "Invalid correction request.");
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return reject(400, "invalid_correction", "Check the amount, fees, reason and preview reference.");
  const { requestId } = await context.params;
  if (!requestId || requestId.length > 200) return reject(400, "invalid_correction", "Invalid trade reference.");
  const { mode, operationId, reason, usdtAmount, buyerFee, sellerFee } = parsed.data;
  try {
    const repository = await getAlphaExchangeRepository();
    const result = await repository.correctCompletedTrade({ actorUserId: user.id, requestId, operationId, reason, usdtAmount, buyerFee, sellerFee },
      parsed.data.mode === "apply" ? parsed.data.previewHash : undefined,
      mode === "apply" ? (before, after) => publishCompletedTradeCorrection(before, after, requestId) : undefined);

    return NextResponse.json({ ok: true, ...result }, { headers });
  } catch (error) {
    if (error instanceof CorrectionAccessError) return reject(403, "owner_required", error.message);
    if (error instanceof CorrectionConflictError) return reject(409, "correction_conflict", error.message);
    // A disconnected commit can have succeeded. Retrying the same operation returns its receipt.
    return reject(503, "correction_unavailable", "The correction could not be verified. Retry the same operation.");
  }
}
