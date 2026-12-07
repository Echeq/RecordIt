import type { JSX, ReactNode } from "react";
import {
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import {
  SafeAreaView,
  type Edge,
} from "react-native-safe-area-context";

import { colors, layout } from "../tokens";

export interface ScreenProps {
  readonly children: ReactNode;
  /** Put the content in a vertical ScrollView. */
  readonly scroll?: boolean;
  /** Apply the standard 20 pt horizontal padding. Defaults to true. */
  readonly padded?: boolean;
  /** Safe-area edges handled by the screen. */
  readonly edges?: readonly Edge[];
  readonly style?: StyleProp<ViewStyle>;
  /** Extra style for the padded content container. */
  readonly contentContainerStyle?: StyleProp<ViewStyle>;
  readonly testID?: string;
}

/**
 * Page shell for Hustoday-style screens.
 *
 * A light grouped background, safe-area handling and one consistent
 * horizontal gutter; set `scroll` when the content can exceed the viewport.
 */
export function Screen({
  children,
  scroll = false,
  padded = true,
  edges = ["top", "left", "right"],
  style,
  contentContainerStyle,
  testID,
}: ScreenProps): JSX.Element {
  const padding = padded ? styles.padding : undefined;

  return (
    <SafeAreaView
      edges={edges}
      style={[styles.safeArea, style]}
      testID={testID}
    >
      {scroll ? (
        <ScrollView
          style={styles.fill}
          contentContainerStyle={[padding, contentContainerStyle]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.fill, padding, contentContainerStyle]}>
          {children}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: colors.background,
    flex: 1,
  },
  fill: {
    flex: 1,
  },
  padding: {
    paddingHorizontal: layout.screenPadding,
  },
});
