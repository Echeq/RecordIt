import { ScrollView, StyleSheet } from "react-native";

import { colors, layout, spacing } from "@/ui";

import type { CitationTarget, JobStateView, StudyPackView } from "../types";
import { ExportButton } from "./ExportButton";
import { JobState } from "./JobState";
import { ProvenanceBanner } from "./ProvenanceBanner";
import { ClassContentCard, ExtraCard, ImportantCard } from "./Sections";

export interface StudyPackScreenProps {
  readonly pack: StudyPackView;
  readonly jobState: JobStateView;
  /**
   * Start time of each transcript segment, by segment id. A citation shows the
   * time of its segment when the map has it, and `Source` otherwise.
   */
  readonly segmentTimes?: ReadonlyMap<string, number>;
  readonly onCitationPress: (target: CitationTarget) => void;
  readonly onExport: () => Promise<void>;
  readonly onRetry?: () => void;
}

/** Full post-class content: status, provenance and the three pack sections. */
export function StudyPackScreen({
  pack,
  jobState,
  segmentTimes,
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

      <ImportantCard
        important={pack.important}
        segmentTimes={segmentTimes}
        onCitationPress={onCitationPress}
      />
      <ClassContentCard
        classContent={pack.classContent}
        segmentTimes={segmentTimes}
        onCitationPress={onCitationPress}
      />
      <ExtraCard
        extra={pack.extra}
        segmentTimes={segmentTimes}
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
