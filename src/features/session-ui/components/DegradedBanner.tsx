import { tr, useUiLanguage } from "@/features/recordit/i18n";
import type { JSX } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import {
  IconTile,
  colors,
  radii,
  spacing,
  typography} from "@/ui";

import type { DegradedReason } from "../types";

export interface DegradedBannerProps {
  readonly reason: DegradedReason;
  /** Invoked when the learner taps the suggested action. */
  readonly onAction?: (reason: DegradedReason) => void;
  /** Invoked by the "Dismiss" action on a recovered banner. */
  readonly onDismiss?: () => void;
  /**
   * The real failure message behind a generic banner. Rendered as a small
   * caption for `recorder_error` and `asr_unavailable` so the cause stays
   * visible and copyable.
   */
  readonly detail?: string;
}

interface Copy {
  readonly title: string;
  readonly body: string;
  readonly action: string;
}

const COPY: Record<DegradedReason, Copy> = {
  asr_unavailable: {
    title: "Transcription unavailable",
    body: "Check microphone permissions or open RecordIt Settings.",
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
 * Resolves the banner copy. `asr_unavailable` is refined by the underlying
 * failure detail so a missing AI key, an unreachable browser speech service
 * and a generic transcription failure each get a matching fix.
 */
function copyFor(reason: DegradedReason, detail?: string): Copy {
  if (reason === "translation_model_missing" && Platform.OS === "web") {
    return {
      title: "On-device translation is not ready",
      body: "On-device translation is native-only in browsers. Open Settings → Translation + Study Pack and choose API.",
      action: "Open settings",
    };
  }
  if (reason !== "asr_unavailable") {
    return COPY[reason];
  }

  const text = detail ?? "";
  if (text.includes("API key")) {
    return {
      title: "AI key required",
      body: "Add an API key in RecordIt Settings or switch to Browser speech.",
      action: "Open settings",
    };
  }
  if (text.includes("network") || text.includes("service-not-allowed")) {
    return {
      title: "Browser speech unavailable",
      body: "Chromium cannot reach its speech service. Switch to Cloud AI with an API key, or use the native build.",
      action: "Open settings",
    };
  }
  return COPY.asr_unavailable;
}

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
  detail,
}: DegradedBannerProps): JSX.Element {
  useUiLanguage();
  const copy = copyFor(reason, detail);
  const isRecovered = reason === "recovered";
  const showDetail =
    detail !== undefined &&
    detail.trim() !== "" &&
    (reason === "recorder_error" || reason === "asr_unavailable");

  return (
    <View
      accessibilityRole="alert"
      accessibilityLabel={tr(`${tr(copy.title)}. ${tr(copy.body)}${
        showDetail ? `. ${tr(detail)}` : ""
      }`)}
      testID="degraded-banner"
      style={styles.banner}
    >
      <View style={styles.headerRow}>
        <IconTile icon="alert-circle-outline" tone="peach" size={36} />
        <View style={styles.textBlock}>
          <Text style={styles.title}>{tr(copy.title)}</Text>
          <Text style={styles.body}>{tr(copy.body)}</Text>
          {showDetail ? (
            <Text selectable testID="degraded-detail" style={styles.detail}>
              {tr(detail)}
            </Text>
          ) : null}
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tr(copy.action)}
        testID="degraded-action"
        onPress={() => {
          if (isRecovered) {
            onDismiss?.();
            return;
          }
          onAction?.(reason);
        }}
        style={({ pressed }) => [
          styles.action,
          pressed ? styles.pressed : undefined,
        ]}
      >
        <Text style={styles.actionLabel}>{tr(copy.action)}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: colors.peachSurface,
    borderRadius: radii.card,
    gap: spacing.md,
    padding: spacing.lg,
  },
  headerRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...typography.headline,
    color: colors.textPrimary,
    fontSize: 15,
    lineHeight: 20,
  },
  body: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  detail: {
    ...typography.caption,
    color: colors.textPrimary,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  action: {
    alignSelf: "flex-start",
    backgroundColor: colors.surface,
    borderColor: colors.peach,
    borderRadius: radii.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  actionLabel: {
    ...typography.caption,
    color: colors.peach,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
});
