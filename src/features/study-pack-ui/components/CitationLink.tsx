import { Pressable, StyleSheet, Text } from "react-native";

import { formatTimestamp } from "../format";
import type { CitationTarget } from "../types";

export interface CitationLinkProps {
  readonly segmentId: string;
  readonly startMs: number;
  readonly onPress: (target: CitationTarget) => void;
}

/** Timestamp chip that deep-links to a transcript segment. */
export function CitationLink({
  segmentId,
  startMs,
  onPress,
}: CitationLinkProps) {
  const label = formatTimestamp(startMs);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Jump to transcript at ${label}`}
      accessibilityHint="Opens the live session transcript at this moment."
      onPress={() => onPress({ segmentId, startMs })}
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
    backgroundColor: "#e0f2fe",
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  text: {
    color: "#0369a1",
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  pressed: {
    opacity: 0.65,
  },
});
