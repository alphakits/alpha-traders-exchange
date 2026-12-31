import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ logEvent: vi.fn() }));

vi.mock("@/lib/structured-logging", () => ({ logEvent: mocks.logEvent }));

import { onRequestError } from "./instrumentation";

describe("request error instrumentation", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("records the server render digest as a number so it can match a browser report", () => {
    mocks.logEvent.mockClear();
    vi.stubEnv("RAILWAY_PROJECT_ID", "fixture");
    vi.stubEnv("RAILWAY_GIT_COMMIT_SHA", "a1B2c3d4".repeat(5));
    onRequestError(
      Object.assign(new Error("private detail"), { digest: "1234567890" }),
      { path: "/en/trade-room/private-id", method: "get" },
      { routePath: "/[locale]/trade-room/[requestId]", routeType: "render", routerKind: "App Router" },
    );
    expect(mocks.logEvent).toHaveBeenLastCalledWith("error", expect.objectContaining({
      metadata: expect.objectContaining({ digest: 1234567890, release: "a1b2c3d4a1b2" }),
    }));
    expect(JSON.stringify(mocks.logEvent.mock.calls)).not.toContain("private-id");
    expect(JSON.stringify(mocks.logEvent.mock.calls)).not.toContain("private detail");
    mocks.logEvent.mockClear();
  });

  it("records a stable redacted error event without headers or request values", () => {
    onRequestError(
      new TypeError("private buyer data"),
      { path: "/api/private?token=secret", method: "post" },
      { routePath: "/api/private", routeType: "route", routerKind: "App Router" },
    );

    expect(mocks.logEvent).toHaveBeenCalledWith("error", expect.objectContaining({
      event: "unhandled_request_error",
      outcome: "failed",
      metadata: expect.objectContaining({
        errorName: "TypeError",
        method: "POST",
        routePath: "/api/private",
      }),
    }));
    const serialized = JSON.stringify(mocks.logEvent.mock.calls[0]);
    expect(serialized).not.toContain("private buyer data");
    expect(serialized).not.toContain("token=secret");
  });
});
