import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Card, SectionHeader, colors, radii, spacing, typography } from "@/ui";
import type { LecturePackFlashcard } from "@/domain/lecturepack";

export interface FlashcardsProps {
  readonly flashcards: readonly LecturePackFlashcard[];
}

/** One card at a time with flip, next/previous and a counter. */
export function Flashcards({ flashcards }: FlashcardsProps) {
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);

  if (flashcards.length === 0) {
    return (
      <Card style={styles.card}>
        <SectionHeader title="Flashcards" style={styles.header} />
        <Text style={styles.empty}>No flashcards were generated.</Text>
      </Card>
    );
  }

  const card = flashcards[Math.min(index, flashcards.length - 1)];
  const atStart = index === 0;
  const atEnd = index >= flashcards.length - 1;

  const move = (delta: number): void => {
    setIndex((current) => {
      const next = Math.min(
        Math.max(current + delta, 0),
        flashcards.length - 1,
      );
      return next;
    });
    setRevealed(false);
  };

  return (
    <Card style={styles.card}>
      <View style={styles.headerRow}>
        <SectionHeader title="Flashcards" style={styles.header} />
        <Text
          style={styles.counter}
          accessibilityLabel={`Flashcard ${index + 1} of ${flashcards.length}`}
        >
          {index + 1} / {flashcards.length}
        </Text>
      </View>

      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={`Flashcard ${index + 1} of ${flashcards.length}. Front: ${card.front}.${
          revealed ? ` Back: ${card.back}.` : ""
        }`}
        style={styles.front}
      >
        <Text style={styles.sideLabel}>FRONT</Text>
        <Text style={styles.frontText}>{card.front}</Text>
      </View>

      {revealed ? (
        <View style={styles.back}>
          <Text style={styles.sideLabel}>BACK</Text>
          <Text style={styles.backText}>{card.back}</Text>
        </View>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={revealed ? "Hide answer" : "Show answer"}
        onPress={() => setRevealed((value) => !value)}
        style={({ pressed }) => [styles.flip, pressed && styles.pressed]}
      >
        <Text style={styles.flipText}>{revealed ? "Hide answer" : "Show answer"}</Text>
      </Pressable>

      <View style={styles.nav}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous flashcard"
          accessibilityState={{ disabled: atStart }}
          disabled={atStart}
          onPress={() => move(-1)}
          style={({ pressed }) => [
            styles.navButton,
            atStart && styles.disabled,
            pressed && !atStart ? styles.pressed : undefined,
          ]}
        >
          <Text style={[styles.navText, atStart && styles.disabledText]}>Previous</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next flashcard"
          accessibilityState={{ disabled: atEnd }}
          disabled={atEnd}
          onPress={() => move(1)}
          style={({ pressed }) => [
            styles.navButton,
            atEnd && styles.disabled,
            pressed && !atEnd ? styles.pressed : undefined,
          ]}
        >
          <Text style={[styles.navText, atEnd && styles.disabledText]}>Next</Text>
        </Pressable>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
  },
  headerRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  header: {
    flex: 1,
    paddingBottom: 0,
    paddingTop: 0,
  },
  counter: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
  },
  empty: {
    ...typography.body,
    color: colors.textSecondary,
  },
  front: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    gap: spacing.xs,
    minHeight: 92,
    padding: spacing.md,
  },
  back: {
    backgroundColor: colors.mintSurface,
    borderRadius: radii.md,
    gap: spacing.xs,
    padding: spacing.md,
  },
  sideLabel: {
    ...typography.caption,
    color: colors.textTertiary,
    fontWeight: "700",
    letterSpacing: 0.7,
  },
  frontText: {
    ...typography.headline,
    color: colors.textPrimary,
    lineHeight: 23,
  },
  backText: {
    ...typography.body,
    color: colors.success,
  },
  flip: {
    alignItems: "center",
    backgroundColor: colors.coral,
    borderRadius: radii.button,
    paddingVertical: spacing.sm + 1,
  },
  flipText: {
    ...typography.headline,
    color: colors.onCoral,
    fontSize: 15,
    lineHeight: 20,
  },
  nav: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  navButton: {
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.button,
    flex: 1,
    paddingVertical: spacing.sm + 2,
  },
  navText: {
    ...typography.headline,
    color: colors.coralPressed,
    fontSize: 15,
    lineHeight: 20,
  },
  disabled: {
    opacity: 0.5,
  },
  disabledText: {
    color: colors.textTertiary,
  },
  pressed: {
    opacity: 0.7,
  },
});
