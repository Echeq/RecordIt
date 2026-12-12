import type { JSX, ReactNode } from "react";
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
  type TextStyle,
} from "react-native";

import { colors, spacing, typography } from "../tokens";

export interface LargeTitleProps {
  readonly title: string;
  readonly subtitle?: string;
  /** Right-aligned actions, usually one or two icon buttons. */
  readonly actions?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly titleStyle?: StyleProp<TextStyle>;
  readonly subtitleStyle?: StyleProp<TextStyle>;
}

/** Hustoday-style large screen header with optional right-side actions. */
export function LargeTitle({
  title,
  subtitle,
  actions,
  style,
  testID,
  titleStyle,
  subtitleStyle,
}: LargeTitleProps): JSX.Element {
  return (
    <View style={[styles.container, style]} testID={testID}>
      <View style={styles.textBlock}>
        <Text accessibilityRole="header" style={[styles.title,titleStyle]}>
          {title}
        </Text>
        {subtitle ? <Text style={[styles.subtitle,subtitleStyle]}>{subtitle}</Text> : null}
      </View>
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
    paddingBottom: spacing.lg,
    paddingTop: spacing.sm,
  },
  textBlock: {
    flex: 1,
    gap: spacing.xs,
  },
  title: {
    ...typography.largeTitle,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.body,
    color: colors.textSecondary,
  },
  actions: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.sm,
    paddingTop: spacing.xs,
  },
});
