import { describe, expect, it } from "@jest/globals";

import {
  PAIR_OPTIONS,
  isLanguagePair,
  pairLabel,
  pairSource,
  pairTarget,
  pairsForAudience,
  type LanguagePair,
} from "@/features/recordit/pairs";

const PAIRS: readonly LanguagePair[] = [
  "zh-zh",
  "en-en",
  "en-zh",
  "zh-en",
  "zh-es",
];

describe("PAIR_OPTIONS", () => {
  it("lists the four combinations and legacy Spanish supported pairs in display order", () => {
    expect(PAIR_OPTIONS).toHaveLength(5);
    expect(PAIR_OPTIONS.map((option) => option.id)).toEqual([...PAIRS]);
  });

  it("gives every pair a unique label and a non-empty description", () => {
    const labels = PAIR_OPTIONS.map((option) => option.label);
    expect(new Set(labels).size).toBe(PAIR_OPTIONS.length);
    PAIR_OPTIONS.forEach((option) => {
      expect(option.description.length).toBeGreaterThan(0);
      expect(option.source.length).toBeGreaterThan(0);
      expect(option.target.length).toBeGreaterThan(0);
      expect(
        option.audience === "chinese" || option.audience === "foreign",
      ).toBe(true);
    });
  });
});

describe("pairsForAudience", () => {
  it("offers English → Chinese to Chinese students only", () => {
    expect(pairsForAudience("chinese").map((option) => option.id)).toEqual([
      "en-zh",
    ]);
  });

  it("offers Chinese → English then Chinese → Spanish to foreign students", () => {
    expect(pairsForAudience("foreign").map((option) => option.id)).toEqual([
      "zh-en",
      "zh-es",
    ]);
  });
});

describe("pair helpers", () => {
  it("returns the source and target language for every pair", () => {
    expect(pairSource("zh-es")).toBe("Chinese");
    expect(pairTarget("zh-es")).toBe("Spanish");

    expect(pairSource("zh-en")).toBe("Chinese");
    expect(pairTarget("zh-en")).toBe("English");

    expect(pairSource("en-zh")).toBe("English");
    expect(pairTarget("en-zh")).toBe("Chinese");
  });

  it("returns the display label for every pair", () => {
    expect(pairLabel("zh-es")).toBe("Chinese → Spanish");
    expect(pairLabel("zh-en")).toBe("Chinese → English");
    expect(pairLabel("en-zh")).toBe("English → Chinese");
  });
});

describe("isLanguagePair", () => {
  it("accepts every supported pair id", () => {
    PAIRS.forEach((pair) => {
      expect(isLanguagePair(pair)).toBe(true);
    });
  });

  it("rejects unsupported or non-string values", () => {
    const invalid: readonly unknown[] = [
      "zh-fr",
      "zh",
      "ZH-ES",
      "",
      null,
      undefined,
      1,
      {},
      ["zh-es"],
    ];
    invalid.forEach((value) => {
      expect(isLanguagePair(value)).toBe(false);
    });
  });
});
