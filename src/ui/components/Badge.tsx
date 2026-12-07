import type { JSX } from "react";
import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { colors, radii, spacing, typography } from "../tokens";

export type BadgeTone =
  | "onDevice"
  | "cloud"
  | "mock"
  | "neutral"
  | "success"
  | "danger";

export interface BadgeProps {
  readonly label: string;
  readonly tone?: BadgeTone;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

const TONES: Record<
  BadgeTone,
  { readonly background: string; readonly foreground: string }
> = {
  onDevice: { background: colors.mintSurface, foreground: colors.mint },
  cloud: { background: colors.blueSurface, foreground: colors.blue },
  mock: { background: colors.peachSurface, foreground: colors.peach },
  neutral: { background: colors.surfaceMuted, foreground: colors.textSecondary },
  success: { background: colors.mintSurface, foreground: colors.success },
  danger: { background: colors.coralSurface, foreground: colors.danger },
};

/** Tiny state label such as "On-device", "Cloud" or "Mock". */
export function Badge({
  label,
  tone = "neutral",
  style,
  testID,
}: BadgeProps): JSX.Element {
  const palette = TONES[tone];

  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: palette.background },
        style,
      ]}
      testID={testID}
    >
      <Text style={[styles.label, { color: palette.foreground }]}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  label: {
    ...typography.tab,
    fontSize: 11,
    lineHeight: 13,
    fontWeight: "600",
  },
});
