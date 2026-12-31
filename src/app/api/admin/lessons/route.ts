import { adminContentFailure, privateAdminResponse } from "@/lib/admin-response";
import { NextRequest, NextResponse } from "next/server";
import { resolveAdminIdentity } from "@/lib/admin-auth";
import { createLesson, readLessons, searchLessons } from "@/lib/admin-store";
import type { LessonCategory, LessonStatus } from "@/types/academy";

export async function GET(request: NextRequest) {
  try {
    await resolveAdminIdentity(request);
    const url = new URL(request.url);
    const lessons = await readLessons();
    const filtered = searchLessons(lessons, {
      term: url.searchParams.get("q") || "",
      category: (url.searchParams.get("category") as LessonCategory | "all" | null) || "all",
      status: (url.searchParams.get("status") as LessonStatus | "all" | null) || "all",
      lessonNumber: url.searchParams.get("lessonNumber") ? Number(url.searchParams.get("lessonNumber")) : undefined,
    });
    return privateAdminResponse(NextResponse.json({ lessons: filtered }));
  } catch (error) {
    return adminContentFailure(error, "lessons");
  }
}

export async function POST(request: NextRequest) {
  try {
    const identity = await resolveAdminIdentity(request);
    const body: { lesson?: unknown } | null = await request.json().catch(() => null);
    if (!body?.lesson || typeof body.lesson !== "object" || Array.isArray(body.lesson)) {
      return privateAdminResponse(NextResponse.json({ error: "Lesson changes must be an object." }, { status: 400 }));
    }
    if ("status" in body.lesson && body.lesson.status !== "draft" && body.lesson.status !== "published") {
      return privateAdminResponse(NextResponse.json({ error: "Invalid lesson status." }, { status: 400 }));
    }
    const lesson = await createLesson(body.lesson, identity.role);
    return privateAdminResponse(NextResponse.json({ lesson }, { status: 201 }));
  } catch (error) {
    return adminContentFailure(error, "create");
  }
}
