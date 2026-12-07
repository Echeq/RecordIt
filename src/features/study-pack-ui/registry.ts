/**
 * In-memory hand-off between the live session and the study pack screen.
 *
 * The app has no cross-screen store for packs yet. The live session can register
 * a finished pack here; the study screen falls back to the most recent pack when
 * no session id is supplied. Packs injected through the `pack` route param take
 * precedence over this registry.
 */

import type { LecturePackV1 } from "@/domain/lecturepack";

const bySession = new Map<string, LecturePackV1>();
let latest: LecturePackV1 | null = null;

/** Registers a finished pack for its session. */
export function setLatestStudyPack(pack: LecturePackV1): void {
  bySession.set(pack.session.id, pack);
  latest = pack;
}

/** Returns the registered pack for a session, or the most recent one. */
export function getStudyPack(sessionId?: string): LecturePackV1 | null {
  if (sessionId !== undefined) {
    return bySession.get(sessionId) ?? null;
  }
  return latest;
}

/** Clears the registry (tests and session teardown). */
export function clearStudyPackRegistry(): void {
  bySession.clear();
  latest = null;
}
