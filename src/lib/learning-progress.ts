"use client";

import type { Lesson } from "@/types/academy";

const PROGRESS_STORAGE = "alpha-traders:lesson-progress";
const LEARNING_META_STORAGE = "alpha-traders:learning-meta";
const QUIZ_PASS_PERCENT = 70;

export type LearningEventType =
  | "video_watched"
  | "pdf_opened"
  | "pdf_progress"
  | "quiz_completed"
  | "lesson_completed"
  | "bookmark_toggled"
  | "notes_updated"
  | "video_position_updated";

export type LessonProgressState = {
  lessonId: string;
  courseId: string;
  lessonSlug: string;
  videoWatched: boolean;
  pdfOpened: boolean;
  quizCompleted: boolean;
  lessonCompleted: boolean;
  bookmarked: boolean;
  quizScore: number | null;
  notes: string;
  notesSavedAt: string | null;
  pdfReadProgress: number;
  videoPositionSeconds: number;
  updatedAt: string;
};

type LearningMeta = {
  lastLessonId: string | null;
  lastLessonSlug: string | null;
  lastCourseId: string | null;
  lastActivityAt: string | null;
  totalStudyMinutes: number;
};

export function createDefaultLessonProgress(lessonId: string, courseId: string, lessonSlug: string): LessonProgressState {
  return {
    lessonId,
    courseId,
    lessonSlug,
    videoWatched: false,
    pdfOpened: false,
    quizCompleted: false,
    lessonCompleted: false,
    bookmarked: false,
    quizScore: null,
    notes: "",
    notesSavedAt: null,
    pdfReadProgress: 0,
    videoPositionSeconds: 0,
    updatedAt: new Date().toISOString(),
  };
}

function defaultMeta(): LearningMeta {
  return {
    lastLessonId: null,
    lastLessonSlug: null,
    lastCourseId: null,
    lastActivityAt: null,
    totalStudyMinutes: 0,
  };
}

function readAllProgress() {
  if (typeof window === "undefined") return {} as Record<string, LessonProgressState>;
  try {
    const raw = window.localStorage.getItem(PROGRESS_STORAGE);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, LessonProgressState>
      : {} as Record<string, LessonProgressState>;
  } catch {
    return {} as Record<string, LessonProgressState>;
  }
}

function writeAllProgress(value: Record<string, LessonProgressState>) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(PROGRESS_STORAGE, JSON.stringify(value));
}

function readLearningMeta() {
  if (typeof window === "undefined") return defaultMeta();
  const raw = window.localStorage.getItem(LEARNING_META_STORAGE);
  if (!raw) return defaultMeta();
  try {
    return { ...defaultMeta(), ...(JSON.parse(raw) as LearningMeta) };
  } catch {
    return defaultMeta();
  }
}

function writeLearningMeta(meta: LearningMeta) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(LEARNING_META_STORAGE, JSON.stringify(meta));
}

export function getLessonProgressState(lessonId: string, courseId: string, lessonSlug: string) {
  const all = readAllProgress();
  return all[lessonId] ?? createDefaultLessonProgress(lessonId, courseId, lessonSlug);
}

export function getCourseProgressPercent(courseId: string, courseLessonIds: string[]) {
  if (!courseLessonIds.length) return 0;
  const all = readAllProgress();
  const completed = courseLessonIds.filter((lessonId) => all[lessonId]?.courseId === courseId && all[lessonId]?.lessonCompleted === true).length;
  return Math.round((completed / courseLessonIds.length) * 100);
}

/** Completion is exact, independent of the rounded percentage used for display. */
export function isCourseComplete(courseId: string, courseLessonIds: string[]) {
  if (!courseLessonIds.length) return false;
  const all = readAllProgress();
  return courseLessonIds.every((lessonId) => all[lessonId]?.courseId === courseId && all[lessonId]?.lessonCompleted === true);
}

export function isQuizPassed(score: number | null) {
  if (score === null) return false;
  return score >= QUIZ_PASS_PERCENT;
}

export function markLessonAsCurrent(lesson: Lesson) {
  const meta = readLearningMeta();
  writeLearningMeta({
    ...meta,
    lastLessonId: lesson.id,
    lastLessonSlug: lesson.slug,
    lastCourseId: lesson.courseId,
    lastActivityAt: new Date().toISOString(),
  });
}

export function addStudyMinutes(minutes: number) {
  const meta = readLearningMeta();
  writeLearningMeta({
    ...meta,
    totalStudyMinutes: Math.max(0, meta.totalStudyMinutes + minutes),
    lastActivityAt: new Date().toISOString(),
  });
}

export function getLearningMeta() {
  return readLearningMeta();
}

export function getAllLessonProgress() {
  return Object.values(readAllProgress());
}

export function getDashboardSnapshot(lessons: Lesson[]) {
  const progress = getAllLessonProgress();
  const meta = getLearningMeta();
  const completedLessons = progress.filter((item) => item.lessonCompleted).length;
  const hoursStudied = Number((meta.totalStudyMinutes / 60).toFixed(1));
  const currentLesson = lessons.find((lesson) => lesson.id === meta.lastLessonId) ?? lessons[0] ?? null;
  const recentNotes = progress
    .filter((item) => item.notes.trim().length > 0)
    .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))
    .slice(0, 3)
    .map((item) => ({
      lessonId: item.lessonId,
      lessonSlug: item.lessonSlug,
      note: item.notes,
      updatedAt: item.updatedAt,
    }));

  return {
    currentLesson,
    completedLessons,
    hoursStudied,
    lastActivityAt: meta.lastActivityAt,
    recentNotes,
  };
}

export async function updateLessonProgress({
  lessonId,
  courseId,
  lessonSlug,
  updater,
}: {
  lessonId: string;
  courseId: string;
  lessonSlug: string;
  eventType: LearningEventType;
  updater: (current: LessonProgressState) => LessonProgressState;
}) {
  const all = readAllProgress();
  const current = all[lessonId] ?? createDefaultLessonProgress(lessonId, courseId, lessonSlug);
  const nextBase = updater(current);

  const next = {
    ...nextBase,
    lessonId,
    courseId,
    lessonSlug,
    quizCompleted: isQuizPassed(nextBase.quizScore),
    lessonCompleted: nextBase.videoWatched && nextBase.pdfOpened && isQuizPassed(nextBase.quizScore),
    updatedAt: new Date().toISOString(),
  };

  all[lessonId] = next;
  writeAllProgress(all);

  const meta = readLearningMeta();
  writeLearningMeta({
    ...meta,
    lastLessonId: lessonId,
    lastLessonSlug: lessonSlug,
    lastCourseId: courseId,
    lastActivityAt: next.updatedAt,
  });

  // Progress is browser-local, like the native app's device-local store.
  // The legacy remote write had no read/restore path or authenticated owner.

  return next;
}
