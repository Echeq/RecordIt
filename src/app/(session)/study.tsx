import {PdfExportButton} from "@/features/study-pack-ui/components/PdfExportButton";
import { LargeTitle } from "@/features/recordit/components";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { isTeachingPack, parseLecturePack } from "@/domain/lecturepack-v3";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Link, router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  StudyPackScreen,
  createExpoExportPort,
  exportStudyPack,
  getStudyPackEntry,
  toStudyPackView,
  type CitationTarget,
  type JobStateView,
  type StudyPackView,
} from "@/features/study-pack-ui";
import {
  Badge,
  BottomTabBar,
  EmptyState,
    Pill,
  Screen,
  colors,
  layout,
  radii,
  spacing,
  typography,
  type TabKey} from "@/ui";

const COMPLETE: JobStateView = { status: "complete" };

function countSegments(view: StudyPackView): number {
  const ids = new Set<string>();
  const collect = (segmentIds: readonly string[]): void => {
    segmentIds.forEach((segmentId) => ids.add(segmentId));
  };

  view.important.homework.forEach((entry) => collect(entry.segmentIds));
  view.important.exams.forEach((entry) => collect(entry.segmentIds));
  view.important.highlighted.forEach((entry) => collect(entry.segmentIds));
  view.classContent.keyPoints.forEach((entry) => collect(entry.segmentIds));
  view.classContent.glossary.forEach((entry) => collect(entry.segmentIds));
  view.extra.forEach((entry) => collect(entry.segmentIds));

  return ids.size;
}

/**
 * Post-class study pack.
 *
 * Packs arrive either as a JSON route param (handy for demos/deep links) or via
 * the in-memory registry populated by the live session. Without a pack the
 * screen shows an empty state and a CTA back to the live session.
 */
export default function StudyPackRoute() {
  useUiLanguage();
  const params = useLocalSearchParams();
  const sessionId =
    typeof params.sessionId === "string" ? params.sessionId : undefined;
  const packParam = typeof params.pack === "string" ? params.pack : undefined;
  const [notice, setNotice] = useState<string | undefined>();

  const resolved = useMemo(() => {
    if (packParam !== undefined) {
      const parsed = parseLecturePack(packParam);
      if (parsed.ok) {
        return { pack: parsed.value, origin: undefined, error: undefined };
      }
      return {
        pack: null,
        origin: undefined,
        error: `The linked study pack is invalid: ${parsed.errors.join("; ")}`,
      };
    }
    const entry = getStudyPackEntry(sessionId);
    return {
      pack: entry?.pack ?? null,
      origin: entry?.origin,
      error: undefined,
    };
  }, [packParam, sessionId]);

  const pack = resolved.pack;
  useEffect(() => {
    if (pack && isTeachingPack(pack))
      router.replace({
        pathname: "/recordit/session",
        params: { sessionId: pack.session.id, tab: "pack" },
      });
  }, [pack]);
  const view = useMemo(
    () =>
      pack === null || isTeachingPack(pack) ? null : toStudyPackView(pack),
    [pack],
  );

  const segmentCount = useMemo(
    () => (view === null ? 0 : countSegments(view)),
    [view],
  );

  const onCitationPress = useCallback(
    (target: CitationTarget): void => {
      if (sessionId !== undefined) {
        // A saved session keeps its transcript on its own screen.
        router.push({
          pathname: "/recordit/session",
          params: {
            sessionId,
            tab: "transcript",
            segmentId: target.segmentId,
          },
        });
        return;
      }
      const { startMs } = target;
      router.push({
        pathname: "/live",
        params: {
          segmentId: target.segmentId,
          // An absent start is left out, not sent as the text "undefined".
          ...(typeof startMs === "number" ? { startMs: String(startMs) } : {}),
        },
      });
    },
    [sessionId],
  );

  const onExport = useCallback(async (): Promise<void> => {
    if (pack === null) {
      throw new Error("There is no study pack to export.");
    }
    await exportStudyPack(pack, createExpoExportPort());
  }, [pack]);

  const onRetry = useCallback((): void => {
    // The study pack job is owned by the live pipeline; this screen only reads
    // finished packs. Keep the retry honest instead of pretending to run it.
    setNotice(
      "Retry is not connected in this build. Record a new session to generate a fresh study pack.",
    );
  }, []);

  const onBack = useCallback((): void => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/live");
    }
  }, []);

  const onTabSelect = useCallback((key: TabKey): void => {
    switch (key) {
      case "notes":
        router.push("/notes");
        return;
      case "tools":
        router.push("/tools");
        return;
      case "me":
        router.push("/me");
        return;
      case "schedule":
        router.push("/");
        return;
    }
  }, []);

  const isCloud = view?.provenance.generator === "cloud";
  const isDemo = resolved.origin === "demo";
  const durationMinutes =
    view === null
      ? 0
      : Math.max(1, Math.round(view.session.durationMs / 60000));
  const subtitle =
    view === null
      ? "Post-class review"
      : `${view.session.title ?? "This session"} · ${durationMinutes} min`;

  if (pack && isTeachingPack(pack))
    return (
      <Screen>
        <Text>{tr("Opening saved study pack…")}</Text>
      </Screen>
    );
  return (
    <View style={styles.root}>
      <Screen
        edges={["top", "left", "right"]}
        padded={false}
        style={styles.screen}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("Back to the live session")}
            hitSlop={layout.hitSlop}
            onPress={onBack}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          >
            <Ionicons name="chevron-back" size={24} color={colors.coral} />
          </Pressable>
          <LargeTitle
            title={tr("Study pack")}
            subtitle={tr(subtitle)}
            style={styles.title}
          />
        </View>

        {view === null ? (
          <View style={styles.empty}>
            <EmptyState
              body={
                tr(resolved.error ??
                "Finish a live session to get the important information, the class content with its glossary, and the extra remarks.")
              }
              icon="document-text-outline"
              title={tr("No study pack yet")}
              tone="coral"
            />
            <Link href="/live" asChild>
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={tr("Back to the live session")}
                style={({ pressed }) => [styles.cta, pressed && styles.pressed]}
              >
                <Text style={styles.ctaLabel}>{tr("Back to live session")}</Text>
              </Pressable>
            </Link>
            {notice !== undefined ? (
              <Text accessibilityLiveRegion="polite" style={styles.notice}>
                {notice}
              </Text>
            ) : null}
          </View>
        ) : (
          <>
            <View style={styles.pills}>
              {isDemo ? (
                <Badge label={tr("DEMO")} testID="study-demo-badge" tone="mock" />
              ) : null}
              <Pill
                label={tr(isCloud ? "Cloud" : "On-device")}
                size="sm"
                variant={isCloud ? "outline" : "mint"}
              />
              <Pill
                label={tr(`${durationMinutes} min`)}
                size="sm"
                variant="neutral"
              />
              {segmentCount > 0 ? (
                <Pill
                  label={tr(`${segmentCount} segments`)}
                  size="sm"
                  variant="neutral"
                />
              ) : null}
            </View>
            <View style={{paddingHorizontal:20,gap:10,paddingBottom:12}}><PdfExportButton pack={pack!}/></View>
            <View style={styles.body}>
              <StudyPackScreen
                showExport={false}
                jobState={COMPLETE}
                onCitationPress={onCitationPress}
                onExport={onExport}
                onRetry={onRetry}
                pack={view}
              />
            </View>
          </>
        )}
      </Screen>
      <BottomTabBar active="notes" onSelect={onTabSelect} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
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
  pills: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    paddingBottom: spacing.md,
    paddingHorizontal: layout.screenPadding,
  },
  body: {
    flex: 1,
  },
  empty: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.screenPadding,
  },
  cta: {
    alignItems: "center",
    backgroundColor: colors.coral,
    borderRadius: radii.button,
    marginTop: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.md,
  },
  ctaLabel: {
    ...typography.headline,
    color: colors.onCoral,
    fontSize: 15,
    lineHeight: 20,
  },
  notice: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.md,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.7,
  },
});
