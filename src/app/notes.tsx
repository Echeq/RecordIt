import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import {
  BottomTabBar,
  IconTile,
  LargeTitle,
  Screen,
  colors,
  layout,
  spacing,
  typography,
  type TabKey,
} from "@/ui";

function navigateToTab(key: TabKey): void {
  switch (key) {
    case "schedule":
      router.push("/");
      break;
    case "notes":
      return;
    case "tools":
      router.push("/tools");
      break;
    case "me":
      router.push("/me");
      break;
  }
}

/**
 * Notes tab: a deliberately blank social feed.
 *
 * The MVP has no accounts and no posts yet, so the screen shows one honest
 * placeholder and open space instead of sample content.
 */
export default function NotesScreen() {
  return (
    <View style={styles.root}>
      <Screen
        contentContainerStyle={styles.content}
        edges={["top", "left", "right"]}
        padded={false}
      >
        <View style={styles.header}>
          <LargeTitle title="Notes" subtitle="Following" />
        </View>

        <View style={styles.feed}>
          <IconTile
            accessibilityLabel="No followed accounts"
            icon="people-outline"
            size={64}
            tone="coral"
          />
          <Text style={styles.emptyText}>
            You haven&apos;t followed github.com/ECHEQ/
          </Text>
        </View>
      </Screen>
      <BottomTabBar active="notes" onSelect={navigateToTab} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    flex: 1,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
  },
  header: {
    paddingBottom: spacing.md,
  },
  feed: {
    alignItems: "center",
    flex: 1,
    gap: spacing.lg,
    justifyContent: "center",
    paddingBottom: spacing.xxxl * 2,
  },
  emptyText: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
  },
});
