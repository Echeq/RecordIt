import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  Card,
  IconTile,
  LargeTitle,
  Screen,
  colors,
  layout,
  radii,
  spacing,
  typography,
  type IconName,
  type IconTone,
} from "@/ui";

interface ActionCardProps {
  readonly title: string;
  readonly body: string;
  readonly icon: IconName;
  readonly tone: IconTone;
  readonly onPress: () => void;
  readonly testID: string;
}

function ActionCard({
  title,
  body,
  icon,
  tone,
  onPress,
  testID,
}: ActionCardProps) {
  return (
    <Card
      accessibilityLabel={`${title}. ${body}`}
      onPress={onPress}
      padding={spacing.xl}
      style={styles.actionCard}
      testID={testID}
    >
      <IconTile icon={icon} size={52} tone={tone} />
      <View style={styles.actionText}>
        <Text style={styles.actionTitle}>{title}</Text>
        <Text style={styles.actionBody}>{body}</Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
    </Card>
  );
}

/** RecordIt hub: the three entry points into our app. */
export default function RecordItHubScreen() {
  const onBack = useCallback((): void => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/tools");
    }
  }, []);

  return (
    <View style={styles.root}>
      <Screen
        contentContainerStyle={styles.content}
        edges={["top", "left", "right"]}
        padded={false}
        scroll
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Back to Tools"
            accessibilityRole="button"
            hitSlop={layout.hitSlop}
            onPress={onBack}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
            testID="recordit-back"
          >
            <Ionicons name="chevron-back" size={24} color={colors.coral} />
          </Pressable>
          <LargeTitle
            style={styles.title}
            subtitle="Live captioning and study notes for HUST"
            title="RecordIt"
          />
        </View>

        <View style={styles.actions}>
          <ActionCard
            body="Chinese or English lecture, live translation"
            icon="mic-outline"
            onPress={() => router.push("/recordit/record")}
            testID="recordit-record-now"
            title="Record now"
            tone="coral"
          />
          <ActionCard
            body="Your saved sessions and study packs"
            icon="bookmark-outline"
            onPress={() => router.push("/recordit/saved")}
            testID="recordit-saved"
            title="Saved"
            tone="mint"
          />
          <ActionCard
            body="Processing mode and privacy"
            icon="settings-outline"
            onPress={() => router.push("/recordit/settings")}
            testID="recordit-settings"
            title="Settings"
            tone="blue"
          />
        </View>

        <Pressable
          accessibilityRole="link"
          hitSlop={layout.hitSlop}
          onPress={() => router.push("/demo")}
          style={({ pressed }) => [
            styles.demoLink,
            pressed && styles.pressed,
          ]}
          testID="recordit-demo-link"
        >
          <Text style={styles.demoLabel}>Demo &amp; diagnostics</Text>
        </Pressable>
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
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
  actions: {
    gap: spacing.md,
    marginTop: spacing.md,
  },
  actionCard: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.lg,
    minHeight: 104,
  },
  actionText: {
    flex: 1,
    gap: spacing.xs,
  },
  actionTitle: {
    ...typography.title,
    color: colors.textPrimary,
  },
  actionBody: {
    ...typography.body,
    color: colors.textSecondary,
  },
  demoLink: {
    alignSelf: "center",
    marginTop: spacing.xxl,
    padding: spacing.sm,
  },
  demoLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    textDecorationLine: "underline",
  },
  pressed: {
    opacity: 0.7,
  },
});
