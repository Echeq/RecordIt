import type { Segment } from "../../../../domain/types";

/** Session every fixture segment belongs to. */
const SESSION_ID = "sess-fixture";

/** Length of every fixture segment, in milliseconds. */
const SEGMENT_DURATION_MS = 5_000;

function buildSegments(
  prefix: "zh" | "en",
  texts: readonly string[],
): readonly Segment[] {
  return texts.map((zh, index) => ({
    id: `${prefix}-${index + 1}`,
    sessionId: SESSION_ID,
    index,
    startMs: index * SEGMENT_DURATION_MS,
    endMs: (index + 1) * SEGMENT_DURATION_MS,
    zh,
    confidence: 0.9,
    source: "on_device",
    isFinal: true,
  }));
}

/**
 * A linear algebra lecture in Simplified Chinese.
 *
 * The subject is named in the opening and repeated later so it is the most
 * frequent term. The lecture also contains three definitions, a homework
 * announcement, a midterm announcement with its date and scope, a key point
 * the students must remember and a break remark about lunch.
 */
export const CHINESE_LECTURE_SEGMENTS: readonly Segment[] = buildSegments(
  "zh",
  [
    "同学们好，今天我们开始学习线性代数。线性代数是数学的一个重要分支，也是后续很多课程的基础。",
    "线性代数主要研究向量空间、矩阵和行列式。这一节课我们先介绍几个最基本的定义。",
    "首先是向量的定义。向量是由一组有序的数排成的阵列，它可以表示平面或者空间里面的一个点。",
    "其次是矩阵的定义。矩阵是一个按照长方形阵列排列的数的集合，它可以用来描述向量之间的映射。",
    "最后介绍两个方阵相乘的方法。乘积的每一个元素，等于左边方阵某一行与右边方阵某一列对应元素乘积的和。",
    "课后习题第三章的第一题到第五题是今天的作业，请大家下周五交。",
    "期中考试定在11月15日，考试范围是第一章到第三章，请大家提前安排好复习。",
    "接下来讲特征值和特征向量。特征值是本章的重点，大家一定要记住特征值的定义和计算方法。",
    "我们先休息一下，十分钟后继续。中午大家可以去食堂吃饭，食堂在图书馆的对面。",
    "行列式是线性代数里面的一个重要工具。一个方阵的行列式等于零，这样的矩阵就叫做奇异矩阵。",
    "解方程组的高斯消元法也是线性代数的基本内容之一，它的每一步都对应着阵列的一种初等行变换。",
    "今天的线性代数课就上到这里，请大家回去以后再看看特征值的例题，下次课我们继续学习新的内容。",
  ],
);

/**
 * A biology lecture in English about photosynthesis, with one homework
 * announcement, one exam announcement, one key point that also mentions the
 * test, one break remark and one line of speech-recognition noise.
 */
export const ENGLISH_LECTURE_SEGMENTS: readonly Segment[] = buildSegments(
  "en",
  [
    "Welcome to today's biology lecture. Today we are going to talk about photosynthesis, one of the most essential processes in living cells.",
    "Photosynthesis is the process by which green plants use sunlight, water and carbon dioxide to make oxygen and glucose.",
    "The light-dependent reactions happen in the thylakoid membranes, where the energy of light is converted into chemical energy.",
    "Your homework exercises are due next Friday.",
    "The midterm exam is on October 20th and covers photosynthesis.",
    "Pay attention: the light-dependent reactions are a key point and this will be on the test.",
    "Let's take a short break and continue in ten minutes.",
    "先去 先來 先走 先走了 先回去 先回來",
    "In the second stage, the Calvin cycle uses that chemical energy to fix carbon dioxide into sugar, so photosynthesis as a whole stores the energy of sunlight in food.",
    "To sum up, photosynthesis needs light, water and carbon dioxide, photosynthesis gives off oxygen, and photosynthesis matters for almost every living thing.",
    "Without photosynthesis there would be almost no oxygen in the atmosphere, so photosynthesis supports nearly all life on Earth.",
  ],
);
