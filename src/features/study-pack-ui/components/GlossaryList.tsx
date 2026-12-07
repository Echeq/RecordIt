import { StyleSheet, Text, View } from "react-native";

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
    <View style={styles.card}>
      <Text style={styles.heading}>Glossary</Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#ffffff",
    borderColor: "#e2e8f0",
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
    padding: 16,
  },
  heading: {
    color: "#0f172a",
    fontSize: 18,
    fontWeight: "800",
  },
  empty: {
    color: "#64748b",
    fontSize: 14,
    lineHeight: 20,
  },
  entry: {
    borderTopColor: "#f1f5f9",
    borderTopWidth: 1,
    gap: 7,
    paddingTop: 10,
  },
  term: {
    color: "#0f172a",
    fontSize: 15,
    fontWeight: "800",
  },
  columns: {
    flexDirection: "row",
    gap: 8,
  },
  column: {
    flex: 1,
    gap: 2,
  },
  columnLabel: {
    color: "#94a3b8",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.6,
  },
  value: {
    color: "#334155",
    fontSize: 13,
    lineHeight: 19,
  },
  citations: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
});
