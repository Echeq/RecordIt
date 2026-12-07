import type { JSX } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";

import type { TranscriptRow } from "../types";
import { LaneBadge } from "./LaneBadge";

export interface DualLaneProps {
  readonly rows: readonly TranscriptRow[];
  /** Shows the listening state when there are no rows yet. */
  readonly listening?: boolean;
  readonly emptyLabel?: string;
}

/** Formats a row timestamp as `mm:ss`. */
export function formatTimestamp(startMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(startMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function TranscriptRowView({ row }: { readonly row: TranscriptRow }): JSX.Element {
  const interim = row.status === "interim";
  return (
    <View
      testID={`row-${row.id}`}
      style={styles.row}
      accessibilityLabel={`${formatTimestamp(row.startMs)}. ${row.zh}${
        row.translation !== undefined ? ` ${row.translation}` : ""
      }`}
    >
      <Text style={styles.timestamp}>{formatTimestamp(row.startMs)}</Text>
      <View style={styles.lines}>
        <Text style={[styles.zh, interim && styles.interim]} testID={interim ? "row-interim" : undefined}>
          {row.zh}
        </Text>
        {row.translation !== undefined ? (
          <View style={styles.translationRow}>
            <Text style={styles.translation}>{row.translation}</Text>
            {row.translationLane !== undefined ? (
              <LaneBadge lane={row.translationLane} />
            ) : null}
          </View>
        ) : null}
        {row.status === "error" ? (
          <Text style={styles.error}>Translation unavailable for this line.</Text>
        ) : null}
      </View>
    </View>
  );
}

/** Chinese transcript lane with the translated lane underneath each row. */
export function DualLane({
  rows,
  listening = false,
  emptyLabel,
}: DualLaneProps): JSX.Element {
  const emptyText = emptyLabel ?? (listening ? "Listening…" : "No transcript yet.");

  return (
    <FlatList
      testID="dual-lane"
      data={rows}
      keyExtractor={(row) => row.id}
      renderItem={({ item }) => <TranscriptRowView row={item} />}
      ListEmptyComponent={
        <View style={styles.empty} testID="dual-lane-empty">
          <Text style={styles.emptyText}>{emptyText}</Text>
        </View>
      }
      contentContainerStyle={rows.length === 0 ? styles.emptyContainer : styles.list}
    />
  );
}

const styles = StyleSheet.create({
  list: {
    gap: 2,
    paddingBottom: 24,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: "center",
  },
  empty: {
    alignItems: "center",
    paddingVertical: 36,
  },
  emptyText: {
    color: "#64748b",
    fontSize: 15,
    fontWeight: "600",
  },
  row: {
    flexDirection: "row",
    gap: 10,
    paddingVertical: 9,
  },
  timestamp: {
    color: "#94a3b8",
    fontVariant: ["tabular-nums"],
    fontSize: 12,
    marginTop: 2,
    width: 42,
  },
  lines: {
    flex: 1,
    gap: 4,
  },
  zh: {
    color: "#0f172a",
    fontSize: 17,
    lineHeight: 24,
  },
  interim: {
    fontStyle: "italic",
    opacity: 0.55,
  },
  translationRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  translation: {
    color: "#475569",
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  error: {
    color: "#b45309",
    fontSize: 12,
  },
});
