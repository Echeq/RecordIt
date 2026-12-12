import { getImportRun } from "@/features/transcript-import/transcript-import";
/**
 * Reading saved sessions for the saved-sessions screens.
 *
 * These functions only read the repositories: they join a session with its
 * segments, its translations and its stored study pack, and change nothing.
 */

import type { Repositories } from "@/domain/repositories";
import type {
  Segment,
  SegmentTranslation,
  Session,
  StudyPackRecord,
} from "@/domain/types";
import type { TranscriptRow } from "@/features/session-ui/types";

/** One saved session as the saved-sessions list shows it. */
export interface SavedSessionSummary {
  readonly sessionId: string;
  /** Title of the session; empty when it has none. */
  readonly title: string;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly segmentCount: number;
  readonly sourceLanguage: "zh" | "en";
  readonly targetLanguage: "en" | "es" | "zh";
  /** Generator of the stored study pack; `null` when the session has none. */
  readonly pack: "cloud" | "local_extractive" | null;
}

/** A saved session with everything its transcript and its study pack need. */
export interface SavedSessionDetail {
  readonly session: Session;
  readonly rows: readonly TranscriptRow[];
  readonly pack: StudyPackRecord | null;
}

/** Duration of a session: its own, or the distance to its end, or zero. */
function durationOf(session: Session): number {
  if (session.durationMs !== undefined) {
    return session.durationMs;
  }
  return session.endedAt === undefined
    ? 0
    : session.endedAt - session.startedAt;
}

/**
 * Orders two session summaries most recent first.
 *
 * Sessions that started at the same moment are ordered by id, the greater id
 * first, so the result is exactly the reverse of the repository order.
 */
function compareNewestFirst(
  left: SavedSessionSummary,
  right: SavedSessionSummary,
): number {
  return (
    right.startedAt - left.startedAt ||
    right.sessionId.localeCompare(left.sessionId)
  );
}

/**
 * The translation a transcript row shows.
 *
 * The translation in the session's target language wins. Without one, the most
 * recent translation is shown; when two share a timestamp the one listed last
 * wins.
 */
function pickTranslation(
  translations: readonly SegmentTranslation[],
  targetLanguage: Session["targetLanguage"],
): SegmentTranslation | undefined {
  const inTargetLanguage = translations.find(
    (translation) => translation.lang === targetLanguage,
  );
  if (inTargetLanguage !== undefined) {
    return inTargetLanguage;
  }
  return translations.reduce<SegmentTranslation | undefined>(
    (latest, translation) =>
      latest === undefined || translation.createdAt >= latest.createdAt
        ? translation
        : latest,
    undefined,
  );
}

/**
 * Lists every saved session, most recent first.
 *
 * Each entry carries the number of transcript segments, the duration (derived
 * from the end of the session when it stores none), both languages with their
 * defaults, and the generator of the stored study pack. Sessions whose status
 * is "deleted" are left out.
 */
export async function listSavedSessions(
  repos: Repositories,
): Promise<SavedSessionSummary[]> {
  const sessions = await repos.sessions.listSessions();
  const summaries = await Promise.all(
    sessions
      .filter((session) => session.status !== "deleted")
      .map(async (session): Promise<SavedSessionSummary> => {
        const [segments, pack] = await Promise.all([
          repos.segments.listSegments(session.id),
          repos.studyPacks.getPack(session.id),
        ]);
        return {
          sessionId: session.id,
          title: getImportRun(session.id)
            ? `Imported · ${session.title ?? "Lecture"}`
            : (session.title ?? ""),
          startedAt: getImportRun(session.id)?.importedAt ?? session.startedAt,
          durationMs: durationOf(session),
          segmentCount: segments.length,
          sourceLanguage: session.sourceLanguage ?? "zh",
          targetLanguage: session.targetLanguage,
          pack: pack?.status === "complete" ? pack.generator : null,
        };
      }),
  );
  return summaries.sort(compareNewestFirst);
}

/**
 * Loads one saved session with its stored study pack and its transcript.
 *
 * Returns `null` when the session does not exist. The transcript holds one
 * final row per segment in segment order; each row shows the translation in
 * the session's target language, or else the most recent translation.
 */
export async function loadSavedSession(
  repos: Repositories,
  sessionId: string,
): Promise<SavedSessionDetail | null> {
  const session = await repos.sessions.getSession(sessionId);
  if (session === null) {
    return null;
  }
  const [segments, pack] = await Promise.all([
    repos.segments.listSegments(sessionId),
    repos.studyPacks.getPack(sessionId),
  ]);
  const translations = new Map<string, readonly SegmentTranslation[]>();
  await Promise.all(
    segments.map(async (segment) => {
      translations.set(
        segment.id,
        await repos.translations.listTranslations(segment.id),
      );
    }),
  );
  return {
    session,
    pack,
    rows: buildTranscriptRows(
      segments,
      (segmentId) => translations.get(segmentId) ?? [],
      session.targetLanguage,
    ),
  };
}

/**
 * Builds the transcript rows of a session from its segments.
 *
 * The segments are already in segment order and keep it. A row shows the
 * translation in `targetLanguage` when the segment has one, and otherwise its
 * most recent translation; a segment without any translation yields a row
 * without one. Every row is final, because only finalized segments are stored.
 */
export function buildTranscriptRows(
  segments: readonly Segment[],
  translationsOf: (segmentId: string) => readonly SegmentTranslation[],
  targetLanguage: "en" | "es" | "zh",
): TranscriptRow[] {
  return segments.map((segment) => {
    const translation = pickTranslation(
      translationsOf(segment.id),
      targetLanguage,
    );
    const row: TranscriptRow = {
      id: segment.id,
      startMs: segment.startMs,
      zh: segment.zh,
      status: "final",
    };
    return translation === undefined
      ? row
      : {
          ...row,
          translation: translation.text,
          translationLane: translation.lane,
        };
  });
}
