import { UniqueConstraintError } from "../errors";
import type { SegmentRepository } from "../repositories";
import type { Segment } from "../types";
import { copySegment } from "./clone";

function keyOf(sessionId: string, index: number): string {
  return `${sessionId}\u0000${index}`;
}

/** In-memory segment repository with `(sessionId, index)` uniqueness. */
export class MemorySegmentRepository implements SegmentRepository {
  private readonly segments = new Map<string, Segment>();
  private readonly bySessionIndex = new Map<string, string>();

  async upsertSegment(segment: Segment): Promise<Segment> {
    const key = keyOf(segment.sessionId, segment.index);
    const existingForKey = this.bySessionIndex.get(key);
    const existingById = this.segments.get(segment.id);

    if (
      existingById !== undefined &&
      keyOf(existingById.sessionId, existingById.index) !== key
    ) {
      throw new UniqueConstraintError("segments.id");
    }
    if (existingForKey !== undefined && existingForKey !== segment.id) {
      this.segments.delete(existingForKey);
    }

    this.segments.set(segment.id, copySegment(segment));
    this.bySessionIndex.set(key, segment.id);
    return copySegment(segment);
  }

  async listSegments(sessionId: string): Promise<readonly Segment[]> {
    return [...this.segments.values()]
      .filter((segment) => segment.sessionId === sessionId)
      .sort((left, right) =>
        left.index === right.index
          ? left.id.localeCompare(right.id)
          : left.index - right.index,
      )
      .map(copySegment);
  }

  async deleteSegmentsBySession(sessionId: string): Promise<void> {
    for (const [id, segment] of [...this.segments.entries()]) {
      if (segment.sessionId === sessionId) {
        this.segments.delete(id);
        this.bySessionIndex.delete(keyOf(sessionId, segment.index));
      }
    }
  }
}
