/** Only a room detail screen uses the compact trading shell. */
export function isFocusedTradeRoomPath(path: string | null | undefined) {
  if (!path || /[\\\u0000-\u0020]/.test(path)) return false;
  return /^\/(?:en\/|ar\/)?trade-room\/[^/?#]+\/?(?:[?#].*)?$/.test(path);
}
