import { StyleSheet, type TextStyle, type ViewStyle } from "react-native";

/**
 * Hustoday-inspired light palette.
 *
 * The app sticks to a single light theme: an iOS grouped background, white
 * surfaces, a coral primary action colour and pastel icon-tile accents.
 */
export const colors = {
  /** iOS grouped background. */
  background: "#F2F2F7",
  /** Card and tab-bar surface. */
  surface: "#FFFFFF",
  /** Muted surface for grouped controls. */
  surfaceMuted: "#F7F7FA",
  /** Hairline separators and card outlines. */
  separator: "#E5E5EA",
  /** Primary copy. */
  textPrimary: "#111827",
  /** Secondary copy, inactive tab labels. */
  textSecondary: "#8E8E93",
  /** Chevrons, disabled copy and placeholders. */
  textTertiary: "#C7C7CC",
  /** Coral primary accent. */
  coral: "#FF8A80",
  /** Coral pressed state. */
  coralPressed: "#FF7A6E",
  /** Soft coral wash for icon tiles and secondary buttons. */
  coralSurface: "#FFE4E1",
  /** Text and icons on a coral fill. */
  onCoral: "#FFFFFF",
  /** Mint / teal secondary accent. */
  mint: "#14B8A6",
  /** Mint icon-tile wash. */
  mintSurface: "#D1FAE5",
  /** Soft blue secondary accent. */
  blue: "#3B82F6",
  /** Blue icon-tile wash. */
  blueSurface: "#DBEAFE",
  /** Peach secondary accent. */
  peach: "#F97316",
  /** Peach icon-tile wash. */
  peachSurface: "#FFEDD5",
  /** Gray icon-tile foreground. */
  gray: "#8E8E93",
  /** Gray icon-tile wash. */
  graySurface: "#F2F2F7",
  /** Success copy and indicators. */
  success: "#16A34A",
  /** Destructive copy and indicators. */
  danger: "#FF3B30",
  /** Pure white. */
  white: "#FFFFFF",
  /** Fully transparent. */
  transparent: "transparent",
} as const;

/** 4-point spacing scale. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

/** Corner radii used across cards, tiles, buttons and pills. */
export const radii = {
  sm: 8,
  md: 12,
  /** Rounded white cards. */
  card: 18,
  /** Pastel icon tiles. */
  tile: 14,
  /** Buttons and inputs. */
  button: 14,
  /** Fully rounded pills and badges. */
  pill: 999,
  full: 999,
} as const;

/**
 * System-font type ramp.
 *
 * Colours are applied by components so a token can be reused on both light
 * and accent surfaces.
 */
export const typography = {
  /** Large screen title: 34 / 41 bold. */
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: "700" },
  /** Screen or modal title: 22 / 28 bold. */
  title: { fontSize: 22, lineHeight: 28, fontWeight: "700" },
  /** Section heading: 20 / 25 bold. */
  section: { fontSize: 20, lineHeight: 25, fontWeight: "700" },
  /** Row / button emphasis: 17 / 22 semibold. */
  headline: { fontSize: 17, lineHeight: 22, fontWeight: "600" },
  /** Default body copy: 16 / 22 regular. */
  body: { fontSize: 16, lineHeight: 22, fontWeight: "400" },
  /** Supporting copy: 13 / 18 regular. */
  caption: { fontSize: 13, lineHeight: 18, fontWeight: "400" },
  /** Tab-bar labels: 11 / 13 medium. */
  tab: { fontSize: 11, lineHeight: 13, fontWeight: "500" },
} as const satisfies Record<string, TextStyle>;

/** Subtle card elevation: 5% opacity, 12 radius, 0/2 offset, Android 2 dp. */
export const shadow = {
  shadowColor: colors.textPrimary,
  shadowOpacity: 0.05,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 2 },
  elevation: 2,
} as const satisfies ViewStyle;

/** Shared layout constants. */
export const layout = {
  /** Horizontal screen padding. */
  screenPadding: 20,
  /** Tab-bar content height, excluding the bottom safe-area inset. */
  tabBarHeight: 64,
  /** Tab-bar icon size. */
  tabBarIconSize: 24,
  /** Gap between a tab icon and its label. */
  tabBarLabelGap: 3,
  /** One physical hairline on the current platform. */
  hairline: StyleSheet.hairlineWidth,
  /** Default touch slop for small icon buttons. */
  hitSlop: 8,
} as const;

export type ColorToken = keyof typeof colors;
export type SpacingToken = keyof typeof spacing;
export type RadiusToken = keyof typeof radii;
export type TypographyToken = keyof typeof typography;
