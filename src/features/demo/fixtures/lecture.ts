/**
 * Deterministic lecture fixture for demo/replay mode.
 *
 * A short, recognizable Chinese linear-algebra lecture: real jargon, one
 * explicit exam date and one off-topic tangent. Every segment is between
 * 1.5 s and 2 s so the whole recording lands inside 45-60 s.
 *
 * Nothing here reads the clock, the network or the microphone.
 */

import type { Session } from "../../../domain/types";

/** One fixed transcript entry with its audio timing. */
export interface FixtureSegment {
  readonly id: string;
  readonly index: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly zh: string;
  readonly confidence: number;
}

interface RawFixtureSegment {
  readonly zh: string;
  readonly durationMs: number;
  readonly confidence: number;
}

const RAW: readonly RawFixtureSegment[] = [
  { zh: "大家好，今天我们继续讲线性代数。", durationMs: 1_800, confidence: 0.96 },
  { zh: "上节课我们介绍了向量空间的基本定义。", durationMs: 1_900, confidence: 0.95 },
  { zh: "向量空间必须对加法和数乘封闭。", durationMs: 1_700, confidence: 0.94 },
  { zh: "这是线性代数里最重要的结构之一。", durationMs: 1_800, confidence: 0.95 },
  { zh: "接下来看线性变换的概念。", durationMs: 1_600, confidence: 0.94 },
  { zh: "线性变换保持向量加法和数乘运算。", durationMs: 1_900, confidence: 0.93 },
  { zh: "我们可以用矩阵来表示一个线性变换。", durationMs: 1_900, confidence: 0.94 },
  { zh: "矩阵的秩描述了变换像空间的维数。", durationMs: 1_900, confidence: 0.93 },
  { zh: "如果矩阵的秩等于列数，那么它是满秩的。", durationMs: 2_000, confidence: 0.92 },
  { zh: "满秩矩阵对应的线性变换是单射。", durationMs: 1_800, confidence: 0.92 },
  { zh: "特征值和特征向量是这一章的重点。", durationMs: 1_800, confidence: 0.95 },
  { zh: "特征值满足特征方程 det(A - λI) = 0。", durationMs: 2_000, confidence: 0.9 },
  { zh: "求解特征方程可以得到所有特征值。", durationMs: 1_800, confidence: 0.93 },
  { zh: "对角化可以简化矩阵的幂运算。", durationMs: 1_800, confidence: 0.94 },
  { zh: "并不是所有矩阵都能对角化。", durationMs: 1_600, confidence: 0.95 },
  { zh: "期中考试定在11月15日，请大家记好时间。", durationMs: 2_000, confidence: 0.97 },
  { zh: "考试范围包括向量空间、线性变换和特征值。", durationMs: 2_000, confidence: 0.95 },
  { zh: "复习时一定要动手计算几个典型例题。", durationMs: 1_800, confidence: 0.94 },
  { zh: "好，休息一下，说到食堂，今天的午饭是红烧肉。", durationMs: 2_000, confidence: 0.9 },
  { zh: "我们回来继续，讲一讲基和维数。", durationMs: 1_800, confidence: 0.94 },
  { zh: "一组基必须线性无关并且能够张成整个空间。", durationMs: 2_000, confidence: 0.92 },
  { zh: "空间的维数就是基向量的个数。", durationMs: 1_700, confidence: 0.95 },
  { zh: "不同的基之间可以通过过渡矩阵转换。", durationMs: 1_900, confidence: 0.93 },
  { zh: "过渡矩阵是可逆的。", durationMs: 1_500, confidence: 0.96 },
  { zh: "坐标变换在物理和工程中非常常见。", durationMs: 1_800, confidence: 0.94 },
  { zh: "最后留一道思考题，证明两个基的维数相同。", durationMs: 2_000, confidence: 0.93 },
  { zh: "下课前记得交本周的作业。", durationMs: 1_600, confidence: 0.96 },
];

function buildFixture(raw: readonly RawFixtureSegment[]): FixtureSegment[] {
  let cursor = 0;
  return raw.map((entry, index) => {
    const startMs = cursor;
    const endMs = startMs + entry.durationMs;
    cursor = endMs;
    return {
      id: `demo-seg-${String(index + 1).padStart(2, "0")}`,
      index,
      startMs,
      endMs,
      zh: entry.zh,
      confidence: entry.confidence,
    };
  });
}

/** The fixed 27-segment lecture, each segment 1.5-2 s long. */
export const LECTURE_FIXTURE: readonly FixtureSegment[] = buildFixture(RAW);

/** Total length of the fixture audio, in milliseconds. */
export const FIXTURE_DURATION_MS: number =
  LECTURE_FIXTURE[LECTURE_FIXTURE.length - 1]?.endMs ?? 0;

const FIXTURE_STARTED_AT = Date.UTC(2026, 10, 3, 9, 0, 0);

/** Valid stopped session that owns the fixture transcript. */
export const FIXTURE_SESSION: Session = {
  id: "demo-linear-algebra",
  title: "线性代数 第十讲",
  startedAt: FIXTURE_STARTED_AT,
  endedAt: FIXTURE_STARTED_AT + FIXTURE_DURATION_MS,
  status: "stopped",
  platform: "ios",
  asrEngine: "mock",
  targetLanguage: "en",
  durationMs: FIXTURE_DURATION_MS,
  packStatus: "none",
};

/**
 * Shape the replay must produce. Citations are finalized segment ids, which
 * the ASR finalizer derives from the session id and zero-based position.
 */
export const expectedPackShape = {
  minSegments: 25,
  minFlashcards: 10,
  quizCount: 5,
  segmentIdPrefix: `${FIXTURE_SESSION.id}:seg:`,
  fixtureSegmentIds: LECTURE_FIXTURE.map(
    (_segment, index) => `${FIXTURE_SESSION.id}:seg:${index}`,
  ),
} as const;
