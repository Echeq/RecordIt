/**
 * Deterministic transcript chunking shared by v2 compatibility and v3 teaching.
 * V3 synthesis receives the ordered original segments as well as partial packs,
 * so cross-chunk examples can recover context without splitting a source segment.
 *
 * A chunk never splits a segment and chunks are emitted in input order. Every
 * non-empty segment appears in exactly one chunk. Segment ids must be unique.
 *
 * By default a transcript of at most 14,000 characters forms exactly one
 * chunk, so a lecture that fits reaches the model in a single request. A longer
 * transcript is split on segment boundaries into chunks of roughly that size.
 */

import type { Segment } from "../../domain/types";
import type { TranscriptChunk } from "./types";

/** Chunking limits. A single oversized segment still gets its own chunk. */
export interface ChunkOptions {
  /** Most characters of transcript text a chunk holds; defaults to 14,000. */
  readonly maxChars?: number;
  /**
   * Longest time span a chunk may cover, in milliseconds. There is no default
   * limit: the text length alone decides where a transcript is split.
   */
  readonly maxDurationMs?: number;
}

/** Most characters a chunk holds unless the caller asks for another size. */
const DEFAULT_MAX_CHARS = 14_000;

/** Thrown for transcript inputs that cannot be chunked unambiguously. */
export class DuplicateSegmentError extends Error {
  readonly segmentId: string;

  constructor(segmentId: string) {
    super(`Duplicate segment id: ${segmentId}`);
    this.name = "DuplicateSegmentError";
    this.segmentId = segmentId;
    Object.setPrototypeOf(this, DuplicateSegmentError.prototype);
  }
}

function assertPositive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive finite number`);
  }
  return value;
}

/**
 * Splits segments into contiguous chunks. Empty (whitespace-only) segments are
 * dropped before chunking; duplicate ids are rejected before dropping so a bad
 * transcript cannot be silently accepted.
 */
export function chunkTranscript(
  segments: readonly Segment[],
  opts: ChunkOptions = {},
): TranscriptChunk[] {
  const maxChars = assertPositive(
    opts.maxChars ?? DEFAULT_MAX_CHARS,
    "maxChars",
  );
  // Without a duration limit every comparison below is false, so only the
  // character count decides where a chunk ends.
  const maxDurationMs =
    opts.maxDurationMs === undefined
      ? Number.POSITIVE_INFINITY
      : assertPositive(opts.maxDurationMs, "maxDurationMs");

  const seen = new Set<string>();
  for (const segment of segments) {
    if (seen.has(segment.id)) {
      throw new DuplicateSegmentError(segment.id);
    }
    seen.add(segment.id);
  }

  const usable = segments.filter((segment) => segment.zh.trim().length > 0);
  const chunks: TranscriptChunk[] = [];
  let current: Segment[] = [];
  let currentChars = 0;

  const flush = (): void => {
    if (current.length === 0) {
      return;
    }
    const first = current[0];
    const last = current[current.length - 1];
    chunks.push({
      index: chunks.length,
      segmentIds: current.map((segment) => segment.id),
      startMs: first.startMs,
      endMs: last.endMs,
      text: current
        .map((segment) => segment.zh.trim())
        .join("\n"),
      segments: [...current],
    });
    current = [];
    currentChars = 0;
  };

  for (const segment of usable) {
    const length = segment.zh.trim().length;
    const durationMs = segment.endMs - segment.startMs;
    const wouldOverflow =
      current.length > 0 &&
      (currentChars + length > maxChars ||
        segment.endMs - current[0].startMs > maxDurationMs ||
        durationMs > maxDurationMs);
    if (wouldOverflow) {
      flush();
    }
    current.push(segment);
    currentChars += length;
  }
  flush();
  return chunks;
}
