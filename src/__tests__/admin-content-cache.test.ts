// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), readLessons: vi.fn(), readMedia: vi.fn(), readVersions: vi.fn(),
  upload: vi.fn(), addMedia: vi.fn(), change: vi.fn(), limit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentSessionUser: mocks.session }));
vi.mock("@/lib/rate-limit", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/rate-limit")>(), checkSharedRateLimit: mocks.limit,
}));
vi.mock("@/lib/admin-store", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/admin-store")>(),
  readLessons: mocks.readLessons, readMediaLibrary: mocks.readMedia, readVersions: mocks.readVersions,
  saveUploadedFile: mocks.upload, addMediaItem: mocks.addMedia,
  createLesson: mocks.change, deleteLesson: mocks.change, duplicateLesson: mocks.change, reorderLessons: mocks.change,
  buildAnalytics: () => ({ totalLessons: 1 }),
  searchLessons: (lessons: unknown[]) => lessons,
  toCsv: () => "id,title\nprivate-lesson,Private draft\n",
}));

import { GET as bootstrap } from "@/app/api/admin/bootstrap/route";
import { GET as lessons, POST as create } from "@/app/api/admin/lessons/route";
import { DELETE as remove } from "@/app/api/admin/lessons/[id]/route";
import { POST as duplicate } from "@/app/api/admin/lessons/[id]/duplicate/route";
import { POST as reorder } from "@/app/api/admin/lessons/reorder/route";
import { GET as media, POST as upload } from "@/app/api/admin/media/route";
import { POST as importLessons } from "@/app/api/admin/import/route";
import { GET as versions } from "@/app/api/admin/versions/route";
import { GET as exportLessons } from "@/app/api/admin/export/route";

const reads = [
  ["bootstrap", bootstrap], ["lessons", lessons], ["media", media],
  ["versions", versions], ["export", exportLessons],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("ADMIN_ACCESS_KEY", "");
  mocks.limit.mockResolvedValue({ allowed: true });
  mocks.session.mockResolvedValue({ id: "owner-audit", email: "owner@example.test", role: "owner", roles: ["owner"] });
  mocks.readLessons.mockResolvedValue([{ id: "private-lesson", title: "Private draft", status: "draft" }]);
  mocks.readMedia.mockResolvedValue([{ id: "private-media" }]);
  mocks.readVersions.mockResolvedValue([{ id: "private-version" }]);
});
afterEach(() => vi.unstubAllEnvs());

function expectPrivate(response: Response) {
  expect(response.headers.get("cache-control")).toBe("private, no-store, max-age=0");
  const vary = response.headers.get("vary")?.toLowerCase().split(/,\s*/);
  expect(vary).toEqual(expect.arrayContaining(["cookie", "x-admin-key"]));
}

describe("academy admin response privacy", () => {
  it.each(reads)("does not cache a signed-out %s denial or read private content", async (path, get) => {
    mocks.session.mockResolvedValue(null);
    const response = await get(new NextRequest(`https://example.test/api/admin/${path}`));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized admin access." });
    expectPrivate(response);
    expect(mocks.readLessons).not.toHaveBeenCalled();
    expect(mocks.readMedia).not.toHaveBeenCalled();
    expect(mocks.readVersions).not.toHaveBeenCalled();
  });

  it.each(reads)("does not store the authenticated %s response", async (path, get) => {
    const response = await get(new NextRequest(`https://example.test/api/admin/${path}`));
    expect(response.status).toBe(200);
    expectPrivate(response);
    expect(await response.json()).toBeTruthy();
  });

  it.each(reads)("distinguishes a session outage from denied %s access", async (path, get) => {
    mocks.session.mockRejectedValueOnce(new Error("controlled provider failure"));
    const response = await get(new NextRequest(`https://example.test/api/admin/${path}`));
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBeTruthy();
    expectPrivate(response);
    expect(await response.text()).not.toContain("controlled provider");
    expect(mocks.readLessons).not.toHaveBeenCalled();
    expect(mocks.readMedia).not.toHaveBeenCalled();
    expect(mocks.readVersions).not.toHaveBeenCalled();
  });

  it.each(reads)("reports a failed %s read without exporting an error or returning a false empty result", async (path, get) => {
    const read = path === "versions" ? mocks.readVersions : path === "media" ? mocks.readMedia : mocks.readLessons;
    read.mockRejectedValueOnce(new Error("controlled database failure"));
    const request = new NextRequest(`https://example.test/api/admin/${path}`);
    const response = await get(request);
    expect(response.status).toBe(503);
    expectPrivate(response);
    expect(response.headers.has("content-disposition")).toBe(false);
    expect(await response.json()).toEqual({ error: "Academy data is temporarily unavailable." });
    expect((await get(request)).status).toBe(200);
  });

  it.each([
    ["", create, { lesson: { title: "Draft", status: "draft" } }],
    ["/target", remove, undefined],
    ["/target/duplicate", duplicate, undefined],
    ["/reorder", reorder, { items: [{ id: "target", order: 1 }] }],
  ] as const)("does not expose or replay a failed lesson change at /lessons%s", async (suffix, action, data) => {
    mocks.change.mockRejectedValueOnce(new Error("controlled persistence failure"));
    const request = new NextRequest(`https://example.test/api/admin/lessons${suffix}`, {
      method: action === remove ? "DELETE" : "POST", body: JSON.stringify(data),
    });
    const response = await action(request, { params: Promise.resolve({ id: "target" }) });
    expect(mocks.change).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(503);
    expectPrivate(response);
    expect(response.headers.has("retry-after")).toBe(false);
    expect(await response.json()).toEqual({ error: "The change could not be confirmed. Check lessons and media before retrying." });
  });

  it.each([
    ["invalid JSON", create, "{"],
    ["invalid publication state", create, JSON.stringify({ lesson: { status: "unsupported" } })],
    ["invalid order", reorder, JSON.stringify({ items: [null] })],
  ] as const)("rejects %s before writing", async (_reason, post, body) => {
    const response = await post(new NextRequest("https://example.test/api/admin/lessons", { method: "POST", body }));
    expect(response.status).toBe(400);
    expectPrivate(response);
    expect(mocks.change).not.toHaveBeenCalled();
  });

  it.each([["media", upload], ["import", importLessons]] as const)("fails closed before %s without mistaking unavailable checks for a quota", async (path, post) => {
    const request = new NextRequest(`https://example.test/api/admin/${path}`, { method: "POST" });
    for (const [reason, expected] of [["limit_reached", 429], ["limiter_unavailable", 503]] as const) {
      mocks.limit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 30, reason });
      const response = await post(request);
      expect(response.status).toBe(expected);
      expectPrivate(response);
      expect(response.headers.get("retry-after")).toBe("30");
    }
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.change).not.toHaveBeenCalled();
  });

  it("validates the whole import before uploading a valid file followed by an invalid one", async () => {
    const body = new FormData();
    body.append("files", new File(["%PDF-1.7"], "first.pdf"));
    body.append("files", new File(["not a PDF"], "second.pdf"));
    const response = await importLessons(new NextRequest("https://example.test/api/admin/import", { method: "POST", body }));
    expect(response.status).toBe(400);
    expectPrivate(response);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(mocks.change).not.toHaveBeenCalled();
  });

  it.each([["media", upload, "file"], ["import", importLessons, "files"]] as const)(
    "distinguishes invalid %s content from an unconfirmed storage write without replaying it",
    async (path, post, field) => {
      const request = (content: string) => {
        const body = new FormData();
        body.append(field, new File([content], "lesson.pdf"));
        return new NextRequest(`https://example.test/api/admin/${path}`, { method: "POST", body });
      };
      const invalid = await post(request("not a PDF"));
      expect(invalid.status).toBe(400);
      expectPrivate(invalid);
      expect(mocks.upload).not.toHaveBeenCalled();
      mocks.upload.mockRejectedValueOnce(new Error("controlled storage failure"));
      const outage = await post(request("%PDF-1.7"));
      expect(outage.status).toBe(503);
      expectPrivate(outage);
      expect(outage.headers.has("retry-after")).toBe(false);
      expect(await outage.json()).toEqual({ error: "The change could not be confirmed. Check lessons and media before retrying." });
      expect(mocks.upload).toHaveBeenCalledTimes(1);
      expect(mocks.addMedia).not.toHaveBeenCalled();
    },
  );

  it.each(["csv", "backup", "json"])("preserves the %s export while preventing cached copies", async format => {
    const response = await exportLessons(new NextRequest(`https://example.test/api/admin/export?format=${format}`));
    expect(response.status).toBe(200);
    expectPrivate(response);
    expect(response.headers.get("content-disposition")).toContain("attachment;");
    expect(response.headers.get("content-type")).toContain(format === "csv" ? "text/csv" : "application/json");
    expect(await response.text()).toContain("private-lesson");
  });
});
