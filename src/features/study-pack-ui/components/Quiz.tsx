import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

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
      <View style={styles.card}>
        <Text style={styles.heading}>Quiz</Text>
        <Text style={styles.empty}>No quiz questions were generated.</Text>
      </View>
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
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.heading}>Quiz</Text>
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
              <Text style={styles.letter}>{OPTION_LETTERS[optionIndex]}</Text>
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
  question: {
    color: "#0f172a",
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 22,
  },
  options: {
    gap: 7,
  },
  option: {
    alignItems: "flex-start",
    backgroundColor: "#f8fafc",
    borderColor: "#e2e8f0",
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    padding: 10,
  },
  optionChosen: {
    borderColor: "#0284c7",
  },
  optionCorrect: {
    backgroundColor: "#ecfdf5",
    borderColor: "#34d399",
  },
  optionWrong: {
    backgroundColor: "#fef2f2",
    borderColor: "#fca5a5",
  },
  letter: {
    color: "#64748b",
    fontSize: 12,
    fontWeight: "800",
    lineHeight: 19,
  },
  optionText: {
    color: "#334155",
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  feedback: {
    borderRadius: 10,
    gap: 3,
    padding: 10,
  },
  feedbackCorrect: {
    backgroundColor: "#ecfdf5",
  },
  feedbackWrong: {
    backgroundColor: "#fef2f2",
  },
  feedbackTitle: {
    fontSize: 14,
    fontWeight: "800",
  },
  correctText: {
    color: "#047857",
  },
  wrongText: {
    color: "#b91c1c",
  },
  explanation: {
    color: "#475569",
    fontSize: 13,
    lineHeight: 19,
  },
  hint: {
    color: "#64748b",
    fontSize: 12,
  },
  next: {
    alignItems: "center",
    backgroundColor: "#0284c7",
    borderRadius: 10,
    paddingVertical: 10,
  },
  nextText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "700",
  },
  disabled: {
    backgroundColor: "#e2e8f0",
  },
  disabledText: {
    color: "#94a3b8",
  },
  pressed: {
    opacity: 0.7,
  },
});
