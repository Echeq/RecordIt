/**
 * Language pairs offered by RecordIt.
 *
 * A pair names the classroom language (source) and the lane the app translates
 * into (target). The ids stay stable so routes can carry a pair as one param.
 */

export type LanguagePair = "zh-es" | "zh-en" | "en-zh";

export interface PairOption {
  readonly id: LanguagePair;
  readonly label: string;
  readonly source: string;
  readonly target: string;
  readonly description: string;
}

export const PAIR_OPTIONS: readonly PairOption[] = [
  {
    id: "zh-es",
    label: "Chinese → Spanish",
    source: "Chinese",
    target: "Spanish",
    description: "Mandarin lecture audio, Spanish study notes.",
  },
  {
    id: "zh-en",
    label: "Chinese → English",
    source: "Chinese",
    target: "English",
    description: "Mandarin lecture audio, English study notes.",
  },
  {
    id: "en-zh",
    label: "English → Chinese",
    source: "English",
    target: "Chinese",
    description: "English lecture audio, Chinese study notes.",
  },
];

function findPair(pair: LanguagePair): PairOption {
  const option = PAIR_OPTIONS.find((candidate) => candidate.id === pair);
  if (option === undefined) {
    throw new Error(`Unknown language pair: ${pair}`);
  }
  return option;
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
    value === "zh-es" ||
    value === "zh-en" ||
    value === "en-zh"
  );
}
