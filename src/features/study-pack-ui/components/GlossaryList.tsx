import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { StyleSheet, Text, View } from "react-native";

import { Card, SectionHeader, colors, spacing, typography } from "@/ui";

import type { CitationTarget, StudyPackGlossaryView } from "../types";
import { CitationLink } from "./CitationLink";

/** Copy shown when no entry of the list carries a translation. */
const TRANSLATION_HINT = "Translations are available with a cloud study pack.";

export interface GlossaryListProps {
  readonly glossary: readonly StudyPackGlossaryView[];
  /**
   * Start time of each transcript segment, by segment id. The chip of an
   * entry shows the time of the first segment it cites, or `Source` when no
   * time is known for that segment.
   */
  readonly segmentTimes?: ReadonlyMap<string, number>;
  readonly onCitationPress: (target: CitationTarget) => void;
}

/** True when an entry carries at least one translation. */
function hasTranslation(entry: StudyPackGlossaryView): boolean {
  return entry.en !== undefined || entry.es !== undefined;
}

/** Segment ids of an entry in first-occurrence order, each one once. */
function distinctSegmentIds(segmentIds: readonly string[]): readonly string[] {
  return [...new Set(segmentIds)];
}

/**
 * Glossary terms with their Chinese form, the translations that are available
 * and one chip for every transcript segment they cite.
 */
export function GlossaryList({
  glossary,
  segmentTimes,
  onCitationPress,
}: GlossaryListProps) {
  useUiLanguage();
  const translated = glossary.some(hasTranslation);

  return (
    <Card style={styles.card}>
      <SectionHeader title={tr("Glossary")} style={styles.header} />
      {glossary.length === 0 ? (
        <Text style={styles.empty}>{tr("No glossary terms were extracted.")}</Text>
      ) : (
        <>
          {glossary.map((entry) => {
            // One chip stands for every segment the entry cites: it shows the
            // time of the first and the number of the others.
            const cited = distinctSegmentIds(entry.segmentIds);
            const first = cited[0];
            return (
              <View key={entry.id} style={styles.entry}>
                <Text style={styles.term}>{entry.term}</Text>
                <Text style={styles.line}>{tr("ZH: ")}{entry.zh}</Text>
                {entry.en !== undefined ? (
                  <Text style={styles.line}>{tr("EN: ")}{entry.en}</Text>
                ) : null}
                {entry.es !== undefined ? (
                  <Text style={styles.line}>{tr("ES: ")}{entry.es}</Text>
                ) : null}
                <View style={styles.citations}>
                  {first === undefined ? null : (
                    <CitationLink
                      segmentId={first}
                      startMs={segmentTimes?.get(first)}
                      additionalCount={cited.length - 1}
                      onPress={onCitationPress}
                    />
                  )}
                </View>
              </View>
            );
          })}
          {translated ? null : (
            <Text style={styles.hint}>{tr(TRANSLATION_HINT)}</Text>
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
