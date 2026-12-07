import { StyleSheet, Text, View } from "react-native";

import { Card, SectionHeader, colors, spacing, typography } from "@/ui";
import type { LecturePackOffTopic } from "@/domain/lecturepack";

import type { CitationTarget } from "../types";
import { CitationLink } from "./CitationLink";

export interface OffTopicListProps {
  readonly offTopic: readonly LecturePackOffTopic[];
  readonly onCitationPress: (target: CitationTarget) => void;
}

/** Asides kept separate from the graded lecture material. */
export function OffTopicList({
  offTopic,
  onCitationPress,
}: OffTopicListProps) {
  return (
    <Card style={styles.card}>
      <SectionHeader title="Off-topic" style={styles.header} />
      {offTopic.length === 0 ? (
        <Text style={styles.empty}>No off-topic remarks were found.</Text>
      ) : (
        offTopic.map((entry) => (
          <View key={entry.id} style={styles.item}>
            <Text style={styles.text}>{entry.text}</Text>
            {entry.reason !== undefined ? (
              <Text style={styles.reason}>Reason: {entry.reason}</Text>
            ) : null}
            <View style={styles.citations}>
              {entry.segmentIds.map((segmentId) => (
                <CitationLink
                  key={segmentId}
                  segmentId={segmentId}
                  startMs={entry.startMs ?? 0}
                  onPress={onCitationPress}
                />
              ))}
            </View>
          </View>
        ))
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.xs,
  },
  header: {
    paddingBottom: spacing.sm,
    paddingTop: 0,
  },
  empty: {
    ...typography.body,
    color: colors.textSecondary,
  },
  item: {
    borderTopColor: colors.separator,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing.xs,
    paddingTop: spacing.md,
  },
  text: {
    ...typography.body,
    color: colors.textPrimary,
    fontSize: 15,
    lineHeight: 21,
  },
  reason: {
    ...typography.caption,
    color: colors.textSecondary,
    fontStyle: "italic",
  },
  citations: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
});
