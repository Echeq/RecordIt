import type { ComponentProps, JSX } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { colors, radii } from "../tokens";

export type IconName = ComponentProps<typeof Ionicons>["name"];

export type IconTone = "coral" | "mint" | "blue" | "peach" | "gray";

export interface IconTileProps {
  readonly icon: IconName;
  readonly tone?: IconTone;
  /** Square edge length. Defaults to 40 pt. */
  readonly size?: number;
  /** Glyph size. Defaults to half of `size`. */
  readonly iconSize?: number;
  /** When set, the tile is exposed as a labelled image; otherwise it is decorative. */
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

const TONES: Record<IconTone, { readonly background: string; readonly foreground: string }> = {
  coral: { background: colors.coralSurface, foreground: colors.coralPressed },
  mint: { background: colors.mintSurface, foreground: colors.mint },
  blue: { background: colors.blueSurface, foreground: colors.blue },
  peach: { background: colors.peachSurface, foreground: colors.peach },
  gray: { background: colors.graySurface, foreground: colors.gray },
};

/** Pastel rounded-square icon tile used by list rows and empty states. */
export function IconTile({
  icon,
  tone = "gray",
  size = 40,
  iconSize,
  accessibilityLabel,
  style,
  testID,
}: IconTileProps): JSX.Element {
  const palette = TONES[tone];
  const decorative = accessibilityLabel === undefined;

  return (
    <View
      accessibilityRole={decorative ? undefined : "image"}
      accessibilityLabel={accessibilityLabel}
      accessibilityElementsHidden={decorative}
      importantForAccessibility={decorative ? "no-hide-descendants" : "auto"}
      style={[
        styles.tile,
        { backgroundColor: palette.background, height: size, width: size },
        style,
      ]}
      testID={testID}
    >
      <Ionicons
        name={icon}
        size={iconSize ?? Math.round(size / 2)}
        color={palette.foreground}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: "center",
    borderRadius: radii.tile,
    justifyContent: "center",
  },
});
