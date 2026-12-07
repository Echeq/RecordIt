import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useCallback } from "react";
import { StyleSheet, Text, View } from "react-native";

import {
  BottomTabBar,
  Card,
  IconTile,
  PrimaryButton,
  Screen,
  SectionHeader,
  colors,
  layout,
  radii,
  spacing,
  typography,
  type IconName,
  type IconTone,
  type TabKey,
} from "@/ui";

interface InfoRowProps {
  readonly icon: IconName;
  readonly tone: IconTone;
  readonly title: string;
  readonly body: string;
}

function Divider() {
  return <View style={styles.divider} />;
}

function InfoRow({ icon, tone, title, body }: InfoRowProps) {
  return (
    <View style={styles.infoRow}>
      <IconTile icon={icon} tone={tone} size={38} iconSize={19} />
      <View style={styles.infoText}>
        <Text style={styles.infoTitle}>{title}</Text>
        <Text style={styles.infoBody}>{body}</Text>
      </View>
    </View>
  );
}

/** Profile tab: identity, honest placeholders and data-handling notes. */
export default function MeScreen() {
  const onTabSelect = useCallback((key: TabKey): void => {
    switch (key) {
      case "me":
        return;
      case "notes":
        router.push("/notes");
        return;
      case "tools":
        router.push("/tools");
        return;
      case "schedule":
        router.push("/");
        return;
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
        <View style={styles.profile}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>TL</Text>
          </View>
          <Text accessibilityRole="header" style={styles.name}>
            Two-Lane Live
          </Text>
          <Text style={styles.subtitle}>Lecture companion for HUST</Text>
        </View>

        <View style={styles.statsRow}>
          <Card
            accessibilityLabel="Sessions"
            onPress={() => router.push("/live")}
            style={styles.statCard}
          >
            <View style={styles.statHeader}>
              <IconTile icon="mic-outline" tone="coral" size={34} iconSize={18} />
              <Ionicons
                name="chevron-forward"
                size={18}
                color={colors.textTertiary}
              />
            </View>
            <Text style={styles.statValue}>—</Text>
            <Text style={styles.statLabel}>Sessions</Text>
          </Card>
          <Card
            accessibilityLabel="Study packs"
            onPress={() => router.push("/study")}
            style={styles.statCard}
          >
            <View style={styles.statHeader}>
              <IconTile
                icon="document-text-outline"
                tone="mint"
                size={34}
                iconSize={18}
              />
              <Ionicons
                name="chevron-forward"
                size={18}
                color={colors.textTertiary}
              />
            </View>
            <Text style={styles.statValue}>—</Text>
            <Text style={styles.statLabel}>Study packs</Text>
          </Card>
        </View>

        <SectionHeader title="Settings" />
        <Card padding={0} style={styles.sheet}>
          <InfoRow
            body="On-device first. Cloud summaries require your explicit consent."
            icon="shield-checkmark-outline"
            title="Privacy"
            tone="mint"
          />
          <Divider />
          <InfoRow
            body="Audio stays on this device. No raw audio is uploaded."
            icon="phone-portrait-outline"
            title="Data retention"
            tone="blue"
          />
          <Divider />
          <InfoRow
            body="Hackathon MVP. Exports use the LecturePack JSON format."
            icon="information-circle-outline"
            title="About"
            tone="peach"
          />
        </Card>

        <Card style={styles.exportCard}>
          <PrimaryButton
            disabled
            fullWidth
            label="Export LecturePack"
            onPress={() => undefined}
          />
          <Text style={styles.exportCaption}>
            Available after a live session creates a study pack.
          </Text>
        </Card>
      </Screen>
      <BottomTabBar active="me" onSelect={onTabSelect} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    gap: spacing.lg,
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.lg,
  },
  profile: {
    alignItems: "center",
    gap: spacing.sm,
    paddingTop: spacing.lg,
  },
  avatar: {
    alignItems: "center",
    backgroundColor: colors.coralSurface,
    borderRadius: radii.pill,
    height: 88,
    justifyContent: "center",
    width: 88,
  },
  avatarText: {
    ...typography.largeTitle,
    color: colors.coralPressed,
    fontSize: 32,
    lineHeight: 38,
  },
  name: {
    ...typography.title,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
  },
  statsRow: {
    flexDirection: "row",
    gap: spacing.md,
  },
  statCard: {
    flex: 1,
    gap: spacing.sm,
  },
  statHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  statValue: {
    ...typography.largeTitle,
    color: colors.textPrimary,
    fontSize: 30,
    lineHeight: 36,
  },
  statLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
  },
  sheet: {
    overflow: "hidden",
  },
  infoRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
    padding: spacing.lg,
  },
  infoText: {
    flex: 1,
    gap: spacing.xs,
  },
  infoTitle: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  infoBody: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  divider: {
    backgroundColor: colors.separator,
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.lg + 38 + spacing.md,
  },
  exportCard: {
    gap: spacing.sm,
  },
  exportCaption: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: "center",
  },
});
