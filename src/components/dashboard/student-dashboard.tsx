"use client";

import { formatMoneyNumber } from "@/lib/accent-text";
import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { CalendarClock, CheckCircle2, Clock3, FileText, PlayCircle } from "lucide-react";
import { getLessonBySlug, lessons } from "@/lib/content";
import { getDashboardSnapshot, getLearningMeta, getLessonProgressState } from "@/lib/learning-progress";
import { Link } from "@/i18n/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

export function StudentDashboard() {
  const locale = useLocale();
  const isAr = locale === "ar";

  const [snapshot, setSnapshot] = useState<ReturnType<typeof getDashboardSnapshot>>({
    currentLesson: lessons[0] ?? null,
    completedLessons: 0,
    hoursStudied: 0,
    lastActivityAt: null,
    recentNotes: [],
  });
  const [meta, setMeta] = useState<ReturnType<typeof getLearningMeta> | null>(null);
  const [currentProgress, setCurrentProgress] = useState<ReturnType<typeof getLessonProgressState> | null>(null);
  useEffect(() => {
    const next = getDashboardSnapshot(lessons);
    setSnapshot(next);
    setMeta(getLearningMeta());
    if (next.currentLesson) setCurrentProgress(getLessonProgressState(next.currentLesson.id, next.currentLesson.courseId, next.currentLesson.slug));
  }, []);
  const overallProgress = lessons.length ? Math.round((snapshot.completedLessons / lessons.length) * 100) : 0;
  const lastLesson = meta?.lastLessonSlug ? getLessonBySlug(meta.lastLessonSlug) : undefined;
  const lastLessonLabel = meta?.lastLessonSlug
    ? lastLesson
      ? (isAr ? lastLesson.titleAr : lastLesson.title)
      : (isAr ? "درس محفوظ" : "Saved lesson")
    : null;

  return (
    <section className="section-container page-shell">
      <h1 className="page-title">{isAr ? "لوحة الطالب" : "Student Dashboard"}</h1>
      <p className="page-subtitle">{isAr ? "تتبّع تقدمك ومتابعة الدرس التالي بسرعة." : "Track progress and continue from where you left off."}</p>

      <div className="mt-8 grid gap-4 lg:grid-cols-3">
        <Card className="h-full transition duration-300 hover:-translate-y-0.5 hover:border-[#C9A227]/30">
          <CardHeader>
            <CardDescription>{isAr ? "الدرس الحالي" : "Current Lesson"}</CardDescription>
            <CardTitle className="text-lg">
              {snapshot.currentLesson ? (isAr ? snapshot.currentLesson.titleAr : snapshot.currentLesson.title) : isAr ? "لا يوجد" : "No lesson"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {snapshot.currentLesson ? (
              <Link href={`/lessons/${snapshot.currentLesson.slug}`} className="inline-flex items-center gap-2 text-sm text-[#C9A227] hover:underline">
                <PlayCircle className="h-4 w-4" />
                {isAr ? "متابعة التعلم" : "Continue Learning"}
              </Link>
            ) : null}
            {currentProgress && Number.isFinite(currentProgress.videoPositionSeconds) && currentProgress.videoPositionSeconds > 0 ? <p className="text-xs text-[#9CA3AF]">{isAr ? "موضع الفيديو المحفوظ" : "Saved video position"}: <bdi dir="ltr">{Math.floor(currentProgress.videoPositionSeconds / 60)}:{String(Math.floor(currentProgress.videoPositionSeconds % 60)).padStart(2, "0")}</bdi></p> : null}
            {snapshot.currentLesson?.quiz.length ? <Link href={`/lessons/${snapshot.currentLesson.slug}#lesson-quiz`} className="inline-flex min-h-11 items-center rounded-xl border border-[#C9A227]/30 px-3 text-sm text-[#D4AF37]">{isAr ? "اختبر فهمك" : "Check your understanding"} · {snapshot.currentLesson.quiz.length} {isAr ? "أسئلة" : "questions"}</Link> : null}
            <p className="text-xs text-[#9CA3AF]">{isAr ? "موضع الفيديو والملاحظات والتقدم محفوظة في هذا المتصفح." : "Video position, notes and learning progress are saved in this browser."}</p>
          </CardContent>
        </Card>

        <Card className="h-full transition duration-300 hover:-translate-y-0.5 hover:border-[#C9A227]/30">
          <CardHeader>
            <CardDescription>{isAr ? "تقدم الدورة" : "Course Progress"}</CardDescription>
            <CardTitle><bdi dir="ltr">{overallProgress}%</bdi></CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Progress value={overallProgress} label={isAr ? "تقدم الدورة" : "Course progress"} />
            <p className="text-sm text-[#9CA3AF]">
              <bdi dir="ltr">{snapshot.completedLessons}/{formatMoneyNumber(lessons.length)}</bdi> {isAr ? "دروس مكتملة" : "lessons completed"}
            </p>
          </CardContent>
        </Card>

        <Card className="h-full transition duration-300 hover:-translate-y-0.5 hover:border-[#C9A227]/30">
          <CardHeader>
            <CardDescription>{isAr ? "دروس مكتملة" : "Lessons Completed"}</CardDescription>
            <CardTitle>{snapshot.completedLessons}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-[#9CA3AF]">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-[#C9A227]" />
              {isAr ? "استمر بنفس الوتيرة الممتازة." : "Keep up the excellent pace."}
            </div>
          </CardContent>
        </Card>

        <Card className="h-full transition duration-300 hover:-translate-y-0.5 hover:border-[#C9A227]/30">
          <CardHeader>
            <CardDescription>{isAr ? "ساعات الدراسة" : "Hours Studied"}</CardDescription>
            <CardTitle>{snapshot.hoursStudied}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-[#9CA3AF]">
            <div className="flex items-center gap-2">
              <Clock3 className="h-4 w-4 text-[#C9A227]" />
              {isAr ? "إجمالي وقت التعلم التقديري." : "Estimated total learning time."}
            </div>
          </CardContent>
        </Card>

        <Card className="h-full transition duration-300 hover:-translate-y-0.5 hover:border-[#C9A227]/30">
          <CardHeader>
            <CardDescription>{isAr ? "آخر نشاط" : "Last Activity"}</CardDescription>
            <CardTitle className="text-base">
              {snapshot.lastActivityAt ? new Date(snapshot.lastActivityAt).toLocaleString(isAr ? "ar" : "en-US") : isAr ? "لا يوجد نشاط" : "No recent activity"}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-[#9CA3AF]">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-[#C9A227]" />
              {lastLessonLabel ? (
                <>
                  {isAr ? "آخر درس: " : "Last lesson: "}
                  <bdi dir="auto">{lastLessonLabel}</bdi>
                </>
              ) : isAr ? "ابدأ أول درس الآن." : "Start your first lesson now."}
            </div>
          </CardContent>
        </Card>

        <Card className="h-full transition duration-300 hover:-translate-y-0.5 hover:border-[#C9A227]/30">
          <CardHeader>
            <CardDescription>{isAr ? "الملاحظات الأخيرة" : "Recent Notes"}</CardDescription>
            <CardTitle className="text-base">{isAr ? "ملاحظاتك المحفوظة" : "Saved Notes"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-[#9CA3AF]">
            {snapshot.recentNotes.length ? (
              snapshot.recentNotes.map((item) => (
                <Link key={item.lessonId} href={`/lessons/${item.lessonSlug}`} className="block rounded-lg border border-white/10 p-2 hover:border-[#C9A227]/40">
                  <div className="mb-1 flex items-center gap-1 text-xs text-[#C9A227]">
                    <FileText className="h-3.5 w-3.5" />
                    {new Date(item.updatedAt).toLocaleDateString(isAr ? "ar" : "en-US")}
                  </div>
                  <p className="line-clamp-2">{item.note}</p>
                </Link>
              ))
            ) : (
              <p className="empty-state-panel">{isAr ? "لا توجد ملاحظات بعد." : "No notes yet."}</p>
            )}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
