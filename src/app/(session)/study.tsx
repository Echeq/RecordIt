import { Link, router, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { parseLecturePack } from "@/domain/lecturepack";
import {
  StudyPackScreen,
  createExpoExportPort,
  exportStudyPack,
  getStudyPack,
  toStudyPackView,
  type CitationTarget,
  type JobStateView,
} from "@/features/study-pack-ui";

const COMPLETE: JobStateView = { status: "complete" };

/**
 * Post-class study pack.
 *
 * Packs arrive either as a JSON route param (handy for demos/deep links) or via
 * the in-memory registry populated by the live session. Without a pack the
 * screen shows an empty state and a CTA back to the live session.
 */
export default function StudyPackRoute() {
  const params = useLocalSearchParams();
  const sessionId =
    typeof params.sessionId === "string" ? params.sessionId : undefined;
  const packParam =
    typeof params.pack === "string" ? params.pack : undefined;
  const [notice, setNotice] = useState<string | undefined>();

  const resolved = useMemo(() => {
    if (packParam !== undefined) {
      const parsed = parseLecturePack(packParam);
      if (parsed.ok) {
        return { pack: parsed.value, error: undefined };
      }
      return {
        pack: null,
        error: `The linked study pack is invalid: ${parsed.errors.join("; ")}`,
      };
    }
    return { pack: getStudyPack(sessionId), error: undefined };
  }, [packParam, sessionId]);

  const pack = resolved.pack;
  const view = useMemo(
    () => (pack === null ? null : toStudyPackView(pack)),
    [pack],
  );

  const onCitationPress = useCallback((target: CitationTarget): void => {
    router.push({
      pathname: "/live",
      params: {
        segmentId: target.segmentId,
        startMs: String(target.startMs),
      },
    });
  }, []);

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

  return (
    <SafeAreaView style={styles.safeArea} edges={["bottom"]}>
      {view === null ? (
        <View style={styles.empty}>
          <Text style={styles.emptyEyebrow}>Post-class</Text>
          <Text style={styles.emptyTitle}>No study pack yet</Text>
          <Text style={styles.emptyBody}>
            {resolved.error ??
              "Finish a live session to generate a summary, glossary, dates, flashcards, a quiz and off-topic notes."}
          </Text>
          <Link href="/live" asChild>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Back to the live session"
              style={({ pressed }) => [
                styles.cta,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.ctaLabel}>Back to live session</Text>
            </Pressable>
          </Link>
          {notice !== undefined ? (
            <Text accessibilityLiveRegion="polite" style={styles.notice}>
              {notice}
            </Text>
          ) : null}
        </View>
      ) : (
        <StudyPackScreen
          pack={view}
          jobState={COMPLETE}
          onCitationPress={onCitationPress}
          onExport={onExport}
          onRetry={onRetry}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: "#f8fafc",
    flex: 1,
  },
  empty: {
    flex: 1,
    gap: 10,
    justifyContent: "center",
    padding: 24,
  },
  emptyEyebrow: {
    color: "#0284c7",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  emptyTitle: {
    color: "#0f172a",
    fontSize: 26,
    fontWeight: "800",
  },
  emptyBody: {
    color: "#475569",
    fontSize: 15,
    lineHeight: 23,
  },
  cta: {
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#0284c7",
    borderRadius: 12,
    marginTop: 6,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  ctaLabel: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  notice: {
    color: "#64748b",
    fontSize: 12,
    lineHeight: 18,
  },
  pressed: {
    opacity: 0.7,
  },
});
