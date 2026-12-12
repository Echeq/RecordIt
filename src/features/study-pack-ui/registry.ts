/**
 * In-memory hand-off between the live session and the study pack screen.
 *
 * The app has no cross-screen store for packs yet. The live session can register
 * a finished pack here; the study screen falls back to the most recent pack when
 * no session id is supplied. Packs injected through the `pack` route param take
 * precedence over this registry.
 *
 * Each entry also records where its pack came from: "live" for a real
 * recording, "demo" for the demo replay, so screens can label demo packs.
 */

import type { LecturePack as LecturePackV2 } from "@/domain/lecturepack-v3";

/** Where a registered study pack was produced. */
export type StudyPackOrigin = "live" | "demo";

/** A registered study pack together with where it came from. */
export interface StudyPackEntry {
  readonly pack: LecturePackV2;
  readonly origin: StudyPackOrigin;
}

const bySession = new Map<string, StudyPackEntry>();
let latest: StudyPackEntry | null = null;

/** Registers a finished pack for its session, live unless stated otherwise. */
export function setLatestStudyPack(
  pack: LecturePackV2,
  origin: StudyPackOrigin = "live",
): void {
  const entry: StudyPackEntry = { pack, origin };
  bySession.set(pack.session.id, entry);
  latest = entry;
}

/** Returns the registered entry for a session, or the most recent one. */
export function getStudyPackEntry(sessionId?: string): StudyPackEntry | null {
  if (sessionId !== undefined) {
    return bySession.get(sessionId) ?? null;
  }
  return latest;
}

/** Returns the registered pack for a session, or the most recent one. */
export function getStudyPack(sessionId?: string): LecturePackV2 | null {
  const entry = getStudyPackEntry(sessionId);
  return entry === null ? null : entry.pack;
}

/** Removes a session's entry, and the latest slot when it pointed there. */
export function removeStudyPack(sessionId: string): void {
  bySession.delete(sessionId);
  if (latest !== null && latest.pack.session.id === sessionId) {
    latest = null;
  }
}

/** Clears the registry (tests and session teardown). */
export function clearStudyPackRegistry(): void {
  bySession.clear();
  latest = null;
}
