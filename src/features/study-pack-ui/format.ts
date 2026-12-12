/** Presentation helpers shared by the study pack components. */

/** Formats milliseconds as `mm:ss` (or `h:mm:ss` for long lectures). */
export function formatTimestamp(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSeconds = Math.floor(safe / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Formats an epoch timestamp as a short, locale-stable label. */
export function formatGeneratedAt(epochMs: number): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return "Date unknown";
  const date = new Date(epochMs);
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** A safe message for an unknown thrown value. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
