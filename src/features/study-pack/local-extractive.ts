/**
 * On-device extractive provider for LecturePack JSON v2.
 *
 * Everything is derived from the transcript itself: the terms that recur most
 * often, the sentences that carry them and the segments in which the lecturer
 * announces homework, exams, key points or a break. No network call and no
 * translation model is involved, so the result is deterministic for the same
 * segments, and every note cites the segment it was taken from.
 *
 * The speech recogniser may write Traditional characters, so every rule reads
 * the transcript in Simplified characters (`toSimplified`). Quoted text is
 * never rewritten: notes, key points and the summary cite it as transcribed.
 */

import {
  LECTURE_PACK_V2_SCHEMA_VERSION,
  validateLecturePackV2,
  type LecturePackV2,
  type LecturePackV2GlossaryEntry,
  type LecturePackV2Note,
} from "../../domain/lecturepack-v2";
import type { Segment } from "../../domain/types";
import type {
  ProviderContext,
  ReduceContext,
  StudyPackProvider,
  TranscriptChunk,
} from "./types";
import { StudyPackPipelineError } from "./types";
import { buildPackSession, mergePacks } from "./merge";

/** Model label reported in the provenance of every pack built here. */
const MODEL_NAME = "local-extractive-v2";

/** Schema limits the output has to respect. */
const MAX_NOTE_TEXT_LENGTH = 600;
const MAX_TOPIC_LENGTH = 300;
const MAX_SUMMARY_LENGTH = 4000;
const MAX_DATE_LENGTH = 80;
const MAX_NOTES = 40;

/** Number of sentences that make up the summary and the key points. */
const SUMMARY_SENTENCES = 5;
/** Number of top terms that take part in the sentence score. */
const SCORING_TERMS = 5;
/** Number of top terms that become glossary entries. */
const GLOSSARY_TERMS = 8;

/**
 * Fewest whitespace-separated fragments a line needs before it can be a
 * recognition artefact.
 */
const NOISE_MIN_FRAGMENTS = 4;
/** Fewest fragments of a noisy line that must start with the same character. */
const NOISE_MIN_SHARED_LEADS = 3;

/** Length range of the terms counted inside a run of Chinese characters. */
const CJK_MIN_TERM_LENGTH = 2;
const CJK_MAX_TERM_LENGTH = 4;

/** Fewest letters a Latin word needs to be counted as a term. */
const MIN_LATIN_WORD_LENGTH = 2;

/**
 * Chinese words that carry no meaning for the topic of a lecture. A candidate
 * that contains one of them is not a term either, see `isStopTerm`.
 */
const CHINESE_STOPWORDS = new Set([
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
  // Classroom filler.
  "记住",
  "一定要",
  "这一章",
  "这一段",
  "这段",
  "这章",
  "本章",
  "请大家",
  "同学们",
  "已经",
  "大家好",
]);

/**
 * Chinese function characters: the copula, prepositions, adverbs and the
 * particles `地` and `得` that glue a sentence together and name nothing of
 * the subject. A candidate that touches one of them at an edge is a window
 * across a word boundary, see `straddlesFunctionWord`. A character that also
 * opens or closes real terms, such as `向` in `向量` and `对` in `对角矩阵`,
 * is not listed: at an edge it tells nothing about a word boundary.
 */
const CHINESE_FUNCTION_CHARACTERS: ReadonlySet<string> = new Set(
  "了是在把被给从到得地着也就都",
);

/**
 * The grammatical particles a candidate may not contain anywhere: they tie
 * a phrase together, so a window around one of them, such as `间的维数`,
 * straddles a word boundary whether the particle is inside or at an edge.
 */
const CHINESE_PARTICLES: ReadonlySet<string> = new Set("的地得");

/** The conjunctions, which a candidate may not contain inside. */
const CHINESE_CONJUNCTIONS: ReadonlySet<string> = new Set("和与或及而");

/**
 * The conjunctions a candidate may not end with. They join the word before
 * them to the word after them, so a window that ends with one, such as
 * `加法和`, glued the conjunction to the previous word. A candidate that
 * begins with them is kept, because a term can start with a conjunction, as
 * `和声` does.
 */
const CHINESE_TRAILING_CONJUNCTIONS: ReadonlySet<string> = new Set("和与或及");

/**
 * English words that carry no meaning for the topic of a lecture: articles,
 * pronouns, prepositions, auxiliaries, common glue words of spoken language
 * and classroom filler.
 */
const ENGLISH_STOPWORDS = new Set([
  // Articles and pronouns.
  "a",
  "an",
  "the",
  "i",
  "me",
  "my",
  "myself",
  "we",
  "our",
  "ours",
  "ourselves",
  "you",
  "your",
  "yours",
  "yourself",
  "yourselves",
  "he",
  "him",
  "his",
  "himself",
  "she",
  "her",
  "hers",
  "herself",
  "it",
  "its",
  "itself",
  "they",
  "them",
  "their",
  "theirs",
  "themselves",
  "this",
  "that",
  "these",
  "those",
  "what",
  "which",
  "who",
  "whom",
  "whose",
  "each",
  "every",
  "everyone",
  "anyone",
  "someone",
  "everybody",
  "anybody",
  "somebody",
  "something",
  "anything",
  "nothing",
  "everything",
  // Prepositions.
  "in",
  "on",
  "at",
  "by",
  "for",
  "with",
  "about",
  "against",
  "between",
  "into",
  "through",
  "during",
  "before",
  "after",
  "above",
  "below",
  "to",
  "from",
  "up",
  "down",
  "out",
  "off",
  "over",
  "under",
  "of",
  "as",
  "than",
  "until",
  "around",
  "across",
  "behind",
  "beyond",
  "near",
  "onto",
  "toward",
  "towards",
  "within",
  "without",
  "along",
  "among",
  "upon",
  // Auxiliaries.
  "am",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "have",
  "has",
  "had",
  "having",
  "do",
  "does",
  "did",
  "doing",
  "will",
  "would",
  "shall",
  "should",
  "can",
  "could",
  "may",
  "might",
  "must",
  // Conjunctions, adverbs and other glue words.
  "and",
  "or",
  "but",
  "if",
  "because",
  "while",
  "so",
  "then",
  "once",
  "here",
  "there",
  "when",
  "where",
  "why",
  "how",
  "all",
  "any",
  "both",
  "few",
  "more",
  "most",
  "other",
  "some",
  "such",
  "no",
  "nor",
  "not",
  "only",
  "own",
  "same",
  "too",
  "very",
  "just",
  "also",
  "again",
  "further",
  "now",
  "even",
  "still",
  "yet",
  "however",
  "therefore",
  "thus",
  "instead",
  "rather",
  "else",
  "already",
  "always",
  "never",
  "often",
  "usually",
  "really",
  "quite",
  "almost",
  "well",
  "yes",
  "ok",
  "okay",
  "oh",
  "um",
  "uh",
  // Pieces left over when a contraction is split at the apostrophe.
  "s",
  "t",
  "d",
  "ll",
  "m",
  "o",
  "re",
  "ve",
  "y",
  "don",
  "doesn",
  "didn",
  "isn",
  "aren",
  "wasn",
  "weren",
  "hasn",
  "haven",
  "hadn",
  "couldn",
  "wouldn",
  "shouldn",
  "won",
  "ain",
  // Verbs of spoken explanation that are not terms.
  "go",
  "goes",
  "went",
  "gone",
  "come",
  "comes",
  "came",
  "make",
  "makes",
  "made",
  "take",
  "takes",
  "took",
  "put",
  "say",
  "says",
  "said",
  "talk",
  "talks",
  "think",
  "thinks",
  "look",
  "looks",
  "see",
  "seen",
  "want",
  "wants",
  "give",
  "gives",
  "given",
  "show",
  "shows",
  "shown",
  "happen",
  "happens",
  "start",
  "starts",
  "call",
  "called",
  "mean",
  "means",
  "way",
  "ways",
  "thing",
  "things",
  "kind",
  "kinds",
  "lot",
  "lots",
  "bit",
  "example",
  // Classroom filler.
  "today",
  "class",
  "lecture",
  "teacher",
  "student",
  "students",
  "going",
  "let",
  "know",
  "like",
  "get",
]);

/** A term with the segments it comes from. */
export interface ExtractedTerm {
  /** The term in Simplified Chinese, in lower case for Latin text. */
  readonly term: string;
  /** Number of occurrences across the counted segments. */
  readonly count: number;
  /** Ids of the segments the term appears in, in lecture order. */
  readonly segmentIds: readonly string[];
}

/** Lists a segment can be filed under because of the keywords it contains. */
export type SegmentCategory = "exams" | "homework" | "highlighted" | "extra";

interface TermHit {
  readonly term: string;
  count: number;
  firstPosition: number;
  firstOffset: number;
  readonly segmentIds: Set<string>;
  /** Longer candidates that contain this one, in order of first occurrence. */
  readonly containers: TermHit[];
}

interface LatinToken {
  readonly word: string;
  /** False for letter runs glued to a digit or an apostrophe, such as "20th". */
  readonly usable: boolean;
  /** True when only whitespace separates this token from the previous one. */
  readonly adjacent: boolean;
  readonly start: number;
}

interface KeywordMatch {
  readonly category: SegmentCategory;
  readonly start: number;
  readonly end: number;
}

interface SentenceRef {
  readonly text: string;
  readonly segment: Segment;
}

const CJK_RUN = /[\u4e00-\u9fff]+/g;
const HAS_CJK = /[\u4e00-\u9fff]/;
/** A candidate made of Chinese characters only, as counted inside a run. */
const CJK_TERM = /^[\u4e00-\u9fff]+$/;
const LATIN_TERM = /^[A-Za-z]+(?: [A-Za-z]+)*$/;
const APOSTROPHE = 0x27;
const RIGHT_SINGLE_QUOTE = 0x2019;

/**
 * Traditional characters with their Simplified forms, limited to what the
 * rules read: the words that announce an exam, homework, a key point, a
 * date or a break, the Chinese stop-words and the vocabulary of a lecture.
 * A character that is written the same way in both scripts has no entry.
 */
const TRADITIONAL_PAIRS: readonly (readonly [string, string])[] = [
  // Exams, homework and the key points.
  ["試", "试"],
  ["業", "业"],
  ["習", "习"],
  ["練", "练"],
  ["題", "题"],
  ["測", "测"],
  ["驗", "验"],
  ["補", "补"],
  ["復", "复"],
  ["複", "复"],
  ["預", "预"],
  ["報", "报"],
  ["繳", "缴"],
  ["難", "难"],
  ["點", "点"],
  ["記", "记"],
  ["關", "关"],
  ["鍵", "键"],
  ["確", "确"],
  ["備", "备"],
  ["務", "务"],
  ["評", "评"],
  ["檢", "检"],
  ["錯", "错"],
  ["誤", "误"],
  ["級", "级"],
  // Dates.
  ["週", "周"],
  ["號", "号"],
  ["禮", "礼"],
  ["這", "这"],
  ["時", "时"],
  ["間", "间"],
  ["節", "节"],
  // Classroom life.
  ["課", "课"],
  ["討", "讨"],
  ["論", "论"],
  ["實", "实"],
  ["終", "终"],
  ["飯", "饭"],
  ["喫", "吃"],
  ["鐘", "钟"],
  ["繼", "继"],
  ["學", "学"],
  ["師", "师"],
  ["單", "单"],
  ["範", "范"],
  ["圍", "围"],
  ["頁", "页"],
  ["冊", "册"],
  ["筆", "笔"],
  ["書", "书"],
  ["館", "馆"],
  ["紙", "纸"],
  ["礎", "础"],
  ["識", "识"],
  ["釋", "释"],
  ["總", "总"],
  ["結", "结"],
  ["構", "构"],
  ["錄", "录"],
  ["資", "资"],
  ["語", "语"],
  ["詞", "词"],
  ["彙", "汇"],
  ["譯", "译"],
  ["閱", "阅"],
  ["紀", "纪"],
  ["績", "绩"],
  ["簽", "签"],
  ["議", "议"],
  ["辦", "办"],
  ["遲", "迟"],
  ["網", "网"],
  ["絡", "络"],
  ["碼", "码"],
  ["編", "编"],
  ["軟", "软"],
  ["庫", "库"],
  // Subjects of a lecture, from mathematics to the sciences.
  ["數", "数"],
  ["線", "线"],
  ["陣", "阵"],
  ["變", "变"],
  ["換", "换"],
  ["幾", "几"],
  ["隨", "随"],
  ["機", "机"],
  ["證", "证"],
  ["據", "据"],
  ["義", "义"],
  ["運", "运"],
  ["計", "计"],
  ["統", "统"],
  ["積", "积"],
  ["極", "极"],
  ["連", "连"],
  ["續", "续"],
  ["導", "导"],
  ["標", "标"],
  ["準", "准"],
  ["徵", "征"],
  ["徑", "径"],
  ["譜", "谱"],
  ["圖", "图"],
  ["電", "电"],
  ["場", "场"],
  ["動", "动"],
  ["溫", "温"],
  ["壓", "压"],
  ["熱", "热"],
  ["質", "质"],
  ["氣", "气"],
  ["頻", "频"],
  ["觀", "观"],
  ["應", "应"],
  ["細", "细"],
  ["遺", "遗"],
  ["傳", "传"],
  ["鹽", "盐"],
  ["劑", "剂"],
  ["澱", "淀"],
  ["離", "离"],
  ["邊", "边"],
  ["長", "长"],
  ["寬", "宽"],
  ["圓", "圆"],
  ["體", "体"],
  ["歸", "归"],
  ["納", "纳"],
  ["斂", "敛"],
  ["繹", "绎"],
  ["規", "规"],
  ["則", "则"],
  ["態", "态"],
  ["狀", "状"],
  ["營", "营"],
  ["養", "养"],
  ["歷", "历"],
  ["醫", "医"],
  ["濟", "济"],
  ["顯", "显"],
  ["鏡", "镜"],
  ["遠", "远"],
  ["樂", "乐"],
  ["藝", "艺"],
  ["術", "术"],
  // Spoken language.
  ["個", "个"],
  ["麼", "么"],
  ["麽", "么"],
  ["們", "们"],
  ["說", "说"],
  ["話", "话"],
  ["聽", "听"],
  ["寫", "写"],
  ["讀", "读"],
  ["過", "过"],
  ["還", "还"],
  ["會", "会"],
  ["後", "后"],
  ["裡", "里"],
  ["裏", "里"],
  ["沒", "没"],
  ["為", "为"],
  ["爲", "为"],
  ["現", "现"],
  ["樣", "样"],
  ["問", "问"],
  ["開", "开"],
  ["來", "来"],
  ["講", "讲"],
  ["請", "请"],
  ["對", "对"],
  ["讓", "让"],
  ["給", "给"],
  ["從", "从"],
  ["當", "当"],
  ["經", "经"],
  ["進", "进"],
  ["與", "与"],
  ["認", "认"],
  ["覺", "觉"],
  ["見", "见"],
  ["選", "选"],
  ["擇", "择"],
  ["發", "发"],
  ["該", "该"],
  ["兒", "儿"],
  ["兩", "两"],
  ["萬", "万"],
  ["並", "并"],
  ["於", "于"],
  ["雖", "虽"],
  ["暫", "暂"],
];

const SIMPLIFIED_FORM = new Map<string, string>(TRADITIONAL_PAIRS);

/** Any Traditional character of the table, to find the places to rewrite. */
const TRADITIONAL_CHARACTER = new RegExp(
  `[${TRADITIONAL_PAIRS.map(([traditional]) => traditional).join("")}]`,
  "gu",
);

/**
 * Replaces the Traditional characters of `text` with their Simplified forms.
 *
 * The table covers the words the rules read and the vocabulary of a lecture,
 * not the whole script; every other character is kept, so the result has the
 * same length as `text`.
 */
export function toSimplified(text: string): string {
  return text.replace(TRADITIONAL_CHARACTER, (traditional) =>
    SIMPLIFIED_FORM.get(traditional) ?? traditional,
  );
}

/**
 * Splits transcript text into sentences.
 *
 * Chinese and ASCII terminators always end a sentence. A period only does so
 * when a space or the end of the text follows it, so a decimal number such as
 * `3.14` stays whole. Empty pieces are dropped.
 */
export function splitSentences(text: string): string[] {
  return text
    .split(/[。！？!?；;\n]+|\.(?=\s|$)/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

const ZH_WEEKDAYS = "一二三四五六日天";
const EN_MONTHS =
  "january|february|march|april|may|june|july|august|september|october|november|december";
const EN_WEEKDAYS =
  "monday|tuesday|wednesday|thursday|friday|saturday|sunday";

/**
 * Every date expression the provider recognises, longest forms first. A
 * Chinese weekday keeps its optional prefix for next, this or the current
 * week, so a deadline for next Friday is not shortened to the bare weekday.
 * A month on its own comes after the forms that build on it, so a full date
 * such as `11月15日` is never cut down to `11月`.
 */
const DATE_EXPRESSION = [
  "\\d{4}年\\d{1,2}月\\d{1,2}[日号]",
  "\\d{1,2}月\\d{1,2}[日号]",
  "\\d{4}-\\d{1,2}-\\d{1,2}",
  "\\d{1,2}号",
  `(?:下|这|本)?(?:周|星期|礼拜)[${ZH_WEEKDAYS}]`,
  "\\d{1,2}月",
  `\\b(?:next|this)\\s+(?:${EN_WEEKDAYS})\\b`,
  `\\b(?:${EN_MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`,
  `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${EN_MONTHS})\\b`,
  `\\b(?:${EN_WEEKDAYS})\\b`,
  "\\b(?:tomorrow|today)\\b",
].join("|");

/**
 * The same expression behind the character that precedes it, so a number that
 * merely ends with date-looking digits (as in `115号`) is not mistaken for one.
 */
const DATE_WITH_LEAD = new RegExp(`(^|[^\\d])(${DATE_EXPRESSION})`, "i");

/**
 * Returns the first date expression in the text, cut to 80 characters, or
 * `undefined` when the text names no date. Traditional characters are read
 * as their Simplified forms, so `下週五` is returned as `下周五`.
 */
export function findDate(text: string): string | undefined {
  const match = toSimplified(text).match(DATE_WITH_LEAD);
  if (match === null) {
    return undefined;
  }
  return match[2].slice(0, MAX_DATE_LENGTH);
}

/** Brackets the recogniser may put around a line or one of its fragments. */
const NOISE_BRACKETS = /[()（）\[\]「」]/g;

/**
 * Reports a repetition artefact of speech recognition: a line made of at
 * least four whitespace-separated fragments of which at least three, and at
 * least sixty percent, start with the same character, such as
 * `咱們 先去 先來 先走 先走了 先回去`. Brackets are dropped before the line
 * is split; a line with fewer than four fragments is never noise.
 */
export function isTranscriptNoise(text: string): boolean {
  const fragments = text
    .replace(NOISE_BRACKETS, "")
    .trim()
    .split(/\s+/)
    .filter((fragment) => fragment.length > 0);
  if (fragments.length < NOISE_MIN_FRAGMENTS) {
    return false;
  }
  const leads = new Map<number, number>();
  let shared = 0;
  for (const fragment of fragments) {
    const lead = fragment.codePointAt(0);
    if (lead === undefined) {
      continue;
    }
    const count = (leads.get(lead) ?? 0) + 1;
    leads.set(lead, count);
    shared = Math.max(shared, count);
  }
  // Sixty percent as whole numbers: 3 of every 5 fragments are enough.
  return (
    shared >= NOISE_MIN_SHARED_LEADS &&
    shared * 5 >= fragments.length * 3
  );
}

/** Order in which the keyword rules are tried; the first match wins. */
const CATEGORY_PRECEDENCE: readonly SegmentCategory[] = [
  "exams",
  "homework",
  "highlighted",
  "extra",
];

/** Chinese keywords, matched anywhere in the segment. */
const CHINESE_KEYWORDS: Readonly<Record<SegmentCategory, readonly string[]>> = {
  exams: ["考试", "期中", "期末", "测验", "小测", "补考"],
  homework: [
    "作业",
    "上交",
    "提交",
    "交作业",
    "习题",
    "练习",
    "实验报告",
    "课后",
  ],
  highlighted: [
    "重点",
    "难点",
    "必考",
    "会考",
    "一定要记住",
    "一定要掌握",
    "关键",
    "重要的是",
  ],
  extra: ["休息", "课间", "下课", "吃饭", "午饭", "食堂", "放学"],
};

/** English keywords made of one word, matched as whole words. */
const ENGLISH_WORDS: Readonly<Record<SegmentCategory, readonly string[]>> = {
  exams: ["exam", "midterm", "final", "quiz", "test"],
  homework: [
    "homework",
    "assignment",
    "due",
    "submit",
    "exercise",
    "worksheet",
    "project",
  ],
  highlighted: ["important", "remember"],
  extra: ["break", "lunch", "weekend"],
};

/** English keywords made of several words, matched as whole phrases. */
const ENGLISH_PHRASES: Readonly<Record<SegmentCategory, readonly string[]>> = {
  exams: [],
  homework: ["hand in"],
  highlighted: [
    "key point",
    "make sure",
    "pay attention",
    "focus on",
    "on the test",
  ],
  extra: ["see you"],
};

/** An English keyword also matches in its plural form. */
const OPTIONAL_PLURAL = "(?:s|es|zes)?";

function keywordPatterns(category: SegmentCategory): readonly RegExp[] {
  const words = ENGLISH_WORDS[category];
  const phraseAlternatives = ENGLISH_PHRASES[category]
    .map((phrase) =>
      phrase
        .split(" ")
        .map((word) => `${word}${OPTIONAL_PLURAL}`)
        .join("\\s+"),
    )
    .join("|");
  const patterns = [
    new RegExp(CHINESE_KEYWORDS[category].join("|"), "gi"),
    new RegExp(`\\b(?:${words.join("|")})${OPTIONAL_PLURAL}\\b`, "gi"),
  ];
  // An empty alternation would match everywhere, so only a list with
  // phrases gets a pattern.
  return phraseAlternatives.length > 0
    ? [...patterns, new RegExp(`\\b${phraseAlternatives}\\b`, "gi")]
    : patterns;
}

const CATEGORY_PATTERNS: Readonly<
  Record<SegmentCategory, readonly RegExp[]>
> = {
  exams: keywordPatterns("exams"),
  homework: keywordPatterns("homework"),
  highlighted: keywordPatterns("highlighted"),
  extra: keywordPatterns("extra"),
};

function keywordMatches(text: string): KeywordMatch[] {
  const matches: KeywordMatch[] = [];
  for (const category of CATEGORY_PRECEDENCE) {
    for (const pattern of CATEGORY_PATTERNS[category]) {
      for (const match of text.matchAll(pattern)) {
        matches.push({
          category,
          start: match.index,
          end: match.index + match[0].length,
        });
      }
    }
  }
  return matches;
}

/**
 * Files a segment under the first of these lists whose keywords it contains:
 * exams, homework, highlighted, then extra. Returns `undefined` when it
 * contains no keyword.
 *
 * A multi-word phrase wins over the single keyword it contains: the `test` in
 * "on the test" belongs to the highlighted phrase and is not read as an exam
 * announcement. A `test` that stands on its own still files the segment under
 * exams, and so does any other exam or homework keyword in the segment.
 *
 * The keywords are Simplified, so the text is read in Simplified characters
 * first and `期中考試` is filed under exams like `期中考试`.
 */
export function classifySegment(text: string): SegmentCategory | undefined {
  const matches = keywordMatches(toSimplified(text));
  const effective = matches.filter((candidate) =>
    matches.every(
      (other) =>
        other === candidate ||
        other.category === candidate.category ||
        other.start > candidate.start ||
        other.end < candidate.end,
    ),
  );
  for (const category of CATEGORY_PRECEDENCE) {
    if (effective.some((match) => match.category === category)) {
      return category;
    }
  }
  return undefined;
}

function hasKeyword(text: string, category: SegmentCategory): boolean {
  return CATEGORY_PATTERNS[category].some(
    (pattern) => text.match(pattern) !== null,
  );
}

function isLatinLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

/** Cuts `text` to at most `maxLength` characters. */
function cut(text: string, maxLength: number): string {
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

function isUsableSegment(segment: Segment): boolean {
  const text = segment.zh.trim();
  return text.length > 0 && !isTranscriptNoise(text);
}

/**
 * Splits the Latin words out of a text. A letter run glued to a digit or an
 * apostrophe, as in `20th` or the `t` of `don't`, is reported as unusable.
 */
function latinTokens(text: string): LatinToken[] {
  const tokens: LatinToken[] = [];
  let start = -1;
  let previousEnd = -1;
  for (let index = 0; index <= text.length; index += 1) {
    const code = index < text.length ? text.charCodeAt(index) : -1;
    if (isLatinLetter(code)) {
      if (start < 0) {
        start = index;
      }
      continue;
    }
    if (start < 0) {
      continue;
    }
    const before = start > 0 ? text.charCodeAt(start - 1) : -1;
    const glued =
      isDigit(code) ||
      isDigit(before) ||
      before === APOSTROPHE ||
      before === RIGHT_SINGLE_QUOTE;
    const word = text.slice(start, index).toLowerCase();
    tokens.push({
      word,
      usable: !glued && word.length >= MIN_LATIN_WORD_LENGTH,
      adjacent:
        previousEnd >= 0 && text.slice(previousEnd, start).trim().length === 0,
      start,
    });
    previousEnd = index;
    start = -1;
  }
  return tokens;
}

function compareHits(left: TermHit, right: TermHit): number {
  if (left.count !== right.count) {
    return right.count - left.count;
  }
  if (left.term.length !== right.term.length) {
    return right.term.length - left.term.length;
  }
  if (left.firstPosition !== right.firstPosition) {
    return left.firstPosition - right.firstPosition;
  }
  if (left.firstOffset !== right.firstOffset) {
    return left.firstOffset - right.firstOffset;
  }
  return left.term < right.term ? -1 : left.term > right.term ? 1 : 0;
}

/**
 * Reports whether a Chinese candidate is a stop-word or carries one inside.
 *
 * A candidate that is a stop-word is skipped, and so is one that contains a
 * stop-word of two or more characters: `要记住喔` carries `记住` and `这一章的`
 * carries `这一章`, so neither names a term of the lecture. A fragment of a
 * stop-word of three or more characters is skipped too: `这一` and `一章`
 * are pieces of `这一章`, not terms. The candidate is expected in Simplified
 * characters, like the stop-words it is compared with.
 */
export function isStopTerm(term: string): boolean {
  if (CHINESE_STOPWORDS.has(term)) {
    return true;
  }
  for (const stopWord of CHINESE_STOPWORDS) {
    if (
      (stopWord.length >= 2 && term.includes(stopWord)) ||
      (stopWord.length >= 3 && stopWord.includes(term))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Reports whether a Chinese candidate is glued to a function character
 * instead of naming a word of the lecture.
 *
 * A candidate that begins or ends with a function character is rejected:
 * `的维数` carries the particle of the phrase it was cut out of. A candidate
 * that contains a particle anywhere is rejected for the same reason, so a
 * window such as `间的维数` is not a term either. A candidate with a
 * conjunction inside, with at least one character on each side, joins pieces
 * of two words: `加法和数`. A candidate that ends with a conjunction glued it
 * to the word before it, as `加法和` did, while one that begins with a
 * conjunction may be a term, such as `和声`. A candidate made of function
 * characters, particles and conjunctions only, such as `就是`, is rejected as
 * well. The candidate is expected in Simplified characters, like the
 * characters it is compared with.
 */
function straddlesFunctionWord(term: string): boolean {
  const characters = [...term];
  const isFunction = (character: string): boolean =>
    CHINESE_FUNCTION_CHARACTERS.has(character);
  const isParticle = (character: string): boolean =>
    CHINESE_PARTICLES.has(character);
  const isConjunction = (character: string): boolean =>
    CHINESE_CONJUNCTIONS.has(character);
  const isTrailingConjunction = (character: string): boolean =>
    CHINESE_TRAILING_CONJUNCTIONS.has(character);
  // The characters with at least one character on each side.
  const inside = characters.slice(1, -1);
  // The first and the last character of the candidate.
  const edges = [term.charAt(0), term.charAt(term.length - 1)];
  return (
    characters.every(
      (character) =>
        isFunction(character) ||
        isParticle(character) ||
        isConjunction(character),
    ) ||
    edges.some(isFunction) ||
    characters.some(isParticle) ||
    inside.some(isConjunction) ||
    isTrailingConjunction(term.charAt(term.length - 1))
  );
}

/**
 * The shorter candidates a candidate may contain: every shorter piece of at
 * least two characters of a Chinese term, and the two words of a pair of
 * Latin words. A single Latin word contains none, because a word is only
 * counted as a whole.
 */
function containedCandidates(term: string): readonly string[] {
  if (!CJK_TERM.test(term)) {
    const words = term.split(" ");
    return words.length > 1 ? words : [];
  }
  const pieces: string[] = [];
  const maxSize = Math.min(CJK_MAX_TERM_LENGTH, term.length) - 1;
  for (let size = CJK_MIN_TERM_LENGTH; size <= maxSize; size += 1) {
    for (let offset = 0; offset + size <= term.length; offset += 1) {
      pieces.push(term.slice(offset, offset + size));
    }
  }
  return pieces;
}

/** Reports whether a candidate contains or is contained in a chosen term. */
function overlapsSelection(
  hit: TermHit,
  selected: readonly TermHit[],
): boolean {
  return selected.some(
    (chosen) =>
      chosen.term.includes(hit.term) || hit.term.includes(chosen.term),
  );
}

/**
 * Picks the terms of a lecture out of its candidates, at most `limit` of them.
 *
 * A fragment is never a term. A candidate that a longer candidate contains
 * and that occurs exactly as often is dropped, because every time it appeared
 * it was part of that longer term: `性变` only ever occurs inside
 * `线性变换`.
 *
 * What survives is ranked by `compareHits`, and a candidate that contains or
 * is contained in an already selected term is skipped. A candidate that is
 * about to be selected gives way to the longest candidate that contains it,
 * overlaps no selected term and occurs at least sixty percent as often: a
 * lecture that says `线性变换` five times and `线性代数` twice explains
 * `线性变换`, not `线性`. The short candidate is not selected in that case,
 * so a sibling such as `线性代数` is still selected on its own.
 */
function selectTerms(
  hits: ReadonlyMap<string, TermHit>,
  limit: number,
): ExtractedTerm[] {
  const candidates = [...hits.values()]
    .filter((hit) =>
      hit.containers.every((longer) => longer.count < hit.count),
    )
    .sort(compareHits);
  const complete = new Set(candidates);
  const selected: TermHit[] = [];
  for (const hit of candidates) {
    if (selected.length >= limit) {
      break;
    }
    if (overlapsSelection(hit, selected)) {
      continue;
    }
    let preferred = hit;
    for (const longer of hit.containers) {
      // Sixty percent as whole numbers: 3 of every 5 occurrences are enough.
      if (
        complete.has(longer) &&
        !overlapsSelection(longer, selected) &&
        longer.count * 5 >= hit.count * 3 &&
        (longer.term.length > preferred.term.length ||
          (longer.term.length === preferred.term.length &&
            compareHits(longer, preferred) < 0))
      ) {
        preferred = longer;
      }
    }
    selected.push(preferred);
  }
  return selected.map((hit) => ({
    term: hit.term,
    count: hit.count,
    segmentIds: [...hit.segmentIds],
  }));
}

/**
 * Extracts the most frequent terms of the lecture, at most `limit` of them.
 *
 * Inside a run of Chinese characters every substring of two to four
 * characters that is neither a stop-word nor contains one, and that is not
 * glued to a function character, counts as a term, see `isStopTerm` and
 * `straddlesFunctionWord`. In Latin text a term is a single word or a pair
 * of adjacent words when neither is an English stop-word. Empty and noise
 * segments are skipped. A
 * Chinese run is read in Simplified characters first, so a term written in
 * Traditional and the same term in Simplified count as one. Complete terms
 * are preferred to short pieces: terms are ranked by frequency, then length,
 * then first occurrence, a fragment that only ever occurred inside a longer
 * term is dropped, a candidate gives way to a longer term that contains it
 * and occurs at least sixty percent as often, and a term that contains or is
 * contained in an already selected term is dropped, see `selectTerms`.
 */
export function extractTerms(
  segments: readonly Segment[],
  limit: number,
): ExtractedTerm[] {
  const hits = new Map<string, TermHit>();

  const record = (
    term: string,
    segment: Segment,
    position: number,
    offset: number,
  ): void => {
    const existing = hits.get(term);
    if (existing === undefined) {
      hits.set(term, {
        term,
        count: 1,
        firstPosition: position,
        firstOffset: offset,
        segmentIds: new Set([segment.id]),
        containers: [],
      });
      return;
    }
    existing.count += 1;
    existing.segmentIds.add(segment.id);
  };

  segments.forEach((segment, position) => {
    if (!isUsableSegment(segment)) {
      return;
    }
    for (const run of segment.zh.matchAll(CJK_RUN)) {
      const characters = toSimplified(run[0]);
      const maxSize = Math.min(CJK_MAX_TERM_LENGTH, characters.length);
      for (let size = CJK_MIN_TERM_LENGTH; size <= maxSize; size += 1) {
        for (let offset = 0; offset + size <= characters.length; offset += 1) {
          const term = characters.slice(offset, offset + size);
          if (!isStopTerm(term) && !straddlesFunctionWord(term)) {
            record(term, segment, position, run.index + offset);
          }
        }
      }
    }
    const tokens = latinTokens(segment.zh);
    for (const [index, token] of tokens.entries()) {
      if (!token.usable || ENGLISH_STOPWORDS.has(token.word)) {
        continue;
      }
      record(token.word, segment, position, token.start);
      const next = tokens[index + 1];
      if (
        next !== undefined &&
        next.adjacent &&
        next.usable &&
        !ENGLISH_STOPWORDS.has(next.word)
      ) {
        record(`${token.word} ${next.word}`, segment, position, token.start);
      }
    }
  });

  // Every candidate learns which longer candidates contain it, so a
  // fragment and a candidate with a longer term are recognised in one pass.
  for (const hit of hits.values()) {
    for (const piece of containedCandidates(hit.term)) {
      const shorter = hits.get(piece);
      if (shorter !== undefined) {
        shorter.containers.push(hit);
      }
    }
  }
  return selectTerms(hits, limit);
}

function termMatcher(term: string): (text: string) => boolean {
  if (LATIN_TERM.test(term)) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`\\b${escaped}\\b`, "i");
    return (text: string): boolean => pattern.test(text);
  }
  return (text: string): boolean => text.includes(term);
}

function collectSentences(segments: readonly Segment[]): SentenceRef[] {
  const sentences: SentenceRef[] = [];
  for (const segment of segments) {
    for (const text of splitSentences(segment.zh)) {
      sentences.push({ text, segment });
    }
  }
  return sentences;
}

/**
 * Picks the `count` best-scoring sentences and returns them in lecture order.
 *
 * Only a sentence that contains at least one of the lecture's terms, the words
 * the glossary explains, takes part: a sentence without a lecture term is off
 * topic and never becomes a key point, however long it is. A sentence that
 * takes part scores 10 for each of the top five terms it contains, plus its
 * length up to 30, minus 0.01 times its position in the lecture.
 *
 * The terms are Simplified, so a sentence is compared in Simplified
 * characters; the text that is quoted keeps the transcript as recorded.
 */
function rankSentences(
  sentences: readonly SentenceRef[],
  terms: readonly ExtractedTerm[],
  count: number,
): SentenceRef[] {
  const matchers = terms.map((term) => termMatcher(term.term));
  const scoring = matchers.slice(0, SCORING_TERMS);
  return sentences
    .flatMap((sentence, position) => {
      const readable = toSimplified(sentence.text);
      if (!matchers.some((matches) => matches(readable))) {
        return [];
      }
      const termScore = scoring.reduce(
        (total, matches) => total + (matches(readable) ? 10 : 0),
        0,
      );
      const score =
        termScore + Math.min(sentence.text.length, 30) - position * 0.01;
      return [{ sentence, position, score }];
    })
    .sort((left, right) =>
      left.score === right.score
        ? left.position - right.position
        : right.score - left.score,
    )
    .slice(0, count)
    .sort((left, right) => left.position - right.position)
    .map((entry) => entry.sentence);
}

/** Joins sentences with a full stop after Chinese text and a space otherwise. */
function joinSentences(sentences: readonly SentenceRef[]): string {
  let summary = "";
  for (const sentence of sentences) {
    if (summary.length > 0) {
      summary += HAS_CJK.test(sentence.text) ? "。" : " ";
    }
    summary += sentence.text;
  }
  return summary;
}

/**
 * The sentence of a segment that carries one of the keywords of `category`,
 * or the whole segment when it has no sentence break. The keywords are
 * Simplified, so each sentence is read in Simplified characters first; the
 * sentence that is returned keeps the transcript as recorded.
 */
function keywordSentence(text: string, category: SegmentCategory): string {
  const whole = text.trim();
  const sentences = splitSentences(text);
  if (sentences.length <= 1) {
    return whole;
  }
  const sentence = sentences.find((candidate) =>
    hasKeyword(toSimplified(candidate), category),
  );
  return sentence ?? whole;
}

/**
 * Builds the LecturePack JSON v2 document of one chunk from its segments.
 *
 * Empty and noise segments are ignored, so no entry ever cites them. Every
 * other segment takes part in the terms, the summary and, when it contains the
 * matching keywords, in one of the note lists. The result is validated against
 * the ids of `segments`; an invalid result is a typed pipeline error.
 */
export function extractLocalPack(
  segments: readonly Segment[],
  ctx: ProviderContext,
  chunkIndex: number,
  now: number,
): LecturePackV2 {
  const usable = segments.filter(isUsableSegment);
  if (usable.length === 0) {
    throw new StudyPackPipelineError(
      "no_segments",
      `Chunk ${chunkIndex} contains no usable segments`,
    );
  }
  const lead = usable[0];

  const terms = extractTerms(usable, GLOSSARY_TERMS);
  const topicTerm = terms[0]?.term;
  const sentences = collectSentences(usable);
  const topic = cut(
    topicTerm ?? sentences[0]?.text ?? lead.zh.trim(),
    MAX_TOPIC_LENGTH,
  );

  const best = rankSentences(sentences, terms, SUMMARY_SENTENCES);
  // When no sentence carries a term, the first sentence of the lecture is
  // still quoted, so the key points and the summary are never empty.
  const keySentences: readonly SentenceRef[] =
    best.length > 0
      ? best
      : [sentences[0] ?? { text: lead.zh.trim(), segment: lead }];
  const keyPoints = keySentences.map(
    (sentence, index): LecturePackV2Note => ({
      id: `key-${index + 1}`,
      text: cut(sentence.text, MAX_NOTE_TEXT_LENGTH),
      segmentIds: [sentence.segment.id],
    }),
  );
  const summary = cut(
    joinSentences(keySentences) || lead.zh.trim(),
    MAX_SUMMARY_LENGTH,
  );

  const glossary: LecturePackV2GlossaryEntry[] = terms
    .filter((term) =>
      topicTerm === undefined
        ? false
        : term.term === topicTerm ||
          !(
            topicTerm.includes(term.term) ||
            term.term.includes(topicTerm)
          ),
    )
    .map((term, index) => ({
      id: `term-${index + 1}`,
      term: term.term,
      zh: term.term,
      segmentIds: [...term.segmentIds],
    }));

  const homework: LecturePackV2Note[] = [];
  const exams: LecturePackV2Note[] = [];
  const highlighted: LecturePackV2Note[] = [];
  const extra: LecturePackV2Note[] = [];
  for (const segment of usable) {
    const category = classifySegment(segment.zh);
    if (category === undefined) {
      continue;
    }
    if (category === "extra") {
      if (extra.length < MAX_NOTES) {
        extra.push({
          id: `extra-${chunkIndex}-${extra.length + 1}`,
          text: cut(segment.zh.trim(), MAX_NOTE_TEXT_LENGTH),
          segmentIds: [segment.id],
        });
      }
      continue;
    }
    const list =
      category === "exams" ? exams : category === "homework" ? homework : highlighted;
    if (list.length >= MAX_NOTES) {
      continue;
    }
    const date = findDate(segment.zh);
    list.push({
      id: `${category}-${chunkIndex}-${list.length + 1}`,
      text: cut(keywordSentence(segment.zh, category), MAX_NOTE_TEXT_LENGTH),
      ...(date !== undefined ? { date } : {}),
      segmentIds: [segment.id],
    });
  }

  const pack: LecturePackV2 = {
    schemaVersion: LECTURE_PACK_V2_SCHEMA_VERSION,
    session: buildPackSession(ctx.session, ctx),
    important: { homework, exams, highlighted },
    classContent: { topic, summary, keyPoints, glossary },
    extra,
    provenance: {
      generator: "local_extractive",
      model: MODEL_NAME,
      generatedAt: now,
    },
  };

  const validation = validateLecturePackV2(
    pack,
    new Set(segments.map((segment) => segment.id)),
  );
  if (!validation.ok) {
    throw new StudyPackPipelineError(
      "invalid_provider_output",
      "Local extractive provider produced an invalid pack",
      validation.errors,
    );
  }
  return validation.value;
}

/**
 * Resolves the segments of a chunk: the ones it carries, or one segment per id
 * rebuilt from its text when it carries none.
 */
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
  return chunk.segmentIds.map(
    (id, index): Segment => ({
      id,
      sessionId: ctx.session.id,
      index,
      startMs: chunk.startMs + Math.floor((span * index) / total),
      endMs: chunk.startMs + Math.floor((span * (index + 1)) / total),
      zh:
        lines.length === chunk.segmentIds.length
          ? lines[index]
          : lines.join(" ") || chunk.text,
      confidence: 1,
      source: "mock",
      isFinal: true,
    }),
  );
}

/** Options for the on-device extractive provider. */
export interface LocalExtractiveProviderOptions {
  /** Clock that stamps the provenance; defaults to `Date.now`. */
  readonly now?: () => number;
}

/** On-device extractive provider for LecturePack JSON v2. */
export class LocalExtractiveProvider implements StudyPackProvider {
  readonly name = "local-extractive-v2";
  readonly generator = "local_extractive" as const;

  private readonly now: () => number;

  constructor(options: LocalExtractiveProviderOptions = {}) {
    this.now = options.now ?? ((): number => Date.now());
  }

  async mapChunk(
    chunk: TranscriptChunk,
    ctx: ProviderContext,
  ): Promise<LecturePackV2> {
    const segments = resolveSegments(chunk, ctx);
    if (segments.length === 0) {
      throw new StudyPackPipelineError(
        "no_segments",
        `Chunk ${chunk.index} contains no usable segments`,
      );
    }
    return extractLocalPack(segments, ctx, chunk.index, this.now());
  }

  async reduce(
    packs: readonly LecturePackV2[],
    ctx: ReduceContext,
  ): Promise<LecturePackV2> {
    return mergePacks(packs, ctx);
  }
}
