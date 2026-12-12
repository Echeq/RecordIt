/**
 * Compatibility merge of historical LecturePack JSON v2 documents.
 * New v3 teaching synthesis is implemented by teaching-pipeline and the proxy,
 * with original segments available to rebuild cross-chunk reasoning.
 *
 * The merge only combines material that is already in the chunk packs, in
 * lecture order: the first topic, the summaries one after another and every
 * note list with repeated texts removed. It never invents facts, and the
 * result is validated against the segment ids the chunk packs cite.
 */

import {
  LECTURE_PACK_V2_SCHEMA_VERSION,
  validateLecturePackV2,
  type LecturePackV2,
  type LecturePackV2GlossaryEntry,
  type LecturePackV2Note,
  type LecturePackV2Session,
} from "../../domain/lecturepack-v2";
import type { Session } from "../../domain/types";
import type { ProviderContext, ReduceContext } from "./types";
import { StudyPackPipelineError } from "./types";

/** Most key points and most notes of every other list a pack may hold. */
const MAX_KEY_POINTS = 8;
const MAX_NOTES = 40;
const MAX_SUMMARY_LENGTH = 4000;

/** Model reported when neither the context nor the first pack names one. */
const DEFAULT_MODEL = "local-extractive-v2";

/**
 * Maps a recording session onto the session header of a LecturePack JSON v2
 * document. The source language defaults to Chinese when the context does not
 * resolve one.
 */
export function buildPackSession(
  session: Session,
  ctx: ProviderContext,
): LecturePackV2Session {
  const endedAt =
    session.endedAt ?? session.startedAt + (session.durationMs ?? 0);
  const durationMs =
    session.durationMs ?? Math.max(0, endedAt - session.startedAt);
  return {
    id: session.id,
    ...(session.title !== undefined ? { title: session.title } : {}),
    startedAt: session.startedAt,
    endedAt,
    durationMs,
    platform: session.platform,
    asrEngine: session.asrEngine,
    sourceLanguage: ctx.sourceLanguage ?? "zh",
    targetLanguage: ctx.targetLanguage,
  };
}

function mergeNoteList(
  packs: readonly LecturePackV2[],
  select: (pack: LecturePackV2) => readonly LecturePackV2Note[],
  idPrefix: string,
  limit: number,
): LecturePackV2Note[] {
  const seenTexts = new Set<string>();
  const merged: LecturePackV2Note[] = [];
  let hasIdCollision = false;
  for (const pack of packs) {
    for (const note of select(pack)) {
      const text = note.text.trim();
      if (text.length === 0 || seenTexts.has(text)) {
        continue;
      }
      seenTexts.add(text);
      hasIdCollision =
        hasIdCollision || merged.some((entry) => entry.id === note.id);
      merged.push({ ...note, segmentIds: [...note.segmentIds] });
      if (merged.length >= limit) {
        return renumberOnCollision(merged, hasIdCollision, idPrefix);
      }
    }
  }
  return renumberOnCollision(merged, hasIdCollision, idPrefix);
}

function mergeGlossary(
  packs: readonly LecturePackV2[],
): LecturePackV2GlossaryEntry[] {
  const seenTerms = new Set<string>();
  const merged: LecturePackV2GlossaryEntry[] = [];
  let hasIdCollision = false;
  for (const pack of packs) {
    for (const entry of pack.classContent.glossary) {
      const term = entry.term.trim();
      if (term.length === 0 || seenTerms.has(term)) {
        continue;
      }
      seenTerms.add(term);
      hasIdCollision =
        hasIdCollision || merged.some((kept) => kept.id === entry.id);
      merged.push({ ...entry, segmentIds: [...entry.segmentIds] });
      if (merged.length >= MAX_NOTES) {
        break;
      }
    }
  }
  if (!hasIdCollision) {
    return merged;
  }
  return merged.map((entry, index) => ({
    ...entry,
    id: `term-${index + 1}`,
  }));
}

/**
 * Chunk packs number their key points and glossary entries from one, so two
 * surviving entries can share an id once the lists are concatenated. When that
 * happens the merged list is numbered again from one so every id stays unique.
 */
function renumberOnCollision<T extends { readonly id: string }>(
  merged: readonly T[],
  hasIdCollision: boolean,
  idPrefix: string,
): T[] {
  if (!hasIdCollision) {
    return [...merged];
  }
  return merged.map((entry, index) => ({
    ...entry,
    id: `${idPrefix}-${index + 1}`,
  }));
}

/** Every segment id the chunk packs cite. */
function citedSegmentIds(packs: readonly LecturePackV2[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const pack of packs) {
    const notes = [
      ...pack.important.homework,
      ...pack.important.exams,
      ...pack.important.highlighted,
      ...pack.classContent.keyPoints,
      ...pack.extra,
    ];
    for (const note of notes) {
      for (const id of note.segmentIds) {
        ids.add(id);
      }
    }
    for (const entry of pack.classContent.glossary) {
      for (const id of entry.segmentIds) {
        ids.add(id);
      }
    }
  }
  return ids;
}

/**
 * Merges chunk packs into one valid LecturePack JSON v2 document. Pure and
 * deterministic for the same inputs and context.
 *
 * An empty list of packs is rejected with the `no_segments` code. A merged
 * document that fails schema validation is rejected with the
 * `invalid_reduced_pack` code.
 */
export function mergePacks(
  packs: readonly LecturePackV2[],
  ctx: ReduceContext,
): LecturePackV2 {
  const first = packs[0];
  if (first === undefined) {
    throw new StudyPackPipelineError(
      "no_segments",
      "Cannot merge an empty list of packs",
    );
  }

  const topic =
    packs.find((pack) => pack.classContent.topic.trim().length > 0)
      ?.classContent.topic ?? "";
  const summary = packs
    .map((pack) => pack.classContent.summary.trim())
    .filter((text) => text.length > 0)
    .join(" ")
    .slice(0, MAX_SUMMARY_LENGTH);

  const model = ctx.model ?? first.provenance.model ?? DEFAULT_MODEL;
  const pack: LecturePackV2 = {
    schemaVersion: LECTURE_PACK_V2_SCHEMA_VERSION,
    session: buildPackSession(ctx.session, ctx),
    important: {
      homework: mergeNoteList(
        packs,
        (chunk) => chunk.important.homework,
        "homework",
        MAX_NOTES,
      ),
      exams: mergeNoteList(
        packs,
        (chunk) => chunk.important.exams,
        "exams",
        MAX_NOTES,
      ),
      highlighted: mergeNoteList(
        packs,
        (chunk) => chunk.important.highlighted,
        "highlighted",
        MAX_NOTES,
      ),
    },
    classContent: {
      topic,
      summary,
      keyPoints: mergeNoteList(
        packs,
        (chunk) => chunk.classContent.keyPoints,
        "key",
        MAX_KEY_POINTS,
      ),
      glossary: mergeGlossary(packs),
    },
    extra: mergeNoteList(packs, (chunk) => chunk.extra, "extra", MAX_NOTES),
    provenance: {
      generator: ctx.generator ?? first.provenance.generator,
      model,
      generatedAt: ctx.generatedAt ?? first.provenance.generatedAt,
    },
  };

  const validation = validateLecturePackV2(pack, citedSegmentIds(packs));
  if (!validation.ok) {
    throw new StudyPackPipelineError(
      "invalid_reduced_pack",
      "Merged study pack failed schema validation",
      validation.errors,
    );
  }
  return validation.value;
}
