/** Carry only the free Academy intent through account creation, never a supplied URL. */
export function isAcademyEntry(value: unknown): boolean {
  return typeof value === "string" && /^\/(?:ar\/|en\/)?academy(?:[/?#]|$)/.test(value);
}

export function academyLoginPath(locale: "en" | "ar") {
  return `/${locale}/login?${new URLSearchParams({ redirectTo: `/${locale}/academy` })}`;
}

/** A fixed mentorship intent keeps registration return URLs on our own site. */
export function isMentorshipEntry(value: unknown): boolean {
  return typeof value === "string" && /^\/(?:ar\/|en\/)?learn-with-mark(?:[/?#]|$)/.test(value);
}

export function mentorshipLoginPath(locale: "en" | "ar") {
  return `/${locale}/login?${new URLSearchParams({ redirectTo: `/${locale}/learn-with-mark` })}`;
}

/** Initial and replacement verification emails accept only these fixed learning destinations. */
export function learningVerificationRedirect(locale: "en" | "ar", intent: unknown, loginUrl: string) {
  if (intent === "learn") return new URL(academyLoginPath(locale), loginUrl).toString();
  if (intent === "mentorship") return new URL(mentorshipLoginPath(locale), loginUrl).toString();
  return loginUrl;
}
