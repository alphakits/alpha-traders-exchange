/** Only a concrete room can carry an authenticated settlement exception. */
export function tradeRoomRequestIdFromPage(path: string | null | undefined): string | null {
  if (!path) return null;
  const pathname = path.split(/[?#]/, 1)[0];
  return /^\/(?:ar\/|en\/)?trade-room\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})\/?$/.exec(pathname)?.[1] ?? null;
}

/** Preserve a safe room link during login; the destination authorizes access. */
export function isTradeRoomEntryPath(path: string | null | undefined) {
  if (!path || /[\\\u0000-\u0020]/.test(path)) return false;
  return /^\/(?:ar\/|en\/)?trade-room(?:\/|[?#]|$)/.test(path);
}
