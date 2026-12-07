import { Link } from "expo-router";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { PRODUCT_NAME, TAGLINE } from "@/constants/product";

export default function HomeScreen() {
  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.kicker}>Campus lecture companion</Text>
        <Text style={styles.title}>{PRODUCT_NAME}</Text>
        <Text style={styles.tagline}>{TAGLINE}</Text>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>One lecture, two lanes</Text>
          <Text style={styles.body}>
            Record a Chinese lecture and read English and Spanish captions live.
            After class, the same session becomes a study pack with a summary,
            glossary, dates, flashcards and a quiz.
          </Text>
        </View>

        <Link href="/live" asChild>
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.primaryButton,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.primaryLabel}>Start a live session</Text>
          </Pressable>
        </Link>

        <Link href="/demo" asChild>
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.secondaryButton,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.secondaryLabel}>Open demo mode</Text>
          </Pressable>
        </Link>

        <Text style={styles.note}>
          Recording, speech recognition and translation run in an Expo
          development build. Expo Go is not supported.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#0b1220",
  },
  container: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingVertical: 32,
    gap: 16,
  },
  kicker: {
    color: "#7dd3fc",
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: 1.2,
    textTransform: "uppercase",
  },
  title: {
    color: "#f8fafc",
    fontSize: 40,
    fontWeight: "800",
    letterSpacing: -1,
  },
  tagline: {
    color: "#cbd5e1",
    fontSize: 17,
    lineHeight: 26,
  },
  card: {
    backgroundColor: "#111c30",
    borderColor: "#1e293b",
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
    padding: 18,
  },
  cardTitle: {
    color: "#e2e8f0",
    fontSize: 17,
    fontWeight: "700",
  },
  body: {
    color: "#94a3b8",
    fontSize: 15,
    lineHeight: 23,
  },
  primaryButton: {
    alignItems: "center",
    backgroundColor: "#38bdf8",
    borderRadius: 14,
    paddingVertical: 15,
  },
  primaryLabel: {
    color: "#082f49",
    fontSize: 16,
    fontWeight: "700",
  },
  secondaryButton: {
    alignItems: "center",
    borderColor: "#38bdf8",
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 15,
  },
  secondaryLabel: {
    color: "#7dd3fc",
    fontSize: 16,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.75,
  },
  note: {
    color: "#64748b",
    fontSize: 13,
    lineHeight: 19,
    marginTop: 8,
  },
});
