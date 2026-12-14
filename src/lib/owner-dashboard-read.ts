/** Read-only transport for the owner dashboard. Never submits or replays a command. */
export type OwnerDashboardReadPath =
  | "/api/alpha-exchange/admin-prep"
  | "/api/alpha-exchange/admin-prep?view=overview"
  | "/api/alpha-exchange/admin/sms-deliveries"
  | "/api/admin/system-health"
  | "/api/alpha-exchange/admin/pending-listings"
  | `/api/alpha-exchange/admin/sellers/${string}/profile`;

export type OwnerDashboardReadDiagnostics = {
  path: OwnerDashboardReadPath;
  status: number | null;
  jsonContentType: boolean | null;
  redirected: boolean;
  attempts: number;
};

type ReadFailureReason = "http" | "network" | "deadline" | "unexpected_content" | "invalid_json" | "invalid_shape";

const READ_ERROR_MESSAGES = {
  http: "Dashboard request was not successful. Please try again.",
  invalid_shape: "Dashboard data has an invalid format. Please try again.",
  network: "Dashboard connection was interrupted. Please try again.",
  deadline: "Dashboard read timed out",
  unexpected_content: "Dashboard returned an unexpected response. Please try again.",
  invalid_json: "Dashboard data could not be read. Please try again.",
} as const;

export class OwnerDashboardReadError extends Error {
  constructor(
    public readonly reason: ReadFailureReason,
    public readonly diagnostics: OwnerDashboardReadDiagnostics,
  ) {
    super(READ_ERROR_MESSAGES[reason]);
    this.name = "OwnerDashboardReadError";
  }
}


export type OwnerDashboardFailure = {
  reason: ReadFailureReason | "unknown";
  status: number | null;
};

const FAILURE_NOTICES = {
  deadline: { code: "ODR-TIMEOUT", en: "Dashboard loading took too long. Try loading again.", ar: "استغرق تحميل لوحة الإدارة وقتًا أطول من المتوقع. أعد تحميل البيانات." },
  network: { code: "ODR-CONNECTION", en: "The connection was interrupted while loading dashboard data. Check your connection and try again.", ar: "انقطع الاتصال أثناء تحميل بيانات لوحة الإدارة. تحقق من اتصالك وحاول مجددًا." },
  unexpected_content: { code: "ODR-CONTENT", en: "The server returned an unexpected type of response. Try loading again.", ar: "أعاد الخادم استجابة من نوع غير متوقع. أعد تحميل البيانات." },
  invalid_json: { code: "ODR-JSON", en: "The dashboard response could not be read. Try loading again.", ar: "تعذّرت قراءة استجابة لوحة الإدارة. أعد تحميل البيانات." },
  invalid_shape: { code: "ODR-SHAPE", en: "The dashboard response contained incomplete or invalid data. Try loading again.", ar: "احتوت استجابة لوحة الإدارة على بيانات ناقصة أو غير صالحة. أعد تحميل البيانات." },
  http: { code: "ODR-HTTP", en: "The server could not complete the dashboard request. Try loading again.", ar: "تعذّر على الخادم إكمال طلب لوحة الإدارة. أعد تحميل البيانات." },
  unknown: { code: "ODR-UNKNOWN", en: "We could not load dashboard data right now. Please refresh and try again.", ar: "تعذّر تحميل بيانات لوحة الإدارة الآن. حدّث الصفحة وحاول مجددًا." },
} as const;

function safeHttpStatus(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
}

/** Only fixed failure labels enter UI state; an arbitrary Error.message is never displayed. */
export function ownerDashboardFailureFromError(error: unknown): OwnerDashboardFailure {
  if (!(error instanceof OwnerDashboardReadError)) return { reason: "unknown", status: null };
  const reason = Object.prototype.hasOwnProperty.call(FAILURE_NOTICES, error.reason) ? error.reason : "unknown";
  return { reason, status: safeHttpStatus(error.diagnostics.status) };
}

export function ownerDashboardFailureNotice(failure: OwnerDashboardFailure, locale: "ar" | "en") {
  const reason = Object.prototype.hasOwnProperty.call(FAILURE_NOTICES, failure.reason) ? failure.reason : "unknown";
  const notice = FAILURE_NOTICES[reason];
  const status = safeHttpStatus(failure.status);
  return {
    message: locale === "ar" ? notice.ar : notice.en,
    reference: notice.code + (reason === "http" && status !== null ? `-${status}` : ""),
  };
}

/** Fixed labels and response metadata only; never log response bodies or account data. */
export function reportOwnerDashboardReadFailure(
  reason: ReadFailureReason,
  diagnostics: OwnerDashboardReadDiagnostics,
  shape?: Record<string, { array: boolean; count: number | null; invalidIds: number | null }>,
) {
  console.warn("[owner-dashboard-read]", { reason, ...diagnostics, ...(shape ? { shape } : {}) });
}

export type OwnerDashboardJsonRead = {
  ok: boolean;
  status: number;
  payload: unknown;
  diagnostics: OwnerDashboardReadDiagnostics;
};

function isMainOwnerDashboardRead(path: OwnerDashboardReadPath) {
  return path === "/api/alpha-exchange/admin-prep" || path === "/api/alpha-exchange/admin-prep?view=overview";
}

export async function readOwnerDashboardJson(
  path: OwnerDashboardReadPath,
  fetcher: typeof fetch = globalThis.fetch,
  timeoutMs = isMainOwnerDashboardRead(path) ? 30_000 : 15_000,
): Promise<OwnerDashboardJsonRead> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("Invalid read deadline");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let diagnostics: OwnerDashboardReadDiagnostics = {
    path, status: null, jsonContentType: null, redirected: false, attempts: 0,
  };
  const mayRetry = isMainOwnerDashboardRead(path);
  // One overall deadline includes headers, the entire body, and at most one
  // idempotent GET retry. A slow body must not receive a fresh second budget.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new OwnerDashboardReadError("deadline", { ...diagnostics }));
      controller.abort();
    }, timeoutMs);
  });
  const request = (async (): Promise<OwnerDashboardJsonRead> => {
    for (let attempt = 0; attempt < (mayRetry ? 2 : 1); attempt += 1) {
      diagnostics = { path, status: null, jsonContentType: null, redirected: false, attempts: attempt + 1 };
      let response: Response;
      try {
        response = await fetcher(path, {
          credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" },
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) throw new OwnerDashboardReadError("deadline", { ...diagnostics });
        if (mayRetry && attempt === 0) continue;
        throw new OwnerDashboardReadError("network", { ...diagnostics });
      }
      if (controller.signal.aborted) throw new OwnerDashboardReadError("deadline", { ...diagnostics });
      diagnostics = {
        ...diagnostics, status: response.status, redirected: response.redirected === true,
        jsonContentType: /(?:application\/json|\+json)(?:\s*;|\s*$)/i.test(response.headers.get("content-type") ?? ""),
      };
      // Authorization denials are never retried and their bodies are never read.
      if (!response.ok) {
        if (mayRetry && attempt === 0 && [429, 500, 502, 503, 504].includes(response.status)) continue;
        reportOwnerDashboardReadFailure("http", diagnostics);
        return { ok: false, status: response.status, payload: null, diagnostics: { ...diagnostics } };
      }
      if (!diagnostics.jsonContentType) throw new OwnerDashboardReadError("unexpected_content", { ...diagnostics });
      let payload: unknown;
      try { payload = await response.json(); }
      catch (error) {
        if (controller.signal.aborted) throw new OwnerDashboardReadError("deadline", { ...diagnostics });
        // A body interrupted after HTTP 200 is a transport failure. Malformed
        // JSON (SyntaxError) remains a visible contract failure without retry.
        if (error instanceof TypeError) {
          if (mayRetry && attempt === 0) continue;
          throw new OwnerDashboardReadError("network", { ...diagnostics });
        }
        throw new OwnerDashboardReadError("invalid_json", { ...diagnostics });
      }
      if (controller.signal.aborted) throw new OwnerDashboardReadError("deadline", { ...diagnostics });
      return { ok: true, status: response.status, payload, diagnostics: { ...diagnostics } };
    }
    throw new OwnerDashboardReadError("network", { ...diagnostics });
  })();
  try { return await Promise.race([request, deadline]); }
  catch (error) {
    if (error instanceof OwnerDashboardReadError) reportOwnerDashboardReadFailure(error.reason, error.diagnostics);
    throw error;
  }
  finally { if (timer !== undefined) clearTimeout(timer); }
}
