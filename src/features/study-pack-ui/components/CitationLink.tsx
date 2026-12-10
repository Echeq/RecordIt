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
  readonly onPress: (target: CitationTarget) => void;
}

/**
 * Citation chip that deep-links to a transcript segment.
 *
 * The chip shows the time of the segment when it is known. Without a time it
 * says `Source`, so it never shows a time that is not real.
 */
export function CitationLink({
  segmentId,
  startMs,
  onPress,
}: CitationLinkProps) {
  const label =
    startMs === undefined ? SOURCE_LABEL : formatTimestamp(startMs);
  const target: CitationTarget =
    startMs === undefined ? { segmentId } : { segmentId, startMs };

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={
        startMs === undefined
          ? SOURCE_ACCESSIBILITY_LABEL
          : `Jump to transcript at ${label}`
      }
      accessibilityHint="Opens the live session transcript at this moment."
      onPress={() => onPress(target)}
      hitSlop={8}
      style={({ pressed }) => [styles.link, pressed && styles.pressed]}
    >
      <Text style={styles.text}>{label}</Text>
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
