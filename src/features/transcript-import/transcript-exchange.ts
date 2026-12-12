import type { Session, Segment } from "@/domain/types";
import { createExpoExportPort } from "@/features/study-pack-ui/export";

/** Explicit projection is the privacy boundary: no audio, credentials or arbitrary properties. */
export function transcriptDocument(
  session: Session,
  segments: readonly Segment[],
) {
  return {
    schemaVersion: "RecordIt Transcript JSON v1",
    session: {
      id: session.id,
      ...(session.title ? { title: session.title } : {}),
      startedAt: session.startedAt,
      endedAt: session.endedAt ?? session.startedAt + (session.durationMs ?? 0),
      durationMs: session.durationMs ?? 0,
      platform: session.platform,
      asrEngine: session.asrEngine,
      sourceLanguage: session.sourceLanguage ?? "zh",
      targetLanguage: session.targetLanguage,
      ...(session.studyPackLanguage
        ? { studyPackLanguage: session.studyPackLanguage }
        : {}),
    },
    segments: segments.map(({ id, index, startMs, endMs, zh, confidence }) => ({
      id,
      index,
      startMs,
      endMs,
      zh,
      confidence,
    })),
    source: { application: "RecordIt", exportedAt: Date.now() },
  };
}
export async function exportTranscript(
  session: Session,
  segments: readonly Segment[],
) {
  const port = createExpoExportPort();
  const uri = await port.writeTempJson(
    `${session.id.replace(/[^a-zA-Z0-9._-]/g, "-")}-transcript.json`,
    JSON.stringify(transcriptDocument(session, segments), null, 2),
  );
  await port.share(uri, {
    mimeType: "application/json",
    dialogTitle: "Export transcript",
  });
}
