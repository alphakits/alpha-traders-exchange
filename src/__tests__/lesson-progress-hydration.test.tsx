import React, { act, type ComponentProps } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/react";

const testLocale = vi.hoisted(() => ({ value: "en" }));
vi.mock("next-intl", () => ({ useLocale: () => testLocale.value }));
vi.mock("@/i18n/navigation", () => ({ Link: (props: ComponentProps<"a">) => <a {...props} /> }));
vi.mock("next/image", () => ({ default: () => null }));
vi.mock("next/dynamic", () => ({ default: () => ({ onCompleted }: { onCompleted?: (score: number) => void }) => onCompleted ? <button onClick={() => onCompleted(0)}>Submit practice attempt</button> : null }));
vi.mock("@/components/lessons/video-player", () => ({ VideoPlayer: () => null }));
vi.mock("@/lib/supabase/client", () => ({ createClient: vi.fn() }));

import { LessonInterface } from "@/components/lessons/lesson-interface";
import { AcademyRoadmap } from "@/components/academy/academy-roadmap";
import { StudentDashboard } from "@/components/dashboard/student-dashboard";
import { getCourseById, getLessonBySlug } from "@/lib/content";
import { getLessonProgressState } from "@/lib/learning-progress";
import { PAGE_SECTION_NAVIGATION_EVENT } from "@/lib/page-section-navigation";
import { createClient } from "@/lib/supabase/client";

const lesson = getLessonBySlug("candles-foundation")!;
const props = { lesson, courseLessons: [lesson] };
let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.clearAllMocks();
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.appendChild(container);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  if (root) await act(() => root!.unmount());
  root = undefined;
  container.remove();
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("lesson progress hydration", () => {
  it("opens a requested lesson panel without requiring a second click or a native hashchange", async () => {
    testLocale.value = "en";
    container.innerHTML = renderToString(<LessonInterface {...props} />);
    await act(async () => { root = hydrateRoot(container, <LessonInterface {...props} />); });
    await act(async () => { window.dispatchEvent(new CustomEvent(PAGE_SECTION_NAVIGATION_EVENT, { detail: "lesson-quiz" })); });
    expect(container.querySelector('#study-tab-quiz')?.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector('#study-panel-quiz')?.hasAttribute("hidden")).toBe(false);
  });

  it("opens the quiz when a student follows the dashboard's direct quiz link", async () => {
    testLocale.value = "en";
    window.history.replaceState(null, "", "/en/lessons/candles-foundation#lesson-quiz");
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    container.innerHTML = renderToString(<LessonInterface {...props} />);
    await act(async () => { root = hydrateRoot(container, <LessonInterface {...props} />); });
    expect(container.querySelector('#study-tab-quiz')?.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelector('#study-panel-quiz')?.hasAttribute("hidden")).toBe(false);
    expect(scroll).toHaveBeenCalled();
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  it("retains earned completion when a later practice attempt scores lower", async () => {
    testLocale.value = "en";
    container.innerHTML = renderToString(<LessonInterface {...props} />);
    const completed = { ...getLessonProgressState(lesson.id, lesson.courseId, lesson.slug), videoWatched: true, pdfOpened: true, quizCompleted: true, quizScore: 100, lessonCompleted: true };
    window.localStorage.setItem("alpha-traders:lesson-progress", JSON.stringify({ [lesson.id]: completed }));
    await act(async () => { root = hydrateRoot(container, <LessonInterface {...props} />); });
    await act(async () => { (container.querySelector('#study-tab-quiz') as HTMLButtonElement).click(); });
    await act(async () => { fireEvent.click(Array.from(container.querySelectorAll("button")).find(button => button.textContent === "Submit practice attempt")!); });
    expect(getLessonProgressState(lesson.id, lesson.courseId, lesson.slug)).toMatchObject({ quizScore: 100, lessonCompleted: true });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it("saves the final note edit before immediate navigation", async () => {
    testLocale.value = "en";
    container.innerHTML = renderToString(<LessonInterface {...props} />);
    await act(async () => { root = hydrateRoot(container, <LessonInterface {...props} />); });
    await act(async () => { (container.querySelector('#study-tab-notes') as HTMLButtonElement).click(); });
    await act(async () => {
      fireEvent.change(container.querySelector("textarea")!, { target: { value: "Keep this last character!" } });
    });
    // No debounce timer is advanced before leaving the page.
    await act(async () => { root!.unmount(); root = undefined; });
    expect(getLessonProgressState(lesson.id, lesson.courseId, lesson.slug).notes).toBe("Keep this last character!");
  });

  it("keeps the note draft and explains when browser storage rejects a save", async () => {
    testLocale.value = "en";
    container.innerHTML = renderToString(<LessonInterface {...props} />);
    await act(async () => { root = hydrateRoot(container, <LessonInterface {...props} />); });
    await act(async () => { (container.querySelector('#study-tab-notes') as HTMLButtonElement).click(); });
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota exceeded", "QuotaExceededError"); });
    await act(async () => { fireEvent.change(container.querySelector("textarea")!, { target: { value: "Copy this unsaved draft" } }); });
    expect(container.querySelector("textarea")?.value).toBe("Copy this unsaved draft");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("could not save");
    expect(container.querySelector('[role="status"]')?.textContent).not.toContain("✓ Saved");
    storage.mockRestore();
  });

  it.each([
    { locale: "en", completed: false },
    { locale: "en", completed: true },
    { locale: "ar", completed: false },
    { locale: "ar", completed: true },
  ])("restores $locale notes and completion=$completed without replacing the server HTML", async ({ locale, completed }) => {
    testLocale.value = locale;
    const saved = {
      ...getLessonProgressState(lesson.id, lesson.courseId, lesson.slug),
      notes: "My retained course notes",
      videoPositionSeconds: 90,
      pdfReadProgress: 45,
      videoWatched: completed,
      pdfOpened: true,
      quizScore: completed ? 100 : null,
      quizCompleted: completed,
      lessonCompleted: completed,
    };
    // Server HTML has no browser storage; the returning learner does.
    container.innerHTML = renderToString(<LessonInterface {...props} />);
    window.localStorage.setItem("alpha-traders:lesson-progress", JSON.stringify({ [lesson.id]: saved }));
    const originalHeading = container.querySelector("h1");
    const recoverableErrors = vi.fn();
    await act(async () => {
      root = hydrateRoot(container, <LessonInterface {...props} />, { onRecoverableError: recoverableErrors });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(recoverableErrors).not.toHaveBeenCalled();
    expect(container.querySelector("h1")).toBe(originalHeading);
    await act(async () => { (container.querySelector('#study-tab-notes') as HTMLButtonElement).click(); });
    expect(container.querySelector("textarea")?.value).toBe(saved.notes);
    expect(container.querySelector('#study-panel-notes')?.getAttribute('hidden')).toBeNull();
    expect(container.textContent).toContain(`${completed ? 100 : 0}% ${locale === "ar" ? "مكتمل" : "complete"}`);
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem("alpha-traders:lesson-progress")!)[lesson.id]).toEqual(saved);
    expect(container.querySelector('a[href="/learn-with-mark"]') !== null).toBe(completed);
    expect(createClient).not.toHaveBeenCalled();
  });

  it.each(["en", "ar"])("hydrates the %s roadmap and restores its completed lesson", async (locale) => {
    testLocale.value = locale;
    const course = { ...getCourseById(lesson.courseId)!, lessons: [lesson] };
    const element = <AcademyRoadmap courses={[course]} />;
    container.innerHTML = renderToString(element);
    window.localStorage.setItem("alpha-traders:lesson-progress", JSON.stringify({
      [lesson.id]: { ...getLessonProgressState(lesson.id, lesson.courseId, lesson.slug), lessonCompleted: true },
    }));
    const recoverableErrors = vi.fn();
    await act(async () => { root = hydrateRoot(container, element, { onRecoverableError: recoverableErrors }); });
    expect(recoverableErrors).not.toHaveBeenCalled();
    expect(container.textContent).toContain("100%");
  });

  it.each(["en", "ar"])("hydrates the %s dashboard and restores its saved note", async (locale) => {
    testLocale.value = locale;
    container.innerHTML = renderToString(<StudentDashboard />);
    window.localStorage.setItem("alpha-traders:lesson-progress", JSON.stringify({
      [lesson.id]: { ...getLessonProgressState(lesson.id, lesson.courseId, lesson.slug), notes: "Retained dashboard note", lessonCompleted: true },
    }));
    const recoverableErrors = vi.fn();
    await act(async () => { root = hydrateRoot(container, <StudentDashboard />, { onRecoverableError: recoverableErrors }); });
    expect(recoverableErrors).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Retained dashboard note");
    expect(container.textContent).toContain("1/5");
  });
});
