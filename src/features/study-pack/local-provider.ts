/**
 * Deterministic local extractive provider.
 *
 * Everything is derived from the Chinese transcript: frequent terms, sentence
 * positions and explicit break phrases. No translation model is called, so
 * English/Spanish surfaces are explicit placeholders (`EN: term`). The output
 * still satisfies LecturePack JSON v1 and cites real segment ids.
 */

import {
  LECTURE_PACK_SCHEMA_VERSION,
  validateLecturePack,
  type LecturePackFlashcard,
  type LecturePackGlossaryEntry,
  type LecturePackOffTopic,
  type LecturePackQuizQuestion,
  type LecturePackSession,
  type LecturePackV1,
} from "../../domain/lecturepack";
import type { Segment, Session } from "../../domain/types";
import type {
  ProviderContext,
  ReduceContext,
  StudyPackProvider,
  TranscriptChunk,
} from "./types";
import { StudyPackPipelineError } from "./types";
import { reducePacks } from "./reduce";

const STOPWORDS = new Set([
  "我们",
  "你们",
  "他们",
  "这个",
  "那个",
  "这些",
  "那些",
  "然后",
  "就是",
  "今天",
  "大家",
  "可以",
  "一个",
  "没有",
  "什么",
  "因为",
  "所以",
  "现在",
  "上课",
  "同学",
  "老师",
  "如果",
  "这样",
  "那样",
  "不是",
  "还是",
  "很多",
  "非常",
  "但是",
  "而且",
  "或者",
  "以及",
  "还有",
  "时候",
  "问题",
]);

const BREAK_KEYWORDS = ["下课", "休息", "下一节课"];
const GENERIC_OPTIONS = ["（未提及的内容）", "（以上都不是）", "（无法确定）"];
const MODEL_NAME = "local-extractive-v1";

interface TermHit {
  readonly term: string;
  count: number;
  firstSegment: number;
  firstOffset: number;
  readonly segmentIds: Set<string>;
}

interface SentenceRef {
  readonly text: string;
  readonly segment: Segment;
}

interface LocalProviderOptions {
  readonly now?: () => number;
}

interface CardSeed {
  readonly front: string;
  readonly back: string;
  readonly segmentIds: readonly string[];
}

interface QuizSeed {
  readonly question: string;
  readonly answer: string;
  readonly segmentIds: readonly string[];
}

function cjkRuns(text: string): string[] {
  return text.match(/[\u4e00-\u9fff]+/g) ?? [];
}

function splitSentences(text: string): string[] {
  return text
    .split(/[。！？!?；;\n]+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

function normalizeTerm(value: string): string {
  return value.trim().replace(/\s+/g, "");
}

function extractTerms(segments: readonly Segment[]): TermHit[] {
  const hits = new Map<string, TermHit>();
  segments.forEach((segment, segmentPosition) => {
    for (const run of cjkRuns(segment.zh)) {
      const maxSize = Math.min(4, run.length);
      for (let size = 2; size <= maxSize; size += 1) {
        for (let offset = 0; offset + size <= run.length; offset += 1) {
          const term = normalizeTerm(run.slice(offset, offset + size));
          if (term.length < 2 || STOPWORDS.has(term)) {
            continue;
          }
          const existing = hits.get(term);
          if (existing === undefined) {
            hits.set(term, {
              term,
              count: 1,
              firstSegment: segmentPosition,
              firstOffset: offset,
              segmentIds: new Set([segment.id]),
            });
          } else {
            existing.count += 1;
            existing.segmentIds.add(segment.id);
          }
        }
      }
    }
  });

  return [...hits.values()].sort((left, right) => {
    const leftScore =
      left.count * 100 +
      left.term.length * 10 -
      left.firstSegment * 0.1 -
      left.firstOffset * 0.01;
    const rightScore =
      right.count * 100 +
      right.term.length * 10 -
      right.firstSegment * 0.1 -
      right.firstOffset * 0.01;
    if (leftScore !== rightScore) {
      return rightScore - leftScore;
    }
    if (left.term.length !== right.term.length) {
      return right.term.length - left.term.length;
    }
    return left.term.localeCompare(right.term);
  });
}

function selectTerms(hits: readonly TermHit[], limit: number): TermHit[] {
  const selected: TermHit[] = [];
  for (const hit of hits) {
    if (selected.length >= limit) {
      break;
    }
    const overlaps = selected.some(
      (chosen) =>
        chosen.term.includes(hit.term) || hit.term.includes(chosen.term),
    );
    if (!overlaps) {
      selected.push(hit);
    }
  }
  return selected;
}

function sentenceRefs(segments: readonly Segment[]): SentenceRef[] {
  const refs: SentenceRef[] = [];
  for (const segment of segments) {
    const sentences = splitSentences(segment.zh);
    if (sentences.length === 0) {
      continue;
    }
    for (const sentence of sentences) {
      refs.push({ text: sentence, segment });
    }
  }
  return refs;
}

function resolveSegments(
  chunk: TranscriptChunk,
  ctx: ProviderContext,
): readonly Segment[] {
  if (chunk.segments !== undefined && chunk.segments.length > 0) {
    return chunk.segments;
  }
  const lines = chunk.text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const total = Math.max(1, chunk.segmentIds.length);
  const span = Math.max(0, chunk.endMs - chunk.startMs);
  return chunk.segmentIds.map((id, index) => {
    const text =
      lines.length === chunk.segmentIds.length
        ? lines[index]
        : lines.join(" ") || chunk.text;
    return {
      id,
      sessionId: ctx.session.id,
      index,
      startMs: chunk.startMs + Math.floor((span * index) / total),
      endMs: chunk.startMs + Math.floor((span * (index + 1)) / total),
      zh: text,
      confidence: 1,
      source: "mock",
      isFinal: true,
    };
  });
}

function buildSession(
  session: Session,
  ctx: ProviderContext,
): LecturePackSession {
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

function fallbackTerm(segments: readonly Segment[]): TermHit | null {
  for (const segment of segments) {
    const text = segment.zh.trim();
    if (text.length === 0) {
      continue;
    }
    const run = cjkRuns(text)[0];
    const term = normalizeTerm((run ?? text).slice(0, 4));
    if (term.length > 0) {
      return {
        term,
        count: 1,
        firstSegment: 0,
        firstOffset: 0,
        segmentIds: new Set([segment.id]),
      };
    }
  }
  return null;
}

function blankedSentence(sentence: string, piece: string): string | null {
  const at = sentence.indexOf(piece);
  if (at < 0) {
    return null;
  }
  return `${sentence.slice(0, at)}_____${sentence.slice(at + piece.length)}`;
}

function sentencePieces(sentence: string): string[] {
  const pieces: string[] = [];
  for (const run of cjkRuns(sentence)) {
    for (let size = Math.min(4, run.length); size >= 2; size -= 1) {
      for (let offset = 0; offset + size <= run.length; offset += 1) {
        pieces.push(run.slice(offset, offset + size));
      }
    }
  }
  return pieces;
}

function buildCardSeeds(
  terms: readonly TermHit[],
  sentences: readonly SentenceRef[],
  segments: readonly Segment[],
): CardSeed[] {
  const seeds: CardSeed[] = [];
  const fronts = new Set<string>();
  const push = (seed: CardSeed): void => {
    if (seeds.length >= 10) {
      return;
    }
    const front = seed.front.trim();
    const back = seed.back.trim();
    if (front.length === 0 || back.length === 0 || fronts.has(front)) {
      return;
    }
    fronts.add(front);
    seeds.push({ ...seed, front, back });
  };

  for (const term of terms) {
    push({
      front: `What does "${term.term}" mean?`,
      back: `EN: ${term.term}`,
      segmentIds: [...term.segmentIds],
    });
  }

  for (const sentence of sentences) {
    const usedPieces = new Set<string>();
    for (const term of terms) {
      if (!sentence.text.includes(term.term)) {
        continue;
      }
      const blanked = blankedSentence(sentence.text, term.term);
      if (blanked !== null && !usedPieces.has(term.term)) {
        usedPieces.add(term.term);
        push({
          front: `Complete the sentence: "${blanked}"`,
          back: term.term,
          segmentIds: [sentence.segment.id],
        });
      }
    }
    for (const piece of sentencePieces(sentence.text)) {
      if (usedPieces.has(piece)) {
        continue;
      }
      const blanked = blankedSentence(sentence.text, piece);
      if (blanked === null) {
        continue;
      }
      usedPieces.add(piece);
      push({
        front: `Fill in the blank: "${blanked}"`,
        back: piece,
        segmentIds: [sentence.segment.id],
      });
    }
    push({
      front: `Recall lecture sentence ${seeds.length + 1} verbatim.`,
      back: sentence.text,
      segmentIds: [sentence.segment.id],
    });
  }

  const firstSegment = segments[0];
  const firstSentence = sentences[0];
  let variant = 1;
  while (
    seeds.length < 10 &&
    firstSegment !== undefined &&
    firstSentence !== undefined
  ) {
    push({
      front: `Recall lecture detail ${variant} from "${firstSentence.text}".`,
      back: firstSentence.text,
      segmentIds: [firstSegment.id],
    });
    variant += 1;
    if (variant > 50) {
      break;
    }
  }
  return seeds;
}

function buildOptions(
  answer: string,
  index: number,
  pool: readonly string[],
): {
  readonly options: readonly [string, string, string, string];
  readonly answerIndex: 0 | 1 | 2 | 3;
} {
  const distractors: string[] = [];
  for (const candidate of pool) {
    if (candidate !== answer && !distractors.includes(candidate)) {
      distractors.push(candidate);
    }
  }
  let filler = 0;
  while (distractors.length < 3) {
    const candidate = `（选项 ${filler + 1}）`;
    filler += 1;
    if (candidate !== answer && !distractors.includes(candidate)) {
      distractors.push(candidate);
    }
  }
  const answerIndex = (index % 4) as 0 | 1 | 2 | 3;
  const slots = [distractors[0], distractors[1], distractors[2]];
  slots.splice(answerIndex, 0, answer);
  const options: [string, string, string, string] = [
    slots[0],
    slots[1],
    slots[2],
    slots[3],
  ];
  return { options, answerIndex };
}

function buildQuizSeeds(
  terms: readonly TermHit[],
  sentences: readonly SentenceRef[],
): QuizSeed[] {
  const pool = [...terms.map((term) => term.term), ...GENERIC_OPTIONS];
  const seeds: QuizSeed[] = [];
  const questions = new Set<string>();

  for (const sentence of sentences) {
    const pieces: string[] = [];
    for (const term of terms) {
      if (sentence.text.includes(term.term)) {
        pieces.push(term.term);
      }
    }
    pieces.push(...sentencePieces(sentence.text));
    for (const piece of pieces) {
      if (seeds.length >= 5) {
        break;
      }
      const blanked = blankedSentence(sentence.text, piece);
      if (blanked === null) {
        continue;
      }
      const question = `Which term completes: "${blanked}"?`;
      if (questions.has(question)) {
        continue;
      }
      questions.add(question);
      seeds.push({
        question,
        answer: piece,
        segmentIds: [sentence.segment.id],
      });
    }
  }

  let variant = 1;
  while (seeds.length < 5 && sentences.length > 0) {
    const sentence = sentences[(variant - 1) % sentences.length];
    const question = `Which option is discussed in review ${variant}?`;
    const answer = pool[(variant - 1) % pool.length];
    variant += 1;
    if (questions.has(question)) {
      continue;
    }
    questions.add(question);
    seeds.push({
      question,
      answer,
      segmentIds: [sentence.segment.id],
    });
  }
  return seeds;
}

function findBreakSentence(segment: Segment): boolean {
  return BREAK_KEYWORDS.some((keyword) => segment.zh.includes(keyword));
}

function buildOffTopic(
  segments: readonly Segment[],
  chunkIndex: number,
): LecturePackOffTopic[] {
  const entries: LecturePackOffTopic[] = [];
  const seen = new Set<string>();
  for (const segment of segments) {
    if (!findBreakSentence(segment)) {
      continue;
    }
    const text = segment.zh.trim();
    if (text.length === 0 || seen.has(text)) {
      continue;
    }
    seen.add(text);
    entries.push({
      id: `off-${chunkIndex}-${entries.length + 1}`,
      text,
      reason: "break or transition remark",
      segmentIds: [segment.id],
      startMs: segment.startMs,
    });
  }
  return entries;
}

/** Local provider: deterministic and network-free. */
export class LocalExtractiveProvider implements StudyPackProvider {
  readonly name = "local-extractive";
  readonly generator = "local_extractive" as const;

  private readonly now: () => number;

  constructor(options: LocalProviderOptions = {}) {
    this.now = options.now ?? (() => Date.now());
  }

  async mapChunk(
    chunk: TranscriptChunk,
    ctx: ProviderContext,
  ): Promise<LecturePackV1> {
    const segments = resolveSegments(chunk, ctx);
    if (segments.length === 0) {
      throw new StudyPackPipelineError(
        "no_segments",
        `Chunk ${chunk.index} contains no usable segments`,
      );
    }

    const hits = extractTerms(segments);
    let terms = selectTerms(hits, 5);
    if (terms.length === 0) {
      const fallback = fallbackTerm(segments);
      terms = fallback === null ? [] : [fallback];
    }

    const firstText = segments[0].zh.trim();
    let sentences = sentenceRefs(segments);
    if (sentences.length === 0) {
      sentences = [{ text: firstText, segment: segments[0] }];
    }

    const rankedSentences = sentences
      .map((sentence, position) => ({
        sentence,
        position,
        score:
          terms.reduce(
            (total, term) =>
              total + (sentence.text.includes(term.term) ? 10 : 0),
            0,
          ) * 10 +
          Math.min(sentence.text.length, 60) -
          position * 0.01,
      }))
      .sort((left, right) =>
        left.score === right.score
          ? left.position - right.position
          : right.score - left.score,
      )
      .slice(0, 5)
      .sort((left, right) => left.position - right.position)
      .map((entry) => entry.sentence.text);

    const keyPoints =
      rankedSentences.length > 0 ? rankedSentences : [firstText];

    const summaryParts = sentences.slice(0, 3).map((sentence) => sentence.text);
    const summaryBody =
      summaryParts.length > 0 ? summaryParts.join("。") : firstText;
    const termLabel = terms.map((term) => term.term).join("、");
    const summaryText =
      termLabel.length > 0
        ? `${summaryBody}。 Key terms: ${termLabel}.`
        : `${summaryBody}。`;

    const glossary: LecturePackGlossaryEntry[] = terms.map((term) => ({
      term: term.term,
      zh: term.term,
      en: `EN: ${term.term}`,
      es: `ES: ${term.term}`,
      segmentIds: [...term.segmentIds],
    }));

    const cardSeeds = buildCardSeeds(terms, sentences, segments);
    const flashcards: LecturePackFlashcard[] = cardSeeds.map((seed, index) => ({
      id: `card-${chunk.index}-${index + 1}`,
      front: seed.front,
      back: seed.back,
      segmentIds: [...seed.segmentIds],
    }));

    const quizSeeds = buildQuizSeeds(terms, sentences);
    const pool = [...terms.map((term) => term.term), ...GENERIC_OPTIONS];
    const quiz: LecturePackQuizQuestion[] = quizSeeds.map((seed, index) => {
      const built = buildOptions(seed.answer, index, pool);
      return {
        id: `quiz-${chunk.index}-${index + 1}`,
        question: seed.question,
        options: built.options,
        answerIndex: built.answerIndex,
        explanation: "Derived directly from the cited transcript segment.",
        segmentIds: [...seed.segmentIds],
      };
    });

    const pack: LecturePackV1 = {
      schemaVersion: LECTURE_PACK_SCHEMA_VERSION,
      session: buildSession(ctx.session, ctx),
      summary: {
        text: summaryText,
        keyPoints,
      },
      glossary,
      dates: [],
      flashcards,
      quiz,
      offTopic: buildOffTopic(segments, chunk.index),
      provenance: {
        generator: "local_extractive",
        model: MODEL_NAME,
        generatedAt: this.now(),
      },
    };

    const validation = validateLecturePack(pack);
    if (!validation.ok) {
      throw new StudyPackPipelineError(
        "invalid_provider_output",
        "Local extractive provider produced an invalid pack",
        validation.errors,
      );
    }
    return validation.value;
  }

  async reduce(
    packs: readonly LecturePackV1[],
    ctx: ReduceContext,
  ): Promise<LecturePackV1> {
    return reducePacks(packs, ctx);
  }
}
