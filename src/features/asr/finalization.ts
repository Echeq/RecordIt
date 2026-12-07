/**
 * Pure transcript finalization and restart stitching.
 *
 * These helpers contain no timers, no native calls and no I/O, so they are the
 * primary unit-test surface of the ASR feature. Adapters report raw partial and
 * final segments; `finalizeSegments` turns the finals into domain `Segment`s.
 */

import type { Segment } from "../../domain/types";
import type { AsrSource, RawSegment } from "./types";

/** Restart window for legacy continuous recognition, in milliseconds. */
export const RESTART_MIN_MS = 45_000;
export const RESTART_MAX_MS = 55_000;

/** Default maximum segment length before a token-boundary split. */
export const DEFAULT_MAX_SEGMENT_MS = 15_000;

/** Segments shorter than this are merged into an adjacent segment. */
export const SHORT_SEGMENT_MS = 400;

/** Maximum silence gap still considered adjacent when merging. */
const MERGE_GAP_MS = 500;

/** True when a recognition session should be restarted inside the 45-55 s window. */
export function shouldRestart(elapsedSinceStartMs: number): boolean {
  return (
    elapsedSinceStartMs >= RESTART_MIN_MS && elapsedSinceStartMs <= RESTART_MAX_MS
  );
}

interface TokenRange {
  /** Comparison token (NFKC-normalized, lower-cased, punctuation removed). */
  readonly token: string;
  /** Inclusive start offset in the original string. */
  readonly start: number;
  /** Exclusive end offset in the original string. */
  readonly end: number;
}

const CJK_CHAR = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;

function isPunctuation(char: string): boolean {
  const normalized = char.normalize("NFKC");
  return /\p{P}/u.test(normalized) || /\p{S}/u.test(normalized);
}

/**
 * Tokenize on whitespace for latin text and per character for CJK.
 * Punctuation and symbols are treated as separators and normalized away, so
 * `"你好，世界"` and `"你好世界"` share the same tokens.
 */
function tokenizeWithRanges(text: string): TokenRange[] {
  const tokens: TokenRange[] = [];
  let latinStart = -1;

  const flushLatin = (end: number): void => {
    if (latinStart < 0) return;
    const raw = text.slice(latinStart, end);
    tokens.push({
      token: raw.normalize("NFKC").toLowerCase(),
      start: latinStart,
      end,
    });
    latinStart = -1;
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (/\s/u.test(char) || isPunctuation(char)) {
      flushLatin(index);
      continue;
    }
    if (CJK_CHAR.test(char)) {
      flushLatin(index);
      tokens.push({
        token: char.normalize("NFKC"),
        start: index,
        end: index + 1,
      });
      continue;
    }
    if (latinStart < 0) latinStart = index;
  }

  flushLatin(text.length);
  return tokens;
}

function tokensOf(text: string): string[] {
  return tokenizeWithRanges(text).map((token) => token.token);
}

function isCjk(char: string | undefined): boolean {
  return char !== undefined && CJK_CHAR.test(char);
}

/** Join two text fragments with a space only when both sides are non-CJK. */
function joinText(previous: string, next: string): string {
  const left = previous.trim();
  const right = next.trim();
  if (!left) return right;
  if (!right) return left;
  const leftChar = left[left.length - 1];
  const rightChar = right[0];
  const needsSpace = !isCjk(leftChar) && !isCjk(rightChar);
  return `${left}${needsSpace ? " " : ""}${right}`;
}

/** Number of trailing tokens of `a` repeated as leading tokens of `b`. */
export function overlapTokenCount(a: string, b: string): number {
  const left = tokensOf(a);
  const right = tokensOf(b);
  const max = Math.min(left.length, right.length);
  for (let size = max; size > 0; size -= 1) {
    let matches = true;
    for (let offset = 0; offset < size; offset += 1) {
      if (left[left.length - size + offset] !== right[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return size;
  }
  return 0;
}

/**
 * Append `next` to `previous`, removing tokens that are duplicated across a
 * restart boundary. Non-overlapping text is preserved verbatim.
 */
export function stitchText(previous: string, next: string): string {
  const left = previous.trim();
  const right = next.trim();
  if (!left) return right;
  if (!right) return left;

  const leftTokens = tokensOf(left);
  const rightRanges = tokenizeWithRanges(right);
  const max = Math.min(leftTokens.length, rightRanges.length);

  let overlap = 0;
  for (let size = max; size > 0; size -= 1) {
    let matches = true;
    for (let offset = 0; offset < size; offset += 1) {
      if (leftTokens[leftTokens.length - size + offset] !== rightRanges[offset]!.token) {
        matches = false;
        break;
      }
    }
    if (matches) {
      overlap = size;
      break;
    }
  }

  const remainder =
    overlap === 0
      ? right
      : right.slice(rightRanges[overlap - 1]!.end).trim();

  return joinText(left, remainder);
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

interface WorkingSegment {
  startMs: number;
  endMs: number;
  text: string;
  confidence: number;
}

/** Split one segment at token boundaries so each piece fits the cap. */
function splitLongSegment(
  segment: WorkingSegment,
  maxSegmentMs: number,
): WorkingSegment[] {
  const duration = segment.endMs - segment.startMs;
  if (duration <= maxSegmentMs) return [segment];

  const ranges = tokenizeWithRanges(segment.text);
  if (ranges.length < 2) return [segment];

  const pieceCount = Math.min(
    Math.ceil(duration / maxSegmentMs),
    ranges.length,
  );
  if (pieceCount < 2) return [segment];

  const pieces: WorkingSegment[] = [];
  let tokenIndex = 0;
  for (let piece = 0; piece < pieceCount; piece += 1) {
    const remainingPieces = pieceCount - piece;
    const remainingTokens = ranges.length - tokenIndex;
    const size = Math.ceil(remainingTokens / remainingPieces);
    const first = ranges[tokenIndex]!;
    const last = ranges[tokenIndex + size - 1]!;
    const startMs = Math.round(
      segment.startMs + (duration * tokenIndex) / ranges.length,
    );
    const endMs = Math.round(
      segment.startMs +
        (duration * (tokenIndex + size)) / ranges.length,
    );
    pieces.push({
      startMs,
      endMs: Math.min(segment.endMs, Math.max(startMs + 1, endMs)),
      text: segment.text.slice(first.start, last.end).trim(),
      confidence: segment.confidence,
    });
    tokenIndex += size;
  }
  return pieces;
}

/**
 * Turn raw recognizer output into ordered, non-overlapping domain segments.
 *
 * Steps: sort by start, clamp monotonic start/end (dropping zero-length
 * overlaps), drop empty text, merge very short neighbours, split over-long
 * segments at token boundaries, then assign stable indexes.
 */
export function finalizeSegments(
  raw: readonly RawSegment[],
  options: {
    readonly maxSegmentMs?: number;
    readonly source: AsrSource;
    readonly sessionId: string;
  },
): Segment[] {
  const maxSegmentMs = options.maxSegmentMs ?? DEFAULT_MAX_SEGMENT_MS;

  const ordered = [...raw].sort((left, right) => {
    if (left.startMs !== right.startMs) return left.startMs - right.startMs;
    return left.endMs - right.endMs;
  });

  const normalized: WorkingSegment[] = [];
  let cursor = 0;

  for (const segment of ordered) {
    if (!segment.text.trim()) continue;
    const rawStart = Math.max(0, segment.startMs);
    const rawEnd = segment.endMs;
    if (rawEnd <= rawStart) continue;

    const startMs = Math.max(rawStart, cursor);
    const endMs = Math.max(startMs, rawEnd);
    if (endMs <= startMs) continue;

    normalized.push({
      startMs,
      endMs,
      text: segment.text.trim(),
      confidence: clampConfidence(segment.confidence),
    });
    cursor = endMs;
  }

  const merged: WorkingSegment[] = [];
  for (const segment of normalized) {
    const previous = merged[merged.length - 1];
    if (previous) {
      const gap = segment.startMs - previous.endMs;
      const previousShort =
        previous.endMs - previous.startMs < SHORT_SEGMENT_MS;
      const currentShort = segment.endMs - segment.startMs < SHORT_SEGMENT_MS;
      if (gap <= MERGE_GAP_MS && (previousShort || currentShort)) {
        previous.endMs = Math.max(previous.endMs, segment.endMs);
        previous.text = joinText(previous.text, segment.text);
        previous.confidence = Math.min(
          previous.confidence,
          segment.confidence,
        );
        continue;
      }
    }
    merged.push({ ...segment });
  }

  const split: WorkingSegment[] = [];
  for (const segment of merged) {
    split.push(...splitLongSegment(segment, maxSegmentMs));
  }

  return split.map((segment, index) => ({
    id: `${options.sessionId}:seg:${index}`,
    sessionId: options.sessionId,
    index,
    startMs: segment.startMs,
    endMs: segment.endMs,
    zh: segment.text,
    confidence: segment.confidence,
    source: options.source,
    isFinal: true,
  }));
}

/**
 * Stateful helper for adapters that receive partials followed by finals.
 *
 * Duplicate finals are ignored, and a final that begins at or before the
 * previous final's end is stitched with `stitchText` so restarted recognition
 * sessions do not duplicate their overlapping tail.
 */
export class MergeTracker {
  private readonly emitted: RawSegment[] = [];
  private readonly seen = new Set<string>();
  private latestPartial: RawSegment | null = null;

  /** Accept any event; returns the finalized segment when one is produced. */
  accept(segment: RawSegment): RawSegment | null {
    if (!segment.isFinal) {
      this.latestPartial = segment;
      return null;
    }
    return this.pushFinal(segment);
  }

  /** Register a final segment, ignoring duplicates and stitching overlaps. */
  pushFinal(segment: RawSegment): RawSegment | null {
    const key = `${segment.startMs}:${segment.endMs}:${segment.text}`;
    if (this.seen.has(key)) return null;
    this.seen.add(key);

    const previous = this.emitted[this.emitted.length - 1];
    const text =
      previous && segment.startMs <= previous.endMs
        ? stitchText(previous.text, segment.text)
        : segment.text;

    const finalSegment: RawSegment = { ...segment, text, isFinal: true };
    this.emitted.push(finalSegment);
    this.latestPartial = null;
    return finalSegment;
  }

  /** Most recent partial, if any. */
  get partial(): RawSegment | null {
    return this.latestPartial;
  }

  /** All finalized segments in emission order. */
  get finals(): readonly RawSegment[] {
    return this.emitted;
  }

  /** Text of the most recent final, or an empty string. */
  get lastText(): string {
    return this.emitted[this.emitted.length - 1]?.text ?? "";
  }

  /** Drop all state so the tracker can be reused for a new session. */
  reset(): void {
    this.emitted.length = 0;
    this.seen.clear();
    this.latestPartial = null;
  }
}
