import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OwnerDashboardReadError, ownerDashboardFailureFromError, ownerDashboardFailureNotice, readOwnerDashboardJson } from "./owner-dashboard-read";
import { isOwnerDashboardSnapshot, ownerDashboardSnapshotDiagnostics } from "./owner-dashboard-snapshot";

const path = "/api/alpha-exchange/admin-prep" as const;
const overviewPath = "/api/alpha-exchange/admin-prep?view=overview" as const;
const payload = { users: [{ id: "user-1" }], approvedSellers: [], purchaseRequests: [{ id: "request-1", messages: [{ imageUrl: "retained-history" }] }] };
beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("owner dashboard bounded reads", () => {
  it("finishes a complete historical body after the former15s deadline without dropping data", async () => {
    vi.useFakeTimers();
    const response = Response.json(payload);
    vi.spyOn(response, "json").mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(payload), 16_000)));
    const fetcher = vi.fn<typeof fetch>(async () => response);
    const read = readOwnerDashboardJson(path, fetcher);
    await vi.advanceTimersByTimeAsync(15_001);
    expect(console.warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    const result = await read;
    expect(result.payload).toEqual(payload);
    expect(result.diagnostics).toMatchObject({ status: 200, jsonContentType: true, attempts: 1 });
    expect(isOwnerDashboardSnapshot(result.payload)).toBe(true);
  });

  it("keeps one30s budget across a transient retry and a stalled response body", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetcher = vi.fn<typeof fetch>(async () => {
      if (++calls === 1) {
        await new Promise(resolve => setTimeout(resolve, 20_000));
        return Response.json({ private: "never shown" }, { status: 503 });
      }
      const response = Response.json(payload);
      vi.spyOn(response, "json").mockImplementation(() => new Promise(() => undefined));
      return response;
    });
    const read = readOwnerDashboardJson(path, fetcher).catch(error => error);
    await vi.advanceTimersByTimeAsync(30_000);
    const error = await read;
    expect(error).toBeInstanceOf(OwnerDashboardReadError);
    expect(error.reason).toBe("deadline");
    expect(error.diagnostics).toMatchObject({ status: 200, attempts: 2 });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  });

  it.each([429, 500, 502, 503, 504])("retries HTTP%s once with the same no-store read", async status => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ sensitive: "not logged" }, { status }))
      .mockResolvedValueOnce(Response.json(payload));
    const result = await readOwnerDashboardJson(path, fetcher);
    expect(result.ok).toBe(true);
    expect(result.payload).toEqual(payload);
    expect(result.diagnostics.attempts).toBe(2);
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).toBe(path);
      expect(init).toMatchObject({ credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
      expect(init?.method).toBeUndefined();
    }
  });

  it("retries one network failure and never leaks its message into diagnostics", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("private network diagnostic"))
      .mockResolvedValueOnce(Response.json(payload));
    expect((await readOwnerDashboardJson(path, fetcher)).ok).toBe(true);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("retries a body transport interruption after HTTP200 but never malformed JSON", async () => {
    const interrupted = Response.json(payload);
    vi.spyOn(interrupted, "json").mockRejectedValueOnce(new TypeError("private body detail"));
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(interrupted).mockResolvedValueOnce(Response.json(payload));
    expect((await readOwnerDashboardJson(path, fetcher)).payload).toEqual(payload);
    expect(fetcher).toHaveBeenCalledTimes(2);
    const malformed = vi.fn<typeof fetch>().mockResolvedValue(new Response("{private invalid JSON", { headers: { "Content-Type": "application/json" } }));
    await expect(readOwnerDashboardJson(path, malformed)).rejects.toMatchObject({ reason: "invalid_json" });
    expect(malformed).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("private");
  });

  it("bounds repeated network failures to two reads and fixed diagnostic labels", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("private credential or body"));
    await expect(readOwnerDashboardJson(path, fetcher)).rejects.toMatchObject({ reason: "network" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("private credential");
  });

  it.each([401, 403, 400, 409])("does not retry or read a diagnostic body for HTTP%s", async status => {
    const response = Response.json({ sensitive: "not logged" }, { status });
    const json = vi.spyOn(response, "json");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
    const result = await readOwnerDashboardJson(path, fetcher);
    expect(result).toMatchObject({ ok: false, status, payload: null });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(json).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("sensitive");
  });

  it("distinguishes an HTTP200 HTML response without reading or logging its body", async () => {
    const response = new Response("<html>private account page</html>", { headers: { "Content-Type": "text/html" } });
    const json = vi.spyOn(response, "json");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
    await expect(readOwnerDashboardJson(path, fetcher)).rejects.toMatchObject({ reason: "unexpected_content", diagnostics: { status: 200, jsonContentType: false } });
    expect(json).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("private account");
  });

  it("distinguishes invalid JSON and preserves the strict snapshot contract", async () => {
    await expect(readOwnerDashboardJson(path, vi.fn<typeof fetch>().mockResolvedValue(
      new Response("{private account details", { headers: { "Content-Type": "application/json" } }),
    ))).rejects.toMatchObject({ reason: "invalid_json" });
    const malformed = { users: [{ privateName: "never logged" }], approvedSellers: [], purchaseRequests: [] };
    const result = await readOwnerDashboardJson(path, vi.fn<typeof fetch>().mockResolvedValue(Response.json(malformed)));
    expect(result.ok).toBe(true);
    expect(isOwnerDashboardSnapshot(result.payload)).toBe(false);
    expect(ownerDashboardSnapshotDiagnostics(result.payload)).toEqual({
      users: { array: true, count: 1, invalidIds: 1 },
      approvedSellers: { array: true, count: 0, invalidIds: 0 },
      purchaseRequests: { array: true, count: 0, invalidIds: 0 },
    });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("private account");
  });

  it("does not start a later retry after the overall deadline has expired", async () => {
    vi.useFakeTimers();
    let rejectFetch: ((error: Error) => void) | undefined;
    const fetcher = vi.fn<typeof fetch>(() => new Promise((_, reject) => { rejectFetch = reject; }));
    const read = readOwnerDashboardJson(path, fetcher, 100).catch(error => error);
    await vi.advanceTimersByTimeAsync(100);
    expect((await read).reason).toBe("deadline");
    rejectFetch?.(new TypeError("late network error"));
    await Promise.resolve(); await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not add automatic retries to optional dashboard reads", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}, { status: 503 }));
    expect((await readOwnerDashboardJson("/api/admin/system-health", fetcher)).ok).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("owner dashboard safe failure notices", () => {
  const diagnostics = { path, status: 200, jsonContentType: true, redirected: false, attempts: 1 };
  it.each([
    ["deadline", "ODR-TIMEOUT"], ["network", "ODR-CONNECTION"],
    ["unexpected_content", "ODR-CONTENT"], ["invalid_json", "ODR-JSON"],
    ["invalid_shape", "ODR-SHAPE"], ["http", "ODR-HTTP-503"],
  ] as const)("gives %s a fixed reference and localized explanation", (reason, reference) => {
    const failure = ownerDashboardFailureFromError(new OwnerDashboardReadError(reason, { ...diagnostics, status: 503 }));
    const en = ownerDashboardFailureNotice(failure, "en");
    const ar = ownerDashboardFailureNotice(failure, "ar");
    expect(en.reference).toBe(reference);
    expect(ar.reference).toBe(reference);
    expect(en.message).not.toBe(ar.message);
    expect(ar.message).toMatch(/[\u0600-\u06ff]/);
    expect(en.message).not.toContain("We could not load dashboard data right now.");
    expect(Object.keys(failure).sort()).toEqual(["reason", "status"]);
  });

  it.each([
    new Error("private name, wallet, token and raw body"),
    { reason: "deadline", message: "private body", diagnostics: { status: 503 } },
    null,
  ])("does not trust arbitrary errors or error-shaped objects", error => {
    const failure = ownerDashboardFailureFromError(error);
    expect(failure).toEqual({ reason: "unknown", status: null });
    for (const locale of ["en", "ar"] as const) {
      const notice = ownerDashboardFailureNotice(failure, locale);
      expect(notice.reference).toBe("ODR-UNKNOWN");
      expect(JSON.stringify(notice)).not.toContain("private");
    }
  });

  it.each([NaN, 0, 600, 503.5, "503 private data"])("omits an invalid HTTP status from the support reference (%s)", status => {
    const failure = ownerDashboardFailureFromError(new OwnerDashboardReadError("http", { ...diagnostics, status: status as number }));
    expect(failure.status).toBeNull();
    expect(ownerDashboardFailureNotice(failure, "en").reference).toBe("ODR-HTTP");
  });
});

describe("owner overview transport compatibility", () => {
  it("retains the main dashboard's complete-body deadline beyond15s", async () => {
    vi.useFakeTimers();
    const response = Response.json(payload);
    vi.spyOn(response, "json").mockImplementation(() => new Promise(resolve => setTimeout(() => resolve(payload), 16_000)));
    const fetcher = vi.fn<typeof fetch>(async () => response);
    const read = readOwnerDashboardJson(overviewPath, fetcher);
    await vi.advanceTimersByTimeAsync(16_001);
    expect((await read).payload).toEqual(payload);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("keeps one30s budget and one transient retry for the opt-in GET", async () => {
    vi.useFakeTimers();
    const response = Response.json(payload);
    vi.spyOn(response, "json").mockImplementation(() => new Promise(() => undefined));
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, 20_000));
        return Response.json({}, { status: 503 });
      }).mockResolvedValue(response);
    const read = readOwnerDashboardJson(overviewPath, fetcher).catch(error => error);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await read).toMatchObject({ reason: "deadline", diagnostics: { attempts: 2 } });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([url, init]) => url === overviewPath && init?.cache === "no-store" && !init?.method)).toBe(true);
  });

  it.each([401, 403])("does not retry or consume protected error bodies for overview HTTP%s", async status => {
    const response = Response.json({ private: "never consumed" }, { status });
    const body = vi.spyOn(response, "json");
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response);
    expect(await readOwnerDashboardJson(overviewPath, fetcher)).toMatchObject({ ok: false, status, payload: null });
    expect(fetcher).toHaveBeenCalledTimes(1); expect(body).not.toHaveBeenCalled();
  });
});
