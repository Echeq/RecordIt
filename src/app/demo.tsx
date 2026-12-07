import { Link } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import {
  DEMO_CAPABILITIES,
  applyFailure,
  demoFailureLabel,
  listDemoFailures,
  runDemoReplay,
  runPreflight,
  type DemoFailure,
  type DemoReplayProgress,
  type DemoReplayResult,
  type PreflightStatus,
} from "@/features/demo";

const PREFLIGHT = runPreflight(DEMO_CAPABILITIES);
const FAILURES = listDemoFailures();

const IDLE_PROGRESS: DemoReplayProgress = {
  phase: "asr",
  done: 0,
  total: 0,
  label: "Ready to replay the fixture lecture.",
};

const STATUS_COLORS: Readonly<Record<PreflightStatus, string>> = {
  pass: "#15803d",
  warn: "#b45309",
  fail: "#b91c1c",
};

const STATUS_LABELS: Readonly<Record<PreflightStatus, string>> = {
  pass: "PASS",
  warn: "WARN",
  fail: "FAIL",
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function progressFraction(progress: DemoReplayProgress): number {
  if (progress.total <= 0) return 0;
  return Math.min(1, progress.done / progress.total);
}

export default function DemoScreen() {
  const [failure, setFailure] = useState<DemoFailure>("none");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] =
    useState<DemoReplayProgress>(IDLE_PROGRESS);
  const [result, setResult] = useState<DemoReplayResult | null>(null);
  const [error, setError] = useState<string | undefined>();

  const outcome = applyFailure(failure);
  const fraction = progressFraction(progress);

  const onRun = useCallback(async (): Promise<void> => {
    setRunning(true);
    setError(undefined);
    setResult(null);
    setProgress(IDLE_PROGRESS);
    try {
      const replay = await runDemoReplay({
        speed: 12,
        onProgress: setProgress,
      });
      setResult(replay);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setRunning(false);
    }
  }, []);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.badge}>
        <Text style={styles.badgeText}>DEMO</Text>
      </View>

      <Text style={styles.heading}>Fixture replay</Text>
      <Text style={styles.body}>
        Demo mode replays a recorded lecture session from local fixtures. No
        microphone, speech recognition or network request is used, so the full
        two-lane experience can be shown offline.
      </Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Preflight</Text>
        <Text style={styles.cardBody}>
          Checks run against injected capabilities. This build has no companion
          proxy, so the cloud check warns while local replay stays available.
        </Text>
        {PREFLIGHT.map((item) => (
          <View key={item.id} style={styles.row} testID={`demo-preflight-${item.id}`}>
            <Text
              style={[styles.status, { color: STATUS_COLORS[item.status] }]}
            >
              {STATUS_LABELS[item.status]}
            </Text>
            <View style={styles.rowBody}>
              <Text style={styles.rowTitle}>{item.label}</Text>
              <Text style={styles.rowDetail}>{item.detail}</Text>
              {item.action !== undefined ? (
                <Text style={styles.rowAction}>{item.action}</Text>
              ) : null}
            </View>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Failure state</Text>
        <Text style={styles.cardBody}>
          Preview how a degraded run is surfaced. Selecting a failure disables
          the replay so the expected state is never confused with a real run.
        </Text>
        {FAILURES.map((item) => {
          const selected = item === failure;
          return (
            <Pressable
              key={item}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              testID={`demo-failure-${item}`}
              onPress={() => setFailure(item)}
              style={({ pressed }) => [
                styles.failureRow,
                selected && styles.failureRowSelected,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.failureLabel,
                  selected && styles.failureLabelSelected,
                ]}
              >
                {demoFailureLabel(item)}
              </Text>
              {selected ? (
                <Text style={styles.failureCheck}>selected</Text>
              ) : null}
            </Pressable>
          );
        })}

        <View style={styles.outcome}>
          <Text style={styles.outcomeLine}>
            Degraded: {outcome.degraded ?? "none"}
          </Text>
          <Text style={styles.outcomeLine}>
            Job status: {outcome.jobStatus}
          </Text>
          <Text style={styles.outcomeMessage}>{outcome.message}</Text>
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: running || failure !== "none" }}
        disabled={running || failure !== "none"}
        testID="demo-run"
        onPress={onRun}
        style={({ pressed }) => [
          styles.cta,
          (running || failure !== "none") && styles.ctaDisabled,
          pressed && styles.pressed,
        ]}
      >
        {running ? (
          <ActivityIndicator color="#ffffff" />
        ) : (
          <Text style={styles.ctaLabel}>Run replay</Text>
        )}
      </Pressable>

      <View style={styles.progressCard}>
        <Text style={styles.progressPhase}>{progress.phase.toUpperCase()}</Text>
        <Text style={styles.progressLabel}>{progress.label}</Text>
        <View style={styles.progressTrack}>
          <View
            style={[styles.progressFill, { width: `${fraction * 100}%` }]}
          />
        </View>
        <Text style={styles.progressCounts}>
          {progress.total > 0
            ? `${progress.done} / ${progress.total}`
            : "waiting"}
        </Text>
      </View>

      {error !== undefined ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}

      {result !== null ? (
        <View style={styles.resultCard}>
          <Text style={styles.cardTitle}>Replay complete</Text>
          <Text style={styles.cardBody}>
            {result.pack.provenance.generator === "cloud"
              ? "Generated through the stub companion client."
              : "Generated locally with the extractive provider, zero network."}
          </Text>
          <Text style={styles.resultLine}>
            Transcript segments: {result.segments.length}
          </Text>
          <Text style={styles.resultLine}>
            Translations: {result.translations.length}
          </Text>
          <Text style={styles.resultLine}>
            Flashcards: {result.pack.flashcards.length}
          </Text>
          <Text style={styles.resultLine}>
            Quiz questions: {result.pack.quiz.length}
          </Text>
          <Link href="/study" asChild>
            <Pressable
              accessibilityRole="link"
              testID="demo-open-study"
              style={({ pressed }) => [styles.linkCta, pressed && styles.pressed]}
            >
              <Text style={styles.linkCtaLabel}>Open study pack</Text>
            </Pressable>
          </Link>
        </View>
      ) : null}

      <Text style={styles.note}>
        The DEMO badge stays on screen for the whole replay so a fixture run is
        never mistaken for a live lecture.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    gap: 16,
    padding: 24,
  },
  badge: {
    alignSelf: "flex-start",
    backgroundColor: "#f59e0b",
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  badgeText: {
    color: "#451a03",
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1.4,
  },
  heading: {
    color: "#0f172a",
    fontSize: 26,
    fontWeight: "800",
  },
  body: {
    color: "#475569",
    fontSize: 15,
    lineHeight: 23,
  },
  card: {
    backgroundColor: "#f1f5f9",
    borderRadius: 14,
    gap: 8,
    padding: 16,
  },
  cardTitle: {
    color: "#0f172a",
    fontSize: 16,
    fontWeight: "700",
  },
  cardBody: {
    color: "#475569",
    fontSize: 14,
    lineHeight: 21,
  },
  row: {
    alignItems: "flex-start",
    borderTopColor: "#e2e8f0",
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    paddingTop: 8,
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    color: "#0f172a",
    fontSize: 14,
    fontWeight: "600",
  },
  rowDetail: {
    color: "#475569",
    fontSize: 13,
    lineHeight: 19,
  },
  rowAction: {
    color: "#0369a1",
    fontSize: 12,
    lineHeight: 18,
  },
  status: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.6,
    paddingTop: 2,
    width: 40,
  },
  failureRow: {
    alignItems: "center",
    borderColor: "#cbd5e1",
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  failureRowSelected: {
    backgroundColor: "#0f172a",
    borderColor: "#0f172a",
  },
  failureLabel: {
    color: "#0f172a",
    fontSize: 14,
    fontWeight: "600",
  },
  failureLabelSelected: {
    color: "#ffffff",
  },
  failureCheck: {
    color: "#f59e0b",
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  outcome: {
    backgroundColor: "#ffffff",
    borderRadius: 10,
    gap: 2,
    padding: 12,
  },
  outcomeLine: {
    color: "#334155",
    fontSize: 13,
    fontWeight: "600",
  },
  outcomeMessage: {
    color: "#475569",
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },
  cta: {
    alignItems: "center",
    backgroundColor: "#0284c7",
    borderRadius: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  ctaDisabled: {
    backgroundColor: "#94a3b8",
  },
  ctaLabel: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  progressCard: {
    backgroundColor: "#e2e8f0",
    borderRadius: 12,
    gap: 6,
    padding: 14,
  },
  progressPhase: {
    color: "#0369a1",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
  progressLabel: {
    color: "#0f172a",
    fontSize: 14,
    fontWeight: "600",
  },
  progressTrack: {
    backgroundColor: "#cbd5e1",
    borderRadius: 999,
    height: 8,
    overflow: "hidden",
  },
  progressFill: {
    backgroundColor: "#0284c7",
    height: 8,
  },
  progressCounts: {
    color: "#475569",
    fontSize: 12,
  },
  error: {
    color: "#b91c1c",
    fontSize: 13,
    lineHeight: 19,
  },
  resultCard: {
    backgroundColor: "#ecfdf5",
    borderRadius: 14,
    gap: 6,
    padding: 16,
  },
  resultLine: {
    color: "#334155",
    fontSize: 13,
  },
  linkCta: {
    alignSelf: "flex-start",
    backgroundColor: "#15803d",
    borderRadius: 10,
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  linkCtaLabel: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.7,
  },
  note: {
    color: "#64748b",
    fontSize: 13,
    lineHeight: 19,
  },
});
