import { router } from "expo-router";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";

import { CreditsSection } from "@/features/recordit/components/CreditsSection";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import {
  BottomTabBar,
  LargeTitle,
  Screen,
  colors,
  layout,
  spacing,
  typography,
  type TabKey,
} from "@/ui";

const ECHEQ_URL = "https://github.com/echeq";

function navigateToTab(key: TabKey): void {
  switch (key) {
    case "schedule":
      router.push("/");
      break;
    case "notes":
      router.push("/notes");
      break;
    case "tools":
      router.push("/tools");
      break;
    case "me":
      return;
  }
}

/**
 * Host profile tab.
 *
 * Uses the same shell as the Notes tab: a large title, one honest placeholder
 * (now a link to the ECHEQ profile) and open space. The team credits are
 * shared with the RecordIt Credits screen.
 */
export default function MeScreen() {
  useUiLanguage();
  return (
    <View style={styles.root}>
      <Screen
        contentContainerStyle={styles.content}
        edges={["top", "left", "right"]}
        padded={false}
        scroll
      >
        <LargeTitle title="Me" subtitle="Your campus profile" />

        <View style={styles.intro}>
          <Pressable
            accessibilityRole="link"
            onPress={() => {
              void Linking.openURL(ECHEQ_URL);
            }}
            style={({ pressed }) => [pressed && styles.pressed]}
            testID="me-github-link"
          >
            <Text style={styles.emptyText}>
              {tr("You haven't followed github.com/ECHEQ/")}
            </Text>
          </Pressable>
        </View>

        <CreditsSection />
      </Screen>
      <BottomTabBar active="me" onSelect={navigateToTab} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    gap: spacing.md,
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
  },
  intro: {
    alignItems: "center",
    paddingVertical: spacing.xl,
  },
  emptyText: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.6,
  },
});
