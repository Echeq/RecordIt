import { tr, useUiLanguage } from "@/features/recordit/i18n";
import type { JSX } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { RecorderStatus } from "@/features/recorder";
import {
  colors,
  radii,
  shadow,
  spacing,
  typography} from "@/ui";

export interface RecordingIndicatorProps {
  readonly status: RecorderStatus;
  readonly elapsedMs: number;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onStop: () => void;
  /** Disables the controls while a transition is in flight. */
  readonly busy?: boolean;
}

const LABELS: Record<RecorderStatus, string> = {
  idle: "Idle",
  consent_pending: "Consent pending",
  armed: "Armed",
  recording: "Recording",
  paused: "Paused",
  stopping: "Stopping",
  stopped: "Stopped",
  error: "Error",
};

/** Formats elapsed milliseconds as `mm:ss`. */
export function formatElapsed(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Always-visible recording bar.
 *
 * It stays mounted in every recorder state, including paused, so the learner
 * can never lose sight of an active microphone.
 */
export function RecordingIndicator({
  status,
  elapsedMs,
  onPause,
  onResume,
  onStop,
  busy = false,
}: RecordingIndicatorProps): JSX.Element {
  useUiLanguage();
  const label = LABELS[status];
  const isRecording = status === "recording";
  const isPaused = status === "paused";
  const canControl = (isRecording || isPaused) && !busy;
  const time = formatElapsed(elapsedMs);

  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={tr(`Recording status: ${label}. Elapsed time ${time}.`)}
      testID="recording-indicator"
      style={styles.card}
    >
      <View style={styles.statusRow}>
        <View style={styles.dotWrap}>
          <View
            style={[
              styles.halo,
              isRecording && styles.haloRecording,
              isPaused && styles.haloPaused,
            ]}
          />
          <View
            style={[
              styles.dot,
              isRecording && styles.dotRecording,
              isPaused && styles.dotPaused,
            ]}
          />
        </View>
        <Text style={styles.label} testID="recording-label">
          {tr(label)}
        </Text>
      </View>

      <Text style={styles.time} testID="recording-elapsed">
        {time}
      </Text>

      <View style={styles.controls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr(isPaused ? "Resume recording" : "Pause recording")}
          accessibilityState={{ disabled: !canControl }}
          disabled={!canControl}
          testID="recording-toggle"
          onPress={isPaused ? onResume : onPause}
          style={({ pressed }) => [
            styles.control,
            styles.controlSecondary,
            !canControl && styles.controlDisabled,
            pressed && canControl ? styles.pressed : undefined,
          ]}
        >
          <Text
            style={[
              styles.controlLabel,
              styles.controlLabelSecondary,
              !canControl && styles.controlLabelDisabled,
            ]}
          >
            {tr(isPaused ? "Resume" : "Pause")}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("Stop recording")}
          accessibilityState={{ disabled: !canControl }}
          disabled={!canControl}
          testID="recording-stop"
          onPress={onStop}
          style={({ pressed }) => [
            styles.control,
            styles.controlPrimary,
            !canControl && styles.controlDisabled,
            pressed && canControl ? styles.pressed : undefined,
          ]}
        >
          <Text
            style={[
              styles.controlLabel,
              styles.controlLabelPrimary,
              !canControl && styles.controlLabelDisabled,
            ]}
          >
            {tr("Stop")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    ...shadow,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    gap: spacing.md,
    padding: spacing.lg,
  },
  statusRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.sm,
  },
  dotWrap: {
    alignItems: "center",
    height: 20,
    justifyContent: "center",
    width: 20,
  },
  halo: {
    backgroundColor: colors.coralSurface,
    borderRadius: radii.full,
    height: 20,
    opacity: 0.9,
    position: "absolute",
    width: 20,
  },
  haloRecording: {
    backgroundColor: colors.coralSurface,
  },
  haloPaused: {
    backgroundColor: colors.peachSurface,
  },
  dot: {
    backgroundColor: colors.textTertiary,
    borderRadius: radii.full,
    height: 10,
    width: 10,
  },
  dotRecording: {
    backgroundColor: colors.danger,
  },
  dotPaused: {
    backgroundColor: colors.peach,
  },
  label: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  time: {
    ...typography.largeTitle,
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
    letterSpacing: 1,
  },
  controls: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  control: {
    alignItems: "center",
    borderRadius: radii.pill,
    flex: 1,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: spacing.lg,
  },
  controlSecondary: {
    borderColor: colors.coral,
    borderWidth: 1.5,
  },
  controlPrimary: {
    backgroundColor: colors.coral,
  },
  controlDisabled: {
    opacity: 0.4,
  },
  controlLabel: {
    ...typography.headline,
    fontSize: 15,
    lineHeight: 20,
  },
  controlLabelSecondary: {
    color: colors.coral,
  },
  controlLabelPrimary: {
    color: colors.onCoral,
  },
  controlLabelDisabled: {
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.75,
  },
});
