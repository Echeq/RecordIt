/**
 * Manual row mapping between SQLite columns and domain objects.
 *
 * Timestamps are INTEGER epoch milliseconds, booleans are INTEGER 0/1 and
 * nested values are stored as JSON text.
 */

import type { SQLiteBindValue } from "expo-sqlite";

import type { LecturePack } from "../lecturepack-v3";
import type {
  ConsentRecord,
  ConsentScope,
  Job,
  Segment,
  SegmentTranslation,
  Session,
  StudyPackRecord,
} from "../types";

export interface SessionRow {
  readonly id: string;
  readonly title: string | null;
  readonly started_at: number;
  readonly ended_at: number | null;
  readonly status: string;
  readonly platform: string;
  readonly asr_engine: string;
  readonly target_language: string;
  readonly audio_path: string | null;
  readonly duration_ms: number | null;
  readonly pack_status: string;
  readonly source_language?: string | null;
  readonly study_pack_language?: string | null;
}

export interface ConsentRow {
  readonly id: string;
  readonly session_id: string;
  readonly scopes: string;
  readonly granted: number;
  readonly at: number;
  readonly policy_version: string;
}

export interface SegmentRow {
  readonly id: string;
  readonly session_id: string;
  readonly idx: number;
  readonly start_ms: number;
  readonly end_ms: number;
  readonly zh: string;
  readonly confidence: number;
  readonly source: string;
  readonly is_final: number;
}

export interface TranslationRow {
  readonly id: string;
  readonly segment_id: string;
  readonly lang: string;
  readonly text: string;
  readonly lane: string;
  readonly confidence: number | null;
  readonly created_at: number;
}

export interface StudyPackRow {
  readonly session_id: string;
  readonly schema_version: string;
  readonly content: string;
  readonly generator: string;
  readonly status: string;
  readonly updated_at: number;
}

export interface JobRow {
  readonly id: string;
  readonly session_id: string;
  readonly stage: string;
  readonly status: string;
  readonly attempt: number;
  readonly idempotency_key: string;
  readonly payload_hash: string;
  readonly last_error: string | null;
  readonly created_at: number;
  readonly updated_at: number;
}

export function mapSession(row: SessionRow): Session {
  return {
    id: row.id,
    title: row.title ?? undefined,
    startedAt: row.started_at,
    endedAt: row.ended_at ?? undefined,
    status: row.status as Session["status"],
    platform: row.platform as Session["platform"],
    asrEngine: row.asr_engine,
    targetLanguage: row.target_language as Session["targetLanguage"],
    audioPath: row.audio_path ?? undefined,
    durationMs: row.duration_ms ?? undefined,
    packStatus: row.pack_status as Session["packStatus"],
    sourceLanguage: (row.source_language ??
      undefined) as Session["sourceLanguage"],
    studyPackLanguage: (row.study_pack_language ??
      undefined) as Session["studyPackLanguage"],
  };
}

export function sessionValues(session: Session): SQLiteBindValue[] {
  return [
    session.id,
    session.title ?? null,
    session.startedAt,
    session.endedAt ?? null,
    session.status,
    session.platform,
    session.asrEngine,
    session.targetLanguage,
    session.audioPath ?? null,
    session.durationMs ?? null,
    session.packStatus,
    session.sourceLanguage ?? null,
    session.studyPackLanguage ?? null,
  ];
}

export function mapConsent(row: ConsentRow): ConsentRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    scopes: JSON.parse(row.scopes) as ConsentScope[],
    granted: row.granted === 1,
    at: row.at,
    policyVersion: row.policy_version,
  };
}

export function consentValues(record: ConsentRecord): SQLiteBindValue[] {
  return [
    record.id,
    record.sessionId,
    JSON.stringify(record.scopes),
    record.granted ? 1 : 0,
    record.at,
    record.policyVersion,
  ];
}

export function mapSegment(row: SegmentRow): Segment {
  return {
    id: row.id,
    sessionId: row.session_id,
    index: row.idx,
    startMs: row.start_ms,
    endMs: row.end_ms,
    zh: row.zh,
    confidence: row.confidence,
    source: row.source as Segment["source"],
    isFinal: row.is_final === 1,
  };
}

export function segmentValues(segment: Segment): SQLiteBindValue[] {
  return [
    segment.id,
    segment.sessionId,
    segment.index,
    segment.startMs,
    segment.endMs,
    segment.zh,
    segment.confidence,
    segment.source,
    segment.isFinal ? 1 : 0,
  ];
}

export function mapTranslation(row: TranslationRow): SegmentTranslation {
  return {
    id: row.id,
    segmentId: row.segment_id,
    lang: row.lang as SegmentTranslation["lang"],
    text: row.text,
    lane: row.lane as SegmentTranslation["lane"],
    confidence: row.confidence ?? undefined,
    createdAt: row.created_at,
  };
}

export function translationValues(
  translation: SegmentTranslation,
): SQLiteBindValue[] {
  return [
    translation.id,
    translation.segmentId,
    translation.lang,
    translation.text,
    translation.lane,
    translation.confidence ?? null,
    translation.createdAt,
  ];
}

export function mapStudyPack(row: StudyPackRow): StudyPackRecord {
  return {
    sessionId: row.session_id,
    schemaVersion: row.schema_version,
    content: JSON.parse(row.content) as LecturePack,
    generator: row.generator as StudyPackRecord["generator"],
    status: row.status as StudyPackRecord["status"],
    updatedAt: row.updated_at,
  };
}

export function studyPackValues(record: StudyPackRecord): SQLiteBindValue[] {
  return [
    record.sessionId,
    record.schemaVersion,
    JSON.stringify(record.content),
    record.generator,
    record.status,
    record.updatedAt,
  ];
}

export function mapJob(row: JobRow): Job {
  return {
    id: row.id,
    sessionId: row.session_id,
    stage: row.stage,
    status: row.status as Job["status"],
    attempt: row.attempt,
    idempotencyKey: row.idempotency_key,
    payloadHash: row.payload_hash,
    lastError: row.last_error ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function jobValues(job: Job): SQLiteBindValue[] {
  return [
    job.id,
    job.sessionId,
    job.stage,
    job.status,
    job.attempt,
    job.idempotencyKey,
    job.payloadHash,
    job.lastError ?? null,
    job.createdAt,
    job.updatedAt,
  ];
}
