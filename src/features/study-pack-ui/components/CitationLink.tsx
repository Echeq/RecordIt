import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { Pressable, StyleSheet, Text } from "react-native";

import { colors, radii, spacing, typography } from "@/ui";

import { formatTimestamp } from "../format";
import type { CitationTarget } from "../types";

/** Text of a citation whose segment time is unknown. */
const SOURCE_LABEL = "Source";

/** Accessibility label of a citation whose segment time is unknown. */
const SOURCE_ACCESSIBILITY_LABEL = "Jump to transcript source";

export interface CitationLinkProps {
  readonly segmentId: string;
  /** Start of the cited segment; absent when its transcript is not loaded. */
  readonly startMs?: number;
  /**
   * Segments the entry cites besides this one. The label ends with ` +N`
   * for them, so one chip can stand for every segment an entry cites.
   */
  readonly additionalCount?: number;
  readonly onPress: (target: CitationTarget) => void;
}

/**
 * What the chip announces: where a press goes, and how many further segments
 * the entry cites when it cites more than the one of the chip.
 */
function accessibilityLabel(
  startMs: number | undefined,
  additionalCount: number,
): string {
  const destination =
    startMs === undefined
      ? SOURCE_ACCESSIBILITY_LABEL
      : `Jump to transcript at ${formatTimestamp(startMs)}`;
  if (additionalCount <= 0) {
    return destination;
  }
  const segments = additionalCount === 1 ? "segment" : "segments";
  return `${destination}, plus ${additionalCount} more ${segments}`;
}

/**
 * Citation chip that deep-links to a transcript segment.
 *
 * The chip shows the time of the segment when it is known. Without a time it
 * says `Source`, so it never shows a time that is not real. When the entry
 * cites further segments, ` +N` with their number follows, as in `01:23 +2`
 * or `Source +5`; a press still goes to the segment of the chip.
 */
export function CitationLink({
  segmentId,
  startMs,
  additionalCount = 0,
  onPress,
}: CitationLinkProps) {
  useUiLanguage();
  const time = startMs === undefined ? SOURCE_LABEL : formatTimestamp(startMs);
  const label = additionalCount > 0 ? `${time} +${additionalCount}` : time;
  const target: CitationTarget =
    startMs === undefined ? { segmentId } : { segmentId, startMs };

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={tr(accessibilityLabel(startMs, additionalCount))}
      accessibilityHint="Opens the live session transcript at this moment."
      onPress={() => onPress(target)}
      hitSlop={8}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <Text style={styles.text}>{tr(label)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: {
    alignSelf: "flex-start",
    backgroundColor: colors.coralSurface,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  text: {
    ...typography.caption,
    color: colors.coralPressed,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  pressed: {
    opacity: 0.65,
  },
});
