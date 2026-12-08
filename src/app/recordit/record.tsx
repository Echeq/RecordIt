import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { decodeLoadingFailure } from "@/features/recordit/loading";
import {
  pairsForAudience,
  type LanguagePair,
  type PairAudience,
} from "@/features/recordit/pairs";
import {
  LargeTitle,
  PrimaryButton,
  Screen,
  SectionHeader,
  colors,
  layout,
  radii,
  shadow,
  spacing,
  typography,
} from "@/ui";

const DEFAULT_PAIR: LanguagePair = "en-zh";

interface PairSection {
  readonly audience: PairAudience;
  readonly title: string;
}

const SECTIONS: readonly PairSection[] = [
  { audience: "chinese", title: "For Chinese Students" },
  { audience: "foreign", title: "For Foreign Students" },
];

/** Pair selection before a RecordIt session starts. */
export default function RecordNowScreen() {
  const [pair, setPair] = useState<LanguagePair>(DEFAULT_PAIR);
  const params = useLocalSearchParams<{ error?: string | string[] }>();
  const rawError = Array.isArray(params.error) ? params.error[0] : params.error;
  // The loading screen bounces back with `Error-<encoded message>`; decode it
  // so the banner shows the original, readable failure.
  const loadError =
    rawError !== undefined ? decodeLoadingFailure(rawError) : undefined;

  const onBack = useCallback((): void => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/recordit");
    }
  }, []);

  const onStart = useCallback((): void => {
    // The pre-flight loading screen prepares the engine/model, then advances
    // to the live session — or bounces back here with an `Error-…` param.
    router.replace({ pathname: "/recordit/loading", params: { pair } });
  }, [pair]);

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
            testID="record-back"
          >
            <Ionicons name="chevron-back" size={24} color={colors.coral} />
          </Pressable>
          <LargeTitle
            style={styles.title}
            subtitle="Chinese students translate English lectures into Chinese. Foreign students translate Chinese lectures into English or Spanish."
            title="Record now"
          />
        </View>

        {loadError !== undefined ? (
          <View style={styles.errorBanner} testID="record-error">
            <Ionicons name="warning-outline" size={20} color={colors.danger} />
            <Text style={styles.errorBannerText}>
              Error-{loadError}
            </Text>
          </View>
        ) : null}

        <View accessibilityRole="radiogroup" style={styles.sections}>
          {SECTIONS.map((section) => (
            <View
              key={section.audience}
              style={styles.section}
              testID={`section-${section.audience}`}
            >
              <SectionHeader title={section.title} />
              <View style={styles.options}>
                {pairsForAudience(section.audience).map((option) => {
                  const selected = option.id === pair;
                  return (
                    <Pressable
                      key={option.id}
                      accessibilityLabel={option.label}
                      accessibilityRole="radio"
                      accessibilityState={{ selected, checked: selected }}
                      onPress={() => setPair(option.id)}
                      style={({ pressed }) => [
                        styles.option,
                        selected && styles.optionSelected,
                        pressed && styles.pressed,
                      ]}
                      testID={`pair-${option.id}`}
                    >
                      <View style={styles.optionText}>
                        <Text style={styles.optionLabel}>{option.label}</Text>
                        <Text style={styles.optionBody}>
                          {option.description}
                        </Text>
                      </View>
                      <View
                        style={[styles.radio, selected && styles.radioSelected]}
                      >
                        {selected ? (
                          <Ionicons
                            color={colors.onCoral}
                            name="checkmark"
                            size={15}
                          />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))}
        </View>

        <View style={styles.start}>
          <PrimaryButton
            fullWidth
            label="Start recording"
            onPress={onStart}
            testID="record-start"
          />
          <Text style={styles.note}>
            Speech recognition stays on-device. Translation follows the selected
            lane and your Settings mode.
          </Text>
        </View>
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
  sections: {
    marginTop: spacing.sm,
  },
  errorBanner: {
    alignItems: "center",
    backgroundColor: colors.coralSurface,
    borderColor: colors.danger,
    borderRadius: radii.card,
    borderWidth: 1.5,
    flexDirection: "row",
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  errorBannerText: {
    ...typography.caption,
    color: colors.danger,
    flexShrink: 1,
    fontWeight: "700",
  },
  section: {
    marginTop: spacing.sm,
  },
  options: {
    gap: spacing.md,
  },
  option: {
    ...shadow,
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.separator,
    borderRadius: radii.card,
    borderWidth: 1.5,
    flexDirection: "row",
    gap: spacing.md,
    padding: spacing.lg,
  },
  optionSelected: {
    backgroundColor: colors.coralSurface,
    borderColor: colors.coral,
  },
  optionText: {
    flex: 1,
    gap: spacing.xs,
  },
  optionLabel: {
    ...typography.headline,
    color: colors.textPrimary,
  },
  optionBody: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  radio: {
    alignItems: "center",
    borderColor: colors.separator,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    height: 24,
    justifyContent: "center",
    width: 24,
  },
  radioSelected: {
    backgroundColor: colors.coral,
    borderColor: colors.coral,
  },
  start: {
    gap: spacing.md,
    marginTop: spacing.xl,
  },
  note: {
    ...typography.caption,
    color: colors.textSecondary,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.7,
  },
});
