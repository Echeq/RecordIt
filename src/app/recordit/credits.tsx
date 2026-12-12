import { LargeTitle } from "@/features/recordit/components";
import { CreditsSection } from "@/features/recordit/components/CreditsSection";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";

import { Screen, colors, layout, radii, spacing } from "@/ui";

/** Credits: the students behind RecordIt and the competition repository. */
export default function RecordItCreditsScreen() {
  useUiLanguage();
  return (
    <Screen
      contentContainerStyle={styles.content}
      edges={["top", "left", "right"]}
      padded={false}
      scroll
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel={tr("Back to RecordIt")}
          accessibilityRole="button"
          hitSlop={layout.hitSlop}
          onPress={() => router.back()}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          testID="credits-back"
        >
          <Ionicons name="chevron-back" size={24} color={colors.coral} />
        </Pressable>
        <LargeTitle
          style={styles.title}
          subtitle={tr("The people behind RecordIt")}
          title={tr("Credits")}
        />
      </View>

      <CreditsSection />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    alignSelf: "center",
    gap: spacing.md,
    maxWidth: 960,
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
    width: "100%",
  },
  header: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.sm,
  },
  back: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    height: 40,
    justifyContent: "center",
    marginTop: spacing.sm,
    width: 40,
  },
  title: {
    flex: 1,
  },
  pressed: {
    opacity: 0.7,
  },
});
