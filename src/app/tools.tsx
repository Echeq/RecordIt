import {tr,useUiLanguage} from "@/features/recordit/i18n";
import { router } from "expo-router";
import { useCallback } from "react";
import { StyleSheet, View } from "react-native";

import {
  BottomTabBar,
  Card,
  IconTile,
  LargeTitle,
  ListRow,
  Screen,
  SectionHeader,
  colors,
  layout,
  spacing,
  type IconName,
  type IconTone,
  type TabKey,
} from "@/ui";

interface AppEntry {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly icon: IconName;
  readonly tone: IconTone;
}

const RECORDIT: AppEntry = {
  id: "recordit",
  title: "RecordIt",
  subtitle: "Record a lecture and get notes",
  icon: "mic-outline",
  tone: "coral",
};

const EXPLORE: readonly AppEntry[] = [
  {
    id: "lab",
    title: "Lab",
    subtitle: "Discover new ideas",
    icon: "flask-outline",
    tone: "blue",
  },
  {
    id: "life",
    title: "1037.life",
    subtitle: "Campus life, all in hand",
    icon: "compass-outline",
    tone: "mint",
  },
];

const COURSE_HELP: readonly AppEntry[] = [
  {
    id: "ixuanxiu",
    title: "iXuanxiu",
    subtitle: "Course evaluations made easy",
    icon: "school-outline",
    tone: "peach",
  },
  {
    id: "wiki",
    title: "1037.wiki",
    subtitle: "Resource sharing at your fingertips",
    icon: "book-outline",
    tone: "blue",
  },
];

const EXERCISE: readonly AppEntry[] = [
  {
    id: "badminton",
    title: "Badminton with You",
    subtitle: "Find badminton partners on campus",
    icon: "tennisball-outline",
    tone: "peach",
  },
];

function navigateToTab(key: TabKey): void {
  switch (key) {
    case "schedule":
      router.push("/");
      break;
    case "notes":
      router.push("/notes");
      break;
    case "tools":
      return;
    case "me":
      router.push("/me");
      break;
  }
}

function Divider() {
  return <View style={styles.divider} />;
}

/**
 * Muted catalog entry.
 *
 * The row keeps the same tile and copy layout as an active app, but it is not
 * pressable and exposes a disabled accessibility state so assistive tech and
 * tests agree that the app is not available.
 */
function DisabledAppRow({ app }: { readonly app: AppEntry }) {
  return (
    <View
      accessibilityLabel={`${app.title}. ${app.subtitle}. Unavailable`}
      accessibilityRole="button"
      accessibilityState={{ disabled: true }}
      style={styles.disabled}
      testID={`tool-${app.id}`}
    >
      <ListRow
        icon={app.icon}
        showChevron={false}
        subtitle={app.subtitle}
        title={app.title}
        tone={app.tone}
      />
    </View>
  );
}

function DisabledAppList({ apps }: { readonly apps: readonly AppEntry[] }) {
  return (
    <Card padding={0} style={styles.list}>
      {apps.map((app, index) => (
        <View key={app.id}>
          {index > 0 ? <Divider /> : null}
          <DisabledAppRow app={app} />
        </View>
      ))}
    </Card>
  );
}

/** Tools tab: the Hustoday-style catalog. RecordIt is the only live app. */
export default function ToolsScreen() {
  useUiLanguage();
  const openRecordIt = useCallback((): void => {
    router.push("/recordit");
  }, []);

  return (
    <View style={styles.root}>
      <Screen
        contentContainerStyle={styles.content}
        edges={["top", "left", "right"]}
        padded={false}
        scroll
      >
        <View style={styles.titleRow}>
          <IconTile icon="build-outline" tone="coral" size={44} iconSize={24} />
          <LargeTitle
            title="Tools"
            subtitle="Apps and helpers for HUST"
            style={styles.title}
          />
        </View>

        <SectionHeader title="Explore" />
        <Card padding={0} style={styles.list}>
          <ListRow
            accessibilityLabel="RecordIt. Record a lecture and get notes"
            icon={RECORDIT.icon}
            onPress={openRecordIt}
            subtitle={tr(RECORDIT.subtitle)}
            testID="tool-recordit"
            title={RECORDIT.title}
            tone={RECORDIT.tone}
          />
          <Divider />
          {EXPLORE.map((app, index) => (
            <View key={app.id}>
              {index > 0 ? <Divider /> : null}
              <DisabledAppRow app={app} />
            </View>
          ))}
        </Card>

        <SectionHeader title="Course Help" />
        <DisabledAppList apps={COURSE_HELP} />

        <SectionHeader title="Exercise Companion" />
        <DisabledAppList apps={EXERCISE} />
      </Screen>
      <BottomTabBar active="tools" onSelect={navigateToTab} />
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
  titleRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
  },
  title: {
    flex: 1,
  },
  list: {
    overflow: "hidden",
  },
  divider: {
    backgroundColor: colors.separator,
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.lg + 40 + spacing.md,
  },
  disabled: {
    opacity: 0.5,
  },
});
