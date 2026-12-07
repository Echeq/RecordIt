import type { JSX, ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";

import { colors, spacing, typography } from "../tokens";

import { IconTile, type IconName, type IconTone } from "./IconTile";

export interface ListRowProps {
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: IconName;
  readonly tone?: IconTone;
  /** Custom right-side content. Takes precedence over the chevron. */
  readonly right?: ReactNode;
  /** Show a trailing chevron. Defaults to true when the row is pressable. */
  readonly showChevron?: boolean;
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/** White-row layout: pastel icon tile, two-line copy and a trailing chevron. */
export function ListRow({
  title,
  subtitle,
  icon,
  tone = "gray",
  right,
  showChevron = true,
  onPress,
  accessibilityLabel,
  style,
  testID,
}: ListRowProps): JSX.Element {
  const content = (
    <>
      {icon ? <IconTile icon={icon} tone={tone} /> : null}
      <View style={styles.textBlock}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ??
        (onPress && showChevron ? (
          <Ionicons
            name="chevron-forward"
            size={18}
            color={colors.textTertiary}
          />
        ) : null)}
    </>
  );

  const containerStyle = [styles.container, style];

  if (!onPress) {
    return (
      <View style={containerStyle} testID={testID}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        accessibilityLabel ?? (subtitle ? `${title}. ${subtitle}` : title)
      }
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        containerStyle,
        pressed ? styles.pressed : undefined,
      ]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.md,
    minHeight: 60,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  subtitle: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  pressed: {
    backgroundColor: colors.surfaceMuted,
  },
});
