"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { useLocale } from "next-intl";
import type { LessonAsset } from "@/types/academy";
import { resolveLessonVideoUrl } from "@/lib/lesson-video";

function extractVideoId(url: string, provider: LessonAsset["videoProvider"]) {
  if (provider === "youtube") {
    const parsed = new URL(url);
    const byQuery = parsed.searchParams.get("v");
    if (byQuery) return byQuery;
    const segments = parsed.pathname.split("/").filter(Boolean);
    return segments.at(-1) ?? "";
  }

  if (provider === "vimeo") {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    return segments.at(-1) ?? "";
  }

  if (provider === "google-drive") {
    const match = url.match(/\/d\/([^/]+)/);
    return match?.[1] ?? "";
  }

  return "";
}

function buildEmbedUrl(asset: LessonAsset, resolvedVideoUrl: string) {
  const id = asset.videoId || extractVideoId(resolvedVideoUrl, asset.videoProvider);

  if (asset.videoProvider === "youtube" && id) {
    return `https://www.youtube.com/embed/${id}?rel=0&modestbranding=1`;
  }
  if (asset.videoProvider === "vimeo" && id) {
    return `https://player.vimeo.com/video/${id}`;
  }
  if (asset.videoProvider === "google-drive" && id) {
    return `https://drive.google.com/file/d/${id}/preview`;
  }
  if (asset.videoProvider === "bunny-stream" && id) {
    return `https://iframe.mediadelivery.net/embed/${id}`;
  }
  return resolvedVideoUrl;
}

export function VideoPlayer({
  asset,
  title,
  poster,
  initialTimeSeconds = 0,
  onVideoPlay,
  onVideoComplete,
  onVideoTimeUpdate,
  onVideoError,
}: {
  asset: LessonAsset;
  title: string;
  poster?: string;
  initialTimeSeconds?: number;
  onVideoPlay: () => void;
  onVideoComplete: () => void;
  onVideoTimeUpdate?: (seconds: number) => void;
  onVideoError?: () => void;
}) {
  const locale = useLocale();
  const isAr = locale === "ar";
  const resolvedVideoUrl = useMemo(() => resolveLessonVideoUrl(asset.videoUrl), [asset.videoUrl]);
  const embedUrl = useMemo(() => buildEmbedUrl(asset, resolvedVideoUrl), [asset, resolvedVideoUrl]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastSyncedRef = useRef(0);
  const restored = useRef(false);
  const pending = useRef<{ seconds: number; rate: number } | null>(null);
  const retryAt = useRef<number | null>(null);
  const waitingAt = useRef(0);
  const reportError = useRef(onVideoError);
  useEffect(() => { reportError.current = onVideoError; }, [onVideoError]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const hasVideoSource = Boolean(resolvedVideoUrl.trim());
  const isSelfHosted = asset.videoProvider === "self-hosted" || asset.videoProvider === "supabase" || asset.videoProvider === "cloudflare-r2";

  // Saved progress arrives after hydration. Never seek again on a progress save.
  const restore = useCallback((video: HTMLVideoElement) => {
    const resume = pending.current;
    if (!resume && (restored.current || !initialTimeSeconds || video.currentTime > 0)) return;
    const seconds = resume && (restored.current || resume.seconds > 0) ? resume.seconds : initialTimeSeconds;
    pending.current = null;
    restored.current = true;
    if (Number.isFinite(seconds) && seconds > 0 && (!Number.isFinite(video.duration) || seconds < video.duration)) {
      video.currentTime = seconds;
      lastSyncedRef.current = seconds;
    }
    if (resume) video.playbackRate = resume.rate;
  }, [initialTimeSeconds]);

  useEffect(() => {
    const video = videoRef.current;
    if (video?.readyState && !pending.current) restore(video);
  }, [restore]);

  const retry = useCallback((video: HTMLVideoElement) => {
    pending.current ??= { seconds: video.currentTime, rate: video.playbackRate };
    retryAt.current = pending.current.seconds;
    setHasError(false);
    setIsLoading(true);
    setReloadKey(value => value + 1);
    video.load();
    // Keep the play call in the Retry button's gesture for mobile Safari.
    void video.play().catch(() => {
      if (video.paused && !video.error) setIsLoading(false);
    });
  }, []);

  useEffect(() => {
    setIsLoading(hasVideoSource && (!isSelfHosted || !videoRef.current?.readyState));
    setHasError(false);
  }, [embedUrl, hasVideoSource, isSelfHosted]);

  useEffect(() => {
    if (!hasVideoSource || !isLoading || hasError) return;
    const video = videoRef.current;
    const timer = window.setTimeout(() => {
      if (video) {
        // Mobile browsers can defer metadata until a tap. Leave controls available.
        // A seek during recovery changes currentTime even when no frames arrived.
        if (video.paused || video.ended || video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
          setIsLoading(false);
          return;
        }
        if (retryAt.current === null && !document.hidden) {
          retry(video);
          return;
        }
      }
      setHasError(true);
      setIsLoading(false);
      reportError.current?.();
    }, 12000);
    return () => window.clearTimeout(timer);
  }, [embedUrl, hasError, hasVideoSource, isLoading, retry, reloadKey]);

  if (!hasVideoSource) {
    return (
      <div className="grid h-full w-full place-items-center bg-black/30 p-6 text-center text-sm text-[#9CA3AF]">
        <div className="space-y-2">
          <AlertCircle className="mx-auto h-5 w-5 text-[#C9A227]" />
          <p>{isAr ? "لا يوجد فيديو متاح لهذا الدرس حالياً." : "No video is available for this lesson right now."}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full bg-black">
      {isLoading ? (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-black/55 text-sm text-[#9CA3AF]">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin text-[#C9A227]" />
            <span>{isAr ? "جاري تحميل الفيديو..." : "Loading video..."}</span>
          </div>
        </div>
      ) : null}

      {hasError ? (
        <div className="absolute inset-0 z-20 grid place-items-center bg-black/80 p-6 text-center">
          <div className="space-y-3">
            <AlertCircle className="mx-auto h-5 w-5 text-amber-300" />
            <p className="text-sm text-[#D1D5DB]">
              {isAr ? "تعذر تحميل الفيديو داخل الصفحة." : "This video could not be loaded inside the lesson."}
            </p>
            <button
              type="button"
              onClick={() => {
                if (videoRef.current) {
                  retry(videoRef.current);
                } else {
                  setHasError(false);
                  setIsLoading(true);
                  setReloadKey((value) => value + 1);
                }
              }}
              className="inline-flex rounded-full border border-white/20 px-4 py-2 text-sm text-white hover:border-[#C9A227] hover:text-[#C9A227]"
            >
              {isAr ? "إعادة المحاولة" : "Retry video"}
            </button>
          </div>
        </div>
      ) : null}

      {isSelfHosted ? (
        <video
          ref={videoRef}
          src={resolvedVideoUrl}
          poster={poster}
          className="block h-full w-full bg-black object-contain"
          controls
          controlsList="nodownload"
          preload="metadata"
          playsInline
          onPlaying={() => {
            restored.current = true;
            setIsLoading(false);
            setHasError(false);
            onVideoPlay();
          }}
          onWaiting={(event) => {
            waitingAt.current = event.currentTarget.currentTime;
            if (!event.currentTarget.paused) setIsLoading(true);
          }}
          onSeeked={(event) => { waitingAt.current = event.currentTarget.currentTime; }}
          onPause={(event) => {
            if (!pending.current || event.currentTarget.paused) setIsLoading(false);
          }}
          onCanPlay={() => setIsLoading(false)}
          onLoadedMetadata={(event) => {
            restore(event.currentTarget);
            if (event.currentTarget.paused) setIsLoading(false);
            setHasError(false);
          }}
          onLoadedData={(event) => {
            if (event.currentTarget.paused) setIsLoading(false);
            setHasError(false);
          }}
          onError={(event) => {
            const video = event.currentTarget;
            if (video.error?.code === 2 && !video.paused && retryAt.current === null && !document.hidden) {
              retry(video);
              return;
            }
            setHasError(true);
            setIsLoading(false);
            onVideoError?.();
          }}
          onEnded={() => {
            lastSyncedRef.current = 0;
            retryAt.current = null;
            setHasError(false);
            setIsLoading(false);
            onVideoComplete();
          }}
          onTimeUpdate={(event) => {
            if (pending.current || event.currentTarget.ended) return;
            const seconds = event.currentTarget.currentTime;
            // WebKit can keep HAVE_CURRENT_DATA and omit a second playing
            // event after a successful seek. Moving frames also end the wait.
            if (isLoading && !event.currentTarget.seeking && !event.currentTarget.paused
              && event.currentTarget.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
              && seconds > waitingAt.current + 0.1) setIsLoading(false);
            if (retryAt.current !== null && seconds >= retryAt.current + 30) retryAt.current = null;
            if (!onVideoTimeUpdate) return;
            if (Math.abs(seconds - lastSyncedRef.current) < 5) return;
            lastSyncedRef.current = seconds;
            onVideoTimeUpdate(seconds);
          }}
        />
      ) : (
        <iframe
          key={`${embedUrl}-${reloadKey}`}
          title={title}
          src={embedUrl}
          loading="lazy"
          className="block h-full w-full border-0"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowFullScreen
          onLoad={() => {
            setIsLoading(false);
            setHasError(false);
          }}
        />
      )}
    </div>
  );
}
