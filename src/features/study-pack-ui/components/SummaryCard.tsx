import { StyleSheet, Text, View } from "react-native";

import { Card, SectionHeader, colors, spacing, typography } from "@/ui";
import type { LecturePackSummary } from "@/domain/lecturepack";

export interface SummaryCardProps {
  readonly summary: LecturePackSummary;
}

/** The lecture summary plus its bullet key points. */
export function SummaryCard({ summary }: SummaryCardProps) {
  return (
    <Card style={styles.card}>
      <SectionHeader title="Summary" style={styles.header} />
      <Text style={styles.body}>{summary.text}</Text>
      {summary.keyPoints.length > 0 ? (
        <>
          <Text style={styles.subheading}>Key points</Text>
          <View style={styles.points}>
            {summary.keyPoints.map((point, index) => (
              <View key={`${index}-${point}`} style={styles.point}>
                <Text style={styles.bullet}>•</Text>
                <Text style={styles.pointText}>{point}</Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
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
  body: {
    ...typography.body,
    color: colors.textPrimary,
  },
  subheading: {
    ...typography.headline,
    color: colors.textPrimary,
    marginTop: spacing.sm,
  },
  points: {
    gap: spacing.sm,
  },
  point: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  bullet: {
    ...typography.body,
    color: colors.coral,
    fontWeight: "700",
  },
  pointText: {
    ...typography.body,
    color: colors.textPrimary,
    flex: 1,
  },
});
