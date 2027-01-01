import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { adminErrorStatus } from "@/lib/admin-auth";
import { InvalidLessonChange } from "@/lib/admin-store";
import { createRateLimitResponse } from "@/lib/rate-limit";
import { logEvent } from "@/lib/structured-logging";

// Academy administration uses both a session cookie and an optional admin key.
// Apply this to success, export and denial responses so neither browser nor
// intermediary caches retain private content or reuse an anonymous denial.
export function privateAdminResponse<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  const vary = new Set((response.headers.get("Vary") ?? "")
    .split(",").map(value => value.trim().toLowerCase()).filter(Boolean));
  if (!vary.has("*")) {
    vary.add("cookie");
    vary.add("x-admin-key");
    response.headers.set("Vary", [...vary].join(", "));
  }
  return response;
}

export function adminContentLimitFailure(rate: { reason: string | null; retryAfterSeconds: number }) {
  if (rate.reason !== "limiter_unavailable") return privateAdminResponse(createRateLimitResponse(rate.retryAfterSeconds));
  logEvent("error", { event: "academy_content_unavailable", outcome: "failed", reason: rate.reason });
  return privateAdminResponse(NextResponse.json({ code: "LIMITER_UNAVAILABLE", error: "Uploads are temporarily unavailable." }, {
    status: 503, headers: { "Retry-After": String(rate.retryAfterSeconds) },
  }));
}

type ContentOperation = "bootstrap" | "lessons" | "versions" | "export" | "media"
  | "upload" | "remove" | "import" | "create" | "update" | "delete" | "duplicate" | "reorder";

export function adminContentFailure(error: unknown, operation: ContentOperation) {
  unstable_rethrow(error);
  if (adminErrorStatus(error) === 401) {
    return privateAdminResponse(NextResponse.json({ error: "Unauthorized admin access." }, { status: 401 }));
  }
  if (error instanceof InvalidLessonChange && operation !== "import") {
    return privateAdminResponse(NextResponse.json({ error: error.message }, { status: 400 }));
  }
  logEvent("error", { event: "academy_content_unavailable", outcome: "failed", reason: operation });
  const write = !["bootstrap", "lessons", "versions", "export", "media"].includes(operation);
  const message = write
    ? "The change could not be confirmed. Check lessons and media before retrying."
    : "Academy data is temporarily unavailable.";
  return privateAdminResponse(NextResponse.json({ error: message }, {
    status: 503, headers: write ? undefined : { "Retry-After": "10" },
  }));
}
