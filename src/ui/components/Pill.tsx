import type { JSX } from "react";
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { colors, radii, spacing, typography } from "../tokens";

export type PillVariant = "coral" | "mint" | "neutral" | "outline";
export type PillSize = "sm" | "md";

export interface PillProps {
  readonly label: string;
  readonly variant?: PillVariant;
  readonly size?: PillSize;
  readonly style?: StyleProp<ViewStyle>;
  readonly textStyle?: StyleProp<TextStyle>;
  readonly testID?: string;
}

const VARIANTS: Record<
  PillVariant,
  { readonly background: string; readonly text: string; readonly border?: string }
> = {
  coral: { background: colors.coral, text: colors.onCoral },
  mint: { background: colors.mintSurface, text: colors.mint },
  neutral: { background: colors.surfaceMuted, text: colors.textSecondary },
  outline: {
    background: colors.transparent,
    text: colors.textPrimary,
    border: colors.separator,
  },
};

/** Small rounded label such as "Free", "On-device" or "New". */
export function Pill({
  label,
  variant = "neutral",
  size = "md",
  style,
  textStyle,
  testID,
}: PillProps): JSX.Element {
  const palette = VARIANTS[variant];

  return (
    <View
      style={[
        styles.base,
        size === "sm" ? styles.sm : styles.md,
        {
          backgroundColor: palette.background,
          borderColor: palette.border ?? colors.transparent,
          borderWidth: palette.border ? 1 : 0,
        },
        style,
      ]}
      testID={testID}
    >
      <Text
        style={[
          styles.label,
          size === "sm" ? styles.labelSm : styles.labelMd,
          { color: palette.text },
          textStyle,
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    alignSelf: "flex-start",
    borderRadius: radii.pill,
  },
  sm: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
  },
  md: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  label: {
    ...typography.caption,
    fontWeight: "600",
  },
  labelSm: {
    fontSize: 11,
    lineHeight: 13,
  },
  labelMd: {
    fontSize: 13,
    lineHeight: 18,
  },
});
