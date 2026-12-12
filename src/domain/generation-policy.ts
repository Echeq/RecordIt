/** Shared limits. The proxy publishes the resolved policy; no secrets are included. */
export const HEALTH_TIMEOUT_MS = 5000;
export const TRANSLATION_TIMEOUT_MS = 30000;
export const CREDENTIAL_TIMEOUT_MS = 10000;
export const MAX_TEACHING_WINDOW_MS = 600000;
export const UPSTREAM_HEADROOM_MS = 15000;
export function generationPolicy(windowMs = MAX_TEACHING_WINDOW_MS) {
  const window = Number.isFinite(windowMs)
    ? Math.max(30000, Math.min(MAX_TEACHING_WINDOW_MS, Math.floor(windowMs)))
    : MAX_TEACHING_WINDOW_MS;
  return {
    windowMs: window,
    healthMs: HEALTH_TIMEOUT_MS,
    extractMs: Math.min(420000, window - UPSTREAM_HEADROOM_MS),
    mergeMs: Math.min(540000, window - UPSTREAM_HEADROOM_MS),
    headroomMs: UPSTREAM_HEADROOM_MS,
  };
}
export type GenerationPolicy = ReturnType<typeof generationPolicy>;
export type GenerationStage =
  "checking" | "analyzing" | "generating" | "merging" | "validating" | "saved";
export interface GenerationProgress {
  stage: GenerationStage;
  startedAt: number;
  elapsedMs: number;
  completedChunks: number;
  totalChunks: number;
  requestId?: string;
}
export function teachingOutputBudget(characters: number, merge = false) {
  return merge || characters > 8000 ? 18000 : characters > 2000 ? 12000 : 6000;
}
export function newGenerationId() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `pack-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
  );
}
/** Abortable deadline, including response body reads; dispose always removes timer/listener. */
export function deadline(ms: number, parent?: AbortSignal) {
  const controller = new AbortController();
  const cancel = () =>
    controller.abort(parent?.reason ?? new Error("cancelled"));
  if (parent?.aborted) cancel();
  else parent?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(
    () =>
      controller.abort(
        Object.assign(new Error("Generation deadline exceeded"), {
          name: "TimeoutError",
        }),
      ),
    Math.max(1, ms),
  );
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener("abort", cancel);
    },
  };
}
