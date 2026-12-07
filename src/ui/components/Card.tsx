import type { JSX, ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { colors, radii, shadow, spacing } from "../tokens";

export interface CardProps {
  readonly children: ReactNode;
  /** Turns the card into an accessible pressable surface. */
  readonly onPress?: () => void;
  /** Inner padding. Defaults to 16 pt. */
  readonly padding?: number;
  readonly accessibilityLabel?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/** White rounded card with the subtle Hustoday shadow. */
export function Card({
  children,
  onPress,
  padding = spacing.lg,
  accessibilityLabel,
  style,
  testID,
}: CardProps): JSX.Element {
  const cardStyle = [styles.card, { padding }, style];

  if (!onPress) {
    return (
      <View style={cardStyle} testID={testID}>
        {children}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        cardStyle,
        pressed ? styles.pressed : undefined,
      ]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    ...shadow,
    backgroundColor: colors.surface,
    borderRadius: radii.card,
  },
  pressed: {
    opacity: 0.85,
  },
});
