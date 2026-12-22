// Compare published instants with the server clock. Cache age, retry windows
// and session deadlines are elapsed time on the device and stay independent.
export function newsClockOffset(delivered: string | null | undefined, received: number): number {
  if (!delivered || !/^\d{13}$/.test(delivered)) return 0;
  const offset = Number(delivered) - received;
  return Math.abs(offset) <= 7 * 86_400_000 ? offset : 0;
}
