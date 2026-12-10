import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import {
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react-native";

import type { LecturePackV2 } from "@/domain/lecturepack-v2";
import { createMemoryRepositories } from "@/domain/memory";
import type { Repositories } from "@/domain/repositories";
import type { Segment, Session } from "@/domain/types";
import { CHINESE_LECTURE_SEGMENTS } from "@/features/study-pack/__tests__/fixtures/lectures";
import { extractLocalPack } from "@/features/study-pack/local-extractive";
import { formatGeneratedAt, formatTimestamp } from "@/features/study-pack-ui";

import SessionScreen from "../session";

const SESSION_ID = "s1";

/**
 * Ids of the two stored segments, in order; every note of the study pack cites
 * one of them.
 */
const SEGMENT_IDS = ["s1-seg-1", "s1-seg-2"] as const;

/** Time between the starts of the two stored lines. */
const LINE_GAP_MS = 60_000;

/** Start time of the stored line at an index. */
function lineStartMs(index: number): number {
  return index * LINE_GAP_MS;
}

/** Accessibility label of the chip that cites a stored line. */
function citationLabel(segmentId: string): string {
  const index = SEGMENT_IDS.findIndex((id) => id === segmentId);
  return `Jump to transcript at ${formatTimestamp(lineStartMs(index))}`;
}

/** The two stored lines of the lecture and their English translations. */
const LINES: readonly (readonly [string, string])[] = [
  [
    "同学们好，今天我们开始学习线性代数。",
    "Hello everyone, today we start learning linear algebra.",
  ],
  ["期中考试定在11月15日。", "The midterm exam is on November 15th."],
];

/** A three-minute lecture that started on a fixed date. */
const STARTED_AT = Date.UTC(2026, 10, 20, 9, 0);
const DURATION_MS = 3 * 60_000;

/** Layout event of a row 120 pt down the scroll content and 40 pt tall. */
const ROW_LAYOUT_EVENT = {
  nativeEvent: { layout: { x: 0, y: 120, width: 300, height: 40 } },
};

const SESSION: Session = {
  id: SESSION_ID,
  title: "Linear algebra",
  startedAt: STARTED_AT,
  durationMs: DURATION_MS,
  status: "stopped",
  platform: "ios",
  asrEngine: "fixture",
  targetLanguage: "en",
  packStatus: "complete",
};

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();

jest.mock("expo-router", () => ({
  Link: ({ children }: { readonly children?: unknown }) => children,
  Stack: { Screen: () => null },
  router: {
    push: (path: unknown) => mockPush(path),
    back: () => mockBack(),
    replace: (path: string) => mockReplace(path),
    canGoBack: () => false,
  },
  useLocalSearchParams: () => ({ sessionId: SESSION_ID, tab: "pack" }),
}));

let mockRepos: Repositories;

jest.mock("@/features/study-pack-ui/saved-repositories", () => ({
  getSavedRepositories: async () => mockRepos,
}));

/**
 * The study pack of the session: the local extractive pack of the Chinese
 * lecture fixture. The segments of the fixture are given the ids of the two
 * stored segments first, so every note cites a line the session saved.
 */
function buildPack(): LecturePackV2 {
  const segments: readonly Segment[] = CHINESE_LECTURE_SEGMENTS.map(
    (segment, index) => ({
      ...segment,
      id: SEGMENT_IDS[index % SEGMENT_IDS.length],
      sessionId: SESSION_ID,
    }),
  );
  return extractLocalPack(
    segments,
    { session: SESSION, language: "zh", targetLanguage: "en" },
    0,
    STARTED_AT + DURATION_MS,
  );
}

/** Fills fresh repositories with the session, its two segments and its pack. */
async function seed(): Promise<{ repos: Repositories; pack: LecturePackV2 }> {
  const repos = createMemoryRepositories();
  const pack = buildPack();
  await repos.sessions.createSession(SESSION);
  for (const [index, segmentId] of SEGMENT_IDS.entries()) {
    const [zh, translation] = LINES[index];
    await repos.segments.upsertSegment({
      id: segmentId,
      sessionId: SESSION_ID,
      index,
      startMs: lineStartMs(index),
      endMs: lineStartMs(index + 1),
      zh,
      confidence: 0.9,
      source: "on_device",
      isFinal: true,
    });
    await repos.translations.upsertTranslation({
      id: `${segmentId}-en`,
      segmentId,
      lang: "en",
      text: translation,
      lane: "mock",
      createdAt: index + 1,
    });
  }
  await repos.studyPacks.savePack({
    sessionId: SESSION_ID,
    schemaVersion: pack.schemaVersion,
    content: pack,
    generator: pack.provenance.generator,
    status: "complete",
    updatedAt: STARTED_AT + DURATION_MS,
  });
  return { repos, pack };
}

/** Opens the saved session and waits until it has loaded. */
async function openSession(): Promise<Awaited<ReturnType<typeof render>>> {
  const view = await render(<SessionScreen />);
  await view.findByTestId("session-tabs");
  return view;
}

describe("SavedSessionScreen", () => {
  let pack: LecturePackV2;

  beforeEach(async () => {
    mockPush.mockClear();
    mockBack.mockClear();
    mockReplace.mockClear();
    const seeded = await seed();
    mockRepos = seeded.repos;
    pack = seeded.pack;
  });

  it("shows the title and the language pair in the header", async () => {
    const view = await openSession();

    expect(view.getByText("Linear algebra")).toBeTruthy();
    expect(
      view.getByText(`${formatGeneratedAt(STARTED_AT)} · 3 min · ZH → EN`),
    ).toBeTruthy();
  });

  it("shows the study pack under the Study pack tab", async () => {
    const view = await openSession();

    expect(view.getByText("Important")).toBeTruthy();
    expect(view.queryByTestId("saved-transcript")).toBeNull();
  });

  it("shows the time of the cited line on a citation chip", async () => {
    const view = await openSession();

    // The second stored line starts one minute into the lecture, so a chip
    // that cites it shows that time instead of a fixed 00:00.
    const chip = view.getAllByLabelText("Jump to transcript at 01:00").at(0);
    if (chip === undefined) {
      throw new Error("The lecture fixture cites the second stored line.");
    }
    expect(within(chip).getByText("01:00")).toBeTruthy();
  });

  it("shows the saved lines under the Transcript tab", async () => {
    const view = await openSession();

    await fireEvent.press(view.getByTestId("tab-transcript"));

    expect(view.queryByTestId("pack-important")).toBeNull();
    for (const [index, segmentId] of SEGMENT_IDS.entries()) {
      const row = view.getByTestId(`transcript-row-${segmentId}`);
      const [zh, translation] = LINES[index];
      expect(within(row).getByText(zh)).toBeTruthy();
      expect(within(row).getByText(translation)).toBeTruthy();
    }
  });

  it("switches to the Transcript tab and focuses the line a citation cites", async () => {
    const view = await openSession();
    const homework = pack.important.homework[0];
    const citedId = homework?.segmentIds[0];
    if (citedId === undefined) {
      throw new Error("The lecture fixture announces homework to cite.");
    }
    // The citation is the one rendered under the homework note.
    const note = view.getByText(homework?.text ?? "").parent;
    if (note === null) {
      throw new Error("The homework note is rendered inside a view.");
    }

    await fireEvent.press(within(note).getByLabelText(citationLabel(citedId)));

    expect(
      view.getByTestId("tab-transcript").props.accessibilityState.selected,
    ).toBe(true);
    expect(view.queryByTestId("pack-important")).toBeNull();
    for (const segmentId of SEGMENT_IDS) {
      expect(view.getByTestId(`transcript-row-${segmentId}`)).toBeTruthy();
    }

    // The cited line is highlighted as soon as its layout is known.
    await fireEvent(
      view.getByTestId(`transcript-row-${citedId}`),
      "layout",
      ROW_LAYOUT_EVENT,
    );
    expect(view.getByTestId(`transcript-row-${citedId}-focused`)).toBeTruthy();
  });

  it("deletes the session after a confirmation and leaves the screen", async () => {
    const view = await openSession();

    await fireEvent.press(view.getByTestId("session-delete"));
    const confirmation = await view.findByTestId("session-delete-confirm");
    await fireEvent.press(
      within(confirmation).getByTestId("session-delete-confirm-delete"),
    );

    // The mocked router cannot go back, so the screen replaces itself with
    // the list of saved sessions.
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/recordit/saved");
    });
    expect(mockBack).not.toHaveBeenCalled();
    expect(await mockRepos.sessions.getSession(SESSION_ID)).toBeNull();
    expect(await mockRepos.segments.listSegments(SESSION_ID)).toEqual([]);
  });
});
