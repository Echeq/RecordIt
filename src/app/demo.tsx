import { Link, router } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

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
import {
  Badge,
  BottomTabBar,
  Card,
  IconTile,
  LargeTitle,
  ListRow,
  Pill,
  PrimaryButton,
  Screen,
  SectionHeader,
  colors,
  layout,
  radii,
  spacing,
  typography,
  type TabKey,
} from "@/ui";

const PREFLIGHT = runPreflight(DEMO_CAPABILITIES);
const FAILURES = listDemoFailures();
const PASS_COUNT = PREFLIGHT.filter((item) => item.status === "pass").length;

const IDLE_PROGRESS: DemoReplayProgress = {
  phase: "asr",
  done: 0,
  total: 0,
  label: "Ready to replay the fixture lecture.",
};

const STATUS_COLORS: Readonly<Record<PreflightStatus, string>> = {
  pass: colors.success,
  warn: colors.peach,
  fail: colors.danger,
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

function Divider() {
  return <View style={styles.divider} />;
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

  const onTabSelect = useCallback((key: TabKey): void => {
    switch (key) {
      case "tools":
        router.push("/tools");
        return;
      case "notes":
        router.push("/notes");
        return;
      case "me":
        router.push("/me");
        return;
      case "schedule":
        router.push("/");
        return;
    }
  }, []);

  const blockedByFailure = failure !== "none";
  const runLabel = running ? "Running" : blockedByFailure ? "Blocked" : "Start";
  const importantNoteCount =
    result === null
      ? 0
      : result.pack.important.homework.length +
        result.pack.important.exams.length +
        result.pack.important.highlighted.length;

  return (
    <View style={styles.root}>
      <Screen
        contentContainerStyle={styles.content}
        edges={["top", "left", "right"]}
        padded={false}
        scroll
      >
        <View style={styles.titleRow}>
          <IconTile icon="build-outline" tone="coral" size={44} iconSize={24} />
          <LargeTitle
            title="Demo"
            subtitle="Replay and diagnostics"
            style={styles.title}
          />
          <View style={styles.demoBadge}>
            <Badge label="DEMO" tone="mock" />
          </View>
        </View>

        <SectionHeader title="Explore" />
        <Card padding={0} style={styles.list}>
          <ListRow
            accessibilityLabel="Run demo replay"
            icon="play-circle-outline"
            onPress={
              running || blockedByFailure
                ? undefined
                : () => {
                    void onRun();
                  }
            }
            right={
              <Pill
                label={runLabel}
                size="sm"
                variant={
                  running ? "mint" : blockedByFailure ? "neutral" : "coral"
                }
              />
            }
            showChevron={false}
            subtitle={
              running
                ? "Replay in progress…"
                : "Replay the fixture lecture offline"
            }
            title="Run demo replay"
            tone="coral"
          />
          <Divider />
          <ListRow
            icon="checkmark-done-outline"
            right={
              <Pill
                label={`${PASS_COUNT}/${PREFLIGHT.length}`}
                size="sm"
                variant="mint"
              />
            }
            showChevron={false}
            subtitle={`${PASS_COUNT} of ${PREFLIGHT.length} checks pass`}
            title="Preflight checks"
            tone="mint"
          />
          <Divider />
          <ListRow
            icon="alert-circle-outline"
            right={
              <Pill
                label={failure === "none" ? "None" : "Preview"}
                size="sm"
                variant={failure === "none" ? "neutral" : "coral"}
              />
            }
            showChevron={false}
            subtitle={`Previewing ${demoFailureLabel(failure)}`}
            title="Failure states"
            tone="peach"
          />
        </Card>

        <SectionHeader title="Preflight" />
        {PREFLIGHT.map((item) => (
          <Card key={item.id} testID={`demo-preflight-${item.id}`}>
            <View style={styles.preflightRow}>
              <View
                style={[
                  styles.dot,
                  { backgroundColor: STATUS_COLORS[item.status] },
                ]}
              />
              <View style={styles.preflightBody}>
                <View style={styles.preflightHeader}>
                  <Text style={styles.rowTitle}>{item.label}</Text>
                  <Text
                    style={[styles.status, { color: STATUS_COLORS[item.status] }]}
                  >
                    {STATUS_LABELS[item.status]}
                  </Text>
                </View>
                <Text style={styles.rowDetail}>{item.detail}</Text>
                {item.action !== undefined ? (
                  <Text style={styles.rowAction}>{item.action}</Text>
                ) : null}
              </View>
            </View>
          </Card>
        ))}

        <SectionHeader title="Failure states" />
        <View style={styles.chips}>
          {FAILURES.map((item) => {
            const selected = item === failure;
            return (
              <Pressable
                key={item}
                accessibilityLabel={demoFailureLabel(item)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => setFailure(item)}
                style={({ pressed }) => [
                  styles.chip,
                  selected && styles.chipSelected,
                  pressed && styles.pressed,
                ]}
                testID={`demo-failure-${item}`}
              >
                <Text
                  style={[
                    styles.chipLabel,
                    selected && styles.chipLabelSelected,
                  ]}
                >
                  {demoFailureLabel(item)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Card style={styles.outcomeCard}>
          <Text style={styles.outcomeLine}>
            Degraded: {outcome.degraded ?? "none"}
          </Text>
          <Text style={styles.outcomeLine}>
            Job status: {outcome.jobStatus}
          </Text>
          <Text style={styles.outcomeMessage}>{outcome.message}</Text>
        </Card>

        <PrimaryButton
          disabled={blockedByFailure}
          label="Run replay"
          loading={running}
          onPress={() => {
            void onRun();
          }}
          testID="demo-run"
        />

        <Card style={styles.progressCard}>
          <View style={styles.progressHeader}>
            <Text style={styles.progressPhase}>
              {progress.phase.toUpperCase()}
            </Text>
            <Text style={styles.progressCounts}>
              {progress.total > 0
                ? `${progress.done} / ${progress.total}`
                : "waiting"}
            </Text>
          </View>
          <Text style={styles.progressLabel}>{progress.label}</Text>
          <View style={styles.progressTrack}>
            <View
              style={[styles.progressFill, { width: `${fraction * 100}%` }]}
            />
          </View>
        </Card>

        {error !== undefined ? (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}

        {result !== null ? (
          <Card style={styles.resultCard}>
            <Text style={styles.resultTitle}>Replay complete</Text>
            <Text style={styles.cardBody}>
              {result.pack.provenance.generator === "cloud"
                ? "Generated through the stub companion client."
                : "Generated locally with the extractive provider, zero network."}
            </Text>
            <View style={styles.stats}>
              <Text style={styles.resultLine}>
                Transcript segments: {result.segments.length}
              </Text>
              <Text style={styles.resultLine}>
                Translations: {result.translations.length}
              </Text>
              <Text style={styles.resultLine}>
                Important notes: {importantNoteCount}
              </Text>
              <Text style={styles.resultLine}>
                Key points: {result.pack.classContent.keyPoints.length}
              </Text>
              <Text style={styles.resultLine}>
                Glossary terms: {result.pack.classContent.glossary.length}
              </Text>
            </View>
            <Link href="/study" asChild>
              <Pressable
                accessibilityRole="link"
                style={({ pressed }) => [
                  styles.linkCta,
                  pressed && styles.pressed,
                ]}
                testID="demo-open-study"
              >
                <Text style={styles.linkCtaLabel}>Open study pack</Text>
              </Pressable>
            </Link>
          </Card>
        ) : null}

        <Text style={styles.note}>
          The DEMO badge stays on screen for the whole replay so a fixture run is
          never mistaken for a live lecture.
        </Text>
      </Screen>
      <BottomTabBar active="tools" onSelect={onTabSelect} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    gap: spacing.lg,
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
  },
  titleRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
  },
  title: {
    flex: 1,
    paddingBottom: spacing.sm,
  },
  demoBadge: {
    marginTop: spacing.md,
  },
  list: {
    overflow: "hidden",
  },
  divider: {
    backgroundColor: colors.separator,
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.lg + 40 + spacing.md,
  },
  preflightRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
  },
  dot: {
    borderRadius: radii.pill,
    height: 9,
    marginTop: 6,
    width: 9,
  },
  preflightBody: {
    flex: 1,
    gap: spacing.xs,
  },
  preflightHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  rowTitle: {
    ...typography.headline,
    color: colors.textPrimary,
    flex: 1,
  },
  status: {
    ...typography.caption,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  rowDetail: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  rowAction: {
    ...typography.caption,
    color: colors.blue,
  },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  chip: {
    backgroundColor: colors.surface,
    borderColor: colors.separator,
    borderRadius: radii.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  chipSelected: {
    backgroundColor: colors.coral,
    borderColor: colors.coral,
  },
  chipLabel: {
    ...typography.caption,
    color: colors.textPrimary,
    fontWeight: "600",
  },
  chipLabelSelected: {
    color: colors.onCoral,
  },
  outcomeCard: {
    gap: spacing.xs,
  },
  outcomeLine: {
    ...typography.headline,
    color: colors.textPrimary,
    fontSize: 15,
    lineHeight: 20,
  },
  outcomeMessage: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  progressCard: {
    gap: spacing.sm,
  },
  progressHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  progressPhase: {
    ...typography.caption,
    color: colors.coral,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  progressLabel: {
    ...typography.headline,
    color: colors.textPrimary,
    fontSize: 15,
    lineHeight: 20,
  },
  progressTrack: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.pill,
    height: 8,
    overflow: "hidden",
  },
  progressFill: {
    backgroundColor: colors.coral,
    height: 8,
  },
  progressCounts: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  error: {
    ...typography.caption,
    color: colors.danger,
  },
  resultCard: {
    backgroundColor: colors.mintSurface,
    gap: spacing.sm,
  },
  resultTitle: {
    ...typography.headline,
    color: colors.success,
  },
  cardBody: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  stats: {
    gap: spacing.xs,
  },
  resultLine: {
    ...typography.caption,
    color: colors.textPrimary,
  },
  linkCta: {
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: colors.coral,
    borderRadius: radii.button,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
  },
  linkCtaLabel: {
    ...typography.headline,
    color: colors.onCoral,
    fontSize: 15,
    lineHeight: 20,
  },
  note: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  pressed: {
    opacity: 0.7,
  },
});
