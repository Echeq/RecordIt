import { describe, expect, it } from "@jest/globals";

import { validateLecturePackV2 } from "../../../domain/lecturepack-v2";
import type {
  LecturePackV2,
  LecturePackV2Note,
} from "../../../domain/lecturepack-v2";
import type { Segment } from "../../../domain/types";
import { mergePacks } from "../merge";
import {
  LocalExtractiveProvider,
  classifySegment,
  extractLocalPack,
  extractTerms,
  findDate,
  isStopTerm,
  isTranscriptNoise,
  splitSentences,
  toSimplified,
} from "../local-extractive";
import { StudyPackPipelineError } from "../types";
import type {
  ProviderContext,
  ReduceContext,
  TranscriptChunk,
} from "../types";
import {
  CHINESE_LECTURE_SEGMENTS,
  ENGLISH_LECTURE_SEGMENTS,
} from "./fixtures/lectures";

const NOW = 1_700_000_000_000;

/** Context of a fixture session that starts at the epoch. */
function context(
  segments: readonly Segment[],
  language: "zh" | "en",
): ProviderContext {
  const last = segments[segments.length - 1];
  return {
    session: {
      id: "sess-fixture",
      startedAt: 0,
      durationMs: last?.endMs ?? 0,
      status: "stopped",
      platform: "web",
      asrEngine: "whisper",
      targetLanguage: "en",
      packStatus: "none",
    },
    language,
    sourceLanguage: language,
    targetLanguage: "en",
  };
}

function idsOf(segments: readonly Segment[]): ReadonlySet<string> {
  return new Set(segments.map((segment) => segment.id));
}

function everyNote(pack: LecturePackV2): readonly LecturePackV2Note[] {
  return [
    ...pack.important.homework,
    ...pack.important.exams,
    ...pack.important.highlighted,
    ...pack.classContent.keyPoints,
    ...pack.extra,
  ];
}

function everyCitedId(pack: LecturePackV2): readonly string[] {
  return [
    ...everyNote(pack).flatMap((note) => [...note.segmentIds]),
    ...pack.classContent.glossary.flatMap((entry) => [...entry.segmentIds]),
  ];
}

function idOfSegment(segments: readonly Segment[], contains: string): string {
  const segment = segments.find((candidate) =>
    candidate.zh.includes(contains),
  );
  if (segment === undefined) {
    throw new Error(`The fixture has no segment containing "${contains}"`);
  }
  return segment.id;
}

function captureError(run: () => unknown): StudyPackPipelineError {
  try {
    run();
  } catch (error) {
    if (error instanceof StudyPackPipelineError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected the call to throw a StudyPackPipelineError");
}

describe("LocalExtractiveProvider on the Chinese lecture", () => {
  const segments = CHINESE_LECTURE_SEGMENTS;
  const knownIds = idsOf(segments);
  const pack = extractLocalPack(segments, context(segments, "zh"), 0, NOW);

  it("produces a pack that validates against the segment ids", () => {
    expect(validateLecturePackV2(pack, knownIds)).toEqual({
      ok: true,
      value: pack,
    });
    expect(pack.schemaVersion).toBe("LecturePack JSON v2");
    expect(pack.provenance).toEqual({
      generator: "local_extractive",
      model: "local-extractive-v2",
      generatedAt: NOW,
    });
    expect(pack.session).toMatchObject({
      id: "sess-fixture",
      startedAt: 0,
      endedAt: segments[segments.length - 1]?.endMs,
      platform: "web",
      asrEngine: "whisper",
      sourceLanguage: "zh",
      targetLanguage: "en",
    });
  });

  it("files the midterm announcement under exams with its date", () => {
    expect(pack.important.exams).toHaveLength(1);
    expect(pack.important.exams[0].segmentIds).toEqual([
      idOfSegment(segments, "期中考试"),
    ]);
    expect(pack.important.exams[0].date ?? "").toContain("11月15日");
    expect(pack.important.exams[0].text).toContain("考试范围");
    expect(pack.important.exams[0].id).toBe("exams-0-1");
  });

  it("files the homework announcement under homework with its date", () => {
    expect(pack.important.homework).toHaveLength(1);
    expect(pack.important.homework[0].segmentIds).toEqual([
      idOfSegment(segments, "作业"),
    ]);
    expect(pack.important.homework[0].date ?? "").toContain("下周五");
    expect(pack.important.homework[0].id).toBe("homework-0-1");
  });

  it("files the eigenvalue key point under highlighted", () => {
    expect(pack.important.highlighted).toHaveLength(1);
    expect(pack.important.highlighted[0].segmentIds).toEqual([
      idOfSegment(segments, "特征值"),
    ]);
    expect(pack.important.highlighted[0].text).toContain("一定要记住");
    expect(pack.important.highlighted[0].id).toBe("highlighted-0-1");
  });

  it("files the break remark under extra", () => {
    const remark = segments.find((segment) => segment.zh.includes("休息一下"));
    expect(pack.extra).toHaveLength(1);
    expect(pack.extra[0].segmentIds).toEqual([remark?.id]);
    expect(pack.extra[0].text).toBe(remark?.zh);
    expect(pack.extra[0].id).toBe("extra-0-1");
  });

  it("names the subject as topic and explains it in the glossary", () => {
    expect(pack.classContent.topic).toBe("线性代数");
    // `特征` only ever occurred inside `特征值`, so the complete term is
    // explained in its place. `定义` is explained on its own: a window glued
    // to `的`, such as `的定义`, is not a term. `向量` is a term although it
    // begins with `向`, a character that opens real terms. A window with `的`
    // inside, such as `里面的一`, is not a term either.
    expect(
      pack.classContent.glossary.map((entry) => entry.term),
    ).toEqual([
      "线性代数",
      "向量",
      "矩阵",
      "特征值",
      "定义",
      "方阵",
      "行列式",
      "阵列",
    ]);
    for (const entry of pack.classContent.glossary) {
      expect(entry.zh).toBe(entry.term);
      expect(entry.en).toBeUndefined();
      expect(entry.es).toBeUndefined();
      for (const id of entry.segmentIds) {
        expect(knownIds.has(id)).toBe(true);
      }
    }
  });

  it("grounds the summary and the key points in existing segments", () => {
    const texts = pack.classContent.keyPoints.map((point) => point.text);
    expect(texts.length).toBeGreaterThanOrEqual(1);
    expect(texts.length).toBeLessThanOrEqual(8);
    expect(new Set(texts).size).toBe(texts.length);
    for (const point of pack.classContent.keyPoints) {
      expect(point.segmentIds.length).toBe(1);
      expect(knownIds.has(point.segmentIds[0] ?? "")).toBe(true);
      expect(pack.classContent.summary).toContain(point.text);
    }
    expect(pack.classContent.summary.length).toBeLessThanOrEqual(4000);
    expect(pack.classContent.summary).toContain("。");
  });
});

describe("LocalExtractiveProvider on the English lecture", () => {
  const segments = ENGLISH_LECTURE_SEGMENTS;
  const knownIds = idsOf(segments);
  const pack = extractLocalPack(segments, context(segments, "en"), 2, NOW);
  const noise = segments.filter((segment) => isTranscriptNoise(segment.zh));

  it("recognises exactly one noise segment in the fixture", () => {
    expect(noise.map((segment) => segment.id)).toEqual(["en-8"]);
  });

  it("produces a pack that validates against the segment ids", () => {
    expect(validateLecturePackV2(pack, knownIds).ok).toBe(true);
    expect(pack.session.sourceLanguage).toBe("en");
  });

  it("files the homework announcement under homework with its date", () => {
    expect(pack.important.homework).toHaveLength(1);
    expect(pack.important.homework[0].segmentIds).toEqual([
      idOfSegment(segments, "homework exercises"),
    ]);
    expect(pack.important.homework[0].date).toBe("next Friday");
    expect(pack.important.homework[0].id).toBe("homework-2-1");
  });

  it("files the exam announcement under exams with its date", () => {
    expect(pack.important.exams).toHaveLength(1);
    expect(pack.important.exams[0].segmentIds).toEqual([
      idOfSegment(segments, "midterm exam"),
    ]);
    expect(pack.important.exams[0].date).toBe("October 20th");
  });

  it("files the key point under highlighted although it mentions the test", () => {
    expect(pack.important.highlighted).toHaveLength(1);
    expect(pack.important.highlighted[0].segmentIds).toEqual([
      idOfSegment(segments, "key point"),
    ]);
    expect(pack.important.highlighted[0].id).toBe("highlighted-2-1");
  });

  it("files the break remark under extra", () => {
    expect(pack.extra).toHaveLength(1);
    expect(pack.extra[0].segmentIds).toEqual([
      idOfSegment(segments, "short break"),
    ]);
  });

  it("never cites the noise segment", () => {
    expect(everyCitedId(pack)).not.toContain("en-8");
    expect(everyCitedId(pack).length).toBeGreaterThan(0);
  });

  it("names the subject as topic and explains it in the glossary", () => {
    expect(pack.classContent.topic).toBe("photosynthesis");
    expect(
      pack.classContent.glossary.map((entry) => entry.term),
    ).toContain("photosynthesis");
    expect(pack.classContent.summary).toContain("photosynthesis");
  });
});

describe("LocalExtractiveProvider on a Traditional Chinese lecture", () => {
  /** Builds one final segment of the lecture. */
  const lectureSegment = (id: string, index: number, zh: string): Segment => ({
    id,
    sessionId: "sess-fixture",
    index,
    startMs: index * 5_000,
    endMs: (index + 1) * 5_000,
    zh,
    confidence: 0.9,
    source: "on_device",
    isFinal: true,
  });
  const segments: readonly Segment[] = [
    lectureSegment("zh-t-1", 0, "這一章的重點一定要記住。"),
    lectureSegment("zh-t-2", 1, "還有一件事。作業下週五交。"),
    lectureSegment("zh-t-3", 2, "期中考試定在11月，範圍是這一章。"),
    lectureSegment("zh-t-4", 3, "( 咱們 先去 先來 先走 先走了 先走吧 )"),
  ];
  const knownIds = idsOf(segments);
  const pack = extractLocalPack(segments, context(segments, "zh"), 1, NOW);

  it("recognises the bracketed line as the only noise segment", () => {
    expect(
      segments.filter((segment) => isTranscriptNoise(segment.zh)),
    ).toEqual([segments[3]]);
  });

  it("produces a pack that validates against the segment ids", () => {
    expect(validateLecturePackV2(pack, knownIds)).toEqual({
      ok: true,
      value: pack,
    });
  });

  it("files the homework announcement under homework with its date", () => {
    expect(pack.important.homework).toHaveLength(1);
    expect(pack.important.homework[0].segmentIds).toEqual(["zh-t-2"]);
    expect(pack.important.homework[0].date).toBe("下周五");
    // Only the sentence with the keyword is quoted, as transcribed.
    expect(pack.important.homework[0].text).toBe("作業下週五交");
    expect(pack.important.homework[0].id).toBe("homework-1-1");
  });

  it("files the exam announcement under exams with its date", () => {
    expect(pack.important.exams).toHaveLength(1);
    expect(pack.important.exams[0].segmentIds).toEqual(["zh-t-3"]);
    expect(pack.important.exams[0].date).toBe("11月");
    expect(pack.important.exams[0].text).toBe("期中考試定在11月，範圍是這一章。");
    expect(pack.important.exams[0].id).toBe("exams-1-1");
  });

  it("quotes the notes in the Traditional characters of the transcript", () => {
    expect(pack.important.highlighted.map((note) => note.text)).toEqual([
      "這一章的重點一定要記住。",
    ]);
    // The sentences are found through the Simplified terms they contain. The
    // exam sentence carries `期中考试`, a term now that the window `的重点一`,
    // glued to `的`, no longer takes its place, so it is a key point too.
    expect(pack.classContent.keyPoints.map((point) => point.text)).toEqual([
      "這一章的重點一定要記住",
      "還有一件事",
      "作業下週五交",
      "期中考試定在11月，範圍是這一章",
    ]);
  });

  it("explains only Simplified terms in the glossary", () => {
    // `這一章` is a stop-word and so are its fragments `這一` and `一章`, and a
    // window with `的` inside, such as `一章的重`, is not a term, so the topic
    // is the first term of the lecture, not what two segments share.
    expect(pack.classContent.topic).toBe("重点一定");
    expect(pack.classContent.glossary.map((entry) => entry.term)).not.toContain(
      "这一",
    );
    // Every term occurs once, so the longest windows come first. The windows
    // around `的` are not terms, so all eight places go to four-character
    // windows, the last of them in the segment that announces the exam.
    expect(pack.classContent.glossary.map((entry) => entry.term)).toEqual([
      "重点一定",
      "有一件事",
      "作业下周",
      "业下周五",
      "下周五交",
      "期中考试",
      "中考试定",
      "范围是这",
    ]);
    expect(
      pack.classContent.glossary.find((entry) => entry.term === "重点一定")
        ?.segmentIds,
    ).toEqual(["zh-t-1"]);
    for (const entry of pack.classContent.glossary) {
      // A term is Simplified when rewriting it once more changes nothing.
      expect(toSimplified(entry.term)).toBe(entry.term);
      expect(entry.zh).toBe(entry.term);
    }
  });

  it("never cites the noise segment", () => {
    expect(everyCitedId(pack)).not.toContain("zh-t-4");
    expect(everyCitedId(pack).length).toBeGreaterThan(0);
  });
});

describe("toSimplified", () => {
  it("rewrites the Traditional characters of its table", () => {
    expect(toSimplified("老師說這週的作業要繳交")).toBe("老师说这周的作业要缴交");
    expect(toSimplified("矩陣的機率運算")).toBe("矩阵的机率运算");
  });

  it("returns Simplified text, Latin text and an empty string unchanged", () => {
    expect(toSimplified("老师说这周的作业要缴交")).toBe("老师说这周的作业要缴交");
    expect(toSimplified("The Calvin cycle")).toBe("The Calvin cycle");
    expect(toSimplified("")).toBe("");
  });
});

describe("splitSentences", () => {
  it("splits Chinese text on its terminators", () => {
    expect(
      splitSentences("线性代数是重点。期中考试在11月15日！记住特征值？"),
    ).toEqual(["线性代数是重点", "期中考试在11月15日", "记住特征值"]);
  });

  it("splits Latin text on a terminator followed by a space or the end", () => {
    expect(splitSentences("Hello class. Is this 3.14? Yes!")).toEqual([
      "Hello class",
      "Is this 3.14",
      "Yes",
    ]);
    expect(splitSentences("The Calvin cycle\ngoes on. ")).toEqual([
      "The Calvin cycle",
      "goes on",
    ]);
    expect(splitSentences("Pi is 3.14 exactly")).toEqual([
      "Pi is 3.14 exactly",
    ]);
  });

  it("trims the pieces and drops the empty ones", () => {
    expect(splitSentences("。 第一句。\n\n；")).toEqual(["第一句"]);
    expect(splitSentences("   ")).toEqual([]);
  });
});

describe("findDate", () => {
  it("finds a full Chinese date", () => {
    expect(findDate("期中考试定在2026年11月15日。")).toBe("2026年11月15日");
    expect(findDate("期中考试定在11月15日。")).toBe("11月15日");
  });

  it("finds an English date", () => {
    expect(findDate("The midterm exam is on October 20th.")).toBe(
      "October 20th",
    );
    expect(findDate("Hand it in by 20 October.")).toBe("20 October");
  });

  it("finds a weekday", () => {
    expect(findDate("请大家礼拜天交作业")).toBe("礼拜天");
    expect(findDate("Your homework is due next Friday.")).toBe("next Friday");
    // A Chinese weekday keeps its prefix, so the deadline stays next week.
    expect(findDate("下周五交")).toBe("下周五");
  });

  it("finds a month on its own and reads Traditional text as Simplified", () => {
    expect(findDate("期中考試定在11月")).toBe("11月");
    // A full date is never cut down to its month.
    expect(findDate("期中考試定在11月15日")).toBe("11月15日");
    expect(findDate("作業下週五交")).toBe("下周五");
  });

  it("finds other listed forms and nothing else", () => {
    expect(findDate("15号之前提交")).toBe("15号");
    expect(findDate("周五交")).toBe("周五");
    expect(findDate("星期五有小测")).toBe("星期五");
    expect(findDate("See you tomorrow")).toBe("tomorrow");
    // The date is returned as the lecturer said it, not lower-cased.
    expect(findDate("Today we start")).toBe("Today");
    expect(findDate("课在115号教室")).toBeUndefined();
    expect(findDate("向量空间与线性映射")).toBeUndefined();
  });

  it("returns the first date of the text", () => {
    expect(findDate("下周一交，10月8日考试")).toBe("下周一");
  });
});

describe("isTranscriptNoise", () => {
  it("flags a line of fragments that all start with the same character", () => {
    expect(isTranscriptNoise("先去 先來 先走 先走了 先回去 先回來")).toBe(
      true,
    );
    expect(isTranscriptNoise("好 好 好 好")).toBe(true);
  });

  it("flags a line of fragments that mostly start with the same character", () => {
    const line = "咱們 先去 先來 先走 先走了 先走吧";
    expect(isTranscriptNoise(line)).toBe(true);
    // Brackets around the line or its fragments are ignored.
    expect(isTranscriptNoise(`( ${line} )`)).toBe(true);
    expect(isTranscriptNoise(`（ ${line} ）`)).toBe(true);
  });

  it("accepts short lines and lines without a shared first character", () => {
    // Fewer than four fragments are never noise.
    expect(isTranscriptNoise("下週五 交作業")).toBe(false);
    expect(isTranscriptNoise("咱們 先去 上課")).toBe(false);
    expect(isTranscriptNoise("咱們 先去 再來 後面 開始")).toBe(false);
  });

  it("accepts ordinary sentences", () => {
    expect(isTranscriptNoise("线性代数是数学的一个重要分支。")).toBe(false);
    expect(
      isTranscriptNoise("The light-dependent reactions are a key point."),
    ).toBe(false);
    expect(isTranscriptNoise("好 好 好")).toBe(false);
  });
});

describe("classifySegment", () => {
  it("files a segment under the first matching list", () => {
    expect(classifySegment("期中考试定在11月15日")).toBe("exams");
    expect(classifySegment("课后习题下周五交")).toBe("homework");
    expect(classifySegment("特征值是本章的重点")).toBe("highlighted");
    expect(classifySegment("我们先休息一下")).toBe("extra");
    expect(classifySegment("向量是由一组有序的数组成的")).toBeUndefined();
  });

  it("files a Traditional segment under the list of its Simplified form", () => {
    expect(classifySegment("期中考試定在11月")).toBe("exams");
    expect(classifySegment("作業下週五交")).toBe("homework");
    expect(classifySegment("這一章的重點一定要記住")).toBe("highlighted");
    expect(classifySegment("下課以後去吃飯")).toBe("extra");
    expect(classifySegment("下週三小測，請大家提前複習")).toBe("exams");
  });

  it("lets exams win over homework, highlighted and extra", () => {
    expect(classifySegment("考试的范围是课后习题的重点，考完休息")).toBe(
      "exams",
    );
    expect(classifySegment("The midterm exam covers the key points")).toBe(
      "exams",
    );
  });

  it("lets homework win over highlighted and extra", () => {
    expect(classifySegment("作业里的重点是食堂午饭")).toBe("homework");
    expect(classifySegment("Your homework is important")).toBe("homework");
  });

  it("lets highlighted win over extra", () => {
    expect(classifySegment("重点是下课以后去吃饭")).toBe("highlighted");
    expect(classifySegment("Pay attention: this is a key point.")).toBe(
      "highlighted",
    );
  });

  it("matches English keywords as whole words, ignoring case", () => {
    expect(classifySegment("EXAMS are in December")).toBe("exams");
    expect(classifySegment("The assignments are due on Monday")).toBe(
      "homework",
    );
    expect(classifySegment("the latest results")).toBeUndefined();
    // "breakfast" is not the whole word "break".
    expect(classifySegment("a long breakfast")).toBeUndefined();
  });

  it("reads the test in 'on the test' as a key point, not as an exam", () => {
    expect(classifySegment("This will be on the test")).toBe("highlighted");
    expect(classifySegment("The test is on Friday")).toBe("exams");
    expect(classifySegment("This is on the test and the exam is soon")).toBe(
      "exams",
    );
  });
});

describe("extractTerms", () => {
  it("ranks frequent terms first and skips noise segments", () => {
    const segments: readonly Segment[] = [
      {
        id: "a-1",
        sessionId: "sess-fixture",
        index: 0,
        startMs: 0,
        endMs: 5_000,
        zh: "向量空间与线性映射。向量空间是线性代数的研究对象。",
        confidence: 0.9,
        source: "on_device",
        isFinal: true,
      },
      {
        id: "a-2",
        sessionId: "sess-fixture",
        index: 1,
        startMs: 5_000,
        endMs: 10_000,
        zh: "先去 先來 先走 先走了 先回去 先回來",
        confidence: 0.9,
        source: "on_device",
        isFinal: true,
      },
    ];
    const terms = extractTerms(segments, 3);
    // `向量空间` is said twice, so it ranks first although it begins with
    // `向`, a character that opens real terms and is no function character.
    expect(terms[0]?.term).toBe("向量空间");
    expect(terms.map((term) => term.term)).not.toContain("先去");
    for (const term of terms) {
      expect(term.segmentIds).toEqual(["a-1"]);
    }
  });

  it("counts a Traditional term and its Simplified form as one", () => {
    const segments: readonly Segment[] = [
      {
        id: "b-1",
        sessionId: "sess-fixture",
        index: 0,
        startMs: 0,
        endMs: 5_000,
        zh: "下週的考試範圍是第一章。",
        confidence: 0.9,
        source: "on_device",
        isFinal: true,
      },
      {
        id: "b-2",
        sessionId: "sess-fixture",
        index: 1,
        startMs: 5_000,
        endMs: 10_000,
        zh: "考试之后我们休息。",
        confidence: 0.9,
        source: "on_device",
        isFinal: true,
      },
    ];
    const terms = extractTerms(segments, 8);
    expect(terms.map((term) => term.term)).toContain("考试");
    expect(
      terms.find((term) => term.term === "考试")?.segmentIds,
    ).toEqual(["b-1", "b-2"]);
    expect(terms.map((term) => term.term)).not.toContain("考試");
    for (const term of terms) {
      expect(toSimplified(term.term)).toBe(term.term);
    }
  });
});

describe("isStopTerm", () => {
  it("skips a stop-word, a candidate that contains one and a fragment of one", () => {
    expect(isStopTerm("记住")).toBe(true);
    expect(isStopTerm("要记住喔")).toBe(true);
    expect(isStopTerm("这一")).toBe(true);
    expect(isStopTerm("线性代数")).toBe(false);
  });
});

describe("LocalExtractiveProvider on a lecture with function words", () => {
  /** Builds one final segment of the lecture. */
  const lectureSegment = (id: string, index: number, zh: string): Segment => ({
    id,
    sessionId: "sess-fixture",
    index,
    startMs: index * 5_000,
    endMs: (index + 1) * 5_000,
    zh,
    confidence: 0.9,
    source: "on_device",
    isFinal: true,
  });
  // `向量空间的维数` and `加法和数乘运算` are each said twice, and `维数` is
  // said twice more on its own. A window with `的` inside, such as `间的维数`,
  // is not a candidate, so `维数` is ranked on its own.
  const segments: readonly Segment[] = [
    lectureSegment("glue-1", 0, "向量空间的维数怎么求？向量空间的维数等于基的个数。"),
    lectureSegment("glue-2", 1, "维数是一个非负整数，维数相等的向量空间同构。"),
    lectureSegment("glue-3", 2, "加法和数乘运算叫作线性运算。"),
    lectureSegment("glue-4", 3, "矩阵也满足加法和数乘运算。"),
  ];
  const pack = extractLocalPack(segments, context(segments, "zh"), 0, NOW);
  const glossary = pack.classContent.glossary.map((entry) => entry.term);

  it("keeps windows that straddle a function word out of the glossary", () => {
    // `的维数` glues the particle to `维数`, `加法和数` joins pieces of two
    // words across the conjunction, and `加法和` glues the conjunction to the
    // word before it.
    expect(glossary).toContain("维数");
    expect(glossary).not.toContain("的维数");
    expect(glossary).not.toContain("加法和数");
    expect(glossary).not.toContain("加法和");
  });

  it("keeps a term that begins with a conjunction", () => {
    // A conjunction marks a glued window only at the end of a candidate. At
    // the start it opens a term, such as `和声`.
    const harmony: readonly Segment[] = [
      lectureSegment("lead-1", 0, "和声是音乐理论的基础。"),
      lectureSegment("lead-2", 1, "和声学研究和弦的进行。"),
    ];
    const harmonyPack = extractLocalPack(
      harmony,
      context(harmony, "zh"),
      0,
      NOW,
    );

    expect(
      harmonyPack.classContent.glossary.map((entry) => entry.term),
    ).toContain("和声");
  });
});

describe("LocalExtractiveProvider on a lecture with classroom filler", () => {
  /** Builds one final segment of the lecture. */
  const lectureSegment = (id: string, index: number, zh: string): Segment => ({
    id,
    sessionId: "sess-fixture",
    index,
    startMs: index * 5_000,
    endMs: (index + 1) * 5_000,
    zh,
    confidence: 0.9,
    source: "on_device",
    isFinal: true,
  });
  /** A remark of the lecturer that names nothing of the subject. */
  const filler = "這一段一定要記住喔。";
  const segments: readonly Segment[] = [
    lectureSegment("filler-1", 0, "线性代数研究向量空间。"),
    lectureSegment("filler-2", 1, "线性代数是数学的分支。"),
    lectureSegment("filler-3", 2, filler),
    lectureSegment("filler-4", 3, "线性代数的应用很广泛。"),
    lectureSegment("filler-5", 4, filler),
  ];
  const pack = extractLocalPack(segments, context(segments, "zh"), 0, NOW);

  it("keeps the filler out of the topic and the glossary", () => {
    expect(pack.classContent.topic).toBe("线性代数");
    expect(pack.classContent.topic.includes("记住")).toBe(false);
    expect(pack.classContent.glossary.length).toBeGreaterThan(0);
    for (const entry of pack.classContent.glossary) {
      expect(entry.term.includes("记住")).toBe(false);
    }
  });
});

describe("LocalExtractiveProvider on a lecture of complete terms", () => {
  /** Builds one final segment of the lecture. */
  const lectureSegment = (id: string, index: number, zh: string): Segment => ({
    id,
    sessionId: "sess-fixture",
    index,
    startMs: index * 5_000,
    endMs: (index + 1) * 5_000,
    zh,
    confidence: 0.9,
    source: "on_device",
    isFinal: true,
  });
  // `线性` occurs five times: three inside `线性变换` and two inside
  // `线性代数`. `特征` occurs five times: three inside `特征值` and two inside
  // `特征向量`. `性变` only ever occurs inside `线性变换`.
  const segments: readonly Segment[] = [
    lectureSegment("terms-1", 0, "线性变换是线性代数的核心。"),
    lectureSegment("terms-2", 1, "每个线性变换都保持数乘，线性变换还与加法相容。"),
    lectureSegment("terms-3", 2, "特征值和特征向量都属于线性代数。"),
    lectureSegment("terms-4", 3, "先算特征值，再用特征值求特征向量。"),
  ];
  const pack = extractLocalPack(segments, context(segments, "zh"), 0, NOW);
  const glossary = pack.classContent.glossary.map((entry) => entry.term);

  it("names complete terms, not the short pieces inside them", () => {
    expect(pack.classContent.topic).toBe("线性变换");
    expect(glossary).toEqual(
      expect.arrayContaining(["线性变换", "线性代数", "特征值", "特征向量"]),
    );
    for (const fragment of ["线性", "特征", "性变"]) {
      expect(glossary).not.toContain(fragment);
    }
    for (const entry of pack.classContent.glossary) {
      expect(toSimplified(entry.term)).toBe(entry.term);
    }
  });
});

describe("mapChunk", () => {
  const provider = new LocalExtractiveProvider({ now: () => NOW });
  const segments = CHINESE_LECTURE_SEGMENTS.slice(0, 3);
  const ctx = context(segments, "zh");

  it("uses the segments the chunk carries", async () => {
    const pack = await provider.mapChunk(
      { index: 0, segmentIds: ["zh-1"], startMs: 0, endMs: 5_000, text: "ignored", segments: [segments[0]] },
      ctx,
    );
    expect([...new Set(everyCitedId(pack))]).toEqual(["zh-1"]);
    expect(pack.classContent.topic).not.toBe("");
  });

  it("rebuilds one segment per id from the chunk text", async () => {
    const chunk: TranscriptChunk = {
      index: 3,
      segmentIds: ["rebuilt-1", "rebuilt-2"],
      startMs: 1_000,
      endMs: 9_000,
      text: "线性代数研究向量空间。\n今天布置作业，下周一交。",
    };
    const pack = await provider.mapChunk(chunk, ctx);

    expect(
      validateLecturePackV2(pack, new Set(["rebuilt-1", "rebuilt-2"])).ok,
    ).toBe(true);
    expect(pack.important.homework).toHaveLength(1);
    expect(pack.important.homework[0].segmentIds).toEqual(["rebuilt-2"]);
    expect(pack.important.homework[0].date).toBe("下周一");
    expect(pack.important.homework[0].id).toBe("homework-3-1");
    expect(pack.classContent.glossary[0]?.segmentIds).toEqual(["rebuilt-1"]);
  });

  it("throws no_segments when the chunk has no segment to read", async () => {
    const chunk: TranscriptChunk = {
      index: 4,
      segmentIds: [],
      startMs: 0,
      endMs: 0,
      text: "   ",
    };
    await expect(provider.mapChunk(chunk, ctx)).rejects.toMatchObject({
      name: "StudyPackPipelineError",
      code: "no_segments",
    });
  });
});

describe("mergePacks", () => {
  const segments = CHINESE_LECTURE_SEGMENTS;
  const knownIds = idsOf(segments);
  const middle = Math.floor(segments.length / 2);
  const base = context(segments, "zh");
  const first = extractLocalPack(segments.slice(0, middle), base, 0, NOW);
  const second = extractLocalPack(segments.slice(middle), base, 1, NOW + 1);
  const reduceCtx: ReduceContext = { ...base, generator: "cloud", generatedAt: NOW + 5 };
  const merged = mergePacks([first, second], reduceCtx);

  it("merges two half packs into one valid pack", () => {
    expect(validateLecturePackV2(merged, knownIds).ok).toBe(true);
    expect(validateLecturePackV2(first).ok).toBe(true);
    expect(validateLecturePackV2(second).ok).toBe(true);
    expect(merged.classContent.topic).toBe(first.classContent.topic);
    expect(merged.classContent.summary).toBe(
      `${first.classContent.summary} ${second.classContent.summary}`,
    );
    expect(merged.session).toMatchObject({ id: "sess-fixture", sourceLanguage: "zh" });
  });

  it("keeps every note once and at most eight key points", () => {
    const texts = merged.classContent.keyPoints.map((point) => point.text);
    expect(texts.length).toBeGreaterThanOrEqual(1);
    expect(texts.length).toBeLessThanOrEqual(8);
    expect(new Set(texts).size).toBe(texts.length);
    for (const list of [
      merged.important.homework,
      merged.important.exams,
      merged.important.highlighted,
      merged.extra,
    ]) {
      expect(new Set(list.map((note) => note.id)).size).toBe(list.length);
    }
    expect(new Set(merged.classContent.keyPoints.map((note) => note.id)).size).toBe(
      merged.classContent.keyPoints.length,
    );
    expect(
      new Set(merged.classContent.glossary.map((entry) => entry.term)).size,
    ).toBe(merged.classContent.glossary.length);
    expect(merged.important.homework.map((note) => note.id)).toEqual([
      "homework-0-1",
    ]);
    expect(merged.important.exams.map((note) => note.id)).toEqual([
      "exams-1-1",
    ]);
  });

  it("takes the generator and the timestamp from the context when given", () => {
    expect(merged.provenance).toEqual({
      generator: "cloud",
      model: "local-extractive-v2",
      generatedAt: NOW + 5,
    });
    const modelled = mergePacks([first], { ...base, model: "lecture-model" });
    expect(modelled.provenance).toEqual({
      generator: "local_extractive",
      model: "lecture-model",
      generatedAt: NOW,
    });
  });

  it("falls back to the provenance of the first pack", () => {
    expect(mergePacks([first, second], base).provenance).toEqual({
      generator: "local_extractive",
      model: "local-extractive-v2",
      generatedAt: NOW,
    });
  });

  it("throws no_segments for an empty list of packs", () => {
    const error = captureError(() => mergePacks([], base));
    expect(error.code).toBe("no_segments");
    expect(error.message).toBe("Cannot merge an empty list of packs");
  });

  it("is also what the provider's reduce returns", async () => {
    const provider = new LocalExtractiveProvider({ now: () => NOW });
    await expect(provider.reduce([first, second], reduceCtx)).resolves.toEqual(
      merged,
    );
  });
});
