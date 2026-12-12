import { tr, useUiLanguage } from "@/features/recordit/i18n";
import type { JSX } from "react";
import { StyleSheet, Text, View } from "react-native";

import { laneLabel } from "@/features/translation";
import type { TranslationLane } from "@/features/translation";

export interface LaneBadgeProps {
  readonly lane: TranslationLane;
}

/** Small pill that tells the learner where a translation came from. */
export function LaneBadge({ lane }: LaneBadgeProps): JSX.Element {
  useUiLanguage();
  const label = laneLabel(lane);
  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={tr(`Translation lane: ${label}`)}
      testID="lane-badge"
      style={[
        styles.badge,
        lane === "on_device" && styles.onDevice,
        lane === "cloud" && styles.cloud,
        lane === "mock" && styles.mock,
      ]}
    >
      <Text
        style={[
          styles.label,
          lane === "on_device" && styles.onDeviceLabel,
          lane === "cloud" && styles.cloudLabel,
          lane === "mock" && styles.mockLabel,
        ]}
      >
        {tr(label)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  onDevice: {
    backgroundColor: "#dcfce7",
  },
  cloud: {
    backgroundColor: "#dbeafe",
  },
  mock: {
    backgroundColor: "#f3e8ff",
  },
  label: {
    fontSize: 11,
    fontWeight: "700",
  },
  onDeviceLabel: {
    color: "#166534",
  },
  cloudLabel: {
    color: "#1e40af",
  },
  mockLabel: {
    color: "#6b21a8",
  },
});
