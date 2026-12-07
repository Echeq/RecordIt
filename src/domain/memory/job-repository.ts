import { UniqueConstraintError } from "../errors";
import type { JobRepository } from "../repositories";
import type { Job } from "../types";
import { copyJob } from "./clone";
import { resolveNow, type MemoryRepositoryOptions } from "./options";

/** In-memory job repository with idempotency-key uniqueness. */
export class MemoryJobRepository implements JobRepository {
  private readonly jobs = new Map<string, Job>();
  private readonly byIdempotencyKey = new Map<string, string>();
  private readonly now: () => number;

  constructor(options: MemoryRepositoryOptions = {}) {
    this.now = resolveNow(options);
  }

  async enqueueJob(job: Job): Promise<Job> {
    if (this.jobs.has(job.id)) {
      throw new UniqueConstraintError("jobs.id");
    }
    if (this.byIdempotencyKey.has(job.idempotencyKey)) {
      throw new UniqueConstraintError("jobs.idempotency_key");
    }
    this.jobs.set(job.id, copyJob(job));
    this.byIdempotencyKey.set(job.idempotencyKey, job.id);
    return copyJob(job);
  }

  async claimNextJob(): Promise<Job | null> {
    const next = [...this.jobs.values()]
      .filter((job) => job.status === "queued")
      .sort((left, right) =>
        left.createdAt === right.createdAt
          ? left.id.localeCompare(right.id)
          : left.createdAt - right.createdAt,
      )[0];
    if (next === undefined) {
      return null;
    }
    const claimed: Job = {
      ...next,
      status: "running",
      attempt: next.attempt + 1,
      updatedAt: this.now(),
    };
    this.jobs.set(claimed.id, copyJob(claimed));
    return copyJob(claimed);
  }

  async completeJob(id: string, updatedAt?: number): Promise<Job | null> {
    const existing = this.jobs.get(id);
    if (existing === undefined) {
      return null;
    }
    const completed: Job = {
      ...existing,
      status: "complete",
      updatedAt: updatedAt ?? this.now(),
    };
    this.jobs.set(id, copyJob(completed));
    return copyJob(completed);
  }

  async failJob(
    id: string,
    lastError: string,
    updatedAt?: number,
  ): Promise<Job | null> {
    const existing = this.jobs.get(id);
    if (existing === undefined) {
      return null;
    }
    const failed: Job = {
      ...existing,
      status: "failed",
      lastError,
      updatedAt: updatedAt ?? this.now(),
    };
    this.jobs.set(id, copyJob(failed));
    return copyJob(failed);
  }

  async findJobByIdempotencyKey(key: string): Promise<Job | null> {
    const id = this.byIdempotencyKey.get(key);
    if (id === undefined) {
      return null;
    }
    const job = this.jobs.get(id);
    return job === undefined ? null : copyJob(job);
  }
}
