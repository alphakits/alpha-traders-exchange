type AvailabilityEntry = { available: boolean; expiresAt: number; pending?: Promise<boolean> };
type AvailabilityOptions = { ttlMs?: number; failureTtlMs?: number; waitMs?: number; now?: () => number };

/** Cache only public rail readiness. Payment routes and balances are never reused. */
export function createCommissionNetworkAvailabilityCache({
  ttlMs = 30_000, failureTtlMs = 5_000, waitMs = 2_000, now = () => Date.now(),
}: AvailabilityOptions = {}) {
  const pools = new WeakMap<object, Map<string, AvailabilityEntry>>();
  return async (pool: object, configurationKey: string, probe: () => Promise<unknown>): Promise<boolean> => {
    let entries = pools.get(pool);
    if (!entries) { entries = new Map(); pools.set(pool, entries); }
    let entry = entries.get(configurationKey);
    if (entry && entry.expiresAt > now()) return entry.available;
    if (!entry) { entry = { available: false, expiresAt: 0 }; entries.set(configurationKey, entry); }
    const current = entry;
    if (!current.pending) {
      current.pending = Promise.resolve().then(probe).then(() => true, () => false).then(available => {
        current.available = available;
        current.expiresAt = now() + (available ? ttlMs : failureTtlMs);
        current.pending = undefined;
        return available;
      });
    }
    const pending = current.pending;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // A slow rail cannot delay the other ready choices or erase an issued checkout.
      // Keep its single probe in flight so the next poll can use the completed result.
      return await Promise.race([pending, new Promise<boolean>(resolve => {
        timer = setTimeout(() => resolve(false), waitMs);
      })]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
}

export const cachedCommissionNetworkAvailability = createCommissionNetworkAvailabilityCache();
