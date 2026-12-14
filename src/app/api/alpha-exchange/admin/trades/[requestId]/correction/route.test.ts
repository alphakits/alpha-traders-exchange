// @vitest-environment node
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CorrectionAccessError, CorrectionConflictError } from "@/lib/completed-trade-correction-errors";
import { POST } from "./route";

const { auth, correct, invalidate } = vi.hoisted(() => ({auth: vi.fn(), correct: vi.fn(), invalidate: vi.fn()}));
vi.mock("@/lib/api-auth", () => ({ requireApiOwner: auth }));
vi.mock("@/lib/alpha-exchange-repository", () => ({getAlphaExchangeRepository: async () => ({correctCompletedTrade: correct})}));
vi.mock("@/lib/alpha-exchange-store", () => ({publishCompletedTradeCorrection: invalidate}));
const origin = "https://alphatraders.co.il";
const context = {params: Promise.resolve({requestId: "request-1"})};
const body = {mode: "preview", operationId: "24e33ab7-1621-4abe-8613-a3ba664e2ee6", reason: "Correct partial sale", usdtAmount: "5390"};
function post(data: unknown, from = origin) {
  return POST(new NextRequest(origin + "/api/alpha-exchange/admin/trades/request-1/correction", {
    method: "POST", headers: {origin: from, "content-type": "application/json"}, body: JSON.stringify(data),
  }), context);
}
beforeEach(() => {
  vi.clearAllMocks(); auth.mockResolvedValue({user: {id:"owner"}, unauthorized: null});
  correct.mockImplementation(async (_input, _hash, onCommit) => { onCommit?.({},{}); return {preview:{after:{usdtAmount:"5390"}}, previewHash:"a".repeat(64),replayed:false}; });
});
describe("completed correction API", () => {
  it.each([401,403])("preserves owner gate status %i before storage", async status => {
    auth.mockResolvedValue({user:null,unauthorized:NextResponse.json({error:"Denied"}, {status})});
    expect((await post(body)).status).toBe(status);
    expect(correct).not.toHaveBeenCalled();
  });
  it("binds actor and trade identity on the server and rejects a cross-site POST", async () => {
    expect((await post(body, "https://unrelated.example")).status).toBe(403);
    expect((await post({...body,actorUserId:"owner",requestId:"other"})).status).toBe(400);
    expect((await post({...body, mode:"apply"})).status).toBe(400);
    expect(correct).not.toHaveBeenCalled();
  });
  it("validates the preview hash and only invalidates cache for applied commands", async () => {
    expect((await post(body)).headers.get("Cache-Control")).toContain("no-store");
    expect(invalidate).not.toHaveBeenCalled();
    const hash="a".repeat(64);
    expect((await post({...body, mode:"apply", previewHash:hash})).status).toBe(200);
    expect(correct).toHaveBeenLastCalledWith(expect.objectContaining({actorUserId:"owner",requestId:"request-1",operationId:body.operationId}),hash,expect.any(Function));
    expect(invalidate).toHaveBeenCalledTimes(1);
  });
  it("distinguishes a revoked owner, changed preview and uncertain commit", async () => {
    correct.mockRejectedValueOnce(new CorrectionAccessError()).mockRejectedValueOnce(new CorrectionConflictError("Refresh the preview.")).mockRejectedValueOnce(new Error("private database detail"));
    expect((await post(body)).status).toBe(403);
    expect((await (await post(body)).json()).code).toBe("correction_conflict");
    const unavailable=await post(body); expect(unavailable.status).toBe(503);
    expect(await unavailable.text()).not.toContain("private database detail");
  });
});
