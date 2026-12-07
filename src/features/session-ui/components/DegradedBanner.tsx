import type { JSX } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { DegradedReason } from "../types";

export interface DegradedBannerProps {
  readonly reason: DegradedReason;
  /** Invoked when the learner taps the suggested action. */
  readonly onAction?: (reason: DegradedReason) => void;
  /** Invoked by the "Dismiss" action on a recovered banner. */
  readonly onDismiss?: () => void;
}

interface Copy {
  readonly title: string;
  readonly body: string;
  readonly action: string;
}

const COPY: Record<DegradedReason, Copy> = {
  asr_unavailable: {
    title: "Speech recognition is unavailable",
    body: "Chinese transcription cannot start on this device. Check microphone and speech permissions, or update the app.",
    action: "Open settings",
  },
  translation_model_missing: {
    title: "On-device translation is not ready",
    body: "The Chinese translation model is missing. Use cloud translation if you consented, or download the model in settings.",
    action: "Use cloud translation",
  },
  cloud_consent_denied: {
    title: "Cloud translation is off",
    body: "Cloud translation needs your explicit consent. You can keep the on-device lane, or enable cloud translation for this session.",
    action: "Enable cloud translation",
  },
  offline: {
    title: "You are offline",
    body: "On-device transcription and translation keep working. Cloud translation and summaries resume when you reconnect.",
    action: "Retry when online",
  },
  recovered: {
    title: "Recording recovered",
    body: "The recording was restored after an interruption. Check the elapsed time and continue, or stop the session.",
    action: "Dismiss",
  },
  recorder_error: {
    title: "Recording stopped unexpectedly",
    body: "The microphone or audio file reported an error. The saved part of the session is still available.",
    action: "Open settings",
  },
};

/**
 * Explicit degraded-state banner.
 *
 * Every `DegradedReason` maps to one plain-English message and one action so
 * the learner always knows what is reduced and what to do next.
 */
export function DegradedBanner({
  reason,
  onAction,
  onDismiss,
}: DegradedBannerProps): JSX.Element {
  const copy = COPY[reason];
  const isRecovered = reason === "recovered";

  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel={`${copy.title}. ${copy.body}`}
      testID="degraded-banner"
      style={styles.banner}
    >
      <View style={styles.textBlock}>
        <Text style={styles.title}>{copy.title}</Text>
        <Text style={styles.body}>{copy.body}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copy.action}
        testID="degraded-action"
        onPress={() => {
          if (isRecovered) {
            onDismiss?.();
            return;
          }
          onAction?.(reason);
        }}
        style={({ pressed }) => [styles.action, pressed && styles.pressed]}
      >
        <Text style={styles.actionLabel}>{copy.action}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: "#fffbeb",
    borderColor: "#f59e0b",
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
    padding: 14,
  },
  textBlock: {
    gap: 3,
  },
  title: {
    color: "#78350f",
    fontSize: 15,
    fontWeight: "700",
  },
  body: {
    color: "#92400e",
    fontSize: 13,
    lineHeight: 19,
  },
  action: {
    alignSelf: "flex-start",
    backgroundColor: "#f59e0b",
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  actionLabel: {
    color: "#451a03",
    fontSize: 13,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
});
