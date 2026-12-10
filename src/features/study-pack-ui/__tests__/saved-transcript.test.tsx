import { describe, expect, it, jest } from "@jest/globals";
import {
  act,
  fireEvent,
  render,
  within,
  type RenderResult,
} from "@testing-library/react-native";

import type { TranscriptRow } from "@/features/session-ui/types";

import {
  SavedTranscript,
  type SavedTranscriptProps,
} from "../components/SavedTranscript";

/** Layout event of a row 120 pt down the scroll content and 40 pt tall. */
const ROW_LAYOUT_EVENT = {
  nativeEvent: { layout: { x: 0, y: 120, width: 300, height: 40 } },
};

/** Three saved lines; the middle one was saved without a translation. */
const ROWS: readonly TranscriptRow[] = [
  {
    id: "seg-1",
    startMs: 0,
    zh: "今天我们讲死锁。",
    translation: "Today we are talking about deadlocks.",
    translationLane: "cloud",
    status: "final",
  },
  { id: "seg-2", startMs: 83_000, zh: "什么是安全状态？", status: "final" },
  {
    id: "seg-3",
    startMs: 125_500,
    zh: "请翻到第四十七页。",
    translation: "Please turn to page 47.",
    translationLane: "on_device",
    status: "final",
  },
];

/**
 * The component's scroll seam: what a test hands it in place of the
 * ScrollView's own `scrollTo`.
 */
type ScrollController = NonNullable<SavedTranscriptProps["scrollController"]>;

/** What `renderWithScrollSpy` hands back to a test. */
interface ScrollSpyRender {
  readonly view: RenderResult;
  /** Records every focus scroll. */
  readonly scrollTo: jest.Mock<ScrollController["scrollTo"]>;
  /** Pass to every rerender, so the component keeps one stable seam. */
  readonly scrollController: ScrollController;
}

/**
 * Renders the transcript with a mock standing in for the ScrollView's own
 * `scrollTo`, so a test can assert on where the focus scrolls.
 */
async function renderWithScrollSpy(
  props: SavedTranscriptProps,
): Promise<ScrollSpyRender> {
  const scrollTo = jest.fn<ScrollController["scrollTo"]>();
  const scrollController: ScrollController = { scrollTo };
  const view = await render(
    <SavedTranscript {...props} scrollController={scrollController} />,
  );
  return { view, scrollTo, scrollController };
}

describe("SavedTranscript", () => {
  it("renders each row with its time, original text and translation", async () => {
    const view = await render(<SavedTranscript rows={ROWS} />);

    expect(view.getByText("00:00")).toBeTruthy();
    expect(view.getByText("今天我们讲死锁。")).toBeTruthy();
    expect(view.getByText("Today we are talking about deadlocks.")).toBeTruthy();
    expect(view.getByText("01:23")).toBeTruthy();
    expect(view.getByText("什么是安全状态？")).toBeTruthy();
    expect(view.getByText("02:05")).toBeTruthy();
    expect(view.getByText("请翻到第四十七页。")).toBeTruthy();
    expect(view.getByText("Please turn to page 47.")).toBeTruthy();
  });

  it("leaves out the translation line of a row without one", async () => {
    const view = await render(<SavedTranscript rows={ROWS} />);
    const row = view.getByTestId("transcript-row-seg-2");

    expect(within(row).getByText("什么是安全状态？")).toBeTruthy();
    // Only the time and the original text are rendered for this row.
    expect(within(row).getAllByText(/./)).toHaveLength(2);
  });

  it("shows the empty text without rows", async () => {
    const view = await render(<SavedTranscript rows={[]} />);

    expect(
      view.getByText("No transcript was saved for this session."),
    ).toBeTruthy();

    await view.rerender(
      <SavedTranscript rows={[]} emptyText="Nothing was said." />,
    );
    expect(view.getByText("Nothing was said.")).toBeTruthy();
    expect(
      view.queryByText("No transcript was saved for this session."),
    ).toBeNull();
  });

  it("gives every row its test id", async () => {
    const view = await render(<SavedTranscript rows={ROWS} />);

    for (const row of ROWS) {
      expect(view.getByTestId(`transcript-row-${row.id}`)).toBeTruthy();
    }
    expect(view.getAllByTestId(/^transcript-row-/)).toHaveLength(ROWS.length);
  });

  it("scrolls to a focused row once its layout is known and highlights it", async () => {
    const { view, scrollTo, scrollController } = await renderWithScrollSpy({
      rows: ROWS,
    });

    await view.rerender(
      <SavedTranscript
        rows={ROWS}
        focusSegmentId="seg-2"
        scrollController={scrollController}
      />,
    );
    expect(scrollTo).not.toHaveBeenCalled();
    expect(view.queryByTestId("transcript-row-seg-2-focused")).toBeNull();

    await fireEvent(
      view.getByTestId("transcript-row-seg-2"),
      "layout",
      ROW_LAYOUT_EVENT,
    );

    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 96, animated: true });
    expect(view.getByTestId("transcript-row-seg-2-focused")).toBeTruthy();
    expect(view.queryByTestId("transcript-row-seg-2")).toBeNull();
  });

  it("focuses a row whose layout is already known", async () => {
    const { view, scrollTo, scrollController } = await renderWithScrollSpy({
      rows: ROWS,
    });

    // The row sits above the top inset, so the scroll offset stays at zero.
    await fireEvent(view.getByTestId("transcript-row-seg-1"), "layout", {
      nativeEvent: { layout: { x: 0, y: 10, width: 300, height: 40 } },
    });
    await view.rerender(
      <SavedTranscript
        rows={ROWS}
        focusSegmentId="seg-1"
        scrollController={scrollController}
      />,
    );

    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
    expect(view.getByTestId("transcript-row-seg-1-focused")).toBeTruthy();
  });

  it("does not scroll or highlight for a segment that has no row", async () => {
    const { view, scrollTo, scrollController } = await renderWithScrollSpy({
      rows: ROWS,
    });

    await view.rerender(
      <SavedTranscript
        rows={ROWS}
        focusSegmentId="seg-404"
        scrollController={scrollController}
      />,
    );
    await fireEvent(
      view.getByTestId("transcript-row-seg-1"),
      "layout",
      ROW_LAYOUT_EVENT,
    );

    expect(scrollTo).not.toHaveBeenCalled();
    expect(view.queryByTestId(/^transcript-row-.*-focused$/)).toBeNull();
  });

  it("removes the highlight after two seconds", async () => {
    jest.useFakeTimers();
    try {
      const { view } = await renderWithScrollSpy({
        rows: ROWS,
        focusSegmentId: "seg-1",
      });

      await fireEvent(
        view.getByTestId("transcript-row-seg-1"),
        "layout",
        ROW_LAYOUT_EVENT,
      );
      expect(view.getByTestId("transcript-row-seg-1-focused")).toBeTruthy();

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_999);
      });
      expect(view.getByTestId("transcript-row-seg-1-focused")).toBeTruthy();

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1);
      });
      expect(view.queryByTestId("transcript-row-seg-1-focused")).toBeNull();
      expect(view.getByTestId("transcript-row-seg-1")).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});
