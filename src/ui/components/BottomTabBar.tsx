import type { JSX } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { SafeAreaView } from "react-native-safe-area-context";

import { colors, layout, typography } from "../tokens";

export type TabKey = "schedule" | "notes" | "tools" | "me";

interface TabItem {
  readonly key: TabKey;
  readonly label: string;
  readonly icon: "calendar" | "document-text" | "briefcase" | "person";
}

const TABS: readonly TabItem[] = [
  { key: "schedule", label: "Schedule", icon: "calendar" },
  { key: "notes", label: "Notes", icon: "document-text" },
  { key: "tools", label: "Tools", icon: "briefcase" },
  { key: "me", label: "Me", icon: "person" },
];

export interface BottomTabBarProps {
  readonly active: TabKey;
  readonly onSelect: (key: TabKey) => void;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

/**
 * Four-item bottom bar with a white surface, top hairline and safe-area inset.
 *
 * The component is router-agnostic: the screen wrapper decides whether a tap
 * navigates, and passes the active key back in.
 */
export function BottomTabBar({
  active,
  onSelect,
  accessibilityLabel = "Main navigation",
  testID,
}: BottomTabBarProps): JSX.Element {
  return (
    <SafeAreaView
      edges={["bottom"]}
      style={styles.safeArea}
      testID={testID}
    >
      <View
        accessibilityRole="tablist"
        accessibilityLabel={accessibilityLabel}
        style={styles.bar}
      >
        {TABS.map((item) => {
          const selected = item.key === active;
          const tint = selected ? colors.coral : colors.textSecondary;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityState={{ selected }}
              onPress={() => onSelect(item.key)}
              testID={`tab-${item.key}`}
              style={({ pressed }) => [
                styles.item,
                pressed ? styles.pressed : undefined,
              ]}
            >
              <Ionicons
                name={selected ? item.icon : `${item.icon}-outline`}
                size={layout.tabBarIconSize}
                color={tint}
              />
              <Text
                style={[styles.label, { color: tint }, selected ? styles.labelActive : undefined]}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: colors.surface,
    borderTopColor: colors.separator,
    borderTopWidth: layout.hairline,
  },
  bar: {
    flexDirection: "row",
    height: layout.tabBarHeight,
  },
  item: {
    alignItems: "center",
    flex: 1,
    gap: layout.tabBarLabelGap,
    justifyContent: "center",
  },
  label: {
    ...typography.tab,
  },
  labelActive: {
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.6,
  },
});
