"use client";

import { formatMoneyNumber } from "@/lib/accent-text";
import { fetchClientJson } from "@/lib/client-request-deadline";
import { createQueuedAutosave } from "@/lib/queued-autosave";
import { ActionFeedback, useActionFeedbackState } from "@/components/ui/action-feedback";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { AlertCircle, CheckCircle2, Download, FileUp, GripVertical, Loader2, Plus, Save, Search, Trash2, Upload } from "lucide-react";
import { useLocale } from "next-intl";
import type { Lesson, LessonCategory, LessonStatus, QuizQuestion, UserRole, VideoProvider } from "@/types/academy";
import type { AdminAnalytics, LessonVersion, MediaItem } from "@/types/admin";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type BootstrapPayload = {
  lessons: Lesson[];
  courses: Array<{ id: string; title: string; titleAr: string; level: string }>;
  media: MediaItem[];
  versions: LessonVersion[];
  analytics: AdminAnalytics;
};
class EditorSaveConflict extends Error {
  constructor(readonly currentLesson: Lesson) { super("This lesson changed in another tab. Choose which version to keep."); }
}

function newestLessonVersion(current: Lesson, acknowledged?: Lesson) {
  // API versions are canonical ISO timestamps; a refresh can be newer than
  // this editor's last acknowledged save.
  return acknowledged && (acknowledged.updatedAt ?? "") >= (current.updatedAt ?? "") ? acknowledged : current;
}

const pageSize = 10;

function mapCategoryToCourse(category: LessonCategory, courses: BootstrapPayload["courses"]) {
  const fallback = courses[0]?.id || "c1";
  if (category === "beginner") {
    return courses.find((course) => course.level === "beginner")?.id || fallback;
  }
  if (category === "intermediate") {
    return courses.find((course) => course.level === "intermediate" || course.level === "risk-management")?.id || fallback;
  }
  return courses.find((course) => course.level === "advanced" || course.level === "ict" || course.level === "psychology")?.id || fallback;
}

function lessonPublishReadinessError(lesson: Lesson, isAr: boolean) {
  const required: Array<[string, string, string]> = [
    [lesson.title, "English title", "العنوان بالإنجليزية"],
    [lesson.titleAr, "Arabic title", "العنوان بالعربية"],
    [lesson.description, "English description", "الوصف بالإنجليزية"],
    [lesson.descriptionAr, "Arabic description", "الوصف بالعربية"],
    [lesson.summary, "English summary", "الملخص بالإنجليزية"],
    [lesson.summaryAr, "Arabic summary", "الملخص بالعربية"],
  ];
  const missing = required.find(([value]) => !value.trim());
  if (missing) return isAr ? `${missing[2]} مطلوب قبل النشر.` : `${missing[1]} is required before publishing.`;
  for (const [index, question] of lesson.quiz.entries()) {
    const number = index + 1;
    if (!question.question.trim() || !question.questionAr.trim()) {
      return isAr ? `يجب كتابة السؤال ${number} بالإنجليزية والعربية.` : `Quiz question ${number} needs both English and Arabic text.`;
    }
    if (!question.options.length || question.options.some((option) => !option.trim()) || question.optionsAr.length !== question.options.length || question.optionsAr.some((option) => !option.trim())) {
      return isAr ? `يجب إكمال خيارات السؤال ${number} بالإنجليزية والعربية.` : `Quiz question ${number} needs complete matching English and Arabic options.`;
    }
    if (!question.explanation.trim() || !question.explanationAr.trim()) {
      return isAr ? `يجب كتابة شرح السؤال ${number} بالإنجليزية والعربية.` : `Quiz question ${number} needs both English and Arabic explanations.`;
    }
  }
  return null;
}

function adminError(isAr: boolean, englishFallback: string, arabicFallback: string, apiError?: string) {
  return isAr ? arabicFallback : apiError || englishFallback;
}

function unconfirmedChange(isAr: boolean) {
  return isAr ? "تعذّر تأكيد التغيير. راجع الدروس والوسائط قبل إعادة المحاولة." : "The change could not be confirmed. Check lessons and media before retrying.";
}

type LessonChangeResponse = { lesson?: Lesson; lessons?: Lesson[]; currentLesson?: Lesson; ok?: boolean; error?: string };

async function requestLessonChange(path: string, init: RequestInit, isAr: boolean) {
  const result = await fetchClientJson<LessonChangeResponse>(path, init).catch(() => null);
  if (!result?.payload || result.response.status >= 500) throw new Error(unconfirmedChange(isAr));
  const { response, payload } = result;
  if (response.status === 409 && payload.currentLesson) throw new EditorSaveConflict(payload.currentLesson);
  if (!response.ok) {
    throw new Error(adminError(isAr, "The lesson change was rejected.", "تعذّر تطبيق تغيير الدرس.", payload.error));
  }
  return payload;
}

function roleLabel(role: UserRole, isAr: boolean) {
  const labels: Record<UserRole, { en: string; ar: string }> = {
    admin: { en: "Admin", ar: "مدير" },
    editor: { en: "Editor", ar: "محرّر" },
    instructor: { en: "Instructor", ar: "مدرّب" },
    student: { en: "Student", ar: "طالب" },
  };
  return isAr ? labels[role].ar : labels[role].en;
}

function categoryLabel(category: LessonCategory, isAr: boolean) {
  const labels: Record<LessonCategory, { en: string; ar: string }> = {
    beginner: { en: "Beginner", ar: "مبتدئ" },
    intermediate: { en: "Intermediate", ar: "متوسط" },
    advanced: { en: "Advanced", ar: "متقدم" },
  };
  return isAr ? labels[category].ar : labels[category].en;
}

function statusLabel(status: LessonStatus, isAr: boolean) {
  if (status === "draft") return isAr ? "مسودة" : "Draft";
  return isAr ? "منشور" : "Published";
}

function difficultyLabel(difficulty: NonNullable<Lesson["difficulty"]>, isAr: boolean) {
  const labels: Record<NonNullable<Lesson["difficulty"]>, { en: string; ar: string }> = {
    easy: { en: "Easy", ar: "سهل" },
    medium: { en: "Medium", ar: "متوسط" },
    hard: { en: "Hard", ar: "صعب" },
    expert: { en: "Expert", ar: "خبير" },
  };
  return isAr ? labels[difficulty].ar : labels[difficulty].en;
}

function mediaTypeLabel(type: MediaItem["type"], isAr: boolean) {
  const labels: Record<MediaItem["type"], { en: string; ar: string }> = {
    video: { en: "Video", ar: "فيديو" }, pdf: { en: "PDF", ar: "ملف PDF" }, image: { en: "Image", ar: "صورة" },
    thumbnail: { en: "Thumbnail", ar: "صورة مصغرة" }, logo: { en: "Logo", ar: "شعار" }, other: { en: "Other", ar: "أخرى" },
  };
  return isAr ? labels[type].ar : labels[type].en;
}

function mediaProviderLabel(provider: MediaItem["provider"], isAr: boolean) {
  if (provider === "local") return isAr ? "تخزين محلي" : "Local storage";
  if (provider === "self-hosted") return isAr ? "استضافة داخلية" : "Self-hosted";
  const brands: Record<Exclude<MediaItem["provider"], "local" | "self-hosted">, string> = {
    "google-drive": "Google Drive", supabase: "Supabase", "bunny-stream": "Bunny Stream", "cloudflare-r2": "Cloudflare R2", vimeo: "Vimeo",
  };
  return brands[provider];
}

function versionActionLabel(action: LessonVersion["action"], isAr: boolean) {
  const labels: Record<LessonVersion["action"], { en: string; ar: string }> = {
    created: { en: "Created", ar: "تم الإنشاء" }, updated: { en: "Updated", ar: "تم التحديث" }, deleted: { en: "Deleted", ar: "تم الحذف" },
    duplicated: { en: "Duplicated", ar: "تم النسخ" }, published: { en: "Published", ar: "تم النشر" }, unpublished: { en: "Unpublished", ar: "تم إلغاء النشر" },
    reordered: { en: "Reordered", ar: "تم تغيير الترتيب" }, imported: { en: "Imported", ar: "تم الاستيراد" },
  };
  return isAr ? labels[action].ar : labels[action].en;
}

export function LessonManagementDashboard() {
  const locale = useLocale();
  const isAr = locale === "ar";
  const [role, setRole] = useState<UserRole>("admin");
  const [adminKey, setAdminKey] = useState("");
  const [loadState, setLoadState] = useState<"loading" | "ready" | "denied" | "unavailable">("loading");
  const [reload, setReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const libraryPending = useRef(false);
  const [changingLibrary, setChangingLibrary] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saveConflicts, setSaveConflicts] = useState<Record<string, Lesson>>({});
  const [dirty, setDirty] = useState(false);
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [versions, setVersions] = useState<LessonVersion[]>([]);
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null);
  const [courses, setCourses] = useState<BootstrapPayload["courses"]>([]);
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<LessonCategory | "all">("all");
  const [statusFilter, setStatusFilter] = useState<LessonStatus | "all">("all");
  const [page, setPage] = useState(1);
  const [toast, setToast, toastFeedbackKey] = useActionFeedbackState<string>("");
  const [dragLessonId, setDragLessonId] = useState<string | null>(null);
  const [importContentLocale, setImportContentLocale] = useState<"en" | "ar">(isAr ? "ar" : "en");
  const autosaveRef = useRef<ReturnType<typeof createQueuedAutosave<Lesson>> | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const selectedLesson = useMemo(() => lessons.find((lesson) => lesson.id === selectedLessonId) || null, [lessons, selectedLessonId]);

  const filteredLessons = useMemo(() => {
    const term = query.trim().toLowerCase();
    return lessons.filter((lesson) => {
      if (categoryFilter !== "all" && lesson.category !== categoryFilter) return false;
      if (statusFilter !== "all" && (lesson.status || "published") !== statusFilter) return false;
      if (!term) return true;
      const haystack = `${lesson.title} ${lesson.slug} ${lesson.lessonNumber || lesson.order} ${lesson.description}`.toLowerCase();
      return haystack.includes(term);
    });
  }, [categoryFilter, lessons, query, statusFilter]);

  const paginatedLessons = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredLessons.slice(start, start + pageSize);
  }, [filteredLessons, page]);

  const totalPages = Math.max(1, Math.ceil(filteredLessons.length / pageSize));

  const authHeaders = useCallback(() => {
    const headers: Record<string, string> = {
      "x-admin-role": role,
      "x-admin-actor": "dashboard-user",
    };
    if (adminKey.trim()) {
      headers["x-admin-key"] = adminKey.trim();
    }
    return headers;
  }, [adminKey, role]);

  const autosaveConfigRef = useRef({ authHeaders, isAr, setToast });
  autosaveConfigRef.current = { authHeaders, isAr, setToast };
  useEffect(() => {
    const queue = createQueuedAutosave<Lesson>({
      save: async (lesson, signal) => {
        const config = autosaveConfigRef.current;
        const payload = await requestLessonChange(`/api/admin/lessons/${lesson.id}`, { method: "PUT", signal,
          headers: { ...config.authHeaders(), "content-type": "application/json" }, body: JSON.stringify({ lesson }) }, config.isAr);
        if (payload.lesson?.id !== lesson.id) throw new Error(unconfirmedChange(config.isAr));
        return payload.lesson;
      },
      rebase: (pending, saved) => ({ ...pending, updatedAt: saved.updatedAt }),
      onAcknowledged: lesson => {
        setLessons(current => current.map(value => value.id === lesson.id ? { ...value, updatedAt: newestLessonVersion(value, lesson).updatedAt } : value));
        setSaveConflicts(current => { const next = { ...current }; delete next[lesson.id]; return next; });
      },
      onSaved: lesson => {
        setLessons(current => current.map(value => value.id === lesson.id ? queue.getDraft(lesson.id) ?? newestLessonVersion(value, queue.getAcknowledged(lesson.id) ?? lesson) : value));
        const config = autosaveConfigRef.current;
        config.setToast(config.isAr ? "✓ تم الحفظ تلقائياً" : "✓ Saved");
        if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = window.setTimeout(() => config.setToast(""), 1600);
      },
      onError: error => {
        const config = autosaveConfigRef.current;
        if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
        if (error instanceof EditorSaveConflict) {
          setSaveConflicts(current => ({ ...current, [error.currentLesson.id]: error.currentLesson }));
          config.setToast("");
        } else {
          config.setToast(error instanceof Error && !config.isAr ? error.message : unconfirmedChange(config.isAr));
        }
      },
      onState: state => { setSaving(state.saving); setDirty(state.dirty); setSaveFailed(state.failed); },
    });
    autosaveRef.current = queue;
    return () => { queue.dispose(); if (autosaveRef.current === queue) autosaveRef.current = null; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    setLoadState("loading");
    async function load() {
      const response = await fetch("/api/admin/bootstrap", {
        headers: authHeaders(), cache: "no-store", signal: controller.signal,
      });
      if (!response.ok) {
        if (current) setLoadState(response.status === 401 || response.status === 403 ? "denied" : "unavailable");
        return;
      }
      const payload = (await response.json()) as BootstrapPayload;
      if (!current) return;
      if (![payload.lessons, payload.media, payload.versions, payload.courses].every(Array.isArray)) {
        setLoadState("unavailable");
        return;
      }
      setLessons(() => autosaveRef.current?.merge(payload.lessons) ?? payload.lessons);
      setMedia(payload.media);
      setVersions(payload.versions);
      setAnalytics(payload.analytics);
      setCourses(payload.courses);
      setSelectedLessonId(id => id || payload.lessons[0]?.id || null);
      setLoadState("ready");
    }
    void load().catch(() => {
      if (current) setLoadState("unavailable");
    }).finally(() => window.clearTimeout(timeout));
    return () => { current = false; window.clearTimeout(timeout); controller.abort(); };
  }, [authHeaders, reload]);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (!importInputRef.current) return;
    importInputRef.current.setAttribute("webkitdirectory", "");
    importInputRef.current.setAttribute("directory", "");
  }, [loadState]);

  async function downloadLessons(format: "json" | "csv" | "backup") {
    try {
      const response = await fetch(`/api/admin/export?format=${format}`, {
        headers: authHeaders(), cache: "no-store", redirect: "error",
      });
      const type = format === "csv" ? "text/csv" : "application/json";
      if (!response.ok || !response.headers.get("content-type")?.startsWith(type)
        || !response.headers.get("content-disposition")?.startsWith("attachment;")) {
        throw new Error("Export unavailable");
      }
      const url = URL.createObjectURL(await response.blob());
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `alpha-traders-${format === "backup" ? "backup" : "lessons"}-${Date.now()}.${format === "csv" ? "csv" : "json"}`;
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch {
      setToast(isAr ? "تعذّر تنزيل الدروس. تحقّق من صلاحياتك وأعد المحاولة." : "Could not download lessons. Check your access and try again.");
    }
  }

  function getCurrentSelectedLesson() {
    if (!selectedLesson) return null;
    const queue = autosaveRef.current;
    return queue?.getDraft(selectedLesson.id)
      ?? newestLessonVersion(selectedLesson, queue?.getAcknowledged(selectedLesson.id));
  }

  function patchSelectedLesson(patch: Partial<Lesson>) {
    const current = getCurrentSelectedLesson();
    if (!current || !autosaveRef.current) return;
    // Register the complete next draft in the queue in the input event itself.
    // A deferred effect from an earlier save must not consume this edit marker
    // while it still sees the previous render's draft/status.
    const next = { ...current, ...patch, assets: { ...current.assets, ...(patch.assets || {}) } };
    autosaveRef.current.enqueue(next);
    setLessons(values => values.map(value => value.id === next.id ? autosaveRef.current?.getDraft(next.id) ?? newestLessonVersion(value, autosaveRef.current?.getAcknowledged(next.id) ?? next) : value));
  }

  async function changeLibrary<T>(path: string, init: RequestInit, read: (payload: LessonChangeResponse) => T | undefined) {
    if (libraryPending.current) return;
    libraryPending.current = true;
    setChangingLibrary(true);
    try {
      const value = read(await requestLessonChange(path, init, isAr));
      if (!value) throw new Error(unconfirmedChange(isAr));
      return value;
    } catch (error) {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast(error instanceof Error ? error.message : unconfirmedChange(isAr));
    } finally {
      libraryPending.current = false;
      setChangingLibrary(false);
    }
  }

  async function createNewLesson() {
    const category: LessonCategory = "beginner";
    const lesson = await changeLibrary("/api/admin/lessons", {
      method: "POST",
      headers: {
        ...authHeaders(),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        lesson: {
          title: "New Lesson",
          titleAr: "درس جديد",
          slug: `new-lesson-${Date.now()}`,
          courseId: mapCategoryToCourse(category, courses),
          category,
          status: "draft",
          description: "",
          descriptionAr: "",
          summary: "",
          summaryAr: "",
          durationMinutes: 20,
        },
      }),
    }, payload => payload.lesson?.id ? payload.lesson : undefined);
    if (!lesson) return;
    setLessons((current) => [...current, lesson]);
    setSelectedLessonId(lesson.id);
    setToast(isAr ? "تم إنشاء الدرس." : "Lesson created.");
  }

  async function handleDeleteLesson(lessonId: string) {
    if (!confirm(isAr ? "حذف هذا الدرس؟" : "Delete this lesson?")) return;
    const deleted = await changeLibrary(`/api/admin/lessons/${lessonId}`, {
      method: "DELETE",
      headers: authHeaders(),
    }, payload => payload.ok === true);
    if (!deleted) return;
    autosaveRef.current?.remove(lessonId);
    setLessons((current) => current.filter((lesson) => lesson.id !== lessonId));
    if (selectedLessonId === lessonId) {
      setSelectedLessonId((current) => (current === lessonId ? null : current));
    }
  }

  async function duplicateSelectedLesson() {
    if (!selectedLesson) return;
    const lesson = await changeLibrary(`/api/admin/lessons/${selectedLesson.id}/duplicate`, {
      method: "POST",
      headers: authHeaders(),
    }, payload => payload.lesson?.id ? payload.lesson : undefined);
    if (!lesson) return;
    setLessons((current) => [...current, lesson]);
    setSelectedLessonId(lesson.id);
  }

  function setPublishState(status: LessonStatus) {
    const current = getCurrentSelectedLesson();
    if (!current) return;
    if (status === "published") {
      const validationError = lessonPublishReadinessError(current, isAr);
      if (validationError) {
        setToast(validationError);
        return;
      }
    }
    // Publish the current draft through the same queue as its text edits.
    // A separate status request could replace a newer unsaved draft.
    patchSelectedLesson({ status });
  }

  function resolveSaveConflict(keepDraft: boolean) {
    if (!selectedLesson) return;
    const saved = saveConflicts[selectedLesson.id];
    if (!saved) return;
    if (keepDraft) patchSelectedLesson({ updatedAt: saved.updatedAt });
    else {
      autosaveRef.current?.remove(saved.id);
      setLessons(current => current.map(lesson => lesson.id === saved.id ? saved : lesson));
    }
    setSaveConflicts(current => { const next = { ...current }; delete next[saved.id]; return next; });
  }

  async function saveReorder(nextLessons: Lesson[]) {
    const reordered = await changeLibrary("/api/admin/lessons/reorder", {
      method: "POST",
      headers: {
        ...authHeaders(),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        items: nextLessons.map((lesson, index) => ({
          id: lesson.id,
          order: index + 1,
          category: lesson.category,
          courseId: lesson.courseId,
        })),
      }),
    }, payload => {
      if (!Array.isArray(payload.lessons)) return;
      const received = new Set(payload.lessons.map(lesson => lesson?.id));
      if (nextLessons.every(lesson => received.has(lesson.id))) return payload.lessons;
    });
    if (!reordered) return;
    setLessons(() => {
      const queue = autosaveRef.current;
      if (!queue) return reordered;
      return queue.merge(reordered.map(value => newestLessonVersion(value, queue.getAcknowledged(value.id))));
    });
  }

  function handleDropOnLesson(targetLesson: Lesson) {
    if (!dragLessonId || dragLessonId === targetLesson.id) return;
    const sourceIndex = lessons.findIndex((lesson) => lesson.id === dragLessonId);
    const targetIndex = lessons.findIndex((lesson) => lesson.id === targetLesson.id);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const reordered = [...lessons];
    const [moved] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    const normalized = reordered.map((lesson, index) => ({
      ...lesson,
      order: index + 1,
      lessonNumber: index + 1,
    }));
    void saveReorder(normalized);
    setDragLessonId(null);
  }

  function handleMoveToCategory(lessonId: string, category: LessonCategory) {
    const next = lessons.map((lesson) => {
      if (lesson.id !== lessonId) return lesson;
      return {
        ...lesson,
        category,
        courseId: mapCategoryToCourse(category, courses),
      };
    });
    const normalized = next.map((lesson, index) => ({ ...lesson, order: index + 1, lessonNumber: index + 1 }));
    void saveReorder(normalized);
  }

  async function submitFiles(path: "media" | "import", body: FormData) {
    try {
      const response = await fetch(`/api/admin/${path}`, { method: "POST", headers: authHeaders(), body });
      const payload = await response.json() as { media?: MediaItem; lessons?: Lesson[]; created?: number; code?: string; error?: string };
      if (!payload) throw new Error("Missing media response");
      if (response.status === 503 && payload.code === "LIMITER_UNAVAILABLE") {
        setToast(isAr ? "رفع الملفات غير متاح مؤقتاً." : "Uploads are temporarily unavailable.");
        return;
      }
      if (response.status >= 500) throw new Error("Unconfirmed media change");
      if (response.ok) return payload;
      setToast(path === "media"
        ? adminError(isAr, "Upload failed.", "تعذّر رفع الملف.", payload.error)
        : adminError(isAr, "Import failed.", "تعذّر استيراد الدروس.", payload.error));
    } catch {
      setToast(unconfirmedChange(isAr));
    }
  }

  async function uploadMedia(file: File, lessonId: string, target: "thumbnail" | "video" | "pdf") {
    const formData = new FormData();
    formData.set("file", file);
    formData.set("lessonId", lessonId);
    formData.set("provider", "supabase");
    const payload = await submitFiles("media", formData);
    if (!payload) return;
    if (!payload.media) {
      setToast(unconfirmedChange(isAr));
      return;
    }

    setMedia((current) => [payload.media!, ...current]);
    if (!selectedLesson) return;
    if (target === "thumbnail") {
      patchSelectedLesson({ thumbnail: payload.media.url });
    } else if (target === "video") {
      patchSelectedLesson({
        assets: {
          ...selectedLesson.assets,
          videoProvider: "self-hosted",
          videoUrl: payload.media.url,
          videoId: "",
        },
      });
    } else {
      patchSelectedLesson({
        assets: {
          ...selectedLesson.assets,
          pdfProvider: "supabase",
          pdfUrl: payload.media.url,
          pdfFileId: "",
        },
      });
    }
  }

  async function runImport(files: File[]) {
    const formData = new FormData();
    files.forEach((file) => formData.append("files", file));
    formData.set("contentLocale", importContentLocale);
    const payload = await submitFiles("import", formData);
    if (!payload) return;
    if (!Array.isArray(payload.lessons) || payload.lessons.length !== files.length) {
      setToast(unconfirmedChange(isAr));
      return;
    }
    setLessons((current) => [...current, ...payload.lessons!]);
    setToast(isAr ? `تم استيراد ${payload.created ?? payload.lessons.length} درس.` : `Imported ${payload.created ?? payload.lessons.length} lessons.`);
  }

  function addQuizQuestion(type: "multiple-choice" | "true-false") {
    if (!selectedLesson) return;
    const index = selectedLesson.quiz.length + 1;
    const newQuestion: QuizQuestion = {
      id: `q-${Date.now()}-${index}`,
      type,
      question: "",
      questionAr: "",
      options: type === "true-false" ? ["True", "False"] : ["", "", "", ""],
      optionsAr: type === "true-false" ? ["صحيح", "خطأ"] : ["", "", "", ""],
      correctIndex: 0,
      explanation: "",
      explanationAr: "",
    };
    patchSelectedLesson({ quiz: [...selectedLesson.quiz, newQuestion] });
  }

  const header = (
    <>
      <h1 className="page-title">{isAr ? "لوحة الإدارة" : "Admin Dashboard"}</h1>
      <p className="page-subtitle">{isAr
        ? "تُطبّق حالة النشر هنا على مكتبة التحرير فقط. يتطلب تحديث دليل الطلاب على الموقع والتطبيق إصدارًا منفصلًا."
        : "Publishing here updates the editor library only. The student catalog on the web and in the app requires a separate release."}</p>

      <Card className="mt-6">
        <CardContent className="pt-6">
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-[#9CA3AF]">{isAr ? "الدور" : "Role"}</label>
              <select value={role} onChange={(event) => setRole(event.target.value as UserRole)} className="h-11 w-full rounded-xl border border-white/15 bg-[#101010] px-3 text-sm">
                {(["admin", "editor", "instructor", "student"] as UserRole[]).map((value) => <option key={value} value={value}>{roleLabel(value, isAr)}</option>)}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs text-[#9CA3AF]">{isAr ? "مفتاح الإدارة (اختياري)" : "Admin key (optional)"}</label>
              <Input type="password" value={adminKey} onChange={(event) => setAdminKey(event.target.value)} placeholder="ADMIN_ACCESS_KEY" />
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  );

  if (loadState !== "ready") {
    return (
      <section className="section-container page-shell">
        {header}
        {loadState === "loading" ? (
          <div role="status" className="mt-4 flex items-center gap-2 text-sm text-[#9CA3AF]">
            <Loader2 className="h-4 w-4 animate-spin" />
            {isAr ? "جاري تحميل لوحة الإدارة..." : "Loading admin dashboard..."}
          </div>
        ) : (
          <div role="alert" className="mt-4 space-y-3 rounded-xl border border-amber-400/40 p-4 text-sm">
            <p>{loadState === "denied"
              ? (isAr ? "تحقّق من تسجيل الدخول ومفتاح الإدارة." : "Check your sign-in and admin key.")
              : (isAr ? "بيانات الأكاديمية غير متاحة مؤقتاً." : "Academy data is temporarily unavailable.")}</p>
            <Button type="button" size="sm" onClick={() => setReload(value => value + 1)}>{isAr ? "إعادة المحاولة" : "Retry"}</Button>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="section-container page-shell">
      {header}
      {analytics ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Card><CardContent className="pt-6"><p className="text-xs text-[#9CA3AF]">{isAr ? "إجمالي الدروس" : "Total Lessons"}</p><p className="mt-2 text-2xl font-semibold">{analytics.totalLessons}</p></CardContent></Card>
          <Card><CardContent className="pt-6"><p className="text-xs text-[#9CA3AF]">{isAr ? "المنشور" : "Published"}</p><p className="mt-2 text-2xl font-semibold">{analytics.publishedLessons}</p></CardContent></Card>
          <Card><CardContent className="pt-6"><p className="text-xs text-[#9CA3AF]">{isAr ? "المسودات" : "Drafts"}</p><p className="mt-2 text-2xl font-semibold">{analytics.draftLessons}</p></CardContent></Card>
          <Card><CardContent className="pt-6"><p className="text-xs text-[#9CA3AF]">{isAr ? "متوسط التقدم" : "Average Progress"}</p><p className="mt-2 text-2xl font-semibold">{analytics.averageProgress}%</p></CardContent></Card>
        </div>
      ) : null}

      <div className="mt-6 grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Card className="h-fit min-w-0">
          <CardHeader>
            <CardTitle className="text-lg">{isAr ? "إدارة الدروس" : "Lesson Management"}</CardTitle>
            <CardDescription>{isAr ? "بحث، فلترة، سحب وإفلات، نشر." : "Search, filter, drag & drop, publish."}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]" />
              <Input className="ps-9" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={isAr ? "بحث بالعنوان/الرقم" : "Search by title/number"} />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value as LessonCategory | "all")} className="h-11 rounded-xl border border-white/15 bg-[#101010] px-3 text-sm">
                <option value="all">{isAr ? "كل الفئات" : "All Categories"}</option>
                {(["beginner", "intermediate", "advanced"] as LessonCategory[]).map((value) => <option key={value} value={value}>{categoryLabel(value, isAr)}</option>)}
              </select>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as LessonStatus | "all")} className="h-11 rounded-xl border border-white/15 bg-[#101010] px-3 text-sm">
                <option value="all">{isAr ? "الكل" : "All Status"}</option>
                <option value="published">{isAr ? "منشور" : "Published"}</option>
                <option value="draft">{isAr ? "مسودة" : "Draft"}</option>
              </select>
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={changingLibrary} onClick={createNewLesson}><Plus className="h-4 w-4" />{isAr ? "درس جديد" : "Create"}</Button>
              <Button size="sm" variant="secondary" disabled={changingLibrary || !selectedLesson} onClick={duplicateSelectedLesson}>{isAr ? "نسخ" : "Duplicate"}</Button>
            </div>

            <div className="space-y-2">
              {paginatedLessons.map((lesson) => (
                <div
                  key={lesson.id}
                  draggable={!changingLibrary}
                  onDragStart={() => setDragLessonId(lesson.id)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => handleDropOnLesson(lesson)}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${
                    selectedLessonId === lesson.id ? "border-[#C9A227]/50 bg-[#C9A227]/10" : "border-white/10"
                  }`}
                >
                  <GripVertical className="h-4 w-4 text-[#9CA3AF]" />
                  <button type="button" className="min-w-0 flex-1 text-start" onClick={() => setSelectedLessonId(lesson.id)}>
                    <p className="truncate">{lesson.lessonNumber || lesson.order}. {isAr ? lesson.titleAr : lesson.title}</p>
                    <p className="text-xs text-[#9CA3AF]">{categoryLabel(lesson.category || "beginner", isAr)} · {statusLabel(lesson.status || "published", isAr)}</p>
                  </button>
                  <button type="button" disabled={changingLibrary} onClick={() => handleDeleteLesson(lesson.id)} aria-label={isAr ? "حذف الدرس" : "Delete lesson"}>
                    <Trash2 className="h-4 w-4 text-[#9CA3AF] hover:text-red-300" />
                  </button>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
              <span>{formatMoneyNumber(filteredLessons.length)} {isAr ? "درس" : "lessons"}</span>
              <div className="flex gap-1">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>{isAr ? "السابق" : "Previous"}</Button>
                <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage((current) => Math.min(totalPages, current + 1))}>{isAr ? "التالي" : "Next"}</Button>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-white/10 p-3 text-xs">
              <p className="text-[#9CA3AF]">{isAr ? "منظم الدورات (سحب بين الأقسام)" : "Course Organizer (move between sections)"}</p>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-3">
                {(["beginner", "intermediate", "advanced"] as LessonCategory[]).map((category) => (
                  <div
                    key={category}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => {
                      if (dragLessonId) handleMoveToCategory(dragLessonId, category);
                    }}
                    className="rounded-lg border border-dashed border-white/20 px-2 py-3 text-center"
                  >
                    {categoryLabel(category, isAr)}
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-4">
          {selectedLesson ? (
            <>
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-lg">{isAr ? "تفاصيل الدرس" : "Lesson Details"}</CardTitle>
                      <CardDescription>{(selectedLesson && autosaveRef.current?.hasDraft(selectedLesson.id)) ? (isAr ? "توجد تغييرات غير محفوظة" : "Unsaved changes") : saving ? (isAr ? "جاري الحفظ..." : "Auto saving...") : isAr ? "✓ محفوظ" : "✓ Saved"}</CardDescription>
                      {saveFailed && !saveConflicts[selectedLesson.id] ? <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => autosaveRef.current?.retry()}>{isAr ? "إعادة محاولة الحفظ" : "Retry saving"}</Button> : null}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="secondary" onClick={() => setPublishState("draft")}>{isAr ? "إلغاء النشر" : "Unpublish"}</Button>
                      <Button size="sm" onClick={() => setPublishState("published")}>{isAr ? "نشر" : "Publish"}</Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {saveConflicts[selectedLesson.id] ? <div role="alert" className="space-y-2 rounded-xl border border-amber-400/40 p-3 text-sm">
                    <p>{isAr ? "تغيّر هذا الدرس في نافذة أخرى. تغييراتك ما زالت في الحقول أدناه. اختر النسخة التي تريد حفظها." : "This lesson changed in another tab. Your edits remain in the fields below. Choose which version to keep."}</p>
                    <p>{isAr ? "العنوان المحفوظ: " : "Saved title: "}{isAr ? saveConflicts[selectedLesson.id].titleAr : saveConflicts[selectedLesson.id].title}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" variant="secondary" onClick={() => resolveSaveConflict(false)}>{isAr ? "استخدام النسخة المحفوظة" : "Use saved version"}</Button>
                      <Button type="button" size="sm" onClick={() => resolveSaveConflict(true)}>{isAr ? "حفظ نسختي بدلاً منها" : "Save my version instead"}</Button>
                    </div>
                  </div> : null}
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-1">
                      <label className="block text-xs text-[#9CA3AF]" htmlFor="lesson-title-en">{isAr ? "العنوان بالإنجليزية" : "English title"}</label>
                      <Input id="lesson-title-en" dir="ltr" lang="en" value={selectedLesson.title} onChange={(event) => patchSelectedLesson({ title: event.target.value })} placeholder={isAr ? "اكتب عنوان الدرس بالإنجليزية" : "Lesson title in English"} />
                    </div>
                    <div dir="rtl" className="space-y-1 text-right">
                      <label className="block text-xs text-[#9CA3AF]" htmlFor="lesson-title-ar">العنوان بالعربية</label>
                      <Input id="lesson-title-ar" value={selectedLesson.titleAr} onChange={(event) => patchSelectedLesson({ titleAr: event.target.value })} placeholder="عنوان الدرس بالعربية" />
                    </div>
                    <div className="space-y-1 md:col-span-2">
                      <label className="block text-xs text-[#9CA3AF]" htmlFor="lesson-slug">{isAr ? "المعرّف النصي (Slug)" : "Slug"}</label>
                      <Input id="lesson-slug" dir="ltr" value={selectedLesson.slug} onChange={(event) => patchSelectedLesson({ slug: event.target.value })} placeholder="lesson-slug" />
                    </div>
                    <select value={selectedLesson.category || "beginner"} onChange={(event) => {
                      const category = event.target.value as LessonCategory;
                      patchSelectedLesson({ category, courseId: mapCategoryToCourse(category, courses) });
                    }} className="h-11 rounded-xl border border-white/15 bg-[#101010] px-3 text-sm">
                      {(["beginner", "intermediate", "advanced"] as LessonCategory[]).map((value) => <option key={value} value={value}>{categoryLabel(value, isAr)}</option>)}
                    </select>
                    <Input type="number" value={selectedLesson.lessonNumber || selectedLesson.order} onChange={(event) => patchSelectedLesson({ lessonNumber: Number(event.target.value) || 1 })} aria-label={isAr ? "رقم الدرس" : "Lesson number"} placeholder={isAr ? "رقم الدرس" : "Lesson Number"} />
                    <select value={selectedLesson.difficulty || "medium"} onChange={(event) => patchSelectedLesson({ difficulty: event.target.value as Lesson["difficulty"] })} className="h-11 rounded-xl border border-white/15 bg-[#101010] px-3 text-sm">
                      {(["easy", "medium", "hard", "expert"] as NonNullable<Lesson["difficulty"]>[]).map((value) => <option key={value} value={value}>{difficultyLabel(value, isAr)}</option>)}
                    </select>
                    <Input type="number" value={selectedLesson.estimatedDurationMinutes || selectedLesson.durationMinutes} onChange={(event) => {
                      const value = Number(event.target.value) || 1;
                      patchSelectedLesson({ estimatedDurationMinutes: value, durationMinutes: value });
                    }} aria-label={isAr ? "المدة التقديرية بالدقائق" : "Estimated duration in minutes"} placeholder={isAr ? "المدة التقديرية (دقائق)" : "Estimated Duration (min)"} />
                    <Input type="number" value={selectedLesson.xpReward || 100} onChange={(event) => patchSelectedLesson({ xpReward: Number(event.target.value) || 0 })} aria-label={isAr ? "مكافأة XP" : "XP reward"} placeholder={isAr ? "مكافأة XP" : "XP Reward"} />
                    <Input value={selectedLesson.instructor || ""} onChange={(event) => patchSelectedLesson({ instructor: event.target.value })} aria-label={isAr ? "المدرّب" : "Instructor"} placeholder={isAr ? "اسم المدرّب" : "Instructor"} />
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-1">
                      <label className="block text-xs text-[#9CA3AF]" htmlFor="lesson-description-en">{isAr ? "الوصف بالإنجليزية" : "English description"}</label>
                      <Textarea id="lesson-description-en" dir="ltr" lang="en" value={selectedLesson.description} onChange={(event) => patchSelectedLesson({ description: event.target.value })} placeholder={isAr ? "اكتب وصف الدرس بالإنجليزية" : "Lesson description in English"} />
                    </div>
                    <div dir="rtl" className="space-y-1 text-right">
                      <label className="block text-xs text-[#9CA3AF]" htmlFor="lesson-description-ar">الوصف بالعربية</label>
                      <Textarea id="lesson-description-ar" value={selectedLesson.descriptionAr} onChange={(event) => patchSelectedLesson({ descriptionAr: event.target.value })} placeholder="وصف الدرس بالعربية" />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-xs text-[#9CA3AF]" htmlFor="lesson-summary-en">{isAr ? "الملخص بالإنجليزية" : "English summary"}</label>
                      <Textarea id="lesson-summary-en" dir="ltr" lang="en" value={selectedLesson.summary} onChange={(event) => patchSelectedLesson({ summary: event.target.value })} placeholder={isAr ? "اكتب ملخص الدرس بالإنجليزية" : "Lesson summary in English"} />
                    </div>
                    <div dir="rtl" className="space-y-1 text-right">
                      <label className="block text-xs text-[#9CA3AF]" htmlFor="lesson-summary-ar">الملخص بالعربية</label>
                      <Textarea id="lesson-summary-ar" value={selectedLesson.summaryAr} onChange={(event) => patchSelectedLesson({ summaryAr: event.target.value })} placeholder="ملخص الدرس بالعربية" />
                    </div>
                  </div>
                  <p className="text-xs text-amber-200">
                    {isAr ? "لن يُنشر الدرس حتى تكتمل نسخة الإنجليزية ونسخة العربية." : "Publishing stays locked until both the English and Arabic editions are complete."}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">{isAr ? "إدارة الفيديو" : "Video Management"}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-3 md:grid-cols-3">
                    <select aria-label={isAr ? "مزوّد الفيديو" : "Video provider"} value={selectedLesson.assets.videoProvider} onChange={(event) => patchSelectedLesson({ assets: { ...selectedLesson.assets, videoProvider: event.target.value as VideoProvider } })} className="h-11 rounded-xl border border-white/15 bg-[#101010] px-3 text-sm">
                      <option value="self-hosted">{isAr ? "استضافة داخلية" : "Self-hosted"}</option>
                      <option value="google-drive">Google Drive</option>
                      <option value="supabase">Supabase</option>
                      <option value="bunny-stream">Bunny Stream</option>
                      <option value="cloudflare-r2">Cloudflare R2</option>
                      <option value="vimeo">Vimeo</option>
                    </select>
                    <Input dir="ltr" value={selectedLesson.assets.videoId || ""} onChange={(event) => patchSelectedLesson({ assets: { ...selectedLesson.assets, videoId: event.target.value } })} aria-label={isAr ? "معرّف الفيديو" : "Video ID"} placeholder={isAr ? "معرّف الفيديو" : "Video ID"} />
                    <Input dir="ltr" value={selectedLesson.assets.videoUrl} onChange={(event) => patchSelectedLesson({ assets: { ...selectedLesson.assets, videoUrl: event.target.value } })} aria-label={isAr ? "رابط الفيديو" : "Video URL"} placeholder={isAr ? "رابط الفيديو" : "Video URL"} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-sm">
                      <Upload className="h-4 w-4" />
                      {isAr ? "رفع فيديو" : "Upload Video"}
                      <input type="file" accept="video/*" className="hidden" onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file && selectedLesson) void uploadMedia(file, selectedLesson.id, "video");
                        event.currentTarget.value = "";
                      }} />
                    </label>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">{isAr ? "إدارة PDF" : "PDF Management"}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-3 md:grid-cols-3">
                    <select aria-label={isAr ? "مزوّد ملف PDF" : "PDF provider"} value={selectedLesson.assets.pdfProvider} onChange={(event) => patchSelectedLesson({ assets: { ...selectedLesson.assets, pdfProvider: event.target.value as Lesson["assets"]["pdfProvider"] } })} className="h-11 rounded-xl border border-white/15 bg-[#101010] px-3 text-sm">
                      <option value="google-drive">Google Drive</option>
                      <option value="supabase">Supabase</option>
                      <option value="custom-url">{isAr ? "رابط مخصص" : "Custom URL"}</option>
                    </select>
                    <Input dir="ltr" value={selectedLesson.assets.pdfFileId || ""} onChange={(event) => patchSelectedLesson({ assets: { ...selectedLesson.assets, pdfFileId: event.target.value } })} aria-label={isAr ? "معرّف ملف PDF" : "PDF file ID"} placeholder={isAr ? "معرّف ملف PDF" : "PDF File ID"} />
                    <Input dir="ltr" value={selectedLesson.assets.pdfUrl} onChange={(event) => patchSelectedLesson({ assets: { ...selectedLesson.assets, pdfUrl: event.target.value } })} aria-label={isAr ? "رابط ملف PDF" : "PDF URL"} placeholder={isAr ? "رابط ملف PDF" : "PDF URL"} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-sm">
                      <Upload className="h-4 w-4" />
                      {isAr ? "رفع PDF" : "Upload PDF"}
                      <input type="file" accept="application/pdf" className="hidden" onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file && selectedLesson) void uploadMedia(file, selectedLesson.id, "pdf");
                        event.currentTarget.value = "";
                      }} />
                    </label>
                    <a className="inline-flex items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-sm hover:border-[#C9A227]" href={selectedLesson.assets.pdfUrl || "#"} target="_blank" rel="noreferrer">
                      {isAr ? "معاينة PDF" : "Preview PDF"}
                    </a>
                    <Button size="sm" variant="secondary" onClick={() => patchSelectedLesson({ assets: { ...selectedLesson.assets, pdfUrl: "", pdfFileId: "" } })}>
                      {isAr ? "إزالة PDF" : "Remove PDF"}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">{isAr ? "بناء الاختبار" : "Quiz Builder"}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-3 md:grid-cols-3">
                    <Input type="number" value={selectedLesson.quizSettings?.passingScore ?? 70} onChange={(event) => patchSelectedLesson({ quizSettings: { ...(selectedLesson.quizSettings || { passingScore: 70, randomizedOrder: false, instantFeedback: true }), passingScore: Number(event.target.value) || 70 } })} aria-label={isAr ? "درجة النجاح" : "Passing score"} placeholder={isAr ? "درجة النجاح" : "Passing score"} />
                    <label className="flex items-center gap-2 rounded-xl border border-white/10 px-3 text-sm">
                      <input type="checkbox" checked={Boolean(selectedLesson.quizSettings?.randomizedOrder)} onChange={(event) => patchSelectedLesson({ quizSettings: { ...(selectedLesson.quizSettings || { passingScore: 70, randomizedOrder: false, instantFeedback: true }), randomizedOrder: event.target.checked } })} />
                      {isAr ? "ترتيب عشوائي" : "Randomized order"}
                    </label>
                    <label className="flex items-center gap-2 rounded-xl border border-white/10 px-3 text-sm">
                      <input type="checkbox" checked={selectedLesson.quizSettings?.instantFeedback !== false} onChange={(event) => patchSelectedLesson({ quizSettings: { ...(selectedLesson.quizSettings || { passingScore: 70, randomizedOrder: false, instantFeedback: true }), instantFeedback: event.target.checked } })} />
                      {isAr ? "تغذية راجعة فورية" : "Instant feedback"}
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => addQuizQuestion("multiple-choice")}>{isAr ? "سؤال اختيار متعدد" : "Add Multiple Choice"}</Button>
                    <Button size="sm" variant="secondary" onClick={() => addQuizQuestion("true-false")}>{isAr ? "سؤال صح/خطأ" : "Add True/False"}</Button>
                  </div>
                  <div className="space-y-3">
                    {selectedLesson.quiz.map((question, questionIndex) => (
                      <div key={question.id} className="rounded-xl border border-white/10 p-3">
                        <div className="mb-2 flex items-center justify-between text-xs text-[#9CA3AF]">
                          <span>{isAr ? `سؤال ${questionIndex + 1}` : `Question ${questionIndex + 1}`}</span>
                          <button type="button" onClick={() => {
                            patchSelectedLesson({ quiz: selectedLesson.quiz.filter((item) => item.id !== question.id) });
                          }}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="grid gap-2 md:grid-cols-2">
                          <div className="space-y-1">
                            <label className="block text-xs text-[#9CA3AF]" htmlFor={`${question.id}-question-en`}>{isAr ? "السؤال بالإنجليزية" : "English question"}</label>
                            <Textarea
                              id={`${question.id}-question-en`}
                              dir="ltr"
                              lang="en"
                              value={question.question}
                              onChange={(event) =>
                                patchSelectedLesson({
                                  quiz: selectedLesson.quiz.map((item) => (item.id === question.id ? { ...item, question: event.target.value } : item)),
                                })
                              }
                              placeholder={isAr ? "اكتب السؤال بالإنجليزية" : "Question in English"}
                            />
                          </div>
                          <div dir="rtl" className="space-y-1 text-right">
                            <label className="block text-xs text-[#9CA3AF]" htmlFor={`${question.id}-question-ar`}>السؤال بالعربية</label>
                            <Textarea
                              id={`${question.id}-question-ar`}
                              value={question.questionAr}
                              onChange={(event) =>
                                patchSelectedLesson({
                                  quiz: selectedLesson.quiz.map((item) => (item.id === question.id ? { ...item, questionAr: event.target.value } : item)),
                                })
                              }
                              placeholder="السؤال بالعربية"
                            />
                          </div>
                        </div>
                        <div className="mt-2 space-y-2">
                          {question.options.map((option, optionIndex) => (
                            <div key={`${question.id}-o-${optionIndex}`} className="grid gap-2 md:grid-cols-2">
                              <Input
                                dir="ltr"
                                lang="en"
                                aria-label={isAr ? `الخيار ${optionIndex + 1} بالإنجليزية` : `English option ${optionIndex + 1}`}
                                value={option}
                                onChange={(event) =>
                                  patchSelectedLesson({
                                    quiz: selectedLesson.quiz.map((item) => {
                                      if (item.id !== question.id) return item;
                                      const nextOptions = [...item.options];
                                      nextOptions[optionIndex] = event.target.value;
                                      return { ...item, options: nextOptions };
                                    }),
                                  })
                                }
                                placeholder={isAr ? `الخيار ${optionIndex + 1} بالإنجليزية` : `English option ${optionIndex + 1}`}
                              />
                              <Input
                                dir="rtl"
                                aria-label={`الخيار ${optionIndex + 1} بالعربية`}
                                value={question.optionsAr[optionIndex] ?? ""}
                                onChange={(event) =>
                                  patchSelectedLesson({
                                    quiz: selectedLesson.quiz.map((item) => {
                                      if (item.id !== question.id) return item;
                                      const nextOptionsAr = Array.from({ length: item.options.length }, (_, index) => item.optionsAr[index] ?? "");
                                      nextOptionsAr[optionIndex] = event.target.value;
                                      return { ...item, optionsAr: nextOptionsAr };
                                    }),
                                  })
                                }
                                placeholder={`الخيار ${optionIndex + 1} بالعربية`}
                              />
                            </div>
                          ))}
                        </div>
                        <div className="mt-2 grid gap-2 md:grid-cols-2">
                          <Input
                            type="number"
                            min={0}
                            max={Math.max(0, question.options.length - 1)}
                            value={question.correctIndex}
                            onChange={(event) =>
                              patchSelectedLesson({
                                quiz: selectedLesson.quiz.map((item) => (item.id === question.id ? { ...item, correctIndex: Math.max(0, Number(event.target.value) || 0) } : item)),
                              })
                            }
                            aria-label={isAr ? "رقم الإجابة الصحيحة، يبدأ من صفر" : "Correct answer index, starting from zero"}
                            placeholder={isAr ? "رقم الإجابة الصحيحة (يبدأ من 0)" : "Correct answer index (starts at 0)"}
                          />
                          <select
                            value={question.type || "multiple-choice"}
                            onChange={(event) =>
                              patchSelectedLesson({
                                quiz: selectedLesson.quiz.map((item) => (item.id === question.id ? { ...item, type: event.target.value as QuizQuestion["type"] } : item)),
                              })
                            }
                            className="h-11 rounded-xl border border-white/15 bg-[#101010] px-3 text-sm"
                            aria-label={isAr ? "نوع السؤال" : "Question type"}
                          >
                            <option value="multiple-choice">{isAr ? "اختيار متعدد" : "Multiple choice"}</option>
                            <option value="true-false">{isAr ? "صح أو خطأ" : "True or false"}</option>
                          </select>
                        </div>
                        <div className="mt-2 grid gap-2 md:grid-cols-2">
                          <Textarea
                            dir="ltr"
                            lang="en"
                            aria-label={isAr ? "شرح الإجابة الصحيحة بالإنجليزية" : "English correct answer explanation"}
                            value={question.explanation}
                            onChange={(event) =>
                              patchSelectedLesson({
                                quiz: selectedLesson.quiz.map((item) => (item.id === question.id ? { ...item, explanation: event.target.value } : item)),
                              })
                            }
                            placeholder={isAr ? "اكتب شرح الإجابة الصحيحة بالإنجليزية" : "Correct answer explanation in English"}
                          />
                          <Textarea
                            dir="rtl"
                            aria-label="شرح الإجابة الصحيحة بالعربية"
                            value={question.explanationAr}
                            onChange={(event) =>
                              patchSelectedLesson({
                                quiz: selectedLesson.quiz.map((item) => (item.id === question.id ? { ...item, explanationAr: event.target.value } : item)),
                              })
                            }
                            placeholder="شرح الإجابة الصحيحة بالعربية"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">{isAr ? "المكتبة الإعلامية" : "Media Library"}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid gap-2 md:grid-cols-2">
                    <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 px-3 py-3 text-sm">
                      <FileUp className="h-4 w-4" />
                      {isAr ? "رفع صورة مصغرة" : "Upload Thumbnail"}
                      <input type="file" accept="image/*" className="hidden" onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file && selectedLesson) void uploadMedia(file, selectedLesson.id, "thumbnail");
                        event.currentTarget.value = "";
                      }} />
                    </label>
                    <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 px-3 py-3 text-sm">
                      <Upload className="h-4 w-4" />
                      {isAr ? "استيراد مجلد كامل" : "Bulk Import Folder"}
                      <input
                        ref={importInputRef}
                        type="file"
                        className="hidden"
                        multiple
                        onChange={(event) => {
                          if (event.target.files?.length) {
                            void runImport(Array.from(event.target.files));
                            event.currentTarget.value = "";
                          }
                        }}
                      />
                    </label>
                  </div>
                  <div className="rounded-xl border border-white/10 p-3">
                    <label className="mb-1 block text-xs text-[#9CA3AF]" htmlFor="import-content-locale">
                      {isAr ? "لغة أسماء الملفات المستوردة" : "Language of imported file names"}
                    </label>
                    <select
                      id="import-content-locale"
                      value={importContentLocale}
                      onChange={(event) => setImportContentLocale(event.target.value as "en" | "ar")}
                      className="h-11 w-full rounded-xl border border-white/15 bg-[#101010] px-3 text-sm"
                    >
                      <option value="en">{isAr ? "الإنجليزية" : "English"}</option>
                      <option value="ar">العربية</option>
                    </select>
                    <p className="mt-2 text-xs text-amber-200">
                      {isAr ? "سيُحفظ النص في لغته فقط، ويجب إكمال اللغة الأخرى قبل النشر." : "Imported text is saved only in its real language; complete the other language before publishing."}
                    </p>
                  </div>
                  {selectedLesson.thumbnail ? (
                    <div className="relative h-36 overflow-hidden rounded-xl border border-white/10">
                      <Image src={selectedLesson.thumbnail} alt={selectedLesson.title} fill className="object-cover" sizes="(max-width: 768px) 100vw, 360px" />
                    </div>
                  ) : null}
                  <div className="max-h-56 space-y-2 overflow-auto rounded-xl border border-white/10 p-2">
                    {media.slice(0, 30).map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 p-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <p className="truncate">{item.name}</p>
                          <p className="truncate text-[#9CA3AF]">{mediaTypeLabel(item.type, isAr)} · {mediaProviderLabel(item.provider, isAr)}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (!selectedLesson) return;
                            if (item.type === "thumbnail" || item.type === "image") patchSelectedLesson({ thumbnail: item.url });
                            if (item.type === "video") patchSelectedLesson({ assets: { ...selectedLesson.assets, videoUrl: item.url, videoProvider: "self-hosted", videoId: "" } });
                            if (item.type === "pdf") patchSelectedLesson({ assets: { ...selectedLesson.assets, pdfUrl: item.url, pdfProvider: "supabase", pdfFileId: "" } });
                          }}
                          className="rounded-full border border-white/15 px-2 py-1"
                        >
                          {isAr ? "استخدام" : "Use"}
                        </button>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="pt-6 text-sm text-[#9CA3AF]">{isAr ? "اختر درساً للبدء." : "Select a lesson to begin."}</CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">{isAr ? "التصدير والنسخ الاحتياطي" : "Export & Backup"}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => downloadLessons("json")}>
                <Download className="h-4 w-4" />JSON
              </Button>
              <Button size="sm" variant="secondary" onClick={() => downloadLessons("csv")}>
                <Download className="h-4 w-4" />CSV
              </Button>
              <Button size="sm" onClick={() => downloadLessons("backup")}>
                <Download className="h-4 w-4" />{isAr ? "نسخة احتياطية" : "Backup"}
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">{isAr ? "سجل الإصدارات" : "Version History"}</CardTitle>
            </CardHeader>
            <CardContent className="max-h-56 space-y-2 overflow-auto text-sm">
              {versions.slice(0, 30).map((version) => (
                <div key={version.id} className="rounded-xl border border-white/10 p-2">
                  <p className="font-medium">{versionActionLabel(version.action, isAr)}</p>
                  <p className="text-xs text-[#9CA3AF]">{new Date(version.timestamp).toLocaleString(locale)}</p>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>

      {toast ? (
        <ActionFeedback floating autoReveal={toast !== (isAr ? "✓ تم الحفظ تلقائياً" : "✓ Saved")} revealKey={toastFeedbackKey} className="fixed bottom-6 end-6 z-50 flex items-center gap-2 rounded-full border border-white/20 bg-[#0B0B0B] px-4 py-2 text-sm shadow-xl">
            {toast.startsWith("✓") ? <CheckCircle2 className="h-4 w-4 text-emerald-300" /> : <AlertCircle className="h-4 w-4 text-amber-300" />}
            {toast}
          </ActionFeedback>
      ) : null}

      {saving ? (
        <div className="fixed bottom-20 end-6 z-50 rounded-full border border-[#C9A227]/35 bg-[#0B0B0B] px-3 py-1 text-xs">
          <span className="inline-flex items-center gap-2"><Save className="h-3.5 w-3.5" />{isAr ? "حفظ تلقائي..." : "Auto saving..."}</span>
        </div>
      ) : null}
    </section>
  );
}
