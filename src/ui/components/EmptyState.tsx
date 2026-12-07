import type { JSX } from "react";
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { colors, spacing, typography } from "../tokens";

import { IconTile, type IconName, type IconTone } from "./IconTile";
import { PrimaryButton } from "./PrimaryButton";

export interface EmptyStateAction {
  readonly label: string;
  readonly onPress: () => void;
}

export interface EmptyStateProps {
  readonly title: string;
  readonly body: string;
  readonly icon?: IconName;
  readonly tone?: IconTone;
  readonly action?: EmptyStateAction;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/** Centered empty-state block with a pastel icon and an optional CTA. */
export function EmptyState({
  title,
  body,
  icon = "sparkles-outline",
  tone = "blue",
  action,
  style,
  testID,
}: EmptyStateProps): JSX.Element {
  return (
    <View style={[styles.container, style]} testID={testID}>
      <IconTile icon={icon} tone={tone} size={64} iconSize={30} />
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={styles.body}>{body}</Text>
      {action ? (
        <PrimaryButton
          label={action.label}
          onPress={action.onPress}
          fullWidth
          style={styles.cta}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xxxl,
  },
  title: {
    ...typography.section,
    color: colors.textPrimary,
    marginTop: spacing.lg,
    textAlign: "center",
  },
  body: {
    ...typography.body,
    color: colors.textSecondary,
    marginTop: spacing.sm,
    textAlign: "center",
  },
  cta: {
    marginTop: spacing.xxl,
  },
});
