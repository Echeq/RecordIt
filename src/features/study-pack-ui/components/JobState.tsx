import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, typography } from "@/ui";

import type { JobStateView } from "../types";

export interface JobStateProps {
  readonly state: JobStateView;
  readonly onRetry?: () => void;
}

/** Queued, running, complete and failed states for pack generation. */
export function JobState({ state, onRetry }: JobStateProps) {
  useUiLanguage();
  if (state.status === "complete") {
    return (
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={tr("Study pack generation complete")}
        style={[styles.card, styles.complete]}
      >
        <Text style={[styles.title, styles.completeText]}>{tr("Study pack ready")}</Text>
        <Text style={styles.detail}>
          {tr("Important information, class content and extra notes are ready to review.")}</Text>
      </View>
    );
  }

  if (state.status === "failed") {
    return (
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={tr(`Study pack generation failed. ${
          state.error ?? "Unknown error."
        }`)}
        style={[styles.card, styles.failed]}
      >
        <Text style={[styles.title, styles.failedText]}>
          {tr("Study pack generation failed")}</Text>
        <Text style={styles.detail}>
          {state.error ?? "The pack could not be generated."}
        </Text>
        {onRetry !== undefined ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("Retry study pack generation")}
            onPress={onRetry}
            style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
          >
            <Text style={styles.retryText}>{tr("Retry")}</Text>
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
      accessibilityLabel={tr(`Study pack ${state.status}. ${progressLabel}.`)}
      style={[styles.card, styles.pending]}
    >
      <Text style={[styles.title, styles.pendingText]}>
        {tr(running ? "Generating study pack" : "Study pack queued")}
      </Text>
      <Text style={styles.detail}>
        {tr(running
          ? `Summarising the transcript in chunks. ${progressLabel}.`
          : "The pack will start as soon as the device is ready.")}
      </Text>
      {hasProgress ? (
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={tr("Study pack generation progress")}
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
    borderRadius: radii.md,
    borderWidth: 1,
    gap: spacing.xs,
    padding: spacing.md,
  },
  pending: {
    backgroundColor: colors.peachSurface,
    borderColor: colors.peachSurface,
  },
  pendingText: {
    color: colors.peach,
  },
  complete: {
    backgroundColor: colors.mintSurface,
    borderColor: colors.mintSurface,
  },
  completeText: {
    color: colors.success,
  },
  failed: {
    backgroundColor: colors.coralSurface,
    borderColor: colors.coralSurface,
  },
  failedText: {
    color: colors.danger,
  },
  title: {
    ...typography.headline,
    fontSize: 15,
    lineHeight: 20,
  },
  detail: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  track: {
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    height: 6,
    overflow: "hidden",
  },
  fill: {
    backgroundColor: colors.peach,
    height: 6,
  },
  retry: {
    alignSelf: "flex-start",
    backgroundColor: colors.coral,
    borderRadius: radii.sm,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm - 1,
  },
  retryText: {
    ...typography.caption,
    color: colors.onCoral,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
});
