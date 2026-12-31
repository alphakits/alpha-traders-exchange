import { csvRow } from "@/lib/csv";
import path from "path";
import { randomUUID } from "crypto";
import { isDeepStrictEqual } from "node:util";
import { getAdminContentRepository } from "@/lib/admin-content-repository";
import { createSupabaseAdminClient, getAdminMediaBucket } from "@/lib/supabase-admin";
import { validateTextUploadContent, validateUploadContent, type ValidatedUploadType } from "@/lib/file-content-validation";
import type { Lesson, LessonCategory, LessonStatus, QuizQuestion } from "@/types/academy";
import type { AdminAnalytics, LessonVersion, MediaItem, MediaProvider, MediaType } from "@/types/admin";

type LessonUpdate = Partial<Lesson> & Pick<Lesson, "id">;

export class InvalidLessonChange extends Error {}

export class LessonConflictError extends Error {
  constructor(readonly currentLesson: Lesson) {
    super("This lesson changed in another tab. Your edits are still here; review the saved version before retrying.");
    this.name = "LessonConflictError";
  }
}
function nextLessonRevision(current: Lesson) {
  return new Date(Math.max(Date.now(), (Date.parse(current.updatedAt ?? "") || 0) + 1)).toISOString();
}

async function mutateAdminContent<T>(action: () => Promise<T>) {
  const repository = await getAdminContentRepository();
  return repository.mutate(action);
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);
}

function normalizeCategory(category: string | undefined, courseId: string): LessonCategory {
  if (category === "beginner" || category === "intermediate" || category === "advanced") return category;
  if (courseId === "c1") return "beginner";
  if (courseId === "c2") return "intermediate";
  return "advanced";
}

function normalizeStatus(status: string | undefined): LessonStatus {
  return status === "draft" ? "draft" : "published";
}

function normalizeQuestions(quiz: QuizQuestion[] | undefined): QuizQuestion[] {
  return (quiz ?? []).map((item) => ({
    ...item,
    type: item.type === "true-false" ? "true-false" : "multiple-choice",
    question: item.question ?? "",
    questionAr: item.questionAr ?? "",
    options: Array.isArray(item.options) ? item.options : [],
    optionsAr: Array.isArray(item.optionsAr) ? item.optionsAr : [],
    explanation: item.explanation ?? "",
    explanationAr: item.explanationAr ?? "",
  }));
}

function normalizeLesson(lesson: Lesson): Lesson {
  return {
    ...lesson,
    slug: slugify(lesson.slug || lesson.title || lesson.id),
    category: normalizeCategory(lesson.category, lesson.courseId),
    status: normalizeStatus(lesson.status),
    difficulty: lesson.difficulty ?? "medium",
    xpReward: lesson.xpReward ?? 100,
    lessonNumber: lesson.lessonNumber ?? lesson.order,
    estimatedDurationMinutes: lesson.estimatedDurationMinutes ?? lesson.durationMinutes,
    instructor: lesson.instructor ?? "",
    thumbnail: lesson.thumbnail ?? "",
    // Legacy rows need a stable revision across reads, until their first edit.
    updatedAt: lesson.updatedAt ?? "1970-01-01T00:00:00.000Z",
    assets: {
      ...lesson.assets,
      videoId: lesson.assets.videoId ?? "",
      pdfFileId: lesson.assets.pdfFileId ?? "",
    },
    quiz: normalizeQuestions(lesson.quiz),
    quizSettings: lesson.quizSettings ?? {
      passingScore: 70,
      randomizedOrder: false,
      instantFeedback: true,
    },
  };
}

function normalizeMediaItem(item: MediaItem): MediaItem {
  return {
    ...item,
    usedByLessonIds: Array.isArray(item.usedByLessonIds) ? item.usedByLessonIds.filter(Boolean) : [],
  };
}

export async function readLessons(): Promise<Lesson[]> {
  const repository = await getAdminContentRepository();
  const lessons = await repository.loadLessons();
  return lessons.map(normalizeLesson).sort((a, b) => a.order - b.order);
}

export async function writeLessons(lessons: Lesson[]) {
  const repository = await getAdminContentRepository();
  const normalized = lessons.map(normalizeLesson).sort((a, b) => a.order - b.order);
  await repository.saveLessons(normalized);
}

export async function readVersions() {
  const repository = await getAdminContentRepository();
  const versions = await repository.loadVersions();
  return versions.sort((a, b) => +new Date(b.timestamp) - +new Date(a.timestamp));
}

export async function appendVersion(entry: Omit<LessonVersion, "id" | "timestamp">) {
  return mutateAdminContent(async () => {
    const repository = await getAdminContentRepository();
    const current = await repository.loadVersions();
    const next: LessonVersion = {
      ...entry,
      id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
    };
    await repository.saveVersions([next, ...current].slice(0, 500));
  });
}

export async function readMediaLibrary() {
  const repository = await getAdminContentRepository();
  const items = await repository.loadMedia();
  return items
    .map(normalizeMediaItem)
    .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
}

export async function writeMediaLibrary(items: MediaItem[]) {
  const repository = await getAdminContentRepository();
  await repository.saveMedia(items.map(normalizeMediaItem));
}

function ensureUniqueSlug(lessons: Lesson[], proposedSlug: string, exceptId?: string) {
  const base = slugify(proposedSlug);
  let slug = base || `lesson-${Date.now()}`;
  let counter = 2;
  while (lessons.some((lesson) => lesson.slug === slug && lesson.id !== exceptId)) {
    slug = `${base}-${counter}`;
    counter += 1;
  }
  return slug;
}

export function validateLessonPayload(lesson: Lesson, existing: Lesson[], mode: "create" | "update") {
  if (!lesson.courseId.trim()) throw new InvalidLessonChange("Course category is required.");
  if (lesson.durationMinutes <= 0) throw new InvalidLessonChange("Estimated duration must be positive.");
  if (lesson.xpReward !== undefined && lesson.xpReward < 0) throw new InvalidLessonChange("XP reward cannot be negative.");
  if (mode === "create" && existing.some((item) => item.id === lesson.id)) throw new InvalidLessonChange("Duplicate lesson ID.");
  if (existing.some((item) => item.slug === lesson.slug && item.id !== lesson.id)) throw new InvalidLessonChange("Duplicate lesson slug.");

  // Drafts may be created while translation is still in progress. Publishing
  // is fail-closed: both language editions must be authored independently.
  if (lesson.status !== "published") return;
  if (!lesson.title.trim()) throw new InvalidLessonChange("English lesson title is required before publishing.");
  if (!lesson.titleAr.trim()) throw new InvalidLessonChange("Arabic lesson title is required before publishing.");
  if (!lesson.description.trim()) throw new InvalidLessonChange("English lesson description is required before publishing.");
  if (!lesson.descriptionAr.trim()) throw new InvalidLessonChange("Arabic lesson description is required before publishing.");
  if (!lesson.summary.trim()) throw new InvalidLessonChange("English lesson summary is required before publishing.");
  if (!lesson.summaryAr.trim()) throw new InvalidLessonChange("Arabic lesson summary is required before publishing.");

  for (const [index, question] of lesson.quiz.entries()) {
    const number = index + 1;
    if (!question.question.trim()) throw new InvalidLessonChange(`Quiz question ${number} needs English text before publishing.`);
    if (!question.questionAr.trim()) throw new InvalidLessonChange(`Quiz question ${number} needs Arabic text before publishing.`);
    if (!question.options.length || question.options.some((option) => !option.trim())) {
      throw new InvalidLessonChange(`Quiz question ${number} needs complete English options before publishing.`);
    }
    if (question.optionsAr.length !== question.options.length || question.optionsAr.some((option) => !option.trim())) {
      throw new InvalidLessonChange(`Quiz question ${number} needs matching Arabic options before publishing.`);
    }
    if (!question.explanation.trim()) throw new InvalidLessonChange(`Quiz question ${number} needs an English explanation before publishing.`);
    if (!question.explanationAr.trim()) throw new InvalidLessonChange(`Quiz question ${number} needs an Arabic explanation before publishing.`);
    if (question.correctIndex < 0 || question.correctIndex >= question.options.length) {
      throw new InvalidLessonChange(`Quiz question ${number} has an invalid correct answer index.`);
    }
  }
}

export async function createLesson(input: Partial<Lesson>, role: LessonVersion["role"]) {
  return mutateAdminContent(async () => {
    const lessons = await readLessons();
    const nextOrder = lessons.length ? Math.max(...lessons.map((item) => item.order)) + 1 : 1;
    const id = input.id?.trim() || `l-${randomUUID()}`;
    const lesson: Lesson = normalizeLesson({
      id,
      updatedAt: new Date().toISOString(),
      courseId: input.courseId || "c1",
      module: input.module || "Module",
      moduleAr: input.moduleAr || "الوحدة",
      slug: ensureUniqueSlug(lessons, input.slug || input.title || id),
      title: input.title || "",
      titleAr: input.titleAr || "",
      description: input.description || "",
      descriptionAr: input.descriptionAr || "",
      summary: input.summary || "",
      summaryAr: input.summaryAr || "",
      objectives: input.objectives || [],
      objectivesAr: input.objectivesAr || [],
      takeaways: input.takeaways || [],
      takeawaysAr: input.takeawaysAr || [],
      keywords: input.keywords || [],
      keywordsAr: input.keywordsAr || [],
      durationMinutes: input.durationMinutes || 1,
      order: input.order || nextOrder,
      tags: input.tags || [],
      tagsAr: input.tagsAr || [],
      assets: input.assets || {
        videoProvider: "self-hosted",
        videoId: "",
        videoUrl: "",
        videoChapters: [],
        pdfProvider: "google-drive",
        pdfFileId: "",
        pdfUrl: "",
        presentationUrl: "",
        notes: "",
        notesAr: "",
        resources: [],
      },
      quiz: normalizeQuestions(input.quiz),
      category: normalizeCategory(input.category, input.courseId || "c1"),
      status: normalizeStatus(input.status),
      lessonNumber: input.lessonNumber || nextOrder,
      estimatedDurationMinutes: input.estimatedDurationMinutes || input.durationMinutes || 1,
      difficulty: input.difficulty || "medium",
      xpReward: input.xpReward ?? 100,
      thumbnail: input.thumbnail || "",
      instructor: input.instructor || "",
      quizSettings: input.quizSettings || {
        passingScore: 70,
        randomizedOrder: false,
        instantFeedback: true,
      },
    });

    validateLessonPayload(lesson, lessons, "create");
    const merged = [...lessons, lesson].sort((a, b) => a.order - b.order);
    await writeLessons(merged);
    await appendVersion({ lessonId: lesson.id, action: "created", role, snapshot: lesson });
    return lesson;
  });
}

export async function updateLesson(input: LessonUpdate, role: LessonVersion["role"]) {
  return mutateAdminContent(async () => {
    const lessons = await readLessons();
    const index = lessons.findIndex((item) => item.id === input.id);
    if (index === -1) throw new InvalidLessonChange("Lesson not found.");

    const current = lessons[index];
    const merged = normalizeLesson({
      ...current,
      ...input,
      slug: ensureUniqueSlug(lessons, input.slug || current.slug, current.id),
      assets: {
        ...current.assets,
        ...(input.assets || {}),
        videoId: input.assets?.videoId ?? current.assets.videoId ?? "",
        pdfFileId: input.assets?.pdfFileId ?? current.assets.pdfFileId ?? "",
      },
      quiz: normalizeQuestions(input.quiz ?? current.quiz),
    });

    if (input.updatedAt !== undefined) {
      // An acknowledged retry may arrive with its original revision after a
      // response was lost. It must not write a second audit or revert content.
      if (isDeepStrictEqual({ ...merged, updatedAt: current.updatedAt }, current)) return current;
      if (input.updatedAt !== current.updatedAt) throw new LessonConflictError(current);
    }
    merged.updatedAt = nextLessonRevision(current);
    validateLessonPayload(merged, lessons, "update");
    lessons[index] = merged;
    await writeLessons(lessons);
    await appendVersion({ lessonId: merged.id, action: "updated", role, snapshot: merged });
    if (input.status !== undefined) {
      await appendVersion({ lessonId: merged.id, action: merged.status === "published" ? "published" : "unpublished", role, snapshot: merged });
    }
    return merged;
  });
}

export async function deleteLesson(lessonId: string, role: LessonVersion["role"]) {
  return mutateAdminContent(async () => {
    const lessons = await readLessons();
    const target = lessons.find((item) => item.id === lessonId);
    if (!target) throw new InvalidLessonChange("Lesson not found.");
    const next = lessons.filter((item) => item.id !== lessonId);
    await writeLessons(next.map((lesson, idx) => ({ ...lesson, order: idx + 1, lessonNumber: lesson.lessonNumber ?? idx + 1 })));
    await appendVersion({ lessonId, action: "deleted", role, snapshot: target });
  });
}

export async function duplicateLesson(lessonId: string, role: LessonVersion["role"]) {
  return mutateAdminContent(async () => {
    const lessons = await readLessons();
    const source = lessons.find((item) => item.id === lessonId);
    if (!source) throw new InvalidLessonChange("Lesson not found.");
    const duplicate = normalizeLesson({
      ...source,
      id: `l-${randomUUID()}`,
      slug: ensureUniqueSlug(lessons, `${source.slug}-copy`),
      title: `${source.title} (Copy)`,
      titleAr: `${source.titleAr} (نسخة)`,
      status: "draft",
      order: lessons.length + 1,
      lessonNumber: lessons.length + 1,
      updatedAt: new Date().toISOString(),
    });
    const next = [...lessons, duplicate];
    await writeLessons(next);
    await appendVersion({ lessonId: duplicate.id, action: "duplicated", role, snapshot: duplicate });
    return duplicate;
  });
}

export async function reorderLessons(input: Array<{ id: string; order: number; category?: LessonCategory; courseId?: string }>, role: LessonVersion["role"]) {
  return mutateAdminContent(async () => {
    const map = new Map(input.map((item) => [item.id, item]));
    const lessons = await readLessons();
    const next = lessons
      .map((lesson) => {
        const patch = map.get(lesson.id);
        if (!patch) return lesson;
        return normalizeLesson({
          ...lesson,
          order: patch.order,
          lessonNumber: patch.order,
          category: patch.category ?? lesson.category,
          courseId: patch.courseId ?? lesson.courseId,
          updatedAt: nextLessonRevision(lesson),
        });
      })
      .sort((a, b) => a.order - b.order);

    await writeLessons(next);
    await appendVersion({ lessonId: "bulk", action: "reordered", role, snapshot: null });
    return next;
  });
}

export async function setLessonStatus(lessonId: string, status: LessonStatus, role: LessonVersion["role"]) {
  return updateLesson({ id: lessonId, status }, role);
}

export function searchLessons(lessons: Lesson[], query: {
  term?: string;
  category?: LessonCategory | "all";
  lessonNumber?: number;
  status?: LessonStatus | "all";
}) {
  const term = query.term?.trim().toLowerCase() ?? "";
  return lessons.filter((lesson) => {
    if (query.category && query.category !== "all" && lesson.category !== query.category) return false;
    if (query.status && query.status !== "all" && lesson.status !== query.status) return false;
    if (query.lessonNumber && lesson.lessonNumber !== query.lessonNumber) return false;
    if (!term) return true;
    const haystack = [
      lesson.title,
      lesson.titleAr,
      lesson.slug,
      lesson.description,
      lesson.summary,
      lesson.instructor || "",
      lesson.category || "",
      lesson.status || "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(term);
  });
}

export async function addMediaItem(input: {
  type: MediaType;
  provider: MediaProvider;
  name: string;
  url: string;
  storageBucket?: string;
  storageKey?: string;
  mimeType?: string;
  size?: number;
  lessonId?: string;
}) {
  return mutateAdminContent(async () => {
    const items = await readMediaLibrary();
    const now = new Date().toISOString();
    const existing = items.find((item) => item.url === input.url);
    if (existing) {
      if (input.lessonId && !existing.usedByLessonIds.includes(input.lessonId)) {
        existing.usedByLessonIds.push(input.lessonId);
        existing.updatedAt = now;
        existing.storageBucket = input.storageBucket ?? existing.storageBucket;
        existing.storageKey = input.storageKey ?? existing.storageKey;
        await writeMediaLibrary(items);
      }
      return existing;
    }

    const item: MediaItem = {
      id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: input.type,
      provider: input.provider,
      name: input.name,
      url: input.url,
      storageBucket: input.storageBucket,
      storageKey: input.storageKey,
      mimeType: input.mimeType,
      size: input.size,
      createdAt: now,
      updatedAt: now,
      usedByLessonIds: input.lessonId ? [input.lessonId] : [],
    };
    await writeMediaLibrary([item, ...items]);
    return item;
  });
}

export async function removeMediaItem(mediaId: string) {
  const items = await readMediaLibrary();
  const target = items.find((item) => item.id === mediaId);
  if (!target) {
    return;
  }

  if (target.storageKey) {
    const client = createSupabaseAdminClient();
    const bucket = target.storageBucket || getAdminMediaBucket();
    const { error } = await client.storage.from(bucket).remove([target.storageKey]);
    if (error) {
      throw new Error(`Failed to remove media from storage: ${error.message}`);
    }
  }

  // Storage I/O must not hold the content lock or overwrite uploads made while it was pending.
  await mutateAdminContent(async () => {
    const current = await readMediaLibrary();
    const match = current.find(item => item.id === mediaId);
    if (!match) return;
    if (!isDeepStrictEqual(match, target)) throw new Error("Media changed during removal.");
    await writeMediaLibrary(current.filter(item => item.id !== mediaId));
  });
}

export function inferMediaType(fileName: string): MediaType {
  const ext = path.extname(fileName).toLowerCase();
  if ([".mp4", ".webm", ".mov", ".mkv", ".m4v"].includes(ext)) return "video";
  if (ext === ".pdf") return "pdf";
  if ([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"].includes(ext)) return "image";
  return "other";
}

export async function saveUploadedFile(bytes: Buffer, fileName: string, mimeType: string) {
  const ext = path.extname(fileName).toLowerCase();
  const stem = slugify(path.basename(fileName, ext)) || "asset";
  const safeName = `${stem}-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`;
  const bucket = getAdminMediaBucket();
  const storageKey = `academy/${new Date().getUTCFullYear()}/${safeName}`;
  const client = createSupabaseAdminClient();
  const { error } = await client.storage.from(bucket).upload(storageKey, bytes, {
    contentType: mimeType,
    upsert: false,
  });
  if (error) {
    throw new Error(`Failed to upload media: ${error.message}`);
  }
  const { data } = client.storage.from(bucket).getPublicUrl(storageKey);
  return {
    publicUrl: data.publicUrl,
    storageBucket: bucket,
    storageKey,
  };
}

export class InvalidMediaUpload extends Error {}

export function validateUpload(fileName: string, size: number, bytes: Buffer) {
  if (size > 150 * 1024 * 1024) {
    throw new InvalidMediaUpload("Upload exceeds maximum allowed size (150MB).");
  }
  const ext = path.extname(fileName).toLowerCase();
  const types: Record<string, ValidatedUploadType | "application/json" | "text/csv"> = {
    ".mp4": "video/mp4", ".mov": "video/mp4", ".m4v": "video/mp4",
    ".webm": "video/webm", ".mkv": "video/webm", ".pdf": "application/pdf",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".gif": "image/gif", ".json": "application/json", ".csv": "text/csv",
  };
  const mimeType = types[ext];
  if (!mimeType) {
    throw new InvalidMediaUpload("Unsupported file type.");
  }
  const valid = mimeType === "application/json" || mimeType === "text/csv"
    ? validateTextUploadContent(bytes, mimeType)
    : validateUploadContent(bytes, mimeType);
  if (!valid) throw new InvalidMediaUpload("File content does not match the allowed format.");
  return mimeType;
}

export function toCsv(lessons: Lesson[]) {
  const header = ["id", "title", "slug", "category", "status", "lessonNumber", "difficulty", "durationMinutes", "xpReward", "videoProvider", "videoId", "videoUrl", "pdfProvider", "pdfFileId", "pdfUrl"];
  const rows = lessons.map((lesson) => [
    lesson.id,
    lesson.title,
    lesson.slug,
    lesson.category || "",
    lesson.status || "",
    lesson.lessonNumber || lesson.order,
    lesson.difficulty || "",
    lesson.durationMinutes,
    lesson.xpReward || "",
    lesson.assets.videoProvider,
    lesson.assets.videoId || "",
    lesson.assets.videoUrl,
    lesson.assets.pdfProvider,
    lesson.assets.pdfFileId || "",
    lesson.assets.pdfUrl,
  ]);
  return [header, ...rows]
    .map(csvRow)
    .join("\n");
}

export function buildAnalytics(lessons: Lesson[]): AdminAnalytics {
  const totalLessons = lessons.length;
  const publishedLessons = lessons.filter((lesson) => lesson.status !== "draft").length;
  const draftLessons = totalLessons - publishedLessons;
  return {
    totalLessons,
    publishedLessons,
    draftLessons,
    students: 0,
    completedLessons: 0,
    averageProgress: 0,
    averageQuizScore: 0,
  };
}
