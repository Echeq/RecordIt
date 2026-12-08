import type { JSX, ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { colors, layout, spacing, typography } from "../tokens";
import { IconTile } from "./IconTile";
import { LargeTitle } from "./LargeTitle";
import { Screen } from "./Screen";

export interface FollowPlaceholderProps {
  readonly title: string;
  readonly subtitle?: string;
  /** Rendered below the screen body, usually the bottom tab bar. */
  readonly footer?: ReactNode;
}

/**
 * Blank tab body: a large title, one honest placeholder and open space.
 *
 * Used by the Schedule and Notes tabs while there are no followed accounts and
 * no posts, so both screens share exactly the same layout.
 */
export function FollowPlaceholder({
  title,
  subtitle,
  footer,
}: FollowPlaceholderProps): JSX.Element {
  return (
    <View style={styles.root}>
      <Screen
        contentContainerStyle={styles.content}
        edges={["top", "left", "right"]}
        padded={false}
      >
        <View style={styles.header}>
          <LargeTitle title={title} subtitle={subtitle} />
        </View>

        <View style={styles.feed}>
          <IconTile
            accessibilityLabel="No followed accounts"
            icon="people-outline"
            size={64}
            tone="coral"
          />
          <Text style={styles.emptyText}>
            You haven&apos;t followed github.com/ECHEQ/
          </Text>
        </View>
      </Screen>
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    flex: 1,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
  },
  header: {
    paddingBottom: spacing.md,
  },
  feed: {
    alignItems: "center",
    flex: 1,
    gap: spacing.lg,
    justifyContent: "center",
    paddingBottom: spacing.xxxl * 2,
  },
  emptyText: {
    ...typography.body,
    color: colors.textSecondary,
    textAlign: "center",
  },
});
