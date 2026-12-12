import { Platform } from "react-native";
import type {
  LecturePack as LecturePackV2,
  StudyPackLanguage,
} from "@/domain/lecturepack-v3";
import type { Repositories } from "@/domain/repositories";
import type { Segment, Session } from "@/domain/types";
import {
  validateStudyPackBody,
  type StudyPackRequestBody,
} from "@/server/contracts";

export type Transcript = Omit<StudyPackRequestBody, "consent" | "session"> & {
  session: StudyPackRequestBody["session"] & {
    studyPackLanguage?: StudyPackLanguage;
  };
};
export interface PreparedImport {
  session: Session;
  segments: Segment[];
  sourceSessionId: string;
  mapping: Record<string, string>;
}
export interface ImportRun {
  sessionId: string;
  sourceSessionId: string;
  fileName: string;
  importedAt: number;
  status: "running" | "complete" | "fallback" | "basic" | "failed";
  mapping: Record<string, string>;
  elapsedMs?: number;
  model?: string;
  error?: string;
}
/** Reconcile presentation metadata with a successfully stored pack. */
export function successfulImportRun(run: ImportRun, pack: LecturePackV2, elapsedMs?: number): ImportRun {
  const { error: _error, model: _model, elapsedMs: previousElapsed, ...rest } = run;
  const elapsed = elapsedMs ?? ((run.status === 'complete' || run.status === 'basic') ? previousElapsed : undefined);
  return { ...rest, status: pack.provenance.generator === 'cloud' ? 'complete' : 'basic',
    ...(pack.provenance.model ? { model: pack.provenance.model } : {}),
    ...(elapsed !== undefined ? { elapsedMs: elapsed } : {}) };
}
const STORAGE_KEY = "recordit-import-runs";
let nativeRuns: Record<string, ImportRun> = {};
export async function loadImportRuns() {
  if (Platform.OS === "web") return;
  try {
    const fs = await import("expo-file-system");
    const file = new fs.File(
      fs.Paths.document,
      "transcript-import-metadata.json",
    );
    if (file.exists) nativeRuns = JSON.parse(await file.text());
  } catch {
    /* No metadata on first use. */
  }
}
export function getImportRun(sessionId: string): ImportRun | undefined {
  if (Platform.OS !== "web") return nativeRuns[sessionId];
  try {
    return JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY) ?? "{}")[
      sessionId
    ] as ImportRun | undefined;
  } catch {
    return undefined;
  }
}
export async function saveImportRun(run: ImportRun): Promise<void> {
  if (Platform.OS !== "web") {
    nativeRuns[run.sessionId] = run;
    const fs = await import("expo-file-system");
    const file = new fs.File(
      fs.Paths.document,
      "transcript-import-metadata.json",
    );
    file.create({ overwrite: true, intermediates: true });
    await file.write(JSON.stringify(nativeRuns));
    return;
  }
  const records: Record<string, ImportRun> = JSON.parse(
    globalThis.localStorage.getItem(STORAGE_KEY) ?? "{}",
  );
  records[run.sessionId] = run;
  globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
}
/** Uses the shared wire validator plus import-specific identity and timing checks. */
export function parseTranscript(text: string): Transcript {
  if (text.length > 2 * 1024 * 1024)
    throw new Error("JSON must be smaller than 2 MB.");
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Invalid JSON file.");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error("Expected { session, segments }.");
  const data = raw as Record<string, unknown>;
  if (
    data.schemaVersion !== undefined &&
    data.schemaVersion !== "RecordIt Transcript JSON v1"
  )
    throw new Error("Unsupported transcript version.");
  if (typeof data.session !== "object" || data.session === null)
    throw new Error("Session required.");
  const { studyPackLanguage, ...sourceSession } = data.session as Record<
    string,
    unknown
  >;
  if (studyPackLanguage !== undefined && studyPackLanguage !== "zh" && studyPackLanguage !== "en")
    throw new Error("session.studyPackLanguage must be zh or en.");
  const checked = validateStudyPackBody({
    session: sourceSession,
    segments: data.segments,
    consent: { cloudSummary: true },
  });
  if (!checked.ok) throw new Error(checked.errors.join("\n"));
  const { session, segments } = checked.value;
  const ids = new Set<string>(),
    indexes = new Set<number>();
  let previousStart = -1,
    previousIndex = -1;
  for (const segment of segments) {
    if (ids.has(segment.id) || indexes.has(segment.index))
      throw new Error("Duplicate segment id or index.");
    if (!segment.zh.trim()) throw new Error(`Empty transcript: ${segment.id}`);
    if (
      segment.startMs < 0 ||
      segment.endMs > session.durationMs ||
      segment.startMs < previousStart ||
      segment.index <= previousIndex
    )
      throw new Error(`Invalid segment order or time range: ${segment.id}`);
    ids.add(segment.id);
    indexes.add(segment.index);
    previousStart = segment.startMs;
    previousIndex = segment.index;
  }
  if (session.durationMs <= 0 || session.endedAt < session.startedAt)
    throw new Error("Invalid session duration.");
  return {
    session: {
      ...session,
      ...(studyPackLanguage === "zh" || studyPackLanguage === "en"
        ? { studyPackLanguage }
        : {}),
    },
    segments,
  };
}
export function prepareImport(
  input: Transcript,
  runId: string,
): PreparedImport {
  const mapping = Object.fromEntries(
    input.segments.map((s, i) => [s.id, `${runId}:segment-${i}`]),
  );
  return {
    sourceSessionId: input.session.id,
    mapping,
    session: {
      ...input.session,
      id: runId,
      status: "stopped",
      packStatus: "none",
    },
    segments: input.segments.map((s) => ({
      ...s,
      id: mapping[s.id],
      sessionId: runId,
      source: "mock",
      isFinal: true,
    })),
  };
}
export async function runImport(options: {
  prepared: PreparedImport;
  repos: Repositories;
  fileName: string;
  generate: () => Promise<{
    pack: LecturePackV2;
    generator: "cloud" | "local_extractive";
  }>;
  mode?: "cloud" | "basic";
  saveMetadata: (run: ImportRun) => void | Promise<void>;
  now?: () => number;
}): Promise<ImportRun> {
  const { prepared, repos, generate, saveMetadata } = options;
  const now = options.now ?? Date.now,
    started = now();
  const metadata: ImportRun = {
    sessionId: prepared.session.id,
    sourceSessionId: prepared.sourceSessionId,
    fileName: options.fileName,
    importedAt: started,
    status: "running",
    mapping: prepared.mapping,
  };
  await saveMetadata(metadata);
  try {
    if ((await repos.sessions.getSession(prepared.session.id)) === null) {
      await repos.sessions.createSession(prepared.session);
    }
    for (const segment of prepared.segments)
      await repos.segments.upsertSegment(segment);
    if (
      (await repos.consents.getConsentBySession(prepared.session.id)) === null
    ) {
      await repos.consents.createConsent({
        id: `${prepared.session.id}:consent`,
        sessionId: prepared.session.id,
        granted: options.mode !== "basic",
        scopes: options.mode === "basic" ? [] : ["summary_cloud"],
        policyVersion: "transcript-import-v1",
        at: started,
      });
    }
    const result = await generate();
    await repos.studyPacks.savePack({
      sessionId: prepared.session.id,
      schemaVersion: result.pack.schemaVersion,
      content: result.pack,
      generator: result.generator,
      status: "complete",
      updatedAt: now(),
    });
    await repos.sessions.updateSession(prepared.session.id, {
      packStatus: "complete",
    });
    const finished: ImportRun = {
      ...metadata,
      status:
        result.generator === "cloud"
          ? "complete"
          : options.mode === "basic"
            ? "basic"
            : "fallback",
      elapsedMs: now() - started,
      model: result.pack.provenance.model,
    };
    await saveMetadata(finished);
    return finished;
  } catch (error) {
    if (await repos.sessions.getSession(prepared.session.id))
      await repos.sessions.updateSession(prepared.session.id, {
        packStatus: "failed",
      });
    await saveMetadata({
      ...metadata,
      status: "failed",
      elapsedMs: now() - started,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
