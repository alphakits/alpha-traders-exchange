import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Lesson } from "@/types/academy";
import draftLessons from "@/data/lessons.json";
import { LessonManagementDashboard } from "./lesson-management-dashboard";

vi.mock("next-intl", () => ({ useLocale: () => "en" }));
const capture = vi.hoisted(() => ({ enqueue: vi.fn(), deferSavedDisplay: false, savedDisplay: [] as (() => void)[] }));
vi.mock("@/lib/queued-autosave", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/queued-autosave")>();
  return { createQueuedAutosave: (options: Parameters<typeof actual.createQueuedAutosave>[0]) => {
    const display = (callback: () => void) => capture.deferSavedDisplay ? capture.savedDisplay.push(callback) : callback();
    const queue = actual.createQueuedAutosave({ ...options,
      onAcknowledged: value => display(() => options.onAcknowledged?.(value)),
      onSaved: value => display(() => options.onSaved(value)),
    });
    return { ...queue, enqueue: (value: Lesson) => { capture.enqueue(value); queue.enqueue(value); } };
  } };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); capture.enqueue.mockClear(); capture.deferSavedDisplay = false; capture.savedDisplay = []; });

it("retries unavailable content in place without presenting an empty editor or raw provider error", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response("controlled provider failure", { status: 503 }))
    .mockResolvedValueOnce(Response.json({ lessons: [], courses: [], media: [], versions: [], analytics: null }));
  vi.stubGlobal("fetch", fetch);
  await act(async () => { render(<LessonManagementDashboard />); });
  expect(screen.getByRole("alert").textContent).toMatch(/temporarily unavailable/i);
  expect(screen.queryByText(/controlled provider/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Create" })).toBeNull();
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry" })); });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Create" })).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("uses the same admin headers for a backup and never downloads an unavailable response", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ error: "Unauthorized admin access." }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ lessons: [], courses: [], media: [], versions: [], analytics: null }))
    .mockResolvedValueOnce(new Response("controlled provider failure", { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  await act(async () => { render(<LessonManagementDashboard />); });
  await act(async () => { fireEvent.change(screen.getByPlaceholderText("ADMIN_ACCESS_KEY"), { target: { value: "synthetic-editor" } }); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Backup" })); });
  expect(fetch).toHaveBeenLastCalledWith("/api/admin/export?format=backup", expect.objectContaining({
    headers: expect.objectContaining({ "x-admin-key": "synthetic-editor" }), cache: "no-store",
  }));
  expect(screen.getByText(/could not download/i)).toBeTruthy();
});

it("does not submit Create twice or show provider details when the outcome is uncertain", async () => {
  const result = Promise.withResolvers<Response>();
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ lessons: [], courses: [], media: [], versions: [], analytics: null }))
    .mockReturnValue(result.promise);
  vi.stubGlobal("fetch", fetch);
  await act(async () => { render(<LessonManagementDashboard />); });
  const create = screen.getByRole("button", { name: "Create" });
  act(() => { create.click(); create.click(); });
  await act(async () => { result.resolve(Response.json({ error: "private provider failure" }, { status: 503 })); });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/private provider/)).toBeNull();
  expect(screen.getByText(/could not be confirmed/i)).toBeTruthy();
});

it("keeps the last confirmed lesson order and in-progress edits after a failed reorder", async () => {
  vi.useFakeTimers();
  const lessons = draftLessons.slice(0, 2).map((lesson, index) => ({
    ...lesson, lessonNumber: index + 1, title: index ? "Second lesson" : "First lesson",
  }));
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ lessons, courses: [], media: [], versions: [], analytics: null }))
    .mockResolvedValueOnce(Response.json({ error: "private provider failure" }, { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  await act(async () => { render(<LessonManagementDashboard />); });
  fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Edited title" } });
  fireEvent.dragStart(screen.getByText("1. Edited title").closest("[draggable]")!);
  await act(async () => { fireEvent.drop(screen.getByText("2. Second lesson").closest("[draggable]")!); });
  expect(fetch).toHaveBeenLastCalledWith("/api/admin/lessons/reorder", expect.objectContaining({ method: "POST" }));
  expect(screen.getByText("1. Edited title")).toBeTruthy();
  expect(screen.getByText("2. Second lesson")).toBeTruthy();
  expect(screen.getByText(/could not be confirmed/i)).toBeTruthy();
});

it("retains unsaved edits when an acknowledged reorder arrives after typing", async () => {
  vi.useFakeTimers();
  const lessons = draftLessons.slice(0, 2).map((lesson, index) => ({ ...lesson, title: `Draft ${index}` }));
  const result = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ lessons, courses: [], media: [], versions: [], analytics: null }))
    .mockReturnValueOnce(result.promise));
  await act(async () => { render(<LessonManagementDashboard />); });
  fireEvent.dragStart(screen.getByText(/\. Draft 0$/).closest("[draggable]")!);
  fireEvent.drop(screen.getByText(/\. Draft 1$/).closest("[draggable]")!);
  fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Edit after drop" } });
  await act(async () => { result.resolve(Response.json({ lessons: lessons.toReversed() })); });
  expect(screen.getByDisplayValue("Edit after drop")).toBeTruthy();
  expect(screen.getByText(/\. Draft 1$/).compareDocumentPosition(screen.getByText(/\. Edit after drop$/)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("bounds a stalled deletion without replaying or clearing the lesson", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("confirm", () => true);
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ lessons: draftLessons.slice(0, 1), courses: [], media: [], versions: [], analytics: null }))
    .mockReturnValueOnce(new Promise(() => {}));
  vi.stubGlobal("fetch", fetch);
  await act(async () => { render(<LessonManagementDashboard />); });
  fireEvent.click(screen.getByRole("button", { name: "Delete lesson" }));
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
  expect(screen.getByText(/could not be confirmed/i)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Delete lesson" }).hasAttribute("disabled")).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("checks the import count against the original selection after the file input resets", async () => {
  const result = Promise.withResolvers<Response>();
  const files = [new File(["%PDF-1.7"], "first.pdf"), new File(["%PDF-1.7"], "second.pdf")];
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ lessons: draftLessons.slice(0, 1), courses: [], media: [], versions: [], analytics: null }))
    .mockReturnValueOnce(result.promise));
  await act(async () => { render(<LessonManagementDashboard />); });
  fireEvent.change(screen.getByLabelText("Bulk Import Folder"), { target: { files } });
  files.length = 0;
  await act(async () => { result.resolve(Response.json({ lessons: draftLessons.slice(1, 3), created: 2 })); });
  expect(screen.getByText("Imported 2 lessons.")).toBeTruthy();
});

it("publishes with the acknowledged version before its saved display catches up", async () => {
  vi.useFakeTimers();
  capture.deferSavedDisplay = true;
  const lesson = { id: "acknowledged-editor", title: "Original", titleAr: "عنوان", description: "Description", descriptionAr: "وصف", summary: "Summary", summaryAr: "ملخص", slug: "acknowledged-editor", courseId: "c1", status: "draft", category: "beginner", order: 1, durationMinutes: 1, updatedAt: "2026-10-23T14:22:06.590Z", assets: { resources: [], videoChapters: [] }, quiz: [], objectives: [], objectivesAr: [], takeaways: [], takeawaysAr: [], keywords: [], keywordsAr: [], tags: [], tagsAr: [] } as unknown as Lesson;
  let saved = lesson;
  const writes: Lesson[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const value = JSON.parse(String(init.body)).lesson as Lesson; writes.push(value);
      if (value.updatedAt !== saved.updatedAt) return { ok: false, status: 409, json: async () => ({ currentLesson: saved }) };
      saved = { ...value, updatedAt: `2026-10-23T14:22:${10 + writes.length}.997Z` };
      return { ok: true, json: async () => ({ lesson: saved }) };
    }
    return { ok: true, json: async () => ({ lessons: [lesson], media: [], versions: [], courses: [], analytics: null }) };
  }));
  await act(async () => { render(<LessonManagementDashboard />); });
  fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Published edit" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(writes).toHaveLength(1);
  expect(saved.status).toBe("draft");
  fireEvent.click(screen.getByRole("button", { name: /^Publish$/ }));
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(saved).toMatchObject({ title: "Published edit", status: "published" });
  expect(writes[1].updatedAt).toBe("2026-10-23T14:22:11.997Z");
  act(() => { capture.savedDisplay.splice(0).forEach(callback => callback()); });
  expect(screen.queryByText(/This lesson changed/)).toBeNull();
});

it("preserves a newer server refresh when an earlier saved display is deferred", async () => {
  vi.useFakeTimers();
  capture.deferSavedDisplay = true;
  const lesson = { id: "refreshed-editor", title: "Original", titleAr: "عنوان", description: "Description", descriptionAr: "وصف", summary: "Summary", summaryAr: "ملخص", slug: "refreshed-editor", courseId: "c1", status: "draft", category: "beginner", order: 1, durationMinutes: 1, updatedAt: "2026-10-23T14:22:06.590Z", assets: { resources: [], videoChapters: [] }, quiz: [], objectives: [], objectivesAr: [], takeaways: [], takeawaysAr: [], keywords: [], keywordsAr: [], tags: [], tagsAr: [] } as unknown as Lesson;
  let saved = lesson;
  const writes: Lesson[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const value = JSON.parse(String(init.body)).lesson as Lesson; writes.push(value);
      if (value.updatedAt !== saved.updatedAt) return { ok: false, status: 409, json: async () => ({ currentLesson: saved }) };
      saved = { ...value, updatedAt: `2026-10-23T14:22:${10 + writes.length * 10}.997Z` };
      return { ok: true, json: async () => ({ lesson: saved }) };
    }
    return { ok: true, json: async () => ({ lessons: [saved], media: [], versions: [], courses: [], analytics: null }) };
  }));
  await act(async () => { render(<LessonManagementDashboard />); });
  fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Local autosave" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(writes).toHaveLength(1);
  saved = { ...saved, title: "Newer server title", updatedAt: "2026-10-23T14:22:25.997Z" };
  await act(async () => { fireEvent.change(screen.getByPlaceholderText("ADMIN_ACCESS_KEY"), { target: { value: "synthetic-refresh" } }); });
  expect((screen.getByLabelText("English title") as HTMLInputElement).value).toBe("Newer server title");
  act(() => { capture.savedDisplay.splice(0).forEach(callback => callback()); });
  expect((screen.getByLabelText("English title") as HTMLInputElement).value).toBe("Newer server title");
  fireEvent.click(screen.getByRole("button", { name: /^Publish$/ }));
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(writes[1]).toMatchObject({ title: "Newer server title", status: "published", updatedAt: "2026-10-23T14:22:25.997Z" });
  expect(saved.status).toBe("published");
});

it("queues Publish before deferred React effects can consume an older draft", async () => {
  vi.useFakeTimers();
  const lesson = { id: "controlled-editor", title: "Original", titleAr: "عنوان", description: "Description", descriptionAr: "وصف", summary: "Summary", summaryAr: "ملخص", slug: "controlled-editor", courseId: "c1", status: "draft", category: "beginner", order: 1, durationMinutes: 1, updatedAt: "1", assets: { resources: [], videoChapters: [] }, quiz: [], objectives: [], objectivesAr: [], takeaways: [], takeawaysAr: [], keywords: [], keywordsAr: [], tags: [], tagsAr: [] } as unknown as Lesson;
  const writes: Lesson[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      const value = JSON.parse(String(init.body)).lesson as Lesson; writes.push(value);
      return { ok: true, json: async () => ({ lesson: { ...value, updatedAt: String(writes.length + 1) } }) };
    }
    return { ok: true, json: async () => ({ lessons: [lesson], media: [], versions: [], courses: [], analytics: null }) };
  }));
  await act(async () => { render(<LessonManagementDashboard />); });
  fireEvent.change(screen.getByLabelText("English title"), { target: { value: "Edited title" } });
  act(() => {
    screen.getByRole("button", { name: /^Publish$/ }).click();
    // The domain queue must own the command before React commits its display.
    expect(capture.enqueue.mock.lastCall?.[0]).toMatchObject({ title: "Edited title", status: "published" });
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ title: "Edited title", status: "published" });
});
