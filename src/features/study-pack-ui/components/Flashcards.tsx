import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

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
      <View style={styles.card}>
        <Text style={styles.heading}>Flashcards</Text>
        <Text style={styles.empty}>No flashcards were generated.</Text>
      </View>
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
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.heading}>Flashcards</Text>
        <Text style={styles.counter} accessibilityLabel={`Flashcard ${index + 1} of ${flashcards.length}`}>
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
  header: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  heading: {
    color: "#0f172a",
    fontSize: 18,
    fontWeight: "800",
  },
  counter: {
    color: "#64748b",
    fontSize: 12,
    fontWeight: "700",
  },
  empty: {
    color: "#64748b",
    fontSize: 14,
    lineHeight: 20,
  },
  front: {
    backgroundColor: "#f8fafc",
    borderRadius: 12,
    gap: 5,
    minHeight: 92,
    padding: 12,
  },
  back: {
    backgroundColor: "#ecfdf5",
    borderRadius: 12,
    gap: 5,
    padding: 12,
  },
  sideLabel: {
    color: "#94a3b8",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.7,
  },
  frontText: {
    color: "#0f172a",
    fontSize: 16,
    fontWeight: "700",
    lineHeight: 23,
  },
  backText: {
    color: "#065f46",
    fontSize: 14,
    lineHeight: 21,
  },
  flip: {
    alignItems: "center",
    borderColor: "#0284c7",
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 9,
  },
  flipText: {
    color: "#0369a1",
    fontSize: 13,
    fontWeight: "700",
  },
  nav: {
    flexDirection: "row",
    gap: 8,
  },
  navButton: {
    alignItems: "center",
    backgroundColor: "#f1f5f9",
    borderRadius: 10,
    flex: 1,
    paddingVertical: 10,
  },
  navText: {
    color: "#334155",
    fontSize: 13,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.45,
  },
  disabledText: {
    color: "#94a3b8",
  },
  pressed: {
    opacity: 0.7,
  },
});
