import { LargeTitle, PrimaryButton } from "@/features/recordit/components";
import { tr, useUiLanguage, formatUiDate } from "@/features/recordit/i18n";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState, useRef } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import type { LecturePack as LecturePackV2 } from "@/domain/lecturepack-v3";
import {
  getSavedRepositories,
  getStudyPackEntry,
  listSavedSessions,
  removeStudyPack,
  type SavedSessionSummary,
} from "@/features/study-pack-ui";
import { getSavedStorageWarning } from "@/features/session-ui/browser-repositories";
import {
  Badge,
  Card,
  EmptyState,
    Pill,
    Screen,
  colors,
  layout,
  radii,
  spacing,
  typography} from "@/ui";

/** Milliseconds in one minute. */
const MS_PER_MINUTE = 60_000;

function MetaRow({
  label,
  value,
}: {
  readonly label: string;
  readonly value: string;
}) {
  useUiLanguage();
  return (
    <View style={styles.metaRow}>
      <Text style={styles.metaLabel}>{tr(label)}</Text>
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
    return tr("Cloud study pack");
  }
  return pack === "local_extractive"
    ? tr("On-device study pack")
    : tr("No study pack yet");
}

/** Second line of a session row: date, length, transcript size and pack. */
function sessionSubtitle(session: SavedSessionSummary): string {
  const minutes = Math.max(1, Math.round(session.durationMs / MS_PER_MINUTE));
  const lineCount = `${session.segmentCount} ${session.segmentCount === 1 ? "line" : "lines"}`;
  return `${tr(formatUiDate(session.startedAt))} · ${tr(`${minutes} min`)} · ${tr(lineCount)} · ${packLabel(session.pack)}`;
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
  useUiLanguage();
  const isCloud = pack.provenance.generator === "cloud";
  return (
    <Card style={styles.card} testID="saved-demo-card">
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{tr("Demo replay pack")}</Text>
        <Badge label={tr("DEMO")} testID="saved-demo-badge" tone="mock" />
        <Pill
          label={tr(isCloud ? "Cloud" : "On-device")}
          size="sm"
          variant={isCloud ? "outline" : "mint"}
        />
      </View>
      <View style={styles.meta}>
        <MetaRow label={tr("Session")} value={pack.session.id} />
        <MetaRow
          label={tr("Date")}
          value={formatUiDate(pack.session.startedAt)}
        />
        <MetaRow
          label={tr("Provenance")}
          value={isCloud ? "Cloud summary" : "On-device extractive"}
        />
      </View>
      <PrimaryButton
        fullWidth
        label={tr("Open study pack")}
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
  useUiLanguage();
  const params = useLocalSearchParams();
  const packsOnly = params.filter === "packs";
  // `null` until the saved sessions have been listed.
  const [sessions, setSessions] = useState<
    readonly SavedSessionSummary[] | null
  >(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const deletingRef = useRef(false);
  const confirmDelete = async () => {
    if (!pendingDelete || deletingRef.current) return;
    deletingRef.current = true; setDeleting(true); setDeleteError("");
    try {
      const repos = await getSavedRepositories();
      if (!repos) throw new Error("Saved storage is unavailable.");
      await repos.sessions.deleteSession(pendingDelete);
      await repos.segments.deleteSegmentsBySession(pendingDelete);
      removeStudyPack(pendingDelete);
      const rows = await listSavedSessions(repos);
      setSessions(packsOnly ? rows.filter(row => row.pack !== null) : rows);
      setPendingDelete(null);
    } catch { setDeleteError("Delete failed. Your record is still available. Try again."); }
    finally { deletingRef.current = false; setDeleting(false); }
  };
  const demoPack = latestDemoPack();
  const storageWarning = getSavedStorageWarning();

  const loadOnFocus = useCallback((): void => {
    // A load that finishes after the screen is gone only updates an unmounted
    // screen, which is a no-op.
    void loadSavedSessions().then((rows) =>
      setSessions(packsOnly ? rows.filter((row) => row.pack !== null) : rows),
    );
  }, [packsOnly]);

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
            accessibilityLabel={tr("Back to RecordIt")}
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
            subtitle={tr("Your sessions on this device")}
            title={tr(packsOnly ? "Study Packs" : "Saved")}
          />
        </View>
        {storageWarning === null ? null : (
          <Text style={styles.storageWarning} testID="saved-storage-warning">
            {tr(storageWarning)}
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
              body={tr("Finish a recording to save a study pack on this device.")}
              icon="bookmark-outline"
              testID="saved-empty"
              title={tr("No saved sessions yet")}
              tone="mint"
            />
          </View>
        ) : (
          <>
            {demoPack === null ? null : <DemoPackCard pack={demoPack} />}
            {sessions.length === 0 ? null : (
              <Card padding={0} style={styles.list} testID="saved-sessions">
                {sessions.map((session) => (
                  <View key={session.sessionId} style={styles.courseRow}>
                    <View style={styles.courseMain}>
                      <Pressable accessibilityRole="button" accessibilityLabel={`${session.title || tr("Lecture")}. ${sessionSubtitle(session)}`}
                        testID={`saved-session-${session.sessionId}`} style={styles.courseOpen}
                        onPress={() => router.push({pathname:"/recordit/session",params:{sessionId:session.sessionId}})}>
                        <View style={styles.courseCopy}>
                          <Text numberOfLines={2} style={styles.courseTitle}>{session.title || tr("Lecture")}</Text>
                          <Text numberOfLines={3} style={styles.courseSubtitle}>{sessionSubtitle(session)}</Text>
                        </View>
                        <Ionicons name="chevron-forward" size={20} color={colors.textTertiary}/>
                      </Pressable>
                      <Pressable accessibilityRole="button" accessibilityLabel={`${tr("Delete")} ${session.title || tr("Lecture")}`}
                        testID={`saved-delete-${session.sessionId}`} disabled={deleting}
                        style={styles.quickDelete} onPress={() => {setDeleteError("");setPendingDelete(session.sessionId);}}>
                        <Ionicons name="trash-outline" size={22} color="#C05616"/>
                      </Pressable>
                    </View>
                    {pendingDelete === session.sessionId && <View style={styles.deleteConfirmation} testID="saved-delete-confirmation">
                      <Text style={styles.courseSubtitle}>{tr("Delete this record and its transcript and study pack?")}</Text>
                      <View style={styles.deleteActions}>
                        <PrimaryButton label={deleting?"Deleting…":"Delete"} testID="saved-delete-confirm" disabled={deleting} onPress={()=>{void confirmDelete();}}/>
                        <PrimaryButton label="Cancel" testID="saved-delete-cancel" variant="secondary" disabled={deleting} onPress={()=>{setPendingDelete(null);setDeleteError("");}}/>
                      </View>
                      {deleteError!==""&&<Text accessibilityRole="alert" style={{fontSize:16,lineHeight:24,color:colors.danger}}>{tr(deleteError)}</Text>}
                    </View>}
                  </View>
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
  courseRow:{borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:colors.separator},
  courseMain:{flexDirection:"row",alignItems:"center",paddingRight:8},
  courseOpen:{flex:1,minWidth:0,flexDirection:"row",alignItems:"center",gap:8,padding:16,minHeight:88},
  courseCopy:{flex:1,minWidth:0,gap:6},
  courseTitle:{fontSize:18,lineHeight:27,fontWeight:"600",color:colors.textPrimary},
  courseSubtitle:{fontSize:16,lineHeight:24,color:colors.textSecondary},
  quickDelete:{minWidth:48,minHeight:48,alignItems:"center",justifyContent:"center"},
  deleteConfirmation:{padding:16,gap:12,backgroundColor:"#FFF7ED"},
  deleteActions:{flexDirection:"row",flexWrap:"wrap",gap:10},

  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    width: "100%", maxWidth: 960, alignSelf: "center",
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
