import { tr, useUiLanguage } from "@/features/recordit/i18n";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { createLiveSessionDeps } from "@/features/session-ui/default-deps";
import { withTimeout } from "@/features/session-ui/with-timeout";
import { releaseMicStream } from "@/features/recorder/mic-stream";
import {
  aggregateProgress,
  loadingFailureMessage,
  overallProgress,
  type ProgressByFile,
} from "@/features/recordit/loading";
import { isLanguagePair, pairLabel, type LanguagePair } from "@/features/recordit/pairs";
import {
  Screen,
  colors,
  layout,
  radii,
  spacing,
  typography} from "@/ui";

/** Hard budget for engine + model preparation; the screen never hangs. */
const PRELOAD_TIMEOUT_MS = 45_000;
/** How long the error stays visible before bouncing back to pair selection. */
const ERROR_BOUNCE_MS = 1_500;
/** Fallback pair for an invalid deep link; the record screen ignores it. */
const FALLBACK_PAIR: LanguagePair = "en-zh";

interface StepState {
  readonly engine: boolean;
  readonly model: boolean;
  readonly ready: boolean;
}

const INITIAL_STEPS: StepState = { engine: false, model: false, ready: false };

/**
 * Pre-flight loading screen: prepares the transcription engine and model
 * before the live session mounts.
 *
 * Record now replaces into this screen; on success it replaces into /live
 * (deps and the Whisper pipeline are cached, so /live starts instantly). On
 * failure it shows the error briefly and bounces back to pair selection with
 * an `Error-…` param the record screen decodes into a banner.
 */
export default function LoadingScreen() {
  useUiLanguage();
  const params = useLocalSearchParams<{ pair?: string | string[] }>();
  const rawPair = Array.isArray(params.pair) ? params.pair[0] : params.pair;
  const pair = isLanguagePair(rawPair) ? rawPair : null;

  const [steps, setSteps] = useState<StepState>(INITIAL_STEPS);
  const [progress, setProgress] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [warningVisible, setWarningVisible] = useState(true);

  const filesRef = useRef<ProgressByFile>({});
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  // True once the screen committed to continuing into /live; when false the
  // effect cleanup releases the pre-acquired mic stream.
  const continuedRef = useRef(false);

  const clearTimers = useCallback((): void => {
    for (const timer of timersRef.current) {
      clearTimeout(timer);
    }
    timersRef.current = [];
  }, []);

  useEffect(() => {
    // An invalid or missing pair cannot be prepared: bounce back right away.
    if (pair === null) {
      router.replace({
        pathname: "/recordit/record",
        params: {
          pair: FALLBACK_PAIR,
          error: loadingFailureMessage("Unknown language pair"),
        },
      });
      return undefined;
    }

    let cancelled = false;

    const run = async (): Promise<void> => {
      const deps = await createLiveSessionDeps(pair);
      if (cancelled) {
        return;
      }
      // The dependency factory (settings, adapters, translator) is ready.
      setSteps((current) => ({ ...current, engine: true }));

      await withTimeout(
        deps.preloadEngine?.((percent, file) => {
          filesRef.current = aggregateProgress(filesRef.current, percent, file);
          setProgress(overallProgress(filesRef.current));
        }) ?? Promise.resolve(),
        PRELOAD_TIMEOUT_MS,
        "Loading timed out while preparing the transcription engine.",
      );
      if (cancelled) {
        return;
      }
      // Engine and model are ready; /live starts instantly from the cache.
      setSteps((current) => ({ ...current, model: true, ready: true }));
      // The mic stays open across the replace: /live's recorder and Whisper
      // adapter reuse the cached stream without a second permission prompt.
      continuedRef.current = true;
      router.replace({ pathname: "/live", params: { pair } });
    };

    run().catch((cause: unknown) => {
      if (cancelled) {
        return;
      }
      const message = cause instanceof Error ? cause.message : String(cause);
      setFailure(message);
      // Keep the error readable for a moment, then bounce with the encoded
      // param so the record screen can show a banner.
      const timer = setTimeout(() => {
        if (cancelled) {
          return;
        }
        router.replace({
          pathname: "/recordit/record",
          params: { pair, error: loadingFailureMessage(message) },
        });
      }, ERROR_BOUNCE_MS);
      timersRef.current.push(timer);
    });

    return () => {
      cancelled = true;
      clearTimers();
      // Bouncing anywhere except /live (error, invalid pair, unmount) means
      // nobody consumes the pre-acquired mic stream: close it so the browser
      // tab does not hold an open capture.
      if (!continuedRef.current) {
        releaseMicStream();
      }
    };
  }, [pair, clearTimers]);

  return (
    <Screen
      edges={["top", "left", "right"]}
      padded={false}
      style={styles.safeArea}
    >
      <View style={styles.root}>
        <View style={styles.header}>
          <Text style={styles.title} testID="loading-title">
            {tr("Preparing transcription…")}</Text>
          {pair !== null ? (
            <Text style={styles.pairLabel} testID="loading-pair">
              {tr(pairLabel(pair))}
            </Text>
          ) : null}
        </View>

        <View style={styles.steps} testID="loading-steps">
          {(
            [
              { key: "engine", label: "Engine" },
              { key: "model", label: "Model" },
              { key: "ready", label: "Ready" },
            ] as const
          ).map((step) => {
            const done = steps[step.key];
            return (
              <View key={step.key} style={styles.step} testID={`loading-step-${step.key}`}>
                <View
                  style={[styles.stepDot, done && styles.stepDotDone]}
                >
                  {done ? (
                    <Ionicons color={colors.onCoral} name="checkmark" size={14} />
                  ) : (
                    <ActivityIndicator size="small" color={colors.coral} />
                  )}
                </View>
                <Text
                  style={[styles.stepLabel, done && styles.stepLabelDone]}
                >
                  {tr(step.label)}
                </Text>
                {step.key === "model" && progress !== null ? (
                  <Text style={styles.stepPercent} testID="loading-progress">
                    {tr(`${progress}%`)}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>

        {failure !== null ? (
          <View style={styles.errorCard} testID="loading-error">
            <Ionicons name="warning-outline" size={20} color={colors.danger} />
            <Text style={styles.errorText}>{tr(failure)}</Text>
          </View>
        ) : null}

        {warningVisible ? (
          <View style={styles.warning} testID="device-warning">
            <Ionicons
              name="phone-portrait-outline"
              size={20}
              color={colors.peach}
            />
            <Text style={styles.warningText}>
              {
                tr("Local transcription runs on this device's CPU/GPU. Low-end devices may be slow or fail. For phones, consider Cloud AI in Settings.")
              }
            </Text>
            <Pressable
              accessibilityLabel={tr("Dismiss the device capability warning")}
              accessibilityRole="button"
              hitSlop={layout.hitSlop}
              onPress={() => setWarningVisible(false)}
              style={({ pressed }) => [
                styles.warningClose,
                pressed && styles.pressed,
              ]}
              testID="device-warning-close"
            >
              <Ionicons name="close" size={18} color={colors.peach} />
            </Pressable>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: colors.background,
  },
  root: {
    flex: 1,
    gap: spacing.xl,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.xxxl,
  },
  header: {
    gap: spacing.xs,
  },
  title: {
    ...typography.title,
    color: colors.textPrimary,
  },
  pairLabel: {
    ...typography.body,
    color: colors.textSecondary,
  },
  steps: {
    gap: spacing.md,
  },
  step: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.md,
  },
  stepDot: {
    alignItems: "center",
    borderColor: colors.separator,
    borderRadius: 999,
    borderWidth: 1.5,
    height: 26,
    justifyContent: "center",
    width: 26,
  },
  stepDotDone: {
    backgroundColor: colors.coral,
    borderColor: colors.coral,
  },
  stepLabel: {
    ...typography.body,
    color: colors.textSecondary,
  },
  stepLabelDone: {
    color: colors.textPrimary,
    fontWeight: "700",
  },
  stepPercent: {
    ...typography.caption,
    color: colors.coral,
    fontVariant: ["tabular-nums"],
  },
  errorCard: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.danger,
    borderRadius: radii.card,
    borderWidth: 1.5,
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  errorText: {
    ...typography.caption,
    color: colors.danger,
    flexShrink: 1,
    fontWeight: "700",
  },
  warning: {
    alignItems: "center",
    backgroundColor: colors.peachSurface,
    borderColor: colors.peach,
    borderRadius: radii.card,
    borderWidth: 1,
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  warningText: {
    ...typography.caption,
    color: colors.textPrimary,
    flex: 1,
  },
  warningClose: {
    alignItems: "center",
    height: 28,
    justifyContent: "center",
    width: 28,
  },
  pressed: {
    opacity: 0.7,
  },
});
