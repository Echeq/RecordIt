/**
 * Versioned SQLite schema for the RecordIt MVP.
 *
 * Migrations are append-only. Each migration is a list of SQL statements that
 * are executed inside one transaction by {@link migrate}; the runner records
 * the new version in `PRAGMA user_version`.
 *
 * This module only type-imports `expo-sqlite` so it stays importable from pure
 * tests.
 */

import type { SQLiteVariadicBindParams } from "expo-sqlite";

/** One append-only schema migration. */
export interface Migration {
  readonly version: number;
  readonly up: readonly string[];
}

/** Minimal database surface needed by {@link migrate}. */
export interface MigrationDb {
  getFirstAsync<T>(
    source: string,
    ...params: SQLiteVariadicBindParams
  ): Promise<T | null>;
  execAsync(source: string): Promise<void>;
}

/** All migrations in ascending version order. */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    up: [
      `CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        status TEXT NOT NULL,
        platform TEXT NOT NULL,
        asr_engine TEXT NOT NULL,
        target_language TEXT NOT NULL,
        audio_path TEXT,
        duration_ms INTEGER,
        pack_status TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS consent_records (
        id TEXT PRIMARY KEY NOT NULL,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        scopes TEXT NOT NULL,
        granted INTEGER NOT NULL,
        at INTEGER NOT NULL,
        policy_version TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_consent_records_session
        ON consent_records(session_id, at);`,
      `CREATE TABLE IF NOT EXISTS segments (
        id TEXT PRIMARY KEY NOT NULL,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        idx INTEGER NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        zh TEXT NOT NULL,
        confidence REAL NOT NULL,
        source TEXT NOT NULL,
        is_final INTEGER NOT NULL
      );`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_segments_session_idx
        ON segments(session_id, idx);`,
      `CREATE TABLE IF NOT EXISTS translations (
        id TEXT PRIMARY KEY NOT NULL,
        segment_id TEXT NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
        lang TEXT NOT NULL,
        text TEXT NOT NULL,
        lane TEXT NOT NULL,
        confidence REAL,
        created_at INTEGER NOT NULL
      );`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_translations_segment_lang
        ON translations(segment_id, lang);`,
      `CREATE TABLE IF NOT EXISTS study_packs (
        session_id TEXT PRIMARY KEY NOT NULL
          REFERENCES sessions(id) ON DELETE CASCADE,
        schema_version TEXT NOT NULL,
        content TEXT NOT NULL,
        generator TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY NOT NULL,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        stage TEXT NOT NULL,
        status TEXT NOT NULL,
        attempt INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );`,
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_jobs_idempotency_key
        ON jobs(idempotency_key);`,
      `CREATE INDEX IF NOT EXISTS idx_jobs_status
        ON jobs(status, created_at);`,
    ],
  },
  {
    version: 2,
    up: [
      "ALTER TABLE sessions ADD COLUMN source_language TEXT;",
      "ALTER TABLE sessions ADD COLUMN study_pack_language TEXT;",
    ],
  },
];

/** Highest schema version known to the app. */
export const LATEST_SCHEMA_VERSION: number = MIGRATIONS.reduce(
  (highest, migration) => Math.max(highest, migration.version),
  0,
);

/** Outcome of one {@link migrate} call. */
export interface MigrationResult {
  readonly from: number;
  readonly to: number;
  readonly applied: readonly number[];
}

/**
 * Applies every pending migration in ascending order. Each migration and its
 * `user_version` bump run in a single transaction. Calling it again is a no-op.
 *
 * @param db Database handle exposing `getFirstAsync` and `execAsync`.
 */
export async function migrate(db: MigrationDb): Promise<MigrationResult> {
  const currentRow = await db.getFirstAsync<{ user_version: number }>(
    "PRAGMA user_version;",
  );
  const from = currentRow?.user_version ?? 0;

  const pending = MIGRATIONS.filter(
    (migration) => migration.version > from,
  ).sort((left, right) => left.version - right.version);

  const applied: number[] = [];

  for (const migration of pending) {
    await db.execAsync("BEGIN;");
    try {
      for (const statement of migration.up) {
        await db.execAsync(statement);
      }
      await db.execAsync(`PRAGMA user_version = ${migration.version};`);
      await db.execAsync("COMMIT;");
      applied.push(migration.version);
    } catch (error) {
      await db.execAsync("ROLLBACK;");
      throw error;
    }
  }

  return {
    from,
    to: applied.length > 0 ? applied[applied.length - 1] : from,
    applied,
  };
}
