import { LargeTitle } from "@/features/recordit/components";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  Card,
  IconTile,
    Screen,
  colors,
  layout,
  radii,
  spacing,
  typography,
  type IconName,
  type IconTone} from "@/ui";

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
  useUiLanguage();
  return (
    <Card
      accessibilityLabel={tr(`${title}. ${body}`)}
      onPress={onPress}
      padding={spacing.xl}
      style={styles.actionCard}
      testID={testID}
    >
      <IconTile icon={icon} size={52} tone={tone} />
      <View style={styles.actionText}>
        <Text style={styles.actionTitle}>{title}</Text>
        <Text style={styles.actionBody}>{tr(body)}</Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
    </Card>
  );
}

/** RecordIt hub: the three entry points into our app. */
export default function RecordItHubScreen() {
  useUiLanguage();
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
            accessibilityLabel={tr("Back to Tools")}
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
            subtitle={tr("Live captioning and study notes for HUST")}
            title={tr("RecordIt")}
          />
        </View>

        <View style={styles.actions}>

          <ActionCard
            body={tr("Chinese or English lecture, live translation")}
            icon="mic-outline"
            onPress={() => router.push("/recordit/record")}
            testID="recordit-record-now"
            title={tr("Record now")}
            tone="coral"
          />
          <ActionCard
            body={tr("Your saved sessions and study packs")}
            icon="bookmark-outline"
            onPress={() => router.push("/recordit/saved")}
            testID="recordit-saved"
            title={tr("Saved")}
            tone="mint"
          />
            <ActionCard
              body={tr("Generate from a saved transcript JSON")}
              icon="document-text-outline"
              onPress={() => router.push("/recordit/import")}
              testID="recordit-import"
              title={tr("Import transcript")}
              tone="blue"
            />
          <ActionCard
            body={tr("Processing mode and privacy")}
            icon="settings-outline"
            onPress={() => router.push("/recordit/settings")}
            testID="recordit-settings"
            title={tr("Settings")}
            tone="blue"
          />
          <ActionCard
            body={tr("The team behind RecordIt")}
            icon="people-outline"
            onPress={() => router.push("/recordit/credits")}
            testID="recordit-credits"
            title={tr("Credits")}
            tone="blue"
          />
        </View>

        <Pressable
          accessibilityRole="link"
          hitSlop={layout.hitSlop}
          onPress={() => router.push("/demo")}
          style={({ pressed }) => [styles.demoLink, pressed && styles.pressed]}
          testID="recordit-demo-link"
        >
          <Text style={styles.demoLabel}>{tr("Demo &amp; diagnostics")}</Text>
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
    width: "100%", maxWidth: 960, alignSelf: "center",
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
    flex: 1, minWidth: 0,
    gap: spacing.xs,
  },
  actionTitle: {
    ...typography.title,
    color: "#C05616",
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
