import { StyleSheet, Text, View } from "react-native";

import { Card, Pill, SectionHeader, colors, spacing, typography } from "@/ui";
import type { LecturePackDateEntry } from "@/domain/lecturepack";

import type { CitationTarget } from "../types";
import { CitationLink } from "./CitationLink";

export interface DatesCardProps {
  readonly dates: readonly LecturePackDateEntry[];
  readonly onCitationPress: (target: CitationTarget) => void;
}

/** Exam dates and deadlines extracted from the lecture. */
export function DatesCard({ dates, onCitationPress }: DatesCardProps) {
  return (
    <Card style={styles.card}>
      <SectionHeader title="Dates" style={styles.header} />
      {dates.length === 0 ? (
        <Text style={styles.empty}>No dates or deadlines were found.</Text>
      ) : (
        dates.map((entry) => (
          <View key={`${entry.kind}-${entry.label}-${entry.value}`} style={styles.row}>
            <View style={styles.rowText}>
              <Pill label={entry.kind.toUpperCase()} size="sm" variant="neutral" />
              <Text style={styles.label}>{entry.label}</Text>
              <Text style={styles.value}>{entry.value}</Text>
            </View>
            <View style={styles.citations}>
              {entry.segmentIds.map((segmentId) => (
                <CitationLink
                  key={segmentId}
                  segmentId={segmentId}
                  startMs={0}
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
  row: {
    borderTopColor: colors.separator,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
    paddingTop: spacing.md,
  },
  rowText: {
    gap: spacing.xs,
  },
  label: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  value: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  citations: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
});
