import type { JSX } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { colors, spacing, typography } from "../tokens";

export interface SectionAction {
  readonly label: string;
  readonly onPress: () => void;
  readonly accessibilityLabel?: string;
}

export interface SectionHeaderProps {
  readonly title: string;
  /** Optional trailing text link, e.g. "See all". */
  readonly action?: SectionAction;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/** Section heading with an optional trailing action link. */
export function SectionHeader({
  title,
  action,
  style,
  testID,
}: SectionHeaderProps): JSX.Element {
  return (
    <View style={[styles.container, style]} testID={testID}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.accessibilityLabel ?? action.label}
          hitSlop={8}
          onPress={action.onPress}
          style={({ pressed }) => [pressed ? styles.pressed : undefined]}
        >
          <Text style={styles.action}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingBottom: spacing.sm,
    paddingTop: spacing.md,
  },
  title: {
    flex: 1,
    ...typography.section,
    color: colors.textPrimary,
  },
  action: {
    ...typography.headline,
    color: colors.coral,
    fontSize: 15,
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.65,
  },
});
