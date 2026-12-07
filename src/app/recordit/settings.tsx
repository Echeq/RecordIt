import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  getSettings,
  loadSettings,
  saveSettings,
  setSettings,
  subscribe,
  type ProcessingMode,
  type RecordItSettings,
} from "@/features/recordit/settings";
import {
  LargeTitle,
  Screen,
  colors,
  layout,
  radii,
  shadow,
  spacing,
  typography,
} from "@/ui";

interface ModeOption {
  readonly id: ProcessingMode;
  readonly title: string;
  readonly body: string;
}

const MODE_OPTIONS: readonly ModeOption[] = [
  {
    id: "on_device",
    title: "On-device (phone power)",
    body: "Speech recognition and translation run on this phone. Best privacy.",
  },
  {
    id: "cloud",
    title: "Cloud AI (API)",
    body: "Translation and study packs use the companion AI proxy. Requires consent and network.",
  },
];

/** RecordIt settings: choose how translation and study packs are processed. */
export default function RecordItSettingsScreen() {
  const [settings, setLocalSettings] = useState<RecordItSettings>(() =>
    getSettings(),
  );
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const unsubscribe = subscribe(setLocalSettings);
    void loadSettings();
    return () => {
      unsubscribe();
      if (savedTimer.current !== null) {
        clearTimeout(savedTimer.current);
      }
    };
  }, []);

  const onBack = useCallback((): void => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/recordit");
    }
  }, []);

  const onSelect = useCallback((processingMode: ProcessingMode): void => {
    setLocalSettings(setSettings({ processingMode }));
    void saveSettings();
    setSaved(true);
    if (savedTimer.current !== null) {
      clearTimeout(savedTimer.current);
    }
    savedTimer.current = setTimeout(() => setSaved(false), 1600);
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
            testID="settings-back"
          >
            <Ionicons name="chevron-back" size={24} color={colors.coral} />
          </Pressable>
          <LargeTitle
            style={styles.title}
            subtitle="Choose how RecordIt processes audio."
            title="Settings"
          />
        </View>

        <View accessibilityRole="radiogroup" style={styles.options}>
          {MODE_OPTIONS.map((option) => {
            const selected = option.id === settings.processingMode;
            return (
              <Pressable
                key={option.id}
                accessibilityLabel={`${option.title}. ${option.body}`}
                accessibilityRole="radio"
                accessibilityState={{ selected, checked: selected }}
                onPress={() => onSelect(option.id)}
                style={({ pressed }) => [
                  styles.option,
                  selected && styles.optionSelected,
                  pressed && styles.pressed,
                ]}
                testID={`processing-${option.id}`}
              >
                <View style={styles.optionText}>
                  <Text style={styles.optionLabel}>{option.title}</Text>
                  <Text style={styles.optionBody}>{option.body}</Text>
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

        <View style={styles.status}>
          {saved ? (
            <Text accessibilityLiveRegion="polite" style={styles.saved} testID="settings-saved">
              Saved
            </Text>
          ) : null}
        </View>

        <View style={styles.notes}>
          <Text style={styles.note}>
            Speech recognition still runs on-device in this MVP. Cloud mode needs
            EXPO_PUBLIC_API_BASE_URL and the companion proxy.
          </Text>
          <Text style={styles.caption}>
            If recording fails, rebuild the development client after native
            changes.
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
  options: {
    gap: spacing.md,
    marginTop: spacing.lg,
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
  status: {
    minHeight: spacing.xl,
    justifyContent: "center",
  },
  saved: {
    ...typography.caption,
    color: colors.success,
    fontWeight: "600",
    textAlign: "center",
  },
  notes: {
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  note: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  caption: {
    ...typography.caption,
    color: colors.textTertiary,
  },
  pressed: {
    opacity: 0.7,
  },
});
