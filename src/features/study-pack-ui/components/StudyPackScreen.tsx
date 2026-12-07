import { ScrollView, StyleSheet, Text, View } from "react-native";

import type { CitationTarget, JobStateView, StudyPackView } from "../types";
import { DatesCard } from "./DatesCard";
import { ExportButton } from "./ExportButton";
import { Flashcards } from "./Flashcards";
import { GlossaryList } from "./GlossaryList";
import { JobState } from "./JobState";
import { OffTopicList } from "./OffTopicList";
import { ProvenanceBanner } from "./ProvenanceBanner";
import { Quiz } from "./Quiz";
import { SummaryCard } from "./SummaryCard";

export interface StudyPackScreenProps {
  readonly pack: StudyPackView;
  readonly jobState: JobStateView;
  readonly onCitationPress: (target: CitationTarget) => void;
  readonly onExport: () => Promise<void>;
  readonly onRetry?: () => void;
}

/** Full post-class screen: status, provenance and the six pack sections. */
export function StudyPackScreen({
  pack,
  jobState,
  onCitationPress,
  onExport,
  onRetry,
}: StudyPackScreenProps) {
  const generating =
    jobState.status === "queued" || jobState.status === "running";

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.header}>
        <Text style={styles.eyebrow}>Post-class</Text>
        <Text style={styles.title}>Study pack</Text>
        <Text style={styles.subtitle}>
          {pack.session.title ?? "This session"} ·{" "}
          {Math.max(1, Math.round(pack.session.durationMs / 60000))} min
        </Text>
      </View>

      <JobState state={jobState} onRetry={onRetry} />
      <ProvenanceBanner provenance={pack.provenance} />
      <ExportButton onExport={onExport} disabled={generating} />

      <SummaryCard summary={pack.summary} />
      <DatesCard dates={pack.dates} onCitationPress={onCitationPress} />
      <GlossaryList
        glossary={pack.glossary}
        onCitationPress={onCitationPress}
      />
      <Flashcards flashcards={pack.flashcards} />
      <Quiz quiz={pack.quiz} />
      <OffTopicList
        offTopic={pack.offTopic}
        onCitationPress={onCitationPress}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    backgroundColor: "#f8fafc",
    gap: 12,
    padding: 16,
    paddingBottom: 40,
  },
  header: {
    gap: 3,
    paddingBottom: 2,
  },
  eyebrow: {
    color: "#0284c7",
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  title: {
    color: "#0f172a",
    fontSize: 28,
    fontWeight: "800",
  },
  subtitle: {
    color: "#64748b",
    fontSize: 13,
    lineHeight: 18,
  },
});
