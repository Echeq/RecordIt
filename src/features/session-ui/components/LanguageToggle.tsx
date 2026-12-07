import type { JSX } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { TargetLang } from "@/features/translation";
import {
  colors,
  radii,
  spacing,
  typography,
} from "@/ui";

export interface LanguageToggleProps {
  readonly value: TargetLang;
  readonly onChange: (lang: TargetLang) => void;
  readonly disabled?: boolean;
}

const OPTIONS: readonly { readonly lang: TargetLang; readonly label: string; readonly a11y: string }[] = [
  { lang: "en", label: "EN", a11y: "English translation" },
  { lang: "es", label: "ES", a11y: "Spanish translation" },
];

/** EN/ES segmented control for the translated lane. */
export function LanguageToggle({
  value,
  onChange,
  disabled = false,
}: LanguageToggleProps): JSX.Element {
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel="Translation language"
      style={styles.track}
    >
      {OPTIONS.map((option) => {
        const selected = option.lang === value;
        return (
          <Pressable
            key={option.lang}
            accessibilityRole="tab"
            accessibilityLabel={option.a11y}
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            testID={`lang-${option.lang}`}
            onPress={() => onChange(option.lang)}
            style={({ pressed }) => [
              styles.segment,
              selected && styles.segmentSelected,
              disabled ? styles.segmentDisabled : undefined,
              pressed && !disabled ? styles.pressed : undefined,
            ]}
          >
            <Text style={[styles.label, selected && styles.labelSelected]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    alignSelf: "flex-start",
    backgroundColor: colors.surface,
    borderRadius: radii.pill,
    flexDirection: "row",
    gap: 2,
    padding: 3,
  },
  segment: {
    alignItems: "center",
    borderRadius: radii.pill,
    minWidth: 52,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  segmentSelected: {
    backgroundColor: colors.coral,
  },
  segmentDisabled: {
    opacity: 0.5,
  },
  label: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "700",
  },
  labelSelected: {
    color: colors.onCoral,
  },
  pressed: {
    opacity: 0.7,
  },
});
