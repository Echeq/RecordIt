import type { SQLiteDatabase } from "expo-sqlite";

import type { JobRepository } from "../repositories";
import type { Job } from "../types";
import { resolveNow, type SqliteRepositoryOptions } from "./options";
import { jobValues, mapJob, type JobRow } from "./rows";

const JOB_COLUMNS =
  "id, session_id, stage, status, attempt, idempotency_key, payload_hash, last_error, created_at, updated_at";

/** SQLite-backed job repository. */
export class SqliteJobRepository implements JobRepository {
  private readonly now: () => number;

  constructor(
    private readonly db: SQLiteDatabase,
    options: SqliteRepositoryOptions = {},
  ) {
    this.now = resolveNow(options);
  }

  async enqueueJob(job: Job): Promise<Job> {
    await this.db.runAsync(
      `INSERT INTO jobs (${JOB_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      jobValues(job),
    );
    return job;
  }

  async claimNextJob(): Promise<Job | null> {
    const row = await this.db.getFirstAsync<JobRow>(
      `UPDATE jobs
       SET status = 'running', attempt = attempt + 1, updated_at = ?
       WHERE id = (
         SELECT id FROM jobs WHERE status = 'queued'
         ORDER BY created_at ASC, id ASC LIMIT 1
       )
       RETURNING ${JOB_COLUMNS};`,
      this.now(),
    );
    return row === null ? null : mapJob(row);
  }

  async completeJob(id: string, updatedAt?: number): Promise<Job | null> {
    const row = await this.db.getFirstAsync<JobRow>(
      `UPDATE jobs SET status = 'complete', updated_at = ?
       WHERE id = ? RETURNING ${JOB_COLUMNS};`,
      updatedAt ?? this.now(),
      id,
    );
    return row === null ? null : mapJob(row);
  }

  async failJob(
    id: string,
    lastError: string,
    updatedAt?: number,
  ): Promise<Job | null> {
    const row = await this.db.getFirstAsync<JobRow>(
      `UPDATE jobs SET status = 'failed', last_error = ?, updated_at = ?
       WHERE id = ? RETURNING ${JOB_COLUMNS};`,
      lastError,
      updatedAt ?? this.now(),
      id,
    );
    return row === null ? null : mapJob(row);
  }

  async findJobByIdempotencyKey(key: string): Promise<Job | null> {
    const row = await this.db.getFirstAsync<JobRow>(
      `SELECT ${JOB_COLUMNS} FROM jobs WHERE idempotency_key = ?;`,
      key,
    );
    return row === null ? null : mapJob(row);
  }
}
