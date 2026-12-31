import { logEvent } from "@/lib/structured-logging";
import { getSafeErrorDigest } from "@/lib/client-error-report";
import { getDeploymentRevision } from "@/lib/deployment-environment";

type RequestErrorContext = {
  routePath: string;
  routeType: "render" | "route" | "action" | "middleware";
  routerKind: "Pages Router" | "App Router";
  renderSource?: string;
  revalidateReason?: string;
};

type RequestSummary = Readonly<{
  path: string;
  method: string;
}>;

/**
 * Next.js calls this for unhandled request and rendering errors. Keep the
 * payload deliberately small and free of request headers, query values,
 * messages, stacks, or user content; runtime logs can then alert on the stable
 * event name without leaking marketplace data.
 */
export function onRequestError(
  error: unknown,
  request: RequestSummary,
  context: RequestErrorContext,
) {
  logEvent("error", {
    event: "unhandled_request_error",
    outcome: "failed",
    reason: "unhandled_runtime_exception",
    metadata: {
      errorName: error instanceof Error ? error.name : typeof error,
      digest: getSafeErrorDigest(error),
      method: request.method.toUpperCase().slice(0, 12),
      routePath: context.routePath,
      routeType: context.routeType,
      routerKind: context.routerKind,
      release: getDeploymentRevision() ?? "unknown",
    },
  });
}
