import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import type { LecturePackV2 } from "@/domain/lecturepack-v2";
import {
  formatGeneratedAt,
  getSavedRepositories,
  getStudyPackEntry,
  listSavedSessions,
  type SavedSessionSummary,
} from "@/features/study-pack-ui";
import { getSavedStorageWarning } from "@/features/session-ui/browser-repositories";
import {
  Badge,
  Card,
  EmptyState,
  LargeTitle,
  ListRow,
  Pill,
  PrimaryButton,
  Screen,
  colors,
  layout,
  radii,
  spacing,
  typography,
} from "@/ui";

/** Milliseconds in one minute. */
const MS_PER_MINUTE = 60_000;

function MetaRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View style={styles.metaRow}>
      <Text style={styles.metaLabel}>{label}</Text>
      <Text numberOfLines={2} style={styles.metaValue}>
        {value}
      </Text>
    </View>
  );
}

/** The registered demo pack, when the latest registered pack is a demo. */
function latestDemoPack(): LecturePackV2 | null {
  const entry = getStudyPackEntry();
  return entry !== null && entry.origin === "demo" ? entry.pack : null;
}

/** Label of the study pack stored for a session. */
function packLabel(pack: SavedSessionSummary["pack"]): string {
  if (pack === "cloud") {
    return "Cloud study pack";
  }
  return pack === "local_extractive"
    ? "On-device study pack"
    : "No study pack yet";
}

/** Second line of a session row: date, length, transcript size and pack. */
function sessionSubtitle(session: SavedSessionSummary): string {
  const minutes = Math.max(1, Math.round(session.durationMs / MS_PER_MINUTE));
  const lineCount = `${session.segmentCount} ${session.segmentCount === 1 ? "line" : "lines"}`;
  return `${formatGeneratedAt(session.startedAt)} · ${minutes} min · ${lineCount} · ${packLabel(session.pack)}`;
}

/**
 * Lists the sessions saved on this device.
 *
 * Returns no session when the repositories are unavailable or cannot be read,
 * so the screen shows its empty state instead of failing.
 */
async function loadSavedSessions(): Promise<readonly SavedSessionSummary[]> {
  try {
    const repos = await getSavedRepositories();
    return repos === null ? [] : await listSavedSessions(repos);
  } catch {
    // A device whose saved sessions cannot be read has none to show.
    return [];
  }
}

/** The demo replay pack: labelled as a demo and always ready to open. */
function DemoPackCard({ pack }: { readonly pack: LecturePackV2 }) {
  const isCloud = pack.provenance.generator === "cloud";
  return (
    <Card style={styles.card} testID="saved-demo-card">
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>Demo replay pack</Text>
        <Badge label="DEMO" testID="saved-demo-badge" tone="mock" />
        <Pill
          label={isCloud ? "Cloud" : "On-device"}
          size="sm"
          variant={isCloud ? "outline" : "mint"}
        />
      </View>
      <View style={styles.meta}>
        <MetaRow label="Session" value={pack.session.id} />
        <MetaRow
          label="Date"
          value={formatGeneratedAt(pack.session.startedAt)}
        />
        <MetaRow
          label="Provenance"
          value={isCloud ? "Cloud summary" : "On-device extractive"}
        />
      </View>
      <PrimaryButton
        fullWidth
        label="Open study pack"
        onPress={() => router.push("/study")}
        testID="saved-open-pack"
      />
    </Card>
  );
}

/**
 * Saved sessions: every session saved on this device, most recent first, with
 * the demo replay pack on top when one is registered.
 */
export default function SavedScreen() {
  // `null` until the saved sessions have been listed.
  const [sessions, setSessions] = useState<readonly SavedSessionSummary[] | null>(
    null,
  );
  const demoPack = latestDemoPack();
  const storageWarning = getSavedStorageWarning();

  const loadOnFocus = useCallback((): void => {
    // A load that finishes after the screen is gone only updates an unmounted
    // screen, which is a no-op.
    void loadSavedSessions().then(setSessions);
  }, []);

  // The screen is focused when it mounts, so this keeps the first load, and
  // again every time the user returns to it, for example from a session that
  // was deleted there: each focus lists the saved sessions again.
  useFocusEffect(loadOnFocus);

  const onBack = useCallback((): void => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/recordit");
    }
  }, []);

  return (
    <View style={styles.root}>
      <Screen
        contentContainerStyle={styles.content}
        edges={["top", "left", "right"]}
        padded={false}
        scroll
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Back to RecordIt"
            accessibilityRole="button"
            hitSlop={layout.hitSlop}
            onPress={onBack}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
            testID="saved-back"
          >
            <Ionicons name="chevron-back" size={24} color={colors.coral} />
          </Pressable>
          <LargeTitle
            style={styles.title}
            subtitle="Your sessions on this device"
            title="Saved"
          />
        </View>
        {storageWarning === null ? null : (
          <Text style={styles.storageWarning} testID="saved-storage-warning">
            {storageWarning}
          </Text>
        )}

        {sessions === null ? (
          <View style={styles.loading}>
            <ActivityIndicator
              color={colors.coral}
              size="large"
              testID="saved-loading"
            />
          </View>
        ) : demoPack === null && sessions.length === 0 ? (
          <View style={styles.empty}>
            <EmptyState
              action={{
                label: "Record now",
                onPress: () => router.push("/recordit/record"),
              }}
              body="Finish a recording to save a study pack on this device."
              icon="bookmark-outline"
              testID="saved-empty"
              title="No saved sessions yet"
              tone="mint"
            />
          </View>
        ) : (
          <>
            {demoPack === null ? null : <DemoPackCard pack={demoPack} />}
            {sessions.length === 0 ? null : (
              <Card padding={0} style={styles.list} testID="saved-sessions">
                {sessions.map((session) => (
                  <ListRow
                    icon="school-outline"
                    key={session.sessionId}
                    onPress={() => {
                      router.push({
                        pathname: "/recordit/session",
                        params: { sessionId: session.sessionId },
                      });
                    }}
                    subtitle={sessionSubtitle(session)}
                    testID={`saved-session-${session.sessionId}`}
                    title={session.title === "" ? "Lecture" : session.title}
                  />
                ))}
              </Card>
            )}
          </>
        )}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
  },
  header: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.sm,
  },
  back: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    height: 40,
    justifyContent: "center",
    marginTop: spacing.sm,
    width: 40,
  },
  title: {
    flex: 1,
  },
  storageWarning: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.md,
  },
  loading: {
    alignItems: "center",
    paddingVertical: spacing.xxxl,
  },
  empty: {
    marginTop: spacing.xxxl,
  },
  list: {
    marginTop: spacing.md,
    overflow: "hidden",
  },
  card: {
    gap: spacing.lg,
    marginTop: spacing.md,
  },
  cardHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
    justifyContent: "space-between",
  },
  cardTitle: {
    ...typography.title,
    color: colors.textPrimary,
    flex: 1,
  },
  meta: {
    gap: spacing.sm,
  },
  metaRow: {
    gap: 2,
  },
  metaLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
  },
  metaValue: {
    ...typography.body,
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.7,
  },
});
