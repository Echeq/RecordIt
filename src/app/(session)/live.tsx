import { Link } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { createLiveSessionDeps } from "@/features/session-ui/default-deps";
import type { LiveSessionDeps } from "@/features/session-ui/ports";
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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function LiveSessionScreen() {
  const [deps, setDeps] = useState<LiveSessionDeps | null>(null);
  const [loadError, setLoadError] = useState<string | undefined>();
  const [consent, setConsent] = useState<ConsentSelection | null>(null);
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;

    createLiveSessionDeps()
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
  }, [attempt]);

  const session = useLiveSession(deps);
  const busy = session.status === "stopping";
  const active =
    session.status === "recording" || session.status === "paused";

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
      "Delete this session?",
      "The audio file, Chinese transcript and translations will be removed from this device.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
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
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>Live session</Text>
          <Text style={styles.subtitle}>
            Chinese transcript on top, translated lane underneath.
          </Text>
        </View>
        <Link href="/" asChild>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Back to home"
            style={({ pressed }) => [styles.homeLink, pressed && styles.pressed]}
          >
            <Text style={styles.homeLabel}>Home</Text>
          </Pressable>
        </Link>
      </View>

      {loadError !== undefined ? (
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle}>The session could not start</Text>
          <Text style={styles.errorBody}>{loadError}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry preparing the session"
            onPress={retry}
            style={({ pressed }) => [styles.retry, pressed && styles.pressed]}
          >
            <Text style={styles.retryLabel}>Retry</Text>
          </Pressable>
        </View>
      ) : deps === null ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color="#0284c7" />
          <Text style={styles.loadingText}>Preparing the session…</Text>
        </View>
      ) : consent === null ? (
        <ConsentGate onAccept={accept} busy={session.status === "armed" || active} />
      ) : (
        <View style={styles.body}>
          <RecordingIndicator
            status={session.status}
            elapsedMs={session.elapsedMs}
            busy={busy}
            onPause={() => void session.actions.pause()}
            onResume={() => void session.actions.resume()}
            onStop={() => void session.actions.stop()}
          />

          <View style={styles.toolbar}>
            <LanguageToggle
              value={session.targetLang}
              disabled={busy}
              onChange={(lang) => {
                if (lang !== session.targetLang) {
                  session.actions.toggleLang();
                }
              }}
            />
            <Text style={styles.asrLabel}>{session.asrLabel}</Text>
          </View>

          {session.degraded !== undefined ? (
            <DegradedBanner
              reason={session.degraded}
              onAction={handleDegradedAction}
            />
          ) : null}

          {session.error !== undefined ? (
            <Text style={styles.inlineError}>{session.error}</Text>
          ) : null}

          {!active && session.status !== "stopped" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Start recording"
              onPress={() => void session.actions.start()}
              style={({ pressed }) => [styles.start, pressed && styles.pressed]}
            >
              <Text style={styles.startLabel}>Start recording</Text>
            </Pressable>
          ) : null}

          <View style={styles.lane}>
            <DualLane
              rows={session.rows}
              listening={session.status === "recording" || session.status === "armed"}
            />
          </View>

          <View style={styles.footer}>
            {session.status === "stopped" ? (
              <Link href="/study" asChild>
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel="View the study pack"
                  style={({ pressed }) => [styles.study, pressed && styles.pressed]}
                >
                  <Text style={styles.studyLabel}>View study pack</Text>
                </Pressable>
              </Link>
            ) : (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel="View the study pack. Available after you stop the recording."
                accessibilityState={{ disabled: true }}
                disabled
                style={[styles.study, styles.studyDisabled]}
              >
                <Text style={[styles.studyLabel, styles.studyLabelDisabled]}>
                  View study pack
                </Text>
              </Pressable>
            )}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Delete this session"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={confirmDelete}
              style={({ pressed }) => [
                styles.delete,
                busy && styles.deleteDisabled,
                pressed && !busy ? styles.pressed : undefined,
              ]}
            >
              <Text style={styles.deleteLabel}>Delete session</Text>
            </Pressable>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: "#f8fafc",
    flex: 1,
  },
  header: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
  },
  headerText: {
    flex: 1,
    gap: 3,
  },
  title: {
    color: "#0f172a",
    fontSize: 26,
    fontWeight: "800",
  },
  subtitle: {
    color: "#64748b",
    fontSize: 14,
    lineHeight: 20,
  },
  homeLink: {
    borderColor: "#cbd5e1",
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  homeLabel: {
    color: "#334155",
    fontSize: 13,
    fontWeight: "700",
  },
  loading: {
    alignItems: "center",
    flex: 1,
    gap: 12,
    justifyContent: "center",
    padding: 24,
  },
  loadingText: {
    color: "#64748b",
    fontSize: 15,
  },
  errorCard: {
    backgroundColor: "#fef2f2",
    borderColor: "#fecaca",
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
    margin: 20,
    padding: 16,
  },
  errorTitle: {
    color: "#991b1b",
    fontSize: 17,
    fontWeight: "700",
  },
  errorBody: {
    color: "#b91c1c",
    fontSize: 13,
    lineHeight: 19,
  },
  retry: {
    alignSelf: "flex-start",
    backgroundColor: "#dc2626",
    borderRadius: 9,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  retryLabel: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "700",
  },
  body: {
    flex: 1,
    gap: 10,
    paddingHorizontal: 20,
  },
  toolbar: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  asrLabel: {
    color: "#64748b",
    fontSize: 12,
    flexShrink: 1,
    textAlign: "right",
  },
  inlineError: {
    color: "#b45309",
    fontSize: 13,
    lineHeight: 19,
  },
  start: {
    alignItems: "center",
    backgroundColor: "#0284c7",
    borderRadius: 12,
    paddingVertical: 12,
  },
  startLabel: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  lane: {
    flex: 1,
  },
  footer: {
    gap: 8,
    paddingBottom: 8,
    paddingTop: 4,
  },
  study: {
    alignItems: "center",
    borderColor: "#0284c7",
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
  },
  studyDisabled: {
    borderColor: "#e2e8f0",
  },
  studyLabel: {
    color: "#0369a1",
    fontSize: 15,
    fontWeight: "700",
  },
  studyLabelDisabled: {
    color: "#94a3b8",
  },
  delete: {
    alignItems: "center",
    borderRadius: 12,
    paddingVertical: 10,
  },
  deleteDisabled: {
    opacity: 0.5,
  },
  deleteLabel: {
    color: "#b91c1c",
    fontSize: 14,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
});
