import { unstable_rethrow } from "next/navigation";
import { NextResponse } from "next/server";
import { adminErrorStatus } from "@/lib/admin-auth";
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

export function adminContentFailure(error: unknown, operation: "bootstrap" | "lessons" | "versions" | "export" | "media" | "upload" | "remove" | "import") {
  unstable_rethrow(error);
  if (adminErrorStatus(error) === 401) {
    return privateAdminResponse(NextResponse.json({ error: "Unauthorized admin access." }, { status: 401 }));
  }
  logEvent("error", { event: "academy_content_unavailable", outcome: "failed", reason: operation });
  const write = operation === "upload" || operation === "remove" || operation === "import";
  const message = write
    ? "The change could not be confirmed. Check lessons and media before retrying."
    : "Academy data is temporarily unavailable.";
  return privateAdminResponse(NextResponse.json({ error: message }, {
    status: 503, headers: write ? undefined : { "Retry-After": "10" },
  }));
}
