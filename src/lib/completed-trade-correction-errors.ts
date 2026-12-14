export class CorrectionAccessError extends Error {
  constructor() { super("Owner access is required."); }
}

export class CorrectionConflictError extends Error {}

export class StaleCompletedCorrectionSnapshotError extends Error {
  constructor() { super("A completed trade was corrected. Reload the current exchange records and retry."); }
}
