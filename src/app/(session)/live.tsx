import { PrimaryButton } from "@/features/recordit/components";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { GenerationStatus } from "@/features/study-pack-ui/components/GenerationStatus";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Link, Stack, router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { createLiveSessionDeps } from "@/features/session-ui/default-deps";
import type { LiveSessionDeps } from "@/features/session-ui/ports";
import {
  isLanguagePair,
  pairLabel,
  pairSource,
} from "@/features/recordit/pairs";
import { ConsentGate } from "@/features/session-ui/components/ConsentGate";
import { DegradedBanner } from "@/features/session-ui/components/DegradedBanner";
import { DualLane } from "@/features/session-ui/components/DualLane";
import { LanguageToggle } from "@/features/session-ui/components/LanguageToggle";
import { RecordingIndicator } from "@/features/session-ui/components/RecordingIndicator";
import { useLiveSession } from "@/features/session-ui/useLiveSession";
import type {
  ConsentSelection,
  DegradedReason,
} from "@/features/session-ui/types";
import {
  Card,
  Pill,
    Screen,
  colors,
  layout,
  radii,
  spacing,
  typography} from "@/ui";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function LiveSessionScreen() {
  useUiLanguage();
  const params = useLocalSearchParams<{ pair?: string | string[] }>();
  const rawPair = Array.isArray(params.pair) ? params.pair[0] : params.pair;
  const pair = isLanguagePair(rawPair) ? rawPair : "zh-es";

  const [deps, setDeps] = useState<LiveSessionDeps | null>(null);
  const [loadError, setLoadError] = useState<string | undefined>();
  const [consent, setConsent] = useState<ConsentSelection | null>(null);
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;

    createLiveSessionDeps(pair)
      .then((next) => {
        if (mounted.current) {
          setDeps(next);
        }
      })
      .catch((cause: unknown) => {
        if (mounted.current) {
          setLoadError(messageOf(cause));
        }
      });

    return () => {
      mounted.current = false;
    };
  }, [attempt, pair]);

  const session = useLiveSession(deps);
  // Stop drains the transcript first and only then stops the recorder, so the
  // screen must react from the moment the button is pressed.
  const busy = session.status === "stopping" || session.stopPending;
  const active = session.status === "recording" || session.status === "paused";
  const stopped = session.status === "stopped";
  // A successful translation proves consent and the model are fine: the
  // global error card and the "cloud translation off" hint only make sense
  // while no row has a translation at all. Rows keep their own error text.
  const noTranslations = session.rows.every((row) => !row.translation);
  // The proxy answers stub output with lane "mock". Tell the user it is not a
  // real translation until a genuine cloud row appears.
  const hasMockTranslation = session.rows.some(
    (row) => row.translationLane === "mock",
  );
  const hasCloudTranslation = session.rows.some(
    (row) => row.translationLane === "cloud",
  );
  const mockTranslationHint = hasMockTranslation && !hasCloudTranslation;

  const accept = (selection: ConsentSelection): void => {
    setConsent(selection);
    void session.actions.arm(selection);
  };

  const retry = (): void => {
    setDeps(null);
    setLoadError(undefined);
    setAttempt((value) => value + 1);
  };

  const confirmDelete = (): void => {
    Alert.alert(
      tr("Delete this session?"),
      tr("The audio file, transcript and translations will be removed from this device."),
      [
        { text: tr("Cancel"), style: "cancel" },
        {
          text: tr("Delete"),
          style: "destructive",
          onPress: () => {
            void session.actions.deleteSession();
            setConsent(null);
          },
        },
      ],
    );
  };

  const handleDegradedAction = (reason: DegradedReason): void => {
    switch (reason) {
      case "translation_model_missing":
        if (Platform.OS === "web") {
          router.push("/recordit/settings");
        } else {
          session.actions.setMode("cloud");
        }
        break;
      case "cloud_consent_denied":
        session.actions.setMode("cloud");
        break;
      case "offline":
        Alert.alert(
          "Still offline",
          "On-device lanes keep working. Cloud translation resumes when the connection returns.",
        );
        break;
      case "asr_unavailable":
        router.push("/recordit/settings");
        break;
      case "recorder_error":
        Alert.alert(
          "Open system settings",
          "Grant microphone and speech-recognition permissions to this app, then start the session again.",
        );
        break;
      case "recovered":
        break;
    }
  };

  return (
    <Screen
      edges={["top", "bottom", "left", "right"]}
      padded={false}
      style={styles.safeArea}
    >
      <Stack.Screen options={{ headerShown: false }} />

      <View style={styles.header}>
        <Link href="/" asChild>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={tr("Back to home")}
            hitSlop={layout.hitSlop}
            style={({ pressed }) => [
              styles.back,
              pressed ? styles.pressed : undefined,
            ]}
          >
            <Ionicons name="chevron-back" size={24} color={colors.coral} />
          </Pressable>
        </Link>
        <View style={styles.headerText}>
          <Text style={styles.headerTitle}>{tr("Live session")}</Text>
          <Text style={styles.headerSubtitle}>{pairLabel(pair)}</Text>
        </View>
        <View style={styles.headerSpacer} />
      </View>

      {loadError !== undefined ? (
        <View style={styles.centered}>
          <Card style={styles.errorCard}>
            <Text style={styles.errorTitle}>{tr("The session could not start")}</Text>
            <Text style={styles.errorBody}>{tr(loadError)}</Text>
            <PrimaryButton
              label={tr("Retry")}
              accessibilityLabel={tr("Retry preparing the session")}
              onPress={retry}
              size="sm"
              style={styles.retry}
            />
          </Card>
        </View>
      ) : deps === null ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={colors.coral} />
          <Text style={styles.loadingText}>{tr("Preparing the session…")}</Text>
        </View>
      ) : consent === null ? (
        <ScrollView
          contentContainerStyle={styles.consentScroll}
          showsVerticalScrollIndicator={false}
        >
          <ConsentGate
            onAccept={accept}
            busy={session.status === "armed" || active}
            cloudTranscription={deps?.cloudTranscription ?? false}
            cloudConfigured={deps?.cloudConfigured ?? false}
            cloudTranslationDefault={deps?.translationApiMode ?? false}
            cloudSummaryDefault={deps?.cloudSummaryDefault}
          />
        </ScrollView>
      ) : (
        <View style={styles.body}>
          <RecordingIndicator
            status={session.stopPending ? "stopping" : session.status}
            elapsedMs={session.elapsedMs}
            busy={busy}
            onPause={() => void session.actions.pause()}
            onResume={() => void session.actions.resume()}
            onStop={() => void session.actions.stop()}
          />

          <View style={styles.toolbar}>
            {pairSource(pair) === "zh" ? (
              <LanguageToggle
                value={session.targetLang}
                disabled={busy}
                onChange={(lang) => {
                  if (lang !== session.targetLang) {
                    session.actions.toggleLang();
                  }
                }}
              />
            ) : (
              <Pill label={tr("ZH")} variant="neutral" testID="lang-static-zh" />
            )}
            <Text style={styles.asrLabel}>{session.asrLabel}</Text>
          </View>

          {session.transcriptionLoading ? (
            <Text
              style={styles.transcriptionLoading}
              testID="transcription-loading"
            >
              {tr("Loading transcription engine…")}</Text>
          ) : null}

          {session.degraded !== undefined &&
          session.degraded !== "cloud_consent_denied" ? (
            <DegradedBanner
              reason={session.degraded}
              detail={session.error}
              onAction={handleDegradedAction}
            />
          ) : null}

          {session.degraded === "cloud_consent_denied" && noTranslations ? (
            <Text style={styles.cloudHint} testID="cloud-translation-off-hint">
              {tr("Cloud translation off — enable in Settings.")}</Text>
          ) : null}

          {session.translationError !== undefined && noTranslations ? (
            <View
              style={styles.translationErrorCard}
              testID="translation-error"
              accessibilityRole="alert"
            >
              <Text style={styles.translationErrorTitle}>
                {tr("Translation failed")}</Text>
              <Text selectable style={styles.translationErrorMessage}>
                {session.translationError}
              </Text>
              <Text style={styles.translationErrorHint}>
                {tr("Open Settings → Translation + Study Pack → API → Test connection to verify the key.")}</Text>
              <PrimaryButton
                label={tr("Open Settings")}
                accessibilityLabel={tr("Open translation settings")}
                onPress={() => router.push("/recordit/settings")}
                size="sm"
                style={styles.translationErrorAction}
                testID="translation-error-settings"
              />
            </View>
          ) : null}

          {session.error !== undefined ? (
            <View style={styles.errorDetails} testID="session-error-details">
              <Text style={styles.errorDetailsLabel}>{tr("Details")}</Text>
              <Text selectable style={styles.inlineError}>
                {session.error}
              </Text>
            </View>
          ) : null}

          {!active && session.status !== "stopped" ? (
            <PrimaryButton
              label={tr("Start recording")}
              accessibilityLabel={tr("Start recording")}
              onPress={() => void session.actions.start()}
              fullWidth
            />
          ) : null}

          {mockTranslationHint ? (
            <Text style={styles.stubHint} testID="stub-translation-hint">
              {
                tr("Translations are running in stub mode. Add an API key in Settings → Translation + Study Pack → API.")
              }
            </Text>
          ) : null}

          <View style={styles.lane}>
            <DualLane
              rows={session.rows}
              listening={
                session.status === "recording" || session.status === "armed"
              }
            />
          </View>

          <View style={styles.footer}>
            {stopped && session.packStatus === "generating" && (
              <GenerationStatus
                progress={session.packProgress}
                onCancel={() => session.actions.cancelPack()}
              />
            )}
            {stopped && session.packStatus === "generating" ? (
              <PrimaryButton
                label={tr("Generating study pack…")}
                accessibilityLabel={tr("Generating the study pack")}
                onPress={() => undefined}
                loading
                fullWidth
                testID="pack-generating"
              />
            ) : stopped && session.packStatus === "ready" ? (
              <PrimaryButton
                label={tr("View study pack")}
                accessibilityLabel={tr("View the study pack")}
                onPress={() =>
                  router.push({
                    pathname: "/study",
                    params: { sessionId: session.sessionId },
                  })
                }
                fullWidth
                testID="view-study-pack"
              />
            ) : (
              <PrimaryButton
                label={tr("View study pack")}
                accessibilityLabel={
                  tr(stopped
                    ? "View the study pack. The study pack is not available yet."
                    : "View the study pack. Available after you stop the recording.")
                }
                onPress={() => undefined}
                disabled
                fullWidth
                style={styles.studyDisabled}
                textStyle={styles.studyLabelDisabled}
              />
            )}

            {stopped && session.packStatus === "failed" ? (
              <>
                <Text style={styles.packError} testID="pack-error">
                  {session.packError}
                </Text>
                <PrimaryButton
                  label={tr("Retry study pack")}
                  onPress={() => void session.actions.generatePack()}
                  size="sm"
                  testID="pack-retry"
                />
              </>
            ) : null}

            {stopped && session.packStatus === "unavailable" ? (
              <Text style={styles.packNote} testID="pack-unavailable">
                {
                  tr("Study pack generation is not available in this build. Use Demo replay to see a pack.")
                }
              </Text>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tr("Delete this session")}
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={confirmDelete}
              style={({ pressed }) => [
                styles.delete,
                busy && styles.deleteDisabled,
                pressed && !busy ? styles.pressed : undefined,
              ]}
            >
              <Text style={styles.deleteLabel}>{tr("Delete session")}</Text>
            </Pressable>
          </View>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: colors.background,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.md,
    paddingTop: spacing.sm,
  },
  back: {
    alignItems: "center",
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  headerTitle: {
    ...typography.title,
    color: colors.textPrimary,
  },
  headerSubtitle: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  headerSpacer: {
    width: 36,
  },
  centered: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: spacing.xl,
  },
  errorCard: {
    backgroundColor: colors.surface,
    gap: spacing.sm,
  },
  errorTitle: {
    ...typography.headline,
    color: colors.danger,
  },
  errorBody: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  retry: {
    alignSelf: "flex-start",
    marginTop: spacing.sm,
  },
  loading: {
    alignItems: "center",
    flex: 1,
    gap: spacing.md,
    justifyContent: "center",
    padding: spacing.xxl,
  },
  loadingText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  consentScroll: {
    paddingBottom: spacing.xxxl,
    paddingHorizontal: spacing.xl,
  },
  body: {
    flex: 1,
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.md,
  },
  toolbar: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.md,
    justifyContent: "space-between",
  },
  asrLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    flexShrink: 1,
    fontSize: 12,
    lineHeight: 16,
    textAlign: "right",
  },
  transcriptionLoading: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  cloudHint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  stubHint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  translationErrorCard: {
    backgroundColor: colors.peachSurface,
    borderColor: colors.peach,
    borderLeftWidth: 3,
    borderRadius: radii.card,
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  translationErrorTitle: {
    ...typography.headline,
    color: colors.danger,
    fontSize: 15,
    lineHeight: 20,
  },
  translationErrorMessage: {
    ...typography.body,
    color: colors.textPrimary,
    fontSize: 14,
    lineHeight: 20,
  },
  translationErrorHint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  translationErrorAction: {
    alignSelf: "flex-start",
    marginTop: spacing.xs,
  },
  inlineError: {
    ...typography.caption,
    color: colors.textPrimary,
  },
  errorDetails: {
    backgroundColor: colors.peachSurface,
    borderColor: colors.peach,
    borderLeftWidth: 3,
    borderRadius: radii.card,
    gap: 2,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorDetailsLabel: {
    ...typography.caption,
    color: colors.peach,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    lineHeight: 14,
    textTransform: "uppercase",
  },
  lane: {
    flex: 1,
  },
  footer: {
    gap: spacing.xs,
    paddingBottom: spacing.sm,
  },
  studyDisabled: {
    backgroundColor: colors.separator,
    opacity: 1,
  },
  studyLabelDisabled: {
    color: colors.textSecondary,
  },
  packError: {
    ...typography.caption,
    color: colors.danger,
  },
  packNote: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  delete: {
    alignItems: "center",
    borderRadius: radii.button,
    paddingVertical: spacing.md,
  },
  deleteDisabled: {
    opacity: 0.4,
  },
  deleteLabel: {
    ...typography.headline,
    color: colors.danger,
    fontSize: 15,
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.7,
  },
});
