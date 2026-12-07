import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Card, SectionHeader, colors, radii, spacing, typography } from "@/ui";
import type { LecturePackQuizQuestion } from "@/domain/lecturepack";

export interface QuizProps {
  readonly quiz: readonly LecturePackQuizQuestion[];
}

const OPTION_LETTERS = ["A", "B", "C", "D"] as const;

/** Five-question self-check with immediate answer feedback. */
export function Quiz({ quiz }: QuizProps) {
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);

  if (quiz.length === 0) {
    return (
      <Card style={styles.card}>
        <SectionHeader title="Quiz" style={styles.header} />
        <Text style={styles.empty}>No quiz questions were generated.</Text>
      </Card>
    );
  }

  const question = quiz[Math.min(index, quiz.length - 1)];
  const answered = selected !== null;
  const isCorrect = selected === question.answerIndex;
  const atEnd = index >= quiz.length - 1;

  const next = (): void => {
    setIndex((current) => Math.min(current + 1, quiz.length - 1));
    setSelected(null);
  };

  return (
    <Card style={styles.card}>
      <View style={styles.headerRow}>
        <SectionHeader title="Quiz" style={styles.header} />
        <Text
          style={styles.counter}
          accessibilityLabel={`Question ${index + 1} of ${quiz.length}`}
        >
          {index + 1} / {quiz.length}
        </Text>
      </View>

      <Text style={styles.question}>{question.question}</Text>

      <View style={styles.options}>
        {question.options.map((option, optionIndex) => {
          const chosen = selected === optionIndex;
          const showCorrect =
            answered && optionIndex === question.answerIndex;
          const showWrong = answered && chosen && !isCorrect;
          return (
            <Pressable
              key={`${question.id}-${optionIndex}`}
              accessibilityRole="button"
              accessibilityLabel={`Option ${OPTION_LETTERS[optionIndex]}: ${option}`}
              accessibilityState={{ selected: chosen, disabled: answered }}
              disabled={answered}
              onPress={() => setSelected(optionIndex)}
              style={({ pressed }) => [
                styles.option,
                chosen && styles.optionChosen,
                showCorrect && styles.optionCorrect,
                showWrong && styles.optionWrong,
                pressed && !answered ? styles.pressed : undefined,
              ]}
            >
              <Text style={[styles.letter, chosen && styles.letterChosen]}>
                {OPTION_LETTERS[optionIndex]}
              </Text>
              <Text style={styles.optionText}>{option}</Text>
            </Pressable>
          );
        })}
      </View>

      {answered ? (
        <View
          accessible
          accessibilityRole="text"
          accessibilityLabel={`${isCorrect ? "Correct" : "Incorrect"}. ${
            question.explanation ?? "No explanation provided."
          }`}
          style={[styles.feedback, isCorrect ? styles.feedbackCorrect : styles.feedbackWrong]}
        >
          <Text
            style={[
              styles.feedbackTitle,
              isCorrect ? styles.correctText : styles.wrongText,
            ]}
          >
            {isCorrect ? "Correct" : "Incorrect"}
          </Text>
          <Text style={styles.explanation}>
            {question.explanation ??
              `The correct answer is ${OPTION_LETTERS[question.answerIndex]}.`}
          </Text>
        </View>
      ) : (
        <Text style={styles.hint}>Choose one answer to reveal the result.</Text>
      )}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={atEnd ? "Quiz finished" : "Next question"}
        accessibilityState={{ disabled: !answered || atEnd }}
        disabled={!answered || atEnd}
        onPress={next}
        style={({ pressed }) => [
          styles.next,
          (!answered || atEnd) && styles.disabled,
          pressed && answered && !atEnd ? styles.pressed : undefined,
        ]}
      >
        <Text style={[styles.nextText, (!answered || atEnd) && styles.disabledText]}>
          {atEnd ? "Quiz finished" : "Next question"}
        </Text>
      </Pressable>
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
  question: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  options: {
    gap: spacing.sm,
  },
  option: {
    alignItems: "flex-start",
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.separator,
    borderRadius: radii.md,
    borderWidth: 1,
    flexDirection: "row",
    gap: spacing.sm,
    padding: spacing.md,
  },
  optionChosen: {
    backgroundColor: colors.coralSurface,
    borderColor: colors.coral,
  },
  optionCorrect: {
    backgroundColor: colors.mintSurface,
    borderColor: colors.success,
  },
  optionWrong: {
    backgroundColor: colors.coralSurface,
    borderColor: colors.danger,
  },
  letter: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "700",
    lineHeight: 20,
  },
  letterChosen: {
    color: colors.coralPressed,
  },
  optionText: {
    ...typography.body,
    color: colors.textPrimary,
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  feedback: {
    borderRadius: radii.md,
    gap: spacing.xs,
    padding: spacing.md,
  },
  feedbackCorrect: {
    backgroundColor: colors.mintSurface,
  },
  feedbackWrong: {
    backgroundColor: colors.coralSurface,
  },
  feedbackTitle: {
    ...typography.headline,
    fontSize: 15,
    lineHeight: 20,
  },
  correctText: {
    color: colors.success,
  },
  wrongText: {
    color: colors.danger,
  },
  explanation: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  hint: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  next: {
    alignItems: "center",
    backgroundColor: colors.coral,
    borderRadius: radii.button,
    paddingVertical: spacing.sm + 2,
  },
  nextText: {
    ...typography.headline,
    color: colors.onCoral,
    fontSize: 15,
    lineHeight: 20,
  },
  disabled: {
    backgroundColor: colors.surfaceMuted,
  },
  disabledText: {
    color: colors.textTertiary,
  },
  pressed: {
    opacity: 0.7,
  },
});
