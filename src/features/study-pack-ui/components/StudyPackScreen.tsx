import { ScrollView, StyleSheet } from "react-native";

import { colors, layout, spacing } from "@/ui";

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

/** Full post-class content: status, provenance and the six pack sections. */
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
    <ScrollView
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      style={styles.scroll}
    >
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
  scroll: {
    flex: 1,
  },
  content: {
    backgroundColor: colors.background,
    gap: spacing.lg,
    paddingBottom: spacing.xxxl + spacing.sm,
    paddingHorizontal: layout.screenPadding,
  },
});
