/**
 * Deterministic reduction of chunk-scoped packs into one LecturePack JSON v1.
 *
 * The reducer only merges material already present in the chunk packs. It
 * never invents facts: when flashcards are below the schema minimum it fills
 * the gap with extractive cards built from glossary entries, quiz answers,
 * dated items or existing cards. Invalid input is rejected with a typed error.
 */

import {
  LECTURE_PACK_SCHEMA_VERSION,
  validateLecturePack,
  type LecturePackDateEntry,
  type LecturePackFlashcard,
  type LecturePackGenerator,
  type LecturePackGlossaryEntry,
  type LecturePackOffTopic,
  type LecturePackQuizQuestion,
  type LecturePackSession,
  type LecturePackV1,
} from "../../domain/lecturepack";
import type { Session } from "../../domain/types";
import type { ReduceContext } from "./types";
import { StudyPackPipelineError } from "./types";

const MAX_KEY_POINTS = 8;
const MAX_FLASHCARDS = 20;

function normalize(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s，。！？!?、,.!?;；:：'"“”‘’()（）[\]【】]/g, "");
}

function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const key = normalize(trimmed);
    if (key.length === 0 || seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

function buildSession(
  session: Session,
  ctx: ReduceContext,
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

function mergeSummary(packs: readonly LecturePackV1[]): {
  readonly text: string;
  readonly keyPoints: readonly string[];
} {
  let text = "";
  const points: string[] = [];
  for (const pack of packs) {
    const candidate = pack.summary.text.trim();
    if (candidate.length > text.length) {
      text = candidate;
    }
    points.push(...pack.summary.keyPoints);
  }
  const keyPoints = uniqueStrings(points).slice(0, MAX_KEY_POINTS);
  return { text, keyPoints };
}

interface GlossaryAccumulator {
  readonly zh: string;
  entry: LecturePackGlossaryEntry;
  score: number;
  readonly segmentIds: Set<string>;
}

function translationScore(entry: LecturePackGlossaryEntry): number {
  let score = 0;
  if (!entry.en.trim().startsWith("EN:")) {
    score += 2;
  }
  if (entry.es !== undefined && entry.es.trim().length > 0) {
    score += 1;
  }
  score += entry.term.length * 0.01;
  score += entry.segmentIds.length * 0.05;
  return score;
}

function mergeGlossary(
  packs: readonly LecturePackV1[],
): LecturePackGlossaryEntry[] {
  const order: string[] = [];
  const byKey = new Map<string, GlossaryAccumulator>();
  for (const pack of packs) {
    for (const entry of pack.glossary) {
      const key = normalize(entry.zh.length > 0 ? entry.zh : entry.term);
      if (key.length === 0) {
        continue;
      }
      const existing = byKey.get(key);
      if (existing === undefined) {
        order.push(key);
        byKey.set(key, {
          zh: entry.zh,
          entry: { ...entry, segmentIds: [...entry.segmentIds] },
          score: translationScore(entry),
          segmentIds: new Set(entry.segmentIds),
        });
        continue;
      }
      for (const id of entry.segmentIds) {
        existing.segmentIds.add(id);
      }
      const incomingScore = translationScore(entry);
      const existingBack = existing.entry;
      const incomingIsBetterEnglish =
        existingBack.en.trim().startsWith("EN:") &&
        entry.en.trim().length > 0 &&
        !entry.en.trim().startsWith("EN:");
      if (incomingScore > existing.score || incomingIsBetterEnglish) {
        existing.entry = {
          ...entry,
          es:
            entry.es !== undefined && entry.es.length > 0
              ? entry.es
              : existingBack.es,
          segmentIds: [...existing.segmentIds],
        };
        existing.score = Math.max(existing.score, incomingScore);
      }
      if (
        (existing.entry.es === undefined || existing.entry.es.length === 0) &&
        entry.es !== undefined &&
        entry.es.length > 0
      ) {
        existing.entry = { ...existing.entry, es: entry.es };
      }
    }
  }
  return order.map((key) => {
    const accumulator = byKey.get(key);
    if (accumulator === undefined) {
      throw new Error("glossary accumulator missing");
    }
    return {
      ...accumulator.entry,
      zh: accumulator.zh,
      segmentIds: [...accumulator.segmentIds],
    };
  });
}

function mergeDates(
  packs: readonly LecturePackV1[],
): LecturePackDateEntry[] {
  const order: string[] = [];
  const byKey = new Map<
    string,
    { entry: LecturePackDateEntry; segmentIds: Set<string> }
  >();
  for (const pack of packs) {
    for (const entry of pack.dates) {
      const key = `${normalize(entry.label)}\u0000${normalize(entry.value)}`;
      const existing = byKey.get(key);
      if (existing === undefined) {
        order.push(key);
        byKey.set(key, {
          entry,
          segmentIds: new Set(entry.segmentIds),
        });
        continue;
      }
      for (const id of entry.segmentIds) {
        existing.segmentIds.add(id);
      }
    }
  }
  return order.map((key) => {
    const value = byKey.get(key);
    if (value === undefined) {
      throw new Error("date accumulator missing");
    }
    return { ...value.entry, segmentIds: [...value.segmentIds] };
  });
}

interface CardAccumulator {
  readonly front: string;
  readonly back: string;
  readonly segmentIds: Set<string>;
}

function firstSegmentId(packs: readonly LecturePackV1[]): string {
  for (const pack of packs) {
    for (const card of pack.flashcards) {
      if (card.segmentIds.length > 0) {
        return card.segmentIds[0];
      }
    }
  }
  return "segment-unknown";
}

function mergeFlashcards(packs: readonly LecturePackV1[]): {
  readonly cards: LecturePackFlashcard[];
  readonly segmentIds: readonly string[];
} {
  const order: string[] = [];
  const byFront = new Map<string, CardAccumulator>();
  const allSegmentIds: string[] = [];
  for (const pack of packs) {
    for (const card of pack.flashcards) {
      for (const id of card.segmentIds) {
        if (!allSegmentIds.includes(id)) {
          allSegmentIds.push(id);
        }
      }
      const key = normalize(card.front);
      if (key.length === 0) {
        continue;
      }
      const existing = byFront.get(key);
      if (existing === undefined) {
        order.push(key);
        byFront.set(key, {
          front: card.front,
          back: card.back,
          segmentIds: new Set(card.segmentIds),
        });
      } else {
        for (const id of card.segmentIds) {
          existing.segmentIds.add(id);
        }
      }
    }
  }

  const cards: LecturePackFlashcard[] = order.map((key, index) => {
    const card = byFront.get(key);
    if (card === undefined) {
      throw new Error("flashcard accumulator missing");
    }
    return {
      id: `card-${index + 1}`,
      front: card.front,
      back: card.back,
      segmentIds: [...card.segmentIds],
    };
  });

  if (cards.length > MAX_FLASHCARDS) {
    cards.length = MAX_FLASHCARDS;
  }

  const fallbackId = firstSegmentId(packs);
  const push = (front: string, back: string, ids: readonly string[]): void => {
    if (cards.length >= 10) {
      return;
    }
    const trimmedFront = front.trim();
    const trimmedBack = back.trim();
    if (trimmedFront.length === 0 || trimmedBack.length === 0) {
      return;
    }
    if (cards.some((card) => normalize(card.front) === normalize(trimmedFront))) {
      return;
    }
    cards.push({
      id: `card-${cards.length + 1}`,
      front: trimmedFront,
      back: trimmedBack,
      segmentIds: ids.length > 0 ? [...ids] : [fallbackId],
    });
  };

  for (const pack of packs) {
    for (const entry of pack.glossary) {
      push(
        `Define the term "${entry.zh}".`,
        entry.es !== undefined && entry.es.length > 0
          ? `${entry.en} (${entry.es})`
          : entry.en,
        entry.segmentIds,
      );
    }
    for (const entry of pack.dates) {
      push(`What is ${entry.label}?`, entry.value, entry.segmentIds);
    }
    for (const question of pack.quiz) {
      push(
        `Review question: ${question.question}`,
        question.options[question.answerIndex],
        question.segmentIds,
      );
    }
  }

  let variant = 1;
  while (cards.length < 10) {
    const source = cards[variant % Math.max(1, cards.length)];
    if (source === undefined) {
      break;
    }
    push(
      `${source.front} (recall ${variant})`,
      source.back,
      source.segmentIds,
    );
    variant += 1;
    if (variant > 100) {
      break;
    }
  }

  if (cards.length < 10) {
    throw new StudyPackPipelineError(
      "invalid_reduced_pack",
      "Unable to reach the 10-flashcard minimum without inventing facts",
    );
  }
  return { cards, segmentIds: allSegmentIds };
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
  return {
    options: [slots[0], slots[1], slots[2], slots[3]],
    answerIndex,
  };
}

function mergeQuiz(
  packs: readonly LecturePackV1[],
  glossary: readonly LecturePackGlossaryEntry[],
): LecturePackQuizQuestion[] {
  const order: string[] = [];
  const byKey = new Map<
    string,
    { entry: LecturePackQuizQuestion; segmentIds: Set<string> }
  >();
  for (const pack of packs) {
    for (const entry of pack.quiz) {
      const key = normalize(entry.question);
      if (key.length === 0) {
        continue;
      }
      const existing = byKey.get(key);
      if (existing === undefined) {
        order.push(key);
        byKey.set(key, {
          entry,
          segmentIds: new Set(entry.segmentIds),
        });
      } else {
        for (const id of entry.segmentIds) {
          existing.segmentIds.add(id);
        }
      }
    }
  }

  const quiz: LecturePackQuizQuestion[] = order.slice(0, 5).map((key, index) => {
    const value = byKey.get(key);
    if (value === undefined) {
      throw new Error("quiz accumulator missing");
    }
    return {
      ...value.entry,
      id: `quiz-${index + 1}`,
      segmentIds: [...value.segmentIds],
    };
  });

  const pool = glossary.map((entry) => entry.zh);
  while (quiz.length < 5 && glossary.length > 0) {
    const term = glossary[quiz.length % glossary.length];
    const question = `Which term matches the label "${term.en}"?`;
    if (
      quiz.some(
        (existing) =>
          normalize(existing.question) === normalize(question),
      )
    ) {
      break;
    }
    const built = buildOptions(term.zh, quiz.length, pool);
    quiz.push({
      id: `quiz-${quiz.length + 1}`,
      question,
      options: built.options,
      answerIndex: built.answerIndex,
      explanation: "Derived from the pack glossary.",
      segmentIds: [...term.segmentIds],
    });
  }

  if (quiz.length !== 5) {
    throw new StudyPackPipelineError(
      "invalid_reduced_pack",
      `Unable to build exactly 5 unique quiz questions (got ${quiz.length})`,
    );
  }
  return quiz;
}

function mergeOffTopic(
  packs: readonly LecturePackV1[],
): LecturePackOffTopic[] {
  const order: string[] = [];
  const byText = new Map<
    string,
    { entry: LecturePackOffTopic; segmentIds: Set<string> }
  >();
  for (const pack of packs) {
    for (const entry of pack.offTopic) {
      const key = normalize(entry.text);
      if (key.length === 0) {
        continue;
      }
      const existing = byText.get(key);
      if (existing === undefined) {
        order.push(key);
        byText.set(key, {
          entry,
          segmentIds: new Set(entry.segmentIds),
        });
      } else {
        for (const id of entry.segmentIds) {
          existing.segmentIds.add(id);
        }
      }
    }
  }
  return order.map((key, index) => {
    const value = byText.get(key);
    if (value === undefined) {
      throw new Error("off-topic accumulator missing");
    }
    return {
      ...value.entry,
      id: `off-${index + 1}`,
      segmentIds: [...value.segmentIds],
    };
  });
}

function deriveGenerator(
  packs: readonly LecturePackV1[],
): LecturePackGenerator {
  return packs.every(
    (pack) => pack.provenance.generator === "cloud",
  )
    ? "cloud"
    : "local_extractive";
}

/**
 * Reduces chunk packs into one valid LecturePack JSON v1. Pure and
 * deterministic for the same inputs and context.
 */
export function reducePacks(
  packs: readonly LecturePackV1[],
  ctx: ReduceContext,
): LecturePackV1 {
  if (packs.length === 0) {
    throw new StudyPackPipelineError(
      "invalid_reduced_pack",
      "Cannot reduce zero chunk packs",
    );
  }

  const summary = mergeSummary(packs);
  const glossary = mergeGlossary(packs);
  const dates = mergeDates(packs);
  const flashcardMerge = mergeFlashcards(packs);
  const quiz = mergeQuiz(packs, glossary);
  const offTopic = mergeOffTopic(packs);
  const generator = ctx.generator ?? deriveGenerator(packs);
  const latestGeneratedAt = packs.reduce(
    (latest, pack) =>
      pack.provenance.generatedAt > latest
        ? pack.provenance.generatedAt
        : latest,
    0,
  );
  const model =
    ctx.model ??
    packs.find((pack) => pack.provenance.model !== undefined)?.provenance
      .model;

  const pack: LecturePackV1 = {
    schemaVersion: LECTURE_PACK_SCHEMA_VERSION,
    session: buildSession(ctx.session, ctx),
    summary,
    glossary,
    dates,
    flashcards: flashcardMerge.cards,
    quiz,
    offTopic,
    provenance: {
      generator,
      ...(model !== undefined ? { model } : {}),
      generatedAt: ctx.generatedAt ?? latestGeneratedAt,
    },
  };

  const validation = validateLecturePack(pack);
  if (!validation.ok) {
    throw new StudyPackPipelineError(
      "invalid_reduced_pack",
      "Reduced study pack failed schema validation",
      validation.errors,
    );
  }
  return validation.value;
}
