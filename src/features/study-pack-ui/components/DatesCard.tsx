import { StyleSheet, Text, View } from "react-native";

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
    <View style={styles.card}>
      <Text style={styles.heading}>Dates</Text>
      {dates.length === 0 ? (
        <Text style={styles.empty}>No dates or deadlines were found.</Text>
      ) : (
        dates.map((entry) => (
          <View key={`${entry.kind}-${entry.label}-${entry.value}`} style={styles.row}>
            <View style={styles.rowText}>
              <Text style={styles.kind}>{entry.kind.toUpperCase()}</Text>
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
  row: {
    borderTopColor: "#f1f5f9",
    borderTopWidth: 1,
    gap: 6,
    paddingTop: 9,
  },
  rowText: {
    gap: 2,
  },
  kind: {
    color: "#b45309",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.6,
  },
  label: {
    color: "#0f172a",
    fontSize: 14,
    fontWeight: "700",
  },
  value: {
    color: "#475569",
    fontSize: 13,
    lineHeight: 19,
  },
  citations: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
});
