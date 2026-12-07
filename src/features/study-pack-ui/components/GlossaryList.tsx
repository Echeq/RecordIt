import { StyleSheet, Text, View } from "react-native";

import { Card, SectionHeader, colors, spacing, typography } from "@/ui";
import type { LecturePackGlossaryEntry } from "@/domain/lecturepack";

import type { CitationTarget } from "../types";
import { CitationLink } from "./CitationLink";

export interface GlossaryListProps {
  readonly glossary: readonly LecturePackGlossaryEntry[];
  readonly onCitationPress: (target: CitationTarget) => void;
}

/** Chinese term with English and Spanish glosses and transcript citations. */
export function GlossaryList({ glossary, onCitationPress }: GlossaryListProps) {
  return (
    <Card style={styles.card}>
      <SectionHeader title="Glossary" style={styles.header} />
      {glossary.length === 0 ? (
        <Text style={styles.empty}>No glossary terms were extracted.</Text>
      ) : (
        glossary.map((entry) => (
          <View key={`${entry.term}-${entry.zh}`} style={styles.entry}>
            <Text style={styles.term}>{entry.term}</Text>
            <View style={styles.columns}>
              <View style={styles.column}>
                <Text style={styles.columnLabel}>ZH</Text>
                <Text style={styles.value}>{entry.zh}</Text>
              </View>
              <View style={styles.column}>
                <Text style={styles.columnLabel}>EN</Text>
                <Text style={styles.value}>{entry.en}</Text>
              </View>
              <View style={styles.column}>
                <Text style={styles.columnLabel}>ES</Text>
                <Text style={styles.value}>{entry.es ?? "—"}</Text>
              </View>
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
  entry: {
    borderTopColor: colors.separator,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
    paddingTop: spacing.md,
  },
  term: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  columns: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  column: {
    flex: 1,
    gap: 2,
  },
  columnLabel: {
    ...typography.caption,
    color: colors.textTertiary,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  value: {
    ...typography.caption,
    color: colors.textPrimary,
  },
  citations: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
});
