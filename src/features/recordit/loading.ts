/**
 * Pure helpers for the RecordIt pre-flight loading screen.
 *
 * The screen turns a preload failure into an `Error-…` route param, the pair
 * screen decodes it back into a banner, and model-download progress is
 * aggregated into one live percentage. Everything here is pure so it is
 * unit-testable without a router or an engine.
 */

/** Prefix carried by the bounce-back route param. */
export const LOADING_ERROR_PREFIX = "Error-";

/**
 * Builds the route param for a failed preload: `Error-` plus the URL-encoded
 * message, so the message survives expo-router param encoding untouched.
 */
export function loadingFailureMessage(message: string): string {
  return `${LOADING_ERROR_PREFIX}${encodeURIComponent(message)}`;
}

/**
 * Decodes an `Error-…` route param back into the original failure message.
 * A param without the prefix is treated as an already-decoded message; a
 * malformed escape sequence returns the raw remainder instead of throwing.
 */
export function decodeLoadingFailure(param: string): string {
  const remainder = param.startsWith(LOADING_ERROR_PREFIX)
    ? param.slice(LOADING_ERROR_PREFIX.length)
    : param;
  try {
    return decodeURIComponent(remainder);
  } catch {
    return remainder;
  }
}

/** Per-file download progress, each entry the max percent seen for that file. */
export type ProgressByFile = Record<string, number>;

/**
 * Folds one loader progress update into the per-file map.
 *
 * Transformers.js reports progress per file and a file's percent can wobble
 * between callback calls, so each file keeps its maximum seen value. Files
 * without a name share one bucket. Pure: returns a new map.
 */
export function aggregateProgress(
  current: ProgressByFile,
  percent: number,
  file?: string,
): ProgressByFile {
  const key = file ?? "";
  const bounded = Math.min(100, Math.max(0, percent));
  const previous = current[key] ?? 0;
  return { ...current, [key]: Math.max(previous, bounded) };
}

/**
 * One live percentage from the per-file map: the maximum across files.
 *
 * The Whisper model binary is by far the largest file and finishes last, so
 * its progress dominates the aggregate and the number never moves backwards.
 */
export function overallProgress(files: ProgressByFile): number {
  const values = Object.values(files);
  if (values.length === 0) {
    return 0;
  }
  return Math.round(Math.max(...values));
}
