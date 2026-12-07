import { Pressable, StyleSheet, Text, View } from "react-native";

import type { JobStateView } from "../types";

export interface JobStateProps {
  readonly state: JobStateView;
  readonly onRetry?: () => void;
}

/** Queued, running, complete and failed states for pack generation. */
export function JobState({ state, onRetry }: JobStateProps) {
  if (state.status === "complete") {
    return (
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel="Study pack generation complete"
        style={[styles.card, styles.complete]}
      >
        <Text style={[styles.title, styles.completeText]}>Study pack ready</Text>
        <Text style={styles.detail}>
          Summary, glossary, dates, flashcards, quiz and off-topic notes are
          ready to review.
        </Text>
      </View>
    );
  }

  if (state.status === "failed") {
    return (
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={`Study pack generation failed. ${
          state.error ?? "Unknown error."
        }`}
        style={[styles.card, styles.failed]}
      >
        <Text style={[styles.title, styles.failedText]}>
          Study pack generation failed
        </Text>
        <Text style={styles.detail}>
          {state.error ?? "The pack could not be generated."}
        </Text>
        {onRetry !== undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry study pack generation"
            onPress={onRetry}
            style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
          >
            <Text style={styles.retryText}>Retry</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const running = state.status === "running";
  const total = state.total;
  const done = state.done ?? 0;
  const hasProgress = running && total !== undefined && total > 0;
  const progressLabel = hasProgress
    ? `${Math.min(done, total)} of ${total} chunks`
    : running
      ? "Starting the first chunk"
      : "Waiting to start";

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`Study pack ${state.status}. ${progressLabel}.`}
      style={[styles.card, styles.pending]}
    >
      <Text style={[styles.title, styles.pendingText]}>
        {running ? "Generating study pack" : "Study pack queued"}
      </Text>
      <Text style={styles.detail}>
        {running
          ? `Summarising the transcript in chunks. ${progressLabel}.`
          : "The pack will start as soon as the device is ready."}
      </Text>
      {hasProgress ? (
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Study pack generation progress"
          accessibilityValue={{ min: 0, max: total, now: Math.min(done, total) }}
          style={styles.track}
        >
          <View
            style={[
              styles.fill,
              { width: `${Math.round((Math.min(done, total) / total) * 100)}%` },
            ]}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    gap: 5,
    padding: 12,
  },
  pending: {
    backgroundColor: "#fffbeb",
    borderColor: "#fde68a",
  },
  pendingText: {
    color: "#92400e",
  },
  complete: {
    backgroundColor: "#f0fdf4",
    borderColor: "#bbf7d0",
  },
  completeText: {
    color: "#166534",
  },
  failed: {
    backgroundColor: "#fef2f2",
    borderColor: "#fecaca",
  },
  failedText: {
    color: "#991b1b",
  },
  title: {
    fontSize: 14,
    fontWeight: "800",
  },
  detail: {
    color: "#475569",
    fontSize: 12,
    lineHeight: 17,
  },
  track: {
    backgroundColor: "#fef3c7",
    borderRadius: 4,
    height: 6,
    overflow: "hidden",
  },
  fill: {
    backgroundColor: "#f59e0b",
    height: 6,
  },
  retry: {
    alignSelf: "flex-start",
    backgroundColor: "#dc2626",
    borderRadius: 8,
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  retryText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
});
