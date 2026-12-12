import { LargeTitle } from "@/features/recordit/components";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";

import {
  Card,
  Screen,
  colors,
  layout,
  radii,
  spacing,
  typography,
} from "@/ui";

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
}: PersonCardProps) {
  useUiLanguage();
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
