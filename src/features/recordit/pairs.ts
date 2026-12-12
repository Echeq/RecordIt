/**
 * Language pairs offered by RecordIt.
 *
 * A pair names the classroom language (source) and the lane the app translates
 * into (target). The ids stay stable so routes can carry a pair as one param.
 *
 * The `audience` groups the pair for the UI: Chinese students translate
 * English lectures into Chinese, while foreign students translate Chinese
 * lectures into English or Spanish.
 */

export type LanguagePair = "zh-es" | "zh-en" | "en-zh" | "zh-zh" | "en-en";

/** Which student audience a pair is offered to. */
export type PairAudience = "chinese" | "foreign";

export interface PairOption {
  readonly id: LanguagePair;
  readonly label: string;
  readonly source: string;
  readonly target: string;
  readonly description: string;
  readonly audience: PairAudience;
}

export const PAIR_OPTIONS: readonly PairOption[] = [
  {
    id: "zh-zh",
    label: "Chinese → Chinese",
    source: "Chinese",
    target: "Chinese",
    description: "Chinese-taught class, Chinese study pack",
    audience: "chinese",
  },
  {
    id: "en-en",
    label: "English → English",
    source: "English",
    target: "English",
    description: "English-taught class, English study pack",
    audience: "foreign",
  },
  {
    id: "en-zh",
    label: "English → Chinese",
    source: "English",
    target: "Chinese",
    description: "English lecture audio, Chinese study notes.",
    audience: "chinese",
  },
  {
    id: "zh-en",
    label: "Chinese → English",
    source: "Chinese",
    target: "English",
    description: "Mandarin lecture audio, English study notes.",
    audience: "foreign",
  },
  {
    id: "zh-es",
    label: "Chinese → Spanish",
    source: "Chinese",
    target: "Spanish",
    description: "Mandarin lecture audio, Spanish study notes.",
    audience: "foreign",
  },
];

function findPair(pair: LanguagePair): PairOption {
  const option = PAIR_OPTIONS.find((candidate) => candidate.id === pair);
  if (option === undefined) {
    throw new Error(`Unknown language pair: ${pair}`);
  }
  return option;
}

/** Pairs offered to one audience, in display order. */
export function pairsForAudience(
  audience: PairAudience,
): readonly PairOption[] {
  return PAIR_OPTIONS.filter(
    (option) =>
      option.audience === audience &&
      option.id !== "zh-zh" &&
      option.id !== "en-en",
  );
}

/** Classroom / source language for a pair. */
export function pairSource(pair: LanguagePair): string {
  return findPair(pair).source;
}

/** Translation lane / target language for a pair. */
export function pairTarget(pair: LanguagePair): string {
  return findPair(pair).target;
}

/** Human-readable pair label, e.g. "Chinese → English". */
export function pairLabel(pair: LanguagePair): string {
  return findPair(pair).label;
}

/** Narrows an arbitrary route param to a supported pair. */
export function isLanguagePair(value: unknown): value is LanguagePair {
  return (
    value === "zh-zh" ||
    value === "en-en" ||
    value === "zh-es" ||
    value === "zh-en" ||
    value === "en-zh"
  );
}
