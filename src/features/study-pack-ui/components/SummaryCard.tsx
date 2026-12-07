import { StyleSheet, Text, View } from "react-native";

import type { LecturePackSummary } from "@/domain/lecturepack";

export interface SummaryCardProps {
  readonly summary: LecturePackSummary;
}

/** The lecture summary plus its bullet key points. */
export function SummaryCard({ summary }: SummaryCardProps) {
  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Summary</Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#ffffff",
    borderColor: "#e2e8f0",
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
    padding: 16,
  },
  heading: {
    color: "#0f172a",
    fontSize: 18,
    fontWeight: "800",
  },
  body: {
    color: "#334155",
    fontSize: 15,
    lineHeight: 23,
  },
  subheading: {
    color: "#0f172a",
    fontSize: 14,
    fontWeight: "700",
    marginTop: 4,
  },
  points: {
    gap: 6,
  },
  point: {
    flexDirection: "row",
    gap: 7,
  },
  bullet: {
    color: "#0284c7",
    fontSize: 15,
    lineHeight: 21,
  },
  pointText: {
    color: "#334155",
    flex: 1,
    fontSize: 14,
    lineHeight: 21,
  },
});
