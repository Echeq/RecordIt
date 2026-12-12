import { tr, useUiLanguage } from "@/features/recordit/i18n";
import type { JSX } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";

import { laneLabel } from "@/features/translation";
import type { TranslationLane } from "@/features/translation";
import {
  Badge,
  IconTile,
  colors,
  radii,
  shadow,
  spacing,
  typography,
  type BadgeTone} from "@/ui";

import type { TranscriptRow } from "../types";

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

const LANE_TONES: Record<TranslationLane, BadgeTone> = {
  on_device: "onDevice",
  cloud: "cloud",
  mock: "mock",
};

function TranscriptRowView({ row }: { readonly row: TranscriptRow }): JSX.Element {
  useUiLanguage();
  const interim = row.status === "interim";
  return (
    <View
      testID={`row-${row.id}`}
      style={[styles.row, interim && styles.rowInterim]}
      accessibilityLabel={tr(`${formatTimestamp(row.startMs)}. ${row.zh}${
        row.translation !== undefined ? ` ${row.translation}` : ""
      }`)}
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
              <View
                accessibilityRole="text"
                accessibilityLabel={tr(`Translation lane: ${laneLabel(row.translationLane)}`)}
              >
                <Badge
                  label={tr(laneLabel(row.translationLane))}
                  tone={LANE_TONES[row.translationLane]}
                  testID="lane-badge"
                />
              </View>
            ) : null}
          </View>
        ) : null}
        {row.status === "error" ? (
          <Text style={styles.error}>{tr("Translation failed — see the message above.")}</Text>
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
  useUiLanguage();
  const emptyText = emptyLabel ?? (listening ? "Listening…" : "No transcript yet.");

  return (
    <FlatList
      testID="dual-lane"
      data={rows}
      keyExtractor={(row) => row.id}
      renderItem={({ item }) => <TranscriptRowView row={item} />}
      ListEmptyComponent={
        <View style={styles.empty} testID="dual-lane-empty">
          <IconTile icon="mic-outline" tone="coral" size={64} iconSize={28} />
          <Text style={styles.emptyText}>{tr(emptyText)}</Text>
          <Text style={styles.emptyCaption}>
            {tr("Captions appear here as the lecture is transcribed.")}</Text>
        </View>
      }
      contentContainerStyle={rows.length === 0 ? styles.emptyContainer : styles.list}
    />
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.sm,
    paddingBottom: spacing.xxl,
    paddingTop: spacing.xs,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: "center",
  },
  empty: {
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xxxl,
  },
  emptyText: {
    ...typography.headline,
    color: colors.textSecondary,
  },
  emptyCaption: {
    ...typography.caption,
    color: colors.textTertiary,
    textAlign: "center",
  },
  row: {
    ...shadow,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
    flexDirection: "row",
    gap: spacing.md,
    padding: spacing.lg,
  },
  rowInterim: {
    backgroundColor: colors.surfaceMuted,
    ...shadow,
  },
  timestamp: {
    ...typography.caption,
    color: colors.textSecondary,
    fontVariant: ["tabular-nums"],
    marginTop: 2,
    width: 40,
  },
  lines: {
    flex: 1,
    gap: spacing.xs,
  },
  zh: {
    color: colors.textPrimary,
    fontSize: 17,
    lineHeight: 25,
  },
  interim: {
    color: colors.textSecondary,
    fontStyle: "italic",
    opacity: 0.75,
  },
  translationRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  translation: {
    color: colors.textSecondary,
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 21,
  },
  error: {
    ...typography.caption,
    color: colors.peach,
    fontSize: 12,
    lineHeight: 16,
  },
});
