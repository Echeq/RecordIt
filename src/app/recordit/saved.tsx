import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  formatGeneratedAt,
  getStudyPackEntry,
} from "@/features/study-pack-ui";
import {
  Badge,
  Card,
  EmptyState,
  LargeTitle,
  Pill,
  PrimaryButton,
  Screen,
  colors,
  layout,
  radii,
  spacing,
  typography,
} from "@/ui";

function MetaRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View style={styles.metaRow}>
      <Text style={styles.metaLabel}>{label}</Text>
      <Text numberOfLines={2} style={styles.metaValue}>
        {value}
      </Text>
    </View>
  );
}

/** Saved sessions: the latest completed study pack, or an honest empty state. */
export default function SavedScreen() {
  const entry = getStudyPackEntry();
  const pack = entry === null ? null : entry.pack;
  const isDemo = entry?.origin === "demo";

  const onBack = useCallback((): void => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/recordit");
    }
  }, []);

  return (
    <View style={styles.root}>
      <Screen
        contentContainerStyle={styles.content}
        edges={["top", "left", "right"]}
        padded={false}
        scroll
      >
        <View style={styles.header}>
          <Pressable
            accessibilityLabel="Back to RecordIt"
            accessibilityRole="button"
            hitSlop={layout.hitSlop}
            onPress={onBack}
            style={({ pressed }) => [styles.back, pressed && styles.pressed]}
            testID="saved-back"
          >
            <Ionicons name="chevron-back" size={24} color={colors.coral} />
          </Pressable>
          <LargeTitle
            style={styles.title}
            subtitle="Your sessions on this device"
            title="Saved"
          />
        </View>

        {pack === null ? (
          <View style={styles.empty}>
            <EmptyState
              action={{
                label: "Record now",
                onPress: () => router.push("/recordit/record"),
              }}
              body="Finish a recording to save a study pack on this device."
              icon="bookmark-outline"
              title="No saved sessions yet"
              tone="mint"
            />
          </View>
        ) : (
          <Card style={styles.card}>
            <View style={styles.cardHeader}>
              <Text style={styles.cardTitle}>
                {pack.session.title ?? "Untitled session"}
              </Text>
              {isDemo ? (
                <Badge label="DEMO" testID="saved-demo-badge" tone="mock" />
              ) : null}
              <Pill
                label={
                  pack.provenance.generator === "cloud"
                    ? "Cloud"
                    : "On-device"
                }
                size="sm"
                variant={
                  pack.provenance.generator === "cloud" ? "outline" : "mint"
                }
              />
            </View>
            <View style={styles.meta}>
              <MetaRow label="Session" value={pack.session.id} />
              <MetaRow
                label="Date"
                value={formatGeneratedAt(pack.session.startedAt)}
              />
              <MetaRow
                label="Provenance"
                value={
                  pack.provenance.generator === "cloud"
                    ? "Cloud summary"
                    : "On-device extractive"
                }
              />
            </View>
            <PrimaryButton
              fullWidth
              label="Open study pack"
              onPress={() => router.push("/study")}
              testID="saved-open-pack"
            />
          </Card>
        )}
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    backgroundColor: colors.background,
    flex: 1,
  },
  content: {
    paddingBottom: spacing.xxxl,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.sm,
  },
  header: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.sm,
  },
  back: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    height: 40,
    justifyContent: "center",
    marginTop: spacing.sm,
    width: 40,
  },
  title: {
    flex: 1,
  },
  empty: {
    marginTop: spacing.xxxl,
  },
  card: {
    gap: spacing.lg,
    marginTop: spacing.md,
  },
  cardHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
    justifyContent: "space-between",
  },
  cardTitle: {
    ...typography.title,
    color: colors.textPrimary,
    flex: 1,
  },
  meta: {
    gap: spacing.sm,
  },
  metaRow: {
    gap: 2,
  },
  metaLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
  },
  metaValue: {
    ...typography.body,
    color: colors.textPrimary,
  },
  pressed: {
    opacity: 0.7,
  },
});
