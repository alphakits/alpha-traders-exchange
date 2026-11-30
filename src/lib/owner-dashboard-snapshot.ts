/** UI read-shape guard only. Does not grant API permission or validate business state. */
export function ownerDashboardSnapshotDiagnostics(value: unknown) {
  const data = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  return Object.fromEntries(["users", "approvedSellers", "purchaseRequests"].map(key => {
    const rows = data[key];
    return [key, {
      array: Array.isArray(rows),
      count: Array.isArray(rows) ? rows.length : null,
      invalidIds: Array.isArray(rows) ? rows.filter(row =>
        !row || typeof row !== "object" || Array.isArray(row)
        || typeof row.id !== "string" || row.id.trim().length === 0).length : null,
    }];
  }));
}

export function isOwnerDashboardSnapshot(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(ownerDashboardSnapshotDiagnostics(value))
    .every(field => field.array && field.invalidIds === 0);
}
