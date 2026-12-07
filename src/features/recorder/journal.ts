/**
 * Crash-recovery journal for the recorder.
 *
 * The journal is a tiny JSON document written through a `JournalStore` port.
 * Production wires an expo-file-system store; tests use an in-memory store.
 * Reconciliation is deliberately conservative: it only *offers* a resume and
 * reports orphaned audio instead of reconstructing a live recording.
 */

import type { Session } from "@/domain/types";

import type { RecorderStatus } from "./types";

/** Persisted recorder checkpoint. */
export interface Journal {
  readonly sessionId: string;
  readonly filePath: string;
  readonly lastChunkStartMs: number;
  readonly lastFinalizedSegmentIndex: number;
  readonly status: RecorderStatus;
  readonly updatedAt: number;
  readonly consentId: string;
}

/**
 * Minimal JSON persistence port.
 *
 * `read` returns the raw JSON text (or null). Keeping serialization in this
 * module means the store stays a dumb byte sink and corruption is handled in
 * one place.
 */
export interface JournalStore {
  read(): Promise<string | null>;
  write(raw: string): Promise<void>;
  remove(): Promise<void>;
}

const STATUSES: readonly RecorderStatus[] = [
  "idle",
  "consent_pending",
  "armed",
  "recording",
  "paused",
  "stopping",
  "stopped",
  "error",
];

function isRecorderStatus(value: unknown): value is RecorderStatus {
  return (
    typeof value === "string" && STATUSES.includes(value as RecorderStatus)
  );
}

function isJournal(value: unknown): value is Journal {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.sessionId === "string" &&
    typeof candidate.filePath === "string" &&
    typeof candidate.lastChunkStartMs === "number" &&
    typeof candidate.lastFinalizedSegmentIndex === "number" &&
    isRecorderStatus(candidate.status) &&
    typeof candidate.updatedAt === "number" &&
    typeof candidate.consentId === "string"
  );
}

/** Persists a journal snapshot atomically from the caller's perspective. */
export async function saveJournal(
  store: JournalStore,
  journal: Journal,
): Promise<void> {
  await store.write(JSON.stringify(journal));
}

/** Loads a journal, ignoring missing or corrupt documents. */
export async function loadJournal(
  store: JournalStore,
): Promise<Journal | null> {
  const raw = await store.read();
  if (raw === null) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return isJournal(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function clearJournal(store: JournalStore): Promise<void> {
  await store.remove();
}

/** Dependencies used to classify a journal at launch. */
export interface ReconcileDeps {
  getSession(sessionId: string): Promise<Session | null>;
  fileExists(filePath: string): Promise<boolean>;
}

export type ReconcileResult =
  | { readonly kind: "none" }
  | { readonly kind: "offer_resume"; readonly journal: Journal }
  | { readonly kind: "discard_orphan"; readonly filePath: string };

/**
 * Classifies a journal found at launch.
 *
 * - `none`: no journal.
 * - `offer_resume`: session and audio file still exist and the session was not
 *   cleanly stopped, so the user may resume.
 * - `discard_orphan`: the session is gone/stopped/deleted or the audio file is
 *   missing; the caller should delete the file and clear the journal.
 */
export async function reconcileOnLaunch(
  journal: Journal | null,
  deps: ReconcileDeps,
): Promise<ReconcileResult> {
  if (journal === null) {
    return { kind: "none" };
  }

  const session = await deps.getSession(journal.sessionId).catch(() => null);
  if (
    session === null ||
    session.status === "deleted" ||
    session.status === "stopped" ||
    journal.status === "stopped"
  ) {
    return { kind: "discard_orphan", filePath: journal.filePath };
  }

  const exists = await deps.fileExists(journal.filePath).catch(() => false);
  if (!exists) {
    return { kind: "discard_orphan", filePath: journal.filePath };
  }

  return { kind: "offer_resume", journal };
}
