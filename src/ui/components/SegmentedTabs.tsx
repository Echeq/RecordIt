import type { JSX } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { colors, layout, spacing, typography } from "../tokens";

export interface SegmentItem {
  readonly key: string;
  readonly label: string;
}

export interface SegmentedTabsProps {
  readonly items: readonly SegmentItem[];
  /** Currently selected item key. */
  readonly value: string;
  readonly onChange: (key: string) => void;
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
  /** Smaller labels for long model ids; tabs still scroll horizontally. */
  readonly compact?: boolean;
}

/** Horizontally scrolling text tabs with a coral underline on the active item. */
export function SegmentedTabs({
  items,
  value,
  onChange,
  accessibilityLabel,
  style,
  testID,
  compact = false,
}: SegmentedTabsProps): JSX.Element {
  return (
    <ScrollView
      horizontal
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      contentContainerStyle={styles.track}
      showsHorizontalScrollIndicator={false}
      style={[styles.scroll, style]}
      testID={testID}
    >
      {items.map((item) => {
        const selected = item.key === value;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected }}
            onPress={() => onChange(item.key)}
            testID={`tab-${item.key}`}
            style={({ pressed }) => [
              styles.tab,
              pressed ? styles.pressed : undefined,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                compact ? styles.labelCompact : undefined,
                selected ? styles.labelSelected : undefined,
              ]}
            >
              {item.label}
            </Text>
            <View
              style={[
                styles.underline,
                selected ? styles.underlineSelected : undefined,
              ]}
            />
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    borderBottomColor: colors.separator,
    borderBottomWidth: layout.hairline,
    flexGrow: 0,
  },
  track: {
    flexDirection: "row",
    gap: spacing.xxl,
  },
  tab: {
    alignItems: "center",
    flexShrink: 0,
    paddingBottom: 7,
    paddingTop: spacing.md,
  },
  label: {
    ...typography.headline,
    color: colors.textSecondary,
    flexShrink: 0,
  },
  labelCompact: {
    ...typography.caption,
    fontWeight: "500",
  },
  labelSelected: {
    color: colors.coral,
  },
  underline: {
    backgroundColor: colors.transparent,
    borderRadius: 2,
    height: 3,
    marginTop: 6,
    width: "100%",
  },
  underlineSelected: {
    backgroundColor: colors.coral,
  },
  pressed: {
    opacity: 0.65,
  },
});
