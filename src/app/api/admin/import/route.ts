import { adminContentFailure, adminContentLimitFailure, privateAdminResponse } from "@/lib/admin-response";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { resolveAdminIdentity } from "@/lib/admin-auth";
import { addMediaItem, appendVersion, createLesson, inferMediaType, InvalidMediaUpload, saveUploadedFile, validateUpload } from "@/lib/admin-store";
import { checkSharedRateLimit } from "@/lib/rate-limit";
import type { Lesson } from "@/types/academy";

function guessLessonFromFileName(fileName: string, contentLocale: "en" | "ar"): Partial<Lesson> {
  const stem = path.basename(fileName, path.extname(fileName));
  const cleaned = stem.replace(/[_-]+/g, " ").trim();
  return {
    title: contentLocale === "en" ? cleaned : "",
    titleAr: contentLocale === "ar" ? cleaned : "",
    slug: cleaned,
    description: contentLocale === "en" ? cleaned : "",
    descriptionAr: contentLocale === "ar" ? cleaned : "",
    summary: contentLocale === "en" ? cleaned : "",
    summaryAr: contentLocale === "ar" ? cleaned : "",
    module: contentLocale === "en" ? "Imported Module" : "",
    moduleAr: contentLocale === "ar" ? "وحدة مستوردة" : "",
    category: "beginner",
    courseId: "c1",
    durationMinutes: 20,
    xpReward: 100,
    difficulty: "medium",
  };
}

export async function POST(request: NextRequest) {
  try {
    const identity = await resolveAdminIdentity(request);
    const rate = await checkSharedRateLimit({ headers: request.headers, key: "admin:lesson-import", identifier: identity.actor, maxRequests: 5, windowMs: 60 * 60_000 });
    if (!rate.allowed) return adminContentLimitFailure(rate);
    const formData = await request.formData();
    const requestedContentLocale = formData.get("contentLocale");
    const contentLocale: "en" | "ar" = requestedContentLocale === "ar" ? "ar" : "en";
    const files = formData.getAll("files").filter((item): item is File => item instanceof File);
    if (!files.length) {
      return privateAdminResponse(NextResponse.json({ error: "No files provided for import." }, { status: 400 }));
    }

    // Reject invalid batches before uploading any objects. Keep only metadata
    // between passes, not another copy of the entire folder in memory.
    const checked = [];
    for (const file of files) {
      const mimeType = validateUpload(file.name, file.size, Buffer.from(await file.arrayBuffer()));
      checked.push({ file, mimeType });
    }
    const createdLessons: Lesson[] = [];
    for (const { file, mimeType } of checked) {
      const upload = await saveUploadedFile(Buffer.from(await file.arrayBuffer()), file.name, mimeType);
      const mediaType = inferMediaType(file.name);
      const base = guessLessonFromFileName(file.name, contentLocale);
      const lesson = await createLesson(
        {
          ...base,
          assets: {
            videoProvider: mediaType === "video" ? "supabase" : "self-hosted",
            videoId: "",
            videoUrl: mediaType === "video" ? upload.publicUrl : "",
            videoChapters: [],
            pdfProvider: mediaType === "pdf" ? "supabase" : "google-drive",
            pdfFileId: "",
            pdfUrl: mediaType === "pdf" ? upload.publicUrl : "",
            presentationUrl: "",
            notes: "",
            notesAr: "",
            resources: [],
          },
          thumbnail: mediaType === "image" ? upload.publicUrl : "",
          status: "draft",
        },
        identity.role,
      );

      await addMediaItem({
        type: mediaType,
        provider: "supabase",
        name: file.name,
        url: upload.publicUrl,
        storageBucket: upload.storageBucket,
        storageKey: upload.storageKey,
        mimeType,
        size: file.size,
        lessonId: lesson.id,
      });
      createdLessons.push(lesson);
    }

    await appendVersion({
      lessonId: "bulk-import",
      action: "imported",
      role: identity.role,
      snapshot: null,
    });

    return privateAdminResponse(NextResponse.json({
      created: createdLessons.length,
      lessons: createdLessons,
    }));
  } catch (error) {
    if (error instanceof InvalidMediaUpload) return privateAdminResponse(NextResponse.json({ error: error.message }, { status: 400 }));
    return adminContentFailure(error, "import");
  }
}
