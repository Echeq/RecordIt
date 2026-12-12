import Ionicons from "@expo/vector-icons/Ionicons";
import type { JSX } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";

import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { Card, colors, spacing, typography } from "@/ui";

const ELVIS_URL = "https://github.com/echeq";
const ARMANDO_URL = "https://github.com/armandoqiu511";
const PROJECT_URL = "https://github.com/Echeq/RecordIt-Bingyan-Competition2026";

interface PersonCardProps {
  readonly name: string;
  readonly chineseName: string;
  readonly role: string;
  readonly url: string;
  readonly testID: string;
}

/** One team member: a linked name above their Chinese name and role. */
function PersonCard({
  name,
  chineseName,
  role,
  url,
  testID,
}: PersonCardProps): JSX.Element {
  return (
    <Card padding={spacing.xl} style={styles.card}>
      <Pressable
        accessibilityRole="link"
        onPress={() => {
          void Linking.openURL(url);
        }}
        style={({ pressed }) => [pressed && styles.pressed]}
        testID={testID}
      >
        <Text style={styles.name}>{name}</Text>
      </Pressable>
      <Text style={styles.chineseName}>{chineseName}</Text>
      <Text style={styles.role}>{role}</Text>
    </Card>
  );
}

/**
 * Team credits: the two students behind RecordIt and the competition repo.
 *
 * Pure presentational block shared by the Credits screen and the Me tab; it
 * owns no navigation and only opens the links through `Linking`.
 */
export function CreditsSection(): JSX.Element {
  useUiLanguage();
  return (
    <View style={styles.section}>
      <View style={styles.people}>
        <PersonCard
          chineseName="陈昌发"
          name="ELVIS ENRIQUE CHEN QIU"
          role="SOFTWARE ENGINEER STUDENT"
          testID="credit-elvis"
          url={ELVIS_URL}
        />
        <PersonCard
          chineseName="邱文安"
          name="ARMANDO QIU WU"
          role="COMPUTER SCIENCE STUDENT"
          testID="credit-armando"
          url={ARMANDO_URL}
        />
      </View>

      <Card padding={spacing.xl} style={styles.projectCard}>
        <Text style={styles.projectLabel}>{tr("Project")}</Text>
        <Text style={styles.projectName}>RecordIt — Bingyan Competition 2026</Text>
        <Pressable
          accessibilityRole="link"
          onPress={() => {
            void Linking.openURL(PROJECT_URL);
          }}
          style={({ pressed }) => [styles.projectLink, pressed && styles.pressed]}
          testID="credit-project"
        >
          <Text style={styles.projectLinkLabel}>{tr("Project repository")}</Text>
          <Ionicons
            color={colors.blue}
            name="open-outline"
            size={16}
            style={styles.projectLinkIcon}
          />
        </Pressable>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    gap: spacing.md,
    width: "100%",
  },
  people: {
    gap: spacing.md,
  },
  card: {
    gap: spacing.xs,
  },
  name: {
    color: colors.blue,
    fontSize: 20,
    fontWeight: "700",
    lineHeight: 26,
    textDecorationLine: "underline",
  },
  chineseName: {
    ...typography.body,
    color: colors.textPrimary,
  },
  role: {
    ...typography.caption,
    color: colors.textSecondary,
    letterSpacing: 0.6,
  },
  projectCard: {
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  projectLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
  },
  projectName: {
    color: colors.textPrimary,
    fontSize: 18,
    fontWeight: "600",
    lineHeight: 24,
  },
  projectLink: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.xs,
  },
  projectLinkIcon: {
    marginTop: 1,
  },
  projectLinkLabel: {
    color: colors.blue,
    fontSize: 15,
    fontWeight: "600",
    lineHeight: 20,
    textDecorationLine: "underline",
  },
  pressed: {
    opacity: 0.7,
  },
});
