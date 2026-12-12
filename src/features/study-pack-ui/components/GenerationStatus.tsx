import { PrimaryButton } from "@/features/recordit/components";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";

import type { GenerationProgress } from "@/domain/generation-policy";
const labels = {
  checking: "Checking AI service",
  analyzing: "Analyzing course",
  generating: "Generating teaching pack",
  merging: "Merging course content",
  validating: "Validating and saving",
  saved: "Saved",
};
export function GenerationStatus({
  progress,
  onCancel,
}: {
  progress: GenerationProgress | null | undefined;
  onCancel?: () => void;
}) {
  useUiLanguage();
  const [now, setNow] = useState(() => Date.now());
  const startedAt = progress?.startedAt;
  useEffect(() => {
    if (startedAt === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [startedAt]);
  if (!progress) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ gap: 8 }}
      testID="generation-status"
    >
      <Text>{tr(labels[progress.stage])}</Text>
      <Text>
        {tr("Elapsed")}: {tr(" ")}
        {Math.floor(
          Math.max(progress.elapsedMs, now - progress.startedAt) / 1000,
        )}{tr(" ")}
        {tr("s")}</Text>
      {progress.totalChunks > 0 && (
        <Text>
          {tr("Completed chunks")}: {progress.completedChunks}/{progress.totalChunks}
          {tr(progress.stage === "generating"
            ? ` · working on ${progress.completedChunks + 1}`
            : "")}
        </Text>
      )}
      {progress.requestId && (
        <Text selectable>{tr("Request: ")}{progress.requestId}</Text>
      )}
      {onCancel && progress.stage !== "saved" && (
        <PrimaryButton
          label={tr("Cancel generation")}
          variant="secondary"
          onPress={onCancel}
          testID="generation-cancel"
        />
      )}
    </View>
  );
}
