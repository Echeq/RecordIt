import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from "react-native";

import { formatTimestamp } from "@/features/session-ui";
import type { TranscriptRow } from "@/features/session-ui/types";
import { colors, radii, spacing, typography } from "@/ui";

export interface SavedTranscriptProps {
  readonly rows: readonly TranscriptRow[];
  /** Segment id of the line to scroll to and highlight; changes re-trigger the focus. */
  readonly focusSegmentId?: string;
  readonly emptyText?: string;
  /** Replaces the ScrollView's own `scrollTo`, for tests. */
  readonly scrollController?: {
    scrollTo(args: { y: number; animated?: boolean }): void;
  };
}

/** Shown when the session saved no transcript and no other text is given. */
const DEFAULT_EMPTY_TEXT = "No transcript was saved for this session.";

/** Space kept above a focused line so it does not sit flush against the top edge. */
const FOCUS_TOP_INSET = 24;

/** How long a focused line keeps its highlight, in milliseconds. */
const FOCUS_HIGHLIGHT_MS = 2_000;

/** Vertical position and height of a row inside the scroll content. */
interface RowLayout {
  readonly y: number;
  readonly height: number;
}

/** `testID` of a row; the focused variant replaces it while the row is highlighted. */
function rowTestID(rowId: string, focused: boolean): string {
  return `transcript-row-${rowId}${focused ? "-focused" : ""}`;
}

/**
 * Read-only transcript of a saved session, one line per row: its time on the
 * left, the original text and, when saved, the translation underneath.
 *
 * Setting or changing `focusSegmentId` scrolls to that line and highlights it
 * for two seconds. A line that has not reported its layout yet is focused as
 * soon as it does.
 */
export function SavedTranscript({
  rows,
  focusSegmentId,
  emptyText,
  scrollController,
}: SavedTranscriptProps) {
  useUiLanguage();
  const scrollRef = useRef<ScrollViewInstance>(null);
  /** Layout of every row, keyed by row id, filled in as each row reports it. */
  const layouts = useRef(new Map<string, RowLayout>());
  /** Id of the row to focus as soon as it reports its layout. */
  const pendingFocus = useRef<string | undefined>(undefined);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [focusedId, setFocusedId] = useState<string | undefined>(undefined);

  /** Scrolls a row with a known layout into view and highlights it. */
  const applyFocus = useCallback(
    (rowId: string, layout: RowLayout): void => {
      pendingFocus.current = undefined;
      const scrollArgs = {
        y: Math.max(0, layout.y - FOCUS_TOP_INSET),
        animated: true,
      };
      if (scrollController === undefined) {
        scrollRef.current?.scrollTo(scrollArgs);
      } else {
        scrollController.scrollTo(scrollArgs);
      }
      setFocusedId(rowId);
      if (highlightTimer.current !== null) {
        clearTimeout(highlightTimer.current);
      }
      highlightTimer.current = setTimeout(
        () => setFocusedId(undefined),
        FOCUS_HIGHLIGHT_MS,
      );
    },
    [scrollController],
  );

  useEffect(() => {
    if (focusSegmentId === undefined) {
      return;
    }
    const layout = layouts.current.get(focusSegmentId);
    if (layout === undefined) {
      // The row is not laid out yet; its onLayout applies the focus.
      pendingFocus.current = focusSegmentId;
      return;
    }
    applyFocus(focusSegmentId, layout);
  }, [focusSegmentId, applyFocus]);

  useEffect(
    () => () => {
      if (highlightTimer.current !== null) {
        clearTimeout(highlightTimer.current);
      }
    },
    [],
  );

  const handleRowLayout = useCallback(
    (rowId: string, event: LayoutChangeEvent): void => {
      const { y, height } = event.nativeEvent.layout;
      layouts.current.set(rowId, { y, height });
      if (pendingFocus.current === rowId) {
        applyFocus(rowId, { y, height });
      }
    },
    [applyFocus],
  );

  if (rows.length === 0) {
    return <Text style={styles.empty}>{tr(emptyText ?? DEFAULT_EMPTY_TEXT)}</Text>;
  }

  return (
    <ScrollView ref={scrollRef} testID="saved-transcript" contentContainerStyle={styles.list}>
      {rows.map((row) => {
        const focused = row.id === focusedId;
        return (
          <View
            key={row.id}
            testID={rowTestID(row.id, focused)}
            style={[styles.row, focused && styles.rowFocused]}
            onLayout={(event) => handleRowLayout(row.id, event)}
          >
            <Text style={styles.time}>{formatTimestamp(row.startMs)}</Text>
            <View style={styles.lines}>
              <Text selectable style={styles.zh}>
                {row.zh}
              </Text>
              {row.translation !== undefined ? (
                <Text selectable style={styles.translation}>
                  {row.translation}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.xs,
    paddingBottom: spacing.xxl,
    paddingTop: spacing.xs,
  },
  empty: {
    ...typography.body,
    color: colors.textSecondary,
  },
  row: {
    borderRadius: radii.sm,
    flexDirection: "row",
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  rowFocused: {
    backgroundColor: colors.coralSurface,
  },
  time: {
    ...typography.caption,
    color: colors.textSecondary,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
    minWidth: 44,
  },
  lines: {
    flex: 1,
    gap: spacing.xs,
  },
  zh: {
    ...typography.body,
    color: colors.textPrimary,
  },
  translation: {
    ...typography.caption,
    color: colors.textSecondary,
  },
});
