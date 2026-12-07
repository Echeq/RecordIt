import { StyleSheet, Text, View } from "react-native";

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
    <View style={styles.card}>
      <Text style={styles.heading}>Off-topic</Text>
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
  item: {
    borderTopColor: "#f1f5f9",
    borderTopWidth: 1,
    gap: 5,
    paddingTop: 10,
  },
  text: {
    color: "#334155",
    fontSize: 14,
    lineHeight: 21,
  },
  reason: {
    color: "#64748b",
    fontSize: 12,
    fontStyle: "italic",
    lineHeight: 17,
  },
  citations: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
});
