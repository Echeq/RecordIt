import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import type { LecturePackV2 } from "@/domain/lecturepack-v2";
import type { Repositories } from "@/domain/repositories";
import type { Session } from "@/domain/types";
import type { TranscriptRow } from "@/features/session-ui/types";
import {
  StudyPackScreen,
  createExpoExportPort,
  exportStudyPack,
  formatGeneratedAt,
  messageOf,
  removeStudyPack,
  toStudyPackView,
  type CitationTarget,
  type JobStateView,
} from "@/features/study-pack-ui";
import { SavedTranscript } from "@/features/study-pack-ui/components/SavedTranscript";
import { getSavedRepositories } from "@/features/study-pack-ui/saved-repositories";
import {
  loadSavedSession,
  type SavedSessionDetail,
} from "@/features/study-pack-ui/saved-sessions";
import {
  EmptyState,
  LargeTitle,
  PrimaryButton,
  Screen,
  SegmentedTabs,
  colors,
  layout,
  radii,
  spacing,
  typography,
  type SegmentItem,
} from "@/ui";

/** The two views of a saved session. */
type SessionTab = "transcript" | "pack";

/** How deleting the session on screen is going. */
type DeleteState =
  | { readonly status: "idle" }
  | { readonly status: "confirming" }
  | { readonly status: "deleting" }
  | { readonly status: "failed"; readonly message: string };

/** How loading a saved session ended. */
type LoadOutcome =
  /** The session is gone, or the device stores no sessions. */
  | { readonly status: "missing" }
  /** A repository threw while the session was read. */
  | { readonly status: "failed"; readonly message: string }
  | {
      readonly status: "ready";
      readonly repos: Repositories;
      readonly detail: SavedSessionDetail;
    };

/** A finished load together with the session it belongs to. */
interface Loaded {
  readonly sessionId: string;
  readonly outcome: LoadOutcome;
}

/** The transcript line to scroll to, and how many citations have asked so far. */
interface TranscriptFocus {
  readonly segmentId: string | undefined;
  readonly count: number;
}

const TABS: readonly SegmentItem[] = [
  { key: "transcript", label: "Transcript" },
  { key: "pack", label: "Study pack" },
];

/** A stored study pack is always finished, so its job state is complete. */
const COMPLETE: JobStateView = { status: "complete" };

/** Title of a session that stored none. */
const FALLBACK_TITLE = "Lecture";

/** Label of the button that leaves the screen. */
const BACK_LABEL = "Back to saved sessions";

/** Milliseconds in one minute. */
const MS_PER_MINUTE = 60_000;

/**
 * Loads a saved session and never throws: a missing session, a device without
 * repositories and a failing repository each come back as an outcome.
 */
async function loadOutcome(sessionId: string): Promise<LoadOutcome> {
  const repos = await getSavedRepositories();
  if (repos === null) {
    return { status: "missing" };
  }
  try {
    const detail = await loadSavedSession(repos, sessionId);
    return detail === null
      ? { status: "missing" }
      : { status: "ready", repos, detail };
  } catch (error) {
    return { status: "failed", message: messageOf(error) };
  }
}

/** The session title, or the fallback title when the session stored none. */
function titleOf(session: Session): string {
  const title = session.title?.trim();
  return title === undefined || title.length === 0
    ? FALLBACK_TITLE
    : title;
}

/** Length of a session in whole minutes, at least one. */
function durationMinutes(session: Session): number {
  const durationMs =
    session.durationMs ??
    (session.endedAt === undefined
      ? 0
      : session.endedAt - session.startedAt);
  return Math.max(1, Math.round(durationMs / MS_PER_MINUTE));
}

/** The language pair of a session in upper case, such as `ZH → EN`. */
function languagePairOf(session: Session): string {
  const source = (session.sourceLanguage ?? "zh").toUpperCase();
  const target = session.targetLanguage.toUpperCase();
  return `${source} → ${target}`;
}

interface PackTabProps {
  readonly content: LecturePackV2;
  /**
   * Transcript of the session: it gives every citation the time of its line.
   */
  readonly rows: readonly TranscriptRow[];
  readonly onCitationPress: (target: CitationTarget) => void;
  readonly onRetry: () => void;
}

/** Start time of every transcript row, by segment id. */
function segmentTimesOf(
  rows: readonly TranscriptRow[],
): ReadonlyMap<string, number> {
  return new Map(
    rows.map((row): readonly [string, number] => [row.id, row.startMs]),
  );
}

/**
 * The stored study pack of a session, with its export through the share
 * sheet. Each citation chip shows the time of the transcript line it cites.
 */
function PackTab({ content, rows, onCitationPress, onRetry }: PackTabProps) {
  const view = useMemo(() => toStudyPackView(content), [content]);

  const onExport = useCallback(async (): Promise<void> => {
    await exportStudyPack(content, createExpoExportPort());
  }, [content]);

  return (
    <StudyPackScreen
      jobState={COMPLETE}
      onCitationPress={onCitationPress}
      onExport={onExport}
      onRetry={onRetry}
      pack={view}
      segmentTimes={segmentTimesOf(rows)}
    />
  );
}

/**
 * A saved session: its transcript and its study pack in two tabs.
 *
 * A citation in the study pack switches to the transcript and scrolls to the
 * line it cites. The screen itself does not scroll; each tab scrolls on its
 * own. The session is deleted from the bottom of the screen, after a
 * confirmation.
 */
export default function SavedSessionScreen() {
  const params = useLocalSearchParams();
  const sessionId =
    typeof params.sessionId === "string" ? params.sessionId : "";
  const [tab, setTab] = useState<SessionTab>(() =>
    params.tab === "pack" ? "pack" : "transcript",
  );
  const [focus, setFocus] = useState<TranscriptFocus>(() => ({
    segmentId:
      typeof params.segmentId === "string" ? params.segmentId : undefined,
    count: 0,
  }));
  const [loaded, setLoaded] = useState<Loaded | undefined>(undefined);
  const [deletion, setDeletion] = useState<DeleteState>({ status: "idle" });

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      const outcome = await loadOutcome(sessionId);
      if (!cancelled) {
        setLoaded({ sessionId, outcome });
      }
    };
    void load();
    return (): void => {
      cancelled = true;
    };
  }, [sessionId]);

  /** The finished load of the session on screen; `undefined` while it loads. */
  const finished =
    loaded !== undefined && loaded.sessionId === sessionId
      ? loaded.outcome
      : undefined;
  /** The session on screen with its repositories, once they are available. */
  const ready = finished?.status === "ready" ? finished : undefined;
  const session = ready?.detail.session;

  const title = session === undefined ? FALLBACK_TITLE : titleOf(session);
  const subtitle =
    session === undefined
      ? undefined
      : `${formatGeneratedAt(session.startedAt)} · ${durationMinutes(session)} min · ${languagePairOf(session)}`;

  const onBack = useCallback((): void => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/recordit/saved");
    }
  }, []);

  const onTabChange = useCallback((key: string): void => {
    setTab(key === "pack" ? "pack" : "transcript");
  }, []);

  const onCitationPress = useCallback((target: CitationTarget): void => {
    // The count is part of the key of the transcript, so the list is mounted
    // again and scrolls to the line even when the same segment is cited twice.
    setFocus((previous) => ({
      segmentId: target.segmentId,
      count: previous.count + 1,
    }));
    setTab("transcript");
  }, []);

  const onRetry = useCallback((): void => {
    router.push("/recordit/record");
  }, []);

  const onDelete = useCallback((): void => {
    if (ready === undefined) {
      return;
    }
    const { repos } = ready;
    setDeletion({ status: "deleting" });
    const remove = async (): Promise<void> => {
      try {
        await repos.sessions.deleteSession(sessionId);
        await repos.segments.deleteSegmentsBySession(sessionId);
      } catch (error) {
        setDeletion({ status: "failed", message: messageOf(error) });
        return;
      }
      removeStudyPack(sessionId);
      onBack();
    };
    void remove();
  }, [ready, sessionId, onBack]);

  let body: ReactNode;
  if (finished === undefined) {
    body = (
      <View style={styles.state} testID="session-loading">
        <ActivityIndicator color={colors.coral} size="large" />
        <Text style={styles.stateText}>Loading the session…</Text>
      </View>
    );
  } else if (finished.status === "missing") {
    body = (
      <View style={styles.state}>
        <EmptyState
          action={{ label: BACK_LABEL, onPress: onBack }}
          body="Nothing is stored for it on this device."
          icon="bookmark-outline"
          title="This session is no longer saved."
          tone="mint"
        />
      </View>
    );
  } else if (finished.status === "failed") {
    body = (
      <View style={styles.state}>
        <EmptyState
          action={{ label: BACK_LABEL, onPress: onBack }}
          body={finished.message}
          icon="document-text-outline"
          title="This session could not be loaded."
          tone="coral"
        />
      </View>
    );
  } else {
    const { detail } = finished;
    const busy = deletion.status === "deleting";
    body = (
      <>
        <SegmentedTabs
          accessibilityLabel="Session tabs"
          items={TABS}
          onChange={onTabChange}
          style={styles.tabs}
          testID="session-tabs"
          value={tab}
        />
        <View style={styles.body}>
          {tab === "transcript" ? (
            <View style={styles.transcript}>
              <SavedTranscript
                key={`transcript-${focus.count}`}
                focusSegmentId={focus.segmentId}
                rows={detail.rows}
              />
            </View>
          ) : detail.pack === null ? (
            <Text style={styles.emptyText}>
              No study pack was generated for this session.
            </Text>
          ) : (
            <PackTab
              content={detail.pack.content}
              rows={detail.rows}
              onCitationPress={onCitationPress}
              onRetry={onRetry}
            />
          )}
        </View>
        <View style={styles.footer}>
          {deletion.status === "idle" ? (
            <Pressable
              accessibilityLabel="Delete this session"
              accessibilityRole="button"
              hitSlop={layout.hitSlop}
              onPress={() => setDeletion({ status: "confirming" })}
              style={({ pressed }) => [
                styles.deleteControl,
                pressed && styles.pressed,
              ]}
              testID="session-delete"
            >
              <Ionicons name="trash-outline" size={20} color={colors.danger} />
              <Text style={styles.deleteLabel}>Delete this session</Text>
            </Pressable>
          ) : (
            <View style={styles.confirmation} testID="session-delete-confirm">
              <Text style={styles.confirmationText}>
                Delete this session and its transcript from this device?
              </Text>
              <View style={styles.confirmationActions}>
                <PrimaryButton
                  accessibilityLabel="Delete this session permanently"
                  label="Delete"
                  loading={busy}
                  onPress={onDelete}
                  size="sm"
                  style={styles.deleteButton}
                  testID="session-delete-confirm-delete"
                />
                <PrimaryButton
                  disabled={busy}
                  label="Cancel"
                  onPress={() => setDeletion({ status: "idle" })}
                  size="sm"
                  testID="session-delete-cancel"
                  variant="secondary"
                />
              </View>
              {deletion.status === "failed" ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.deleteError}
                >
                  {deletion.message}
                </Text>
              ) : null}
            </View>
          )}
        </View>
      </>
    );
  }

  return (
    <Screen
      edges={["top", "left", "right"]}
      padded={false}
      style={styles.screen}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel={BACK_LABEL}
          accessibilityRole="button"
          hitSlop={layout.hitSlop}
          onPress={onBack}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          testID="session-back"
        >
          <Ionicons name="chevron-back" size={24} color={colors.coral} />
        </Pressable>
        <LargeTitle
          style={styles.title}
          subtitle={subtitle}
          testID="session-title"
          title={title}
        />
      </View>
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.sm,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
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
  tabs: {
    paddingHorizontal: layout.screenPadding,
  },
  body: {
    flex: 1,
  },
  transcript: {
    flex: 1,
    paddingHorizontal: layout.screenPadding,
  },
  state: {
    alignItems: "center",
    flex: 1,
    gap: spacing.md,
    justifyContent: "center",
    paddingHorizontal: layout.screenPadding,
  },
  stateText: {
    ...typography.body,
    color: colors.textSecondary,
  },
  emptyText: {
    ...typography.body,
    color: colors.textSecondary,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.md,
  },
  footer: {
    borderTopColor: colors.separator,
    borderTopWidth: layout.hairline,
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.md,
  },
  deleteControl: {
    alignSelf: "center",
    flexDirection: "row",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  deleteLabel: {
    ...typography.headline,
    color: colors.danger,
    fontSize: 15,
    lineHeight: 20,
  },
  confirmation: {
    gap: spacing.md,
  },
  confirmationText: {
    ...typography.body,
    color: colors.textPrimary,
    textAlign: "center",
  },
  confirmationActions: {
    flexDirection: "row",
    gap: spacing.md,
    justifyContent: "center",
  },
  deleteButton: {
    backgroundColor: colors.danger,
  },
  deleteError: {
    ...typography.caption,
    color: colors.danger,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.7,
  },
});
