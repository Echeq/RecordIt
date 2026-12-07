/**
 * Persistence ports for the domain layer.
 *
 * Implementations live in `sqlite/` (production) and `memory/` (tests and
 * demo replay). Methods are async in both so callers cannot depend on either
 * backing store.
 */

import type {
  ConsentRecord,
  Job,
  Segment,
  SegmentTranslation,
  Session,
  StudyPackRecord,
} from "./types";

/** Fields a caller may change on an existing session. */
export type SessionUpdate = Partial<Omit<Session, "id">>;

/** Session persistence. */
export interface SessionRepository {
  createSession(session: Session): Promise<Session>;
  getSession(id: string): Promise<Session | null>;
  updateSession(id: string, patch: SessionUpdate): Promise<Session>;
  listSessions(): Promise<readonly Session[]>;
  deleteSession(id: string): Promise<void>;
}

/** Consent persistence. */
export interface ConsentRepository {
  createConsent(record: ConsentRecord): Promise<ConsentRecord>;
  /** Returns the most recent consent record for a session, if any. */
  getConsentBySession(sessionId: string): Promise<ConsentRecord | null>;
}

/** Transcript segment persistence. */
export interface SegmentRepository {
  /** Inserts or replaces the segment at `(sessionId, index)`. */
  upsertSegment(segment: Segment): Promise<Segment>;
  /** Lists a session's segments ordered by `index` ascending. */
  listSegments(sessionId: string): Promise<readonly Segment[]>;
  deleteSegmentsBySession(sessionId: string): Promise<void>;
}

/** Segment translation persistence. */
export interface TranslationRepository {
  /** Inserts or replaces the translation at `(segmentId, lang)`. */
  upsertTranslation(
    translation: SegmentTranslation,
  ): Promise<SegmentTranslation>;
  listTranslations(segmentId: string): Promise<readonly SegmentTranslation[]>;
}

/** Study pack persistence. */
export interface StudyPackRepository {
  savePack(record: StudyPackRecord): Promise<StudyPackRecord>;
  getPack(sessionId: string): Promise<StudyPackRecord | null>;
}

/** Resumable job persistence. */
export interface JobRepository {
  enqueueJob(job: Job): Promise<Job>;
  /** Atomically moves the oldest queued job to `running` and bumps `attempt`. */
  claimNextJob(): Promise<Job | null>;
  completeJob(id: string, updatedAt?: number): Promise<Job | null>;
  failJob(
    id: string,
    lastError: string,
    updatedAt?: number,
  ): Promise<Job | null>;
  findJobByIdempotencyKey(key: string): Promise<Job | null>;
}

/** All repositories the app wires together. */
export interface Repositories {
  readonly sessions: SessionRepository;
  readonly consents: ConsentRepository;
  readonly segments: SegmentRepository;
  readonly translations: TranslationRepository;
  readonly studyPacks: StudyPackRepository;
  readonly jobs: JobRepository;
}
