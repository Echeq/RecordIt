import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { StyleSheet, Pressable, Text, View } from "react-native";

import { PRODUCT_NAME, TAGLINE } from "@/constants/product";
import {
  BottomTabBar,
  Card,
  EmptyState,
  IconTile,
  LargeTitle,
  PrimaryButton,
  Screen,
  SectionHeader,
  colors,
  layout,
  radii,
  spacing,
  typography,
  type TabKey,
} from "@/ui";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatDate(date: Date): string {
  return `${date.getFullYear()}/${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`;
}

/** ISO 8601 week number, computed in UTC so daylight saving cannot shift it. */
function isoWeekNumber(date: Date): number {
  const current = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  );
  const dayNumber = current.getUTCDay() || 7;
  current.setUTCDate(current.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(current.getUTCFullYear(), 0, 1));
  return Math.ceil(
    ((current.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
}

function startOfWeek(date: Date): Date {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

function isSameDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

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
      router.push("/me");
      break;
  }
}

function HeaderAction({
  label,
  icon,
  onPress,
}: {
  readonly label: string;
  readonly icon: "menu" | "settings-outline" | "add";
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={layout.hitSlop}
      onPress={onPress}
      style={({ pressed }) => [
        styles.headerAction,
        pressed ? styles.pressed : undefined,
      ]}
    >
      <Ionicons name={icon} size={20} color={colors.textPrimary} />
    </Pressable>
  );
}

export default function HomeScreen() {
  const today = new Date();
  const weekStart = startOfWeek(today);
  const week = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(weekStart);
    day.setDate(weekStart.getDate() + index);
    return day;
  });

  return (
    <View style={styles.root}>
      <Screen
        scroll
        edges={["top", "left", "right"]}
        contentContainerStyle={styles.content}
      >
        <LargeTitle
          title="Schedule"
          subtitle={`${formatDate(today)} · WK ${isoWeekNumber(today)}`}
          actions={
            <>
              <HeaderAction label="Open menu" icon="menu" onPress={() => undefined} />
              <HeaderAction
                label="Open settings"
                icon="settings-outline"
                onPress={() => undefined}
              />
              <HeaderAction label="Add a class" icon="add" onPress={() => undefined} />
            </>
          }
        />

        <Card style={styles.weekCard} padding={spacing.sm}>
          <View style={styles.weekRow}>
            {week.map((day, index) => {
              const isToday = isSameDay(day, today);
              return (
                <View key={WEEKDAYS[index]} style={styles.dayColumn}>
                  <Text style={[styles.dayLabel, isToday && styles.dayLabelToday]}>
                    {WEEKDAYS[index]}
                  </Text>
                  <View style={[styles.dayCircle, isToday && styles.dayCircleToday]}>
                    <Text
                      style={[styles.dayNumber, isToday && styles.dayNumberToday]}
                    >
                      {day.getDate()}
                    </Text>
                  </View>
                  <View style={[styles.dayDot, isToday && styles.dayDotToday]} />
                </View>
              );
            })}
          </View>
        </Card>

        <Card style={styles.hero} padding={spacing.xl}>
          <View style={styles.heroHeader}>
            <IconTile icon="calendar-outline" tone="coral" size={44} />
            <View style={styles.heroText}>
              <Text style={styles.heroKicker}>Today</Text>
              <Text style={styles.heroTitle}>No classes imported yet</Text>
              <Text style={styles.heroBody}>
                Import your timetable to see today&apos;s lectures here, or start
                recording straight away.
              </Text>
            </View>
          </View>
          <PrimaryButton
            label="Record a lecture"
            onPress={() => router.push("/live")}
            fullWidth
          />
        </Card>

        <SectionHeader
          title="Recent study packs"
          action={{
            label: "View study packs",
            accessibilityLabel: "View study packs",
            onPress: () => router.push("/study"),
          }}
        />

        <Card padding={0}>
          <EmptyState
            title="No study packs yet"
            body="Finish a live session to get a summary, glossary, dates, flashcards and a quiz."
            icon="library-outline"
            tone="blue"
          />
        </Card>

        <View style={styles.brand}>
          <Text style={styles.brandName}>{PRODUCT_NAME}</Text>
          <Text style={styles.brandTagline}>{TAGLINE}</Text>
        </View>
      </Screen>

      <BottomTabBar active="schedule" onSelect={navigateToTab} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    paddingBottom: spacing.xxl,
  },
  headerAction: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.full,
    height: 32,
    justifyContent: "center",
    width: 32,
  },
  pressed: {
    opacity: 0.6,
  },
  weekCard: {
    marginBottom: spacing.lg,
  },
  weekRow: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  dayColumn: {
    alignItems: "center",
    flex: 1,
    gap: 6,
    paddingVertical: spacing.xs,
  },
  dayLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontSize: 11,
    lineHeight: 13,
    fontWeight: "600",
  },
  dayLabelToday: {
    color: colors.coral,
  },
  dayCircle: {
    alignItems: "center",
    borderRadius: radii.full,
    height: 30,
    justifyContent: "center",
    width: 30,
  },
  dayCircleToday: {
    backgroundColor: colors.coral,
  },
  dayNumber: {
    ...typography.headline,
    color: colors.textPrimary,
    fontSize: 16,
    lineHeight: 20,
  },
  dayNumberToday: {
    color: colors.onCoral,
    fontWeight: "700",
  },
  dayDot: {
    backgroundColor: colors.transparent,
    borderRadius: radii.full,
    height: 4,
    width: 4,
  },
  dayDotToday: {
    backgroundColor: colors.coral,
  },
  hero: {
    gap: spacing.lg,
    marginBottom: spacing.sm,
  },
  heroHeader: {
    flexDirection: "row",
    gap: spacing.md,
  },
  heroText: {
    flex: 1,
    gap: 2,
  },
  heroKicker: {
    ...typography.caption,
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  heroTitle: {
    ...typography.title,
    color: colors.textPrimary,
    fontSize: 20,
    lineHeight: 26,
  },
  heroBody: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  brand: {
    alignItems: "center",
    gap: 2,
    marginTop: spacing.xxxl,
  },
  brandName: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
  },
  brandTagline: {
    ...typography.caption,
    color: colors.textTertiary,
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
  },
});
