import type { JSX } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { colors, radii, spacing, typography } from "../tokens";

export type PrimaryButtonVariant = "primary" | "secondary" | "ghost";
export type PrimaryButtonSize = "sm" | "md" | "lg";

export interface PrimaryButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly variant?: PrimaryButtonVariant;
  readonly size?: PrimaryButtonSize;
  readonly disabled?: boolean;
  /** Shows a spinner and blocks presses while true. */
  readonly loading?: boolean;
  /** Stretch to the parent width. Defaults to false. */
  readonly fullWidth?: boolean;
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly textStyle?: StyleProp<TextStyle>;
  readonly testID?: string;
}

const SIZES: Record<
  PrimaryButtonSize,
  { readonly minHeight: number; readonly paddingHorizontal: number }
> = {
  sm: { minHeight: 40, paddingHorizontal: spacing.lg },
  md: { minHeight: 50, paddingHorizontal: spacing.xl },
  lg: { minHeight: 56, paddingHorizontal: spacing.xxl },
};

/** Coral filled button with secondary (outline) and ghost variants. */
export function PrimaryButton({
  label,
  onPress,
  variant = "primary",
  size = "md",
  disabled = false,
  loading = false,
  fullWidth = false,
  accessibilityLabel,
  style,
  textStyle,
  testID,
}: PrimaryButtonProps): JSX.Element {
  const blocked = disabled || loading;
  const dimensions = SIZES[size];
  const isPrimary = variant === "primary";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: blocked, busy: loading }}
      disabled={blocked}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        styles.base,
        dimensions,
        variant === "primary" ? styles.primary : undefined,
        variant === "secondary" ? styles.secondary : undefined,
        variant === "ghost" ? styles.ghost : undefined,
        fullWidth ? styles.fullWidth : undefined,
        blocked ? styles.disabled : undefined,
        pressed && !blocked
          ? isPrimary
            ? styles.primaryPressed
            : styles.ghostPressed
          : undefined,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator
          color={isPrimary ? colors.onCoral : colors.coral}
          size="small"
          testID={testID ? `${testID}-spinner` : undefined}
        />
      ) : (
        <Text
          style={[
            styles.label,
            size === "sm" ? styles.labelSm : styles.labelMd,
            isPrimary ? styles.labelPrimary : styles.labelAccent,
            textStyle,
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: "center",
    borderRadius: radii.button,
    flexDirection: "row",
    justifyContent: "center",
  },
  primary: {
    backgroundColor: colors.coral,
  },
  secondary: {
    backgroundColor: colors.transparent,
    borderColor: colors.coral,
    borderWidth: 1.5,
  },
  ghost: {
    backgroundColor: colors.transparent,
  },
  fullWidth: {
    alignSelf: "stretch",
  },
  disabled: {
    opacity: 0.5,
  },
  primaryPressed: {
    backgroundColor: colors.coralPressed,
  },
  ghostPressed: {
    opacity: 0.65,
  },
  label: {
    ...typography.headline,
    textAlign: "center",
  },
  labelSm: {
    fontSize: 15,
    lineHeight: 20,
  },
  labelMd: {
    fontSize: 17,
    lineHeight: 22,
  },
  labelPrimary: {
    color: colors.onCoral,
  },
  labelAccent: {
    color: colors.coral,
  },
});
