import { describe, expect, it, jest } from "@jest/globals";
import {
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react-native";

import { LECTURE_PACK_V2_FIXTURE } from "@/domain/__tests__/fixtures/lecture-pack-v2";
import {
  parseLecturePackV2,
  type LecturePackV2,
} from "@/domain/lecturepack-v2";

import { CHINESE_LECTURE_SEGMENTS } from "@/features/study-pack/__tests__/fixtures/lectures";
import { extractLocalPack } from "@/features/study-pack/local-extractive";
import type { ProviderContext } from "@/features/study-pack/types";

import { CitationLink } from "../components/CitationLink";
import { ExportButton } from "../components/ExportButton";
import { GlossaryList } from "../components/GlossaryList";
import { ProvenanceBanner } from "../components/ProvenanceBanner";
import { NoteList } from "../components/Sections";
import { StudyPackScreen } from "../components/StudyPackScreen";
import { ExportCancelledError, exportStudyPack } from "../export";
import { formatTimestamp } from "../format";
import {
  toStudyPackView,
  type CitationTarget,
  type ExportPort,
} from "../types";

const GENERATED_AT = 1_700_000_000_000;

/**
 * Accessibility label of a citation whose time is unknown: without a
 * transcript there is no time to show, so the chip says `Source`.
 */
const CITATION_LABEL = "Jump to transcript source";
const TRANSLATION_HINT = "Translations are available with a cloud study pack.";

/** End of the last fixture segment: the length of the fixture session. */
const SESSION_DURATION_MS =
  CHINESE_LECTURE_SEGMENTS[CHINESE_LECTURE_SEGMENTS.length - 1]?.endMs ?? 0;

/** Start time of every fixture segment, by segment id. */
const SEGMENT_TIMES: ReadonlyMap<string, number> = new Map(
  CHINESE_LECTURE_SEGMENTS.map((segment): readonly [string, number] => [
    segment.id,
    segment.startMs,
  ]),
);

/** Context of the fixture session, which starts at the epoch. */
const FIXTURE_CONTEXT: ProviderContext = {
  session: {
    id: "sess-fixture",
    startedAt: 0,
    durationMs: SESSION_DURATION_MS,
    status: "stopped",
    platform: "web",
    asrEngine: "whisper",
    targetLanguage: "en",
    packStatus: "none",
  },
  language: "zh",
  sourceLanguage: "zh",
  targetLanguage: "en",
};

/**
 * A realistic on-device pack: one homework note with a date, one exam note
 * with a date, one highlighted topic and one extra remark.
 */
const LOCAL_PACK: LecturePackV2 = extractLocalPack(
  CHINESE_LECTURE_SEGMENTS,
  FIXTURE_CONTEXT,
  0,
  0,
);

const noop = (): void => undefined;

/** The only item of a one-element list. */
function single<T>(items: readonly T[], what: string): T {
  const [head] = items;
  if (head === undefined || items.length !== 1) {
    throw new Error(`Expected exactly one ${what}, found ${items.length}`);
  }
  return head;
}

/** The first item of a non-empty list. */
function first<T>(items: readonly T[], what: string): T {
  const [head] = items;
  if (head === undefined) {
    throw new Error(`Expected at least one ${what}`);
  }
  return head;
}

/** A defined optional value. */
function present<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what} to be present`);
  }
  return value;
}

function renderScreen(
  pack: LecturePackV2,
  onCitationPress: (target: CitationTarget) => void = noop,
  segmentTimes?: ReadonlyMap<string, number>,
) {
  return render(
    <StudyPackScreen
      pack={toStudyPackView(pack)}
      jobState={{ status: "complete" }}
      onCitationPress={onCitationPress}
      onExport={async () => undefined}
      segmentTimes={segmentTimes}
    />,
  );
}

describe("StudyPackScreen", () => {
  it("renders the three sections and the titles of their lists", async () => {
    const view = await renderScreen(LOCAL_PACK);

    expect(view.getByText("Important")).toBeTruthy();
    expect(view.getByText("Class content")).toBeTruthy();
    expect(view.getByText("Extra")).toBeTruthy();
    expect(view.getByTestId("pack-important")).toBeTruthy();
    expect(view.getByTestId("pack-class-content")).toBeTruthy();
    expect(view.getByTestId("pack-extra")).toBeTruthy();

    expect(view.getByText("Homework")).toBeTruthy();
    expect(view.getByText("Exams")).toBeTruthy();
    expect(view.getByText("Highlighted topics")).toBeTruthy();
    expect(view.getByText("Key points")).toBeTruthy();
  });

  it("shows the important notes with a pill for each date", async () => {
    const homework = single(LOCAL_PACK.important.homework, "homework note");
    const exams = single(LOCAL_PACK.important.exams, "exam note");
    const view = await renderScreen(LOCAL_PACK);

    expect(view.getByText(homework.text)).toBeTruthy();
    expect(
      view.getByText(present(homework.date, "homework date")),
    ).toBeTruthy();
    expect(view.getByText(exams.text)).toBeTruthy();
    expect(view.getByText(present(exams.date, "exam date"))).toBeTruthy();
  });

  it("shows the topic, the summary and the glossary of the class content", async () => {
    const { classContent } = LOCAL_PACK;
    const view = await renderScreen(LOCAL_PACK);

    expect(view.getByText("Topic")).toBeTruthy();
    expect(view.getByText("Summary")).toBeTruthy();
    // The topic is also the first glossary term, so it renders more than once.
    expect(view.getAllByText(classContent.topic).length).toBeGreaterThan(0);
    expect(view.getByText(classContent.summary)).toBeTruthy();

    // A term other than the topic, which the Topic field already shows.
    const term = present(
      classContent.glossary.find(
        (entry) => entry.term !== classContent.topic,
      ),
      "glossary entry other than the topic",
    ).term;
    expect(view.getByText(term)).toBeTruthy();
    expect(view.getByText(TRANSLATION_HINT)).toBeTruthy();
  });

  it("shows Source and sends only the segment id without segment times", async () => {
    const onCitationPress = jest.fn(
      (_target: CitationTarget): void => undefined,
    );
    const homework = single(LOCAL_PACK.important.homework, "homework note");
    const view = await renderScreen(LOCAL_PACK, onCitationPress);

    // Each of the three important notes cites one segment, homework first.
    const section = within(view.getByTestId("pack-important"));
    const citations = section.getAllByLabelText(CITATION_LABEL);
    expect(citations).toHaveLength(3);

    // Without segment times a chip has no time to show.
    const homeworkCitation = present(citations[0], "homework citation");
    expect(within(homeworkCitation).getByText("Source")).toBeTruthy();
    await fireEvent.press(homeworkCitation);

    expect(onCitationPress).toHaveBeenCalledTimes(1);
    expect(onCitationPress).toHaveBeenCalledWith({
      segmentId: single(homework.segmentIds, "cited segment"),
    });
  });

  it("shows the time of a segment that the segment times map names", async () => {
    const onCitationPress = jest.fn(
      (_target: CitationTarget): void => undefined,
    );
    // Two homework notes: the map names the segment of the first and not
    // that of the second.
    const pack: LecturePackV2 = {
      ...LOCAL_PACK,
      important: {
        ...LOCAL_PACK.important,
        homework: [
          {
            id: "homework-1",
            text: "Finish exercise 4.7.",
            segmentIds: ["seg-1"],
          },
          {
            id: "homework-2",
            text: "Read chapter 3.",
            segmentIds: ["seg-2"],
          },
        ],
        exams: [],
        highlighted: [],
      },
    };
    const view = await renderScreen(
      pack,
      onCitationPress,
      new Map([["seg-1", 83_000]]),
    );
    const section = within(view.getByTestId("pack-important"));

    // The chip of seg-1 shows the time of the map and passes it on.
    const timed = section.getByLabelText("Jump to transcript at 01:23");
    expect(within(timed).getByText("01:23")).toBeTruthy();
    await fireEvent.press(timed);
    expect(onCitationPress).toHaveBeenLastCalledWith({
      segmentId: "seg-1",
      startMs: 83_000,
    });

    // The map does not name seg-2, so its chip says Source and passes no time.
    const untimed = section.getByLabelText(CITATION_LABEL);
    expect(within(untimed).getByText("Source")).toBeTruthy();
    await fireEvent.press(untimed);
    expect(onCitationPress).toHaveBeenLastCalledWith({ segmentId: "seg-2" });
  });

  it("shows one chip per entry with the number of the other segments", async () => {
    const { classContent } = LOCAL_PACK;
    const entry = classContent.glossary.find(
      (candidate) =>
        candidate.term !== classContent.topic &&
        candidate.segmentIds.length > 1,
    );
    if (entry === undefined) {
      throw new Error(
        "The lecture fixture has a glossary entry other than the topic that cites several segments.",
      );
    }
    const first = present(entry.segmentIds[0], "first cited segment");
    const others = entry.segmentIds.length - 1;
    const onCitationPress = jest.fn(
      (_target: CitationTarget): void => undefined,
    );
    const view = await renderScreen(LOCAL_PACK, onCitationPress);

    // Every note, key point and glossary entry has one chip, however many
    // segments it cites.
    const entryCount =
      LOCAL_PACK.important.homework.length +
      LOCAL_PACK.important.exams.length +
      LOCAL_PACK.important.highlighted.length +
      classContent.keyPoints.length +
      classContent.glossary.length +
      LOCAL_PACK.extra.length;
    expect(view.getAllByLabelText(/^Jump to transcript/)).toHaveLength(
      entryCount,
    );

    // Without a time the chip says Source, followed by the number of the
    // other segments, and a press goes to the first of them.
    const term = view.getByText(entry.term).parent;
    if (term === null) {
      throw new Error("A glossary entry is rendered inside a view.");
    }
    const citations = within(term);
    const chip = citations.getByLabelText(
      `${CITATION_LABEL}, plus ${others} more segments`,
    );
    expect(within(chip).getByText(`Source +${others}`)).toBeTruthy();
    await fireEvent.press(chip);
    expect(onCitationPress).toHaveBeenCalledWith({ segmentId: first });

    // With the times of the transcript, the chip leads with the time of the
    // first segment and passes it on.
    const startMs = present(
      SEGMENT_TIMES.get(first),
      "start time of the first cited segment",
    );
    const time = formatTimestamp(startMs);
    const timed = await renderScreen(
      LOCAL_PACK,
      onCitationPress,
      SEGMENT_TIMES,
    );
    const timedTerm = timed.getByText(entry.term).parent;
    if (timedTerm === null) {
      throw new Error("A glossary entry is rendered inside a view.");
    }
    const timedChip = within(timedTerm).getByLabelText(
      `Jump to transcript at ${time}, plus ${others} more segments`,
    );
    expect(within(timedChip).getByText(`${time} +${others}`)).toBeTruthy();
    await fireEvent.press(timedChip);
    expect(onCitationPress).toHaveBeenLastCalledWith({
      segmentId: first,
      startMs,
    });
  });

  it("shows the empty texts when the pack has no notes", async () => {
    const emptyPack: LecturePackV2 = {
      ...LECTURE_PACK_V2_FIXTURE,
      important: { homework: [], exams: [], highlighted: [] },
      classContent: {
        ...LECTURE_PACK_V2_FIXTURE.classContent,
        keyPoints: [],
        glossary: [],
      },
      extra: [],
    };
    const view = await renderScreen(emptyPack);

    for (const emptyText of [
      "No homework was mentioned.",
      "No exams were announced.",
      "No highlighted topics were signalled.",
      "No key points were found.",
      "Nothing outside the class content.",
    ]) {
      expect(view.getByText(emptyText)).toBeTruthy();
    }
    expect(view.getByText("No glossary terms were extracted.")).toBeTruthy();
    expect(view.queryByText(TRANSLATION_HINT)).toBeNull();
  });
});

describe("NoteList", () => {
  it("renders one chip per note for every segment the note cites", async () => {
    const onCitationPress = jest.fn(
      (_target: CitationTarget): void => undefined,
    );
    const view = await render(
      <NoteList
        title="Homework"
        notes={[
          {
            id: "homework-1",
            text: "Finish exercise 4.7.",
            date: "next Friday",
            // A segment cited twice is one segment.
            segmentIds: ["seg-1", "seg-2", "seg-1"],
          },
          { id: "homework-2", text: "Read chapter 3.", segmentIds: ["seg-1"] },
        ]}
        emptyText="No homework was mentioned."
        onCitationPress={onCitationPress}
      />,
    );

    expect(view.getByText("Homework")).toBeTruthy();
    expect(view.getByText("next Friday")).toBeTruthy();

    // One chip per note: the first cites two segments, the second one.
    const citations = view.getAllByLabelText(/^Jump to transcript/);
    expect(citations).toHaveLength(2);
    const first = present(citations[0], "citation of the first note");
    expect(within(first).getByText("Source +1")).toBeTruthy();
    expect(
      within(present(citations[1], "citation of the second note")).getByText(
        "Source",
      ),
    ).toBeTruthy();

    // A press goes to the first cited segment and to no other.
    await fireEvent.press(first);
    expect(onCitationPress).toHaveBeenCalledTimes(1);
    expect(onCitationPress).toHaveBeenCalledWith({ segmentId: "seg-1" });
  });

  it("shows the time of the first cited segment and passes it on", async () => {
    const onCitationPress = jest.fn(
      (_target: CitationTarget): void => undefined,
    );
    // The map names the first segment of the first note only.
    const view = await render(
      <NoteList
        notes={[
          {
            id: "homework-1",
            text: "Finish exercise 4.7.",
            segmentIds: ["seg-1", "seg-2"],
          },
          {
            id: "homework-2",
            text: "Read chapter 3.",
            segmentIds: ["seg-3", "seg-1"],
          },
        ]}
        emptyText="No homework was mentioned."
        segmentTimes={new Map([["seg-1", 83_000]])}
        onCitationPress={onCitationPress}
      />,
    );

    // The time of the first segment is followed by the number of the others.
    const timed = view.getByLabelText(
      "Jump to transcript at 01:23, plus 1 more segment",
    );
    expect(within(timed).getByText("01:23 +1")).toBeTruthy();
    await fireEvent.press(timed);
    expect(onCitationPress).toHaveBeenLastCalledWith({
      segmentId: "seg-1",
      startMs: 83_000,
    });

    // The first segment of the second note has no time, although the map
    // names a segment the note cites later.
    const untimed = view.getByLabelText(
      `${CITATION_LABEL}, plus 1 more segment`,
    );
    expect(within(untimed).getByText("Source +1")).toBeTruthy();
    await fireEvent.press(untimed);
    expect(onCitationPress).toHaveBeenLastCalledWith({ segmentId: "seg-3" });
  });
});

describe("GlossaryList", () => {
  it("shows the term and the cloud hint without translations", async () => {
    const glossary = LOCAL_PACK.classContent.glossary;
    const view = await render(
      <GlossaryList glossary={glossary} onCitationPress={noop} />,
    );

    expect(
      view.getByText(first(glossary, "glossary entry").term),
    ).toBeTruthy();
    expect(view.queryByText(/^EN:/)).toBeNull();
    expect(view.queryByText(/^ES:/)).toBeNull();
    expect(view.getByText(TRANSLATION_HINT)).toBeTruthy();
  });

  it("shows only the translations that are present", async () => {
    const view = await render(
      <GlossaryList
        glossary={[
          {
            id: "glossary-1",
            term: "死锁",
            zh: "死锁",
            en: "deadlock",
            segmentIds: ["seg-1"],
          },
          {
            id: "glossary-2",
            term: "安全状态",
            zh: "安全状态",
            en: "safe state",
            es: "estado seguro",
            segmentIds: ["seg-4"],
          },
        ]}
        onCitationPress={noop}
      />,
    );

    expect(view.getByText("EN: deadlock")).toBeTruthy();
    expect(view.getByText("EN: safe state")).toBeTruthy();
    expect(view.getByText("ES: estado seguro")).toBeTruthy();
    expect(view.getAllByText(/^EN:/)).toHaveLength(2);
    expect(view.getAllByText(/^ES:/)).toHaveLength(1);
    expect(view.queryByText(TRANSLATION_HINT)).toBeNull();
  });

  it("renders one chip per entry for every segment the entry cites", async () => {
    const onCitationPress = jest.fn(
      (_target: CitationTarget): void => undefined,
    );
    const view = await render(
      <GlossaryList
        glossary={[
          {
            id: "glossary-1",
            term: "死锁",
            zh: "死锁",
            segmentIds: ["seg-1", "seg-3", "seg-4", "seg-5", "seg-6"],
          },
          {
            id: "glossary-2",
            term: "安全状态",
            zh: "安全状态",
            segmentIds: ["seg-2"],
          },
        ]}
        onCitationPress={onCitationPress}
      />,
    );

    // Five cited segments make one chip, not five.
    expect(view.getAllByLabelText(/^Jump to transcript/)).toHaveLength(2);
    const cited = view.getByLabelText(
      `${CITATION_LABEL}, plus 4 more segments`,
    );
    expect(within(cited).getByText("Source +4")).toBeTruthy();

    // A press goes to the first cited segment and to no other.
    await fireEvent.press(cited);
    expect(onCitationPress).toHaveBeenCalledTimes(1);
    expect(onCitationPress).toHaveBeenCalledWith({ segmentId: "seg-1" });

    // An entry that cites one segment has no number added.
    const single = view.getByLabelText(CITATION_LABEL);
    expect(within(single).getByText("Source")).toBeTruthy();
  });
});

describe("ProvenanceBanner", () => {
  it("renders cloud provenance with the model name", async () => {
    const view = await render(
      <ProvenanceBanner
        provenance={{
          generator: "cloud",
          model: "gpt-test",
          generatedAt: GENERATED_AT,
        }}
      />,
    );

    expect(view.getByText("Cloud study pack")).toBeTruthy();
    expect(view.getByText(/Generated by gpt-test/)).toBeTruthy();
    expect(view.getByLabelText(/Generated in the cloud by gpt-test/)).toBeTruthy();
  });

  it("renders the local extractive variant without cloud copy", async () => {
    const view = await render(
      <ProvenanceBanner
        provenance={{
          generator: "local_extractive",
          generatedAt: GENERATED_AT,
        }}
      />,
    );

    expect(view.getByText("On-device study pack")).toBeTruthy();
    expect(view.queryByText("Cloud study pack")).toBeNull();
    expect(view.getByLabelText(/extractive fallback/)).toBeTruthy();
  });
});

describe("CitationLink", () => {
  it("calls onPress with the segment id and start time", async () => {
    const onPress = jest.fn();
    const view = await render(
      <CitationLink segmentId="seg_2" startMs={83_000} onPress={onPress} />,
    );

    await fireEvent.press(view.getByLabelText("Jump to transcript at 01:23"));
    expect(onPress).toHaveBeenCalledWith({
      segmentId: "seg_2",
      startMs: 83_000,
    });
  });

  it("adds the number of the other segments without changing the target", async () => {
    const onPress = jest.fn();
    const view = await render(
      <CitationLink segmentId="seg_1" additionalCount={2} onPress={onPress} />,
    );

    expect(view.getByText("Source +2")).toBeTruthy();
    await fireEvent.press(
      view.getByLabelText(`${CITATION_LABEL}, plus 2 more segments`),
    );
    expect(onPress).toHaveBeenCalledWith({ segmentId: "seg_1" });
  });
});

describe("ExportButton", () => {
  it("calls onExport and reports success", async () => {
    const onExport = jest.fn(async () => undefined);
    const view = await render(<ExportButton onExport={onExport} />);

    await fireEvent.press(view.getByTestId("export-button"));
    await waitFor(() => expect(view.getByText("Exported")).toBeTruthy());
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it("treats a cancelled share as a non-error", async () => {
    const onExport = jest.fn(async () => {
      throw new ExportCancelledError();
    });
    const view = await render(<ExportButton onExport={onExport} />);

    await fireEvent.press(view.getByTestId("export-button"));
    await waitFor(() =>
      expect(view.getByText("Export cancelled.")).toBeTruthy(),
    );
    expect(view.queryByText("Try export again")).toBeNull();
    expect(view.queryByText(/Could not/i)).toBeNull();
  });
});

/** Packs that `exportStudyPack` must write as LecturePack JSON v2, each with
 * the file name its session gets. */
const EXPORTED_PACKS: readonly [LecturePackV2, string][] = [
  [LECTURE_PACK_V2_FIXTURE, "session-v2-fixture-study-pack.json"],
  [LOCAL_PACK, "sess-fixture-study-pack.json"],
];

describe("exportStudyPack", () => {
  it.each(EXPORTED_PACKS)(
    "serializes LecturePack JSON v2 and passes it to the port",
    async (pack, fileName) => {
      const writes: { name: string; content: string }[] = [];
      const shares: { uri: string; mimeType?: string }[] = [];
      const uri = `file:///cache/${fileName}`;

      const port: ExportPort = {
        async writeTempJson(name, content) {
          writes.push({ name, content });
          return `file:///cache/${name}`;
        },
        async share(sharedUri, opts) {
          shares.push({ uri: sharedUri, mimeType: opts?.mimeType });
        },
      };

      expect(await exportStudyPack(pack, port)).toBe(uri);
      expect(writes).toHaveLength(1);
      expect(writes[0].name).toBe(fileName);

      const content = writes[0].content;
      expect(content.startsWith("{")).toBe(true);
      expect(content).toContain('"schemaVersion": "LecturePack JSON v2"');
      expect(content.endsWith("\n")).toBe(true);
      expect(parseLecturePackV2(content)).toEqual({ ok: true, value: pack });
      expect(shares).toEqual([{ uri, mimeType: "application/json" }]);
    },
  );
});
