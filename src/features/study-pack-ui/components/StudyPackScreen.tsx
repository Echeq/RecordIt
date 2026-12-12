import { ScrollView, View, StyleSheet } from "react-native";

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
  readonly showExport?: boolean;
  readonly scroll?: boolean;
}

/** Full post-class content: status, provenance and the three pack sections. */
export function StudyPackScreen({
  pack,
  jobState,
  segmentTimes,
  onCitationPress,
  onExport,
  onRetry,
  showExport = true,
  scroll = true,
}: StudyPackScreenProps) {
  const generating =
    jobState.status === "queued" || jobState.status === "running";

  const content = (<>
      <JobState state={jobState} onRetry={onRetry} />
      <ProvenanceBanner provenance={pack.provenance} />
      {showExport && <ExportButton onExport={onExport} disabled={generating} />}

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
    </>
  );
  return scroll?<ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} style={styles.scroll}>{content}</ScrollView>:<View style={styles.content}>{content}</View>;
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
