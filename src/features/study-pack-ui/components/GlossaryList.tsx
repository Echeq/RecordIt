import { StyleSheet, Text, View } from "react-native";

import { Card, SectionHeader, colors, spacing, typography } from "@/ui";

import type { CitationTarget, StudyPackGlossaryView } from "../types";
import { CitationLink } from "./CitationLink";

/** Copy shown when no entry of the list carries a translation. */
const TRANSLATION_HINT = "Translations are available with a cloud study pack.";

export interface GlossaryListProps {
  readonly glossary: readonly StudyPackGlossaryView[];
  /**
   * Start time of each transcript segment, by segment id. A citation shows
   * the time of its segment, or `Source` when no time is known for it.
   */
  readonly segmentTimes?: ReadonlyMap<string, number>;
  readonly onCitationPress: (target: CitationTarget) => void;
}

/** True when an entry carries at least one translation. */
function hasTranslation(entry: StudyPackGlossaryView): boolean {
  return entry.en !== undefined || entry.es !== undefined;
}

/**
 * Glossary terms with their Chinese form, the translations that are available
 * and transcript citations.
 */
export function GlossaryList({
  glossary,
  segmentTimes,
  onCitationPress,
}: GlossaryListProps) {
  const translated = glossary.some(hasTranslation);

  return (
    <Card style={styles.card}>
      <SectionHeader title="Glossary" style={styles.header} />
      {glossary.length === 0 ? (
        <Text style={styles.empty}>No glossary terms were extracted.</Text>
      ) : (
        <>
          {glossary.map((entry) => (
            <View key={entry.id} style={styles.entry}>
              <Text style={styles.term}>{entry.term}</Text>
              <Text style={styles.line}>ZH: {entry.zh}</Text>
              {entry.en !== undefined ? (
                <Text style={styles.line}>EN: {entry.en}</Text>
              ) : null}
              {entry.es !== undefined ? (
                <Text style={styles.line}>ES: {entry.es}</Text>
              ) : null}
              <View style={styles.citations}>
                {entry.segmentIds.map((segmentId) => (
                  <CitationLink
                    key={segmentId}
                    segmentId={segmentId}
                    startMs={segmentTimes?.get(segmentId)}
                    onPress={onCitationPress}
                  />
                ))}
              </View>
            </View>
          ))}
          {translated ? null : (
            <Text style={styles.hint}>{TRANSLATION_HINT}</Text>
          )}
        </>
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
    gap: spacing.xs,
    paddingTop: spacing.md,
  },
  term: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  line: {
    ...typography.caption,
    color: colors.textPrimary,
  },
  hint: {
    ...typography.caption,
    color: colors.textSecondary,
    paddingTop: spacing.sm,
  },
  citations: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
});
