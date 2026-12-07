import type { JSX } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { RecorderStatus } from "@/features/recorder";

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
  const label = LABELS[status];
  const isRecording = status === "recording";
  const isPaused = status === "paused";
  const canControl = (isRecording || isPaused) && !busy;
  const time = formatElapsed(elapsedMs);

  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={`Recording status: ${label}. Elapsed time ${time}.`}
      testID="recording-indicator"
      style={styles.bar}
    >
      <View
        style={[
          styles.dot,
          isRecording && styles.dotRecording,
          isPaused && styles.dotPaused,
        ]}
      />
      <View style={styles.textBlock}>
        <Text style={styles.label} testID="recording-label">
          {label}
        </Text>
        <Text style={styles.time} testID="recording-elapsed">
          {time}
        </Text>
      </View>

      <View style={styles.controls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isPaused ? "Resume recording" : "Pause recording"}
          accessibilityState={{ disabled: !canControl }}
          disabled={!canControl}
          testID="recording-toggle"
          onPress={isPaused ? onResume : onPause}
          style={({ pressed }) => [
            styles.control,
            !canControl && styles.controlDisabled,
            pressed && canControl ? styles.pressed : undefined,
          ]}
        >
          <Text
            style={[
              styles.controlLabel,
              !canControl && styles.controlLabelDisabled,
            ]}
          >
            {isPaused ? "Resume" : "Pause"}
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Stop recording"
          accessibilityState={{ disabled: !canControl }}
          disabled={!canControl}
          testID="recording-stop"
          onPress={onStop}
          style={({ pressed }) => [
            styles.control,
            styles.stop,
            !canControl && styles.controlDisabled,
            pressed && canControl ? styles.pressed : undefined,
          ]}
        >
          <Text
            style={[
              styles.controlLabel,
              styles.stopLabel,
              !canControl && styles.controlLabelDisabled,
            ]}
          >
            Stop
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: "center",
    backgroundColor: "#0f172a",
    borderRadius: 16,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  dot: {
    backgroundColor: "#64748b",
    borderRadius: 6,
    height: 12,
    width: 12,
  },
  dotRecording: {
    backgroundColor: "#ef4444",
  },
  dotPaused: {
    backgroundColor: "#f59e0b",
  },
  textBlock: {
    flex: 1,
    gap: 1,
  },
  label: {
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "700",
  },
  time: {
    color: "#94a3b8",
    fontVariant: ["tabular-nums"],
    fontSize: 13,
  },
  controls: {
    flexDirection: "row",
    gap: 8,
  },
  control: {
    backgroundColor: "#1e293b",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  controlDisabled: {
    backgroundColor: "#172033",
  },
  controlLabel: {
    color: "#e2e8f0",
    fontSize: 13,
    fontWeight: "700",
  },
  controlLabelDisabled: {
    color: "#475569",
  },
  stop: {
    backgroundColor: "#7f1d1d",
  },
  stopLabel: {
    color: "#fecaca",
  },
  pressed: {
    opacity: 0.7,
  },
});
