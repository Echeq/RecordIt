import { useEffect, useState } from "react";
import { Text } from "react-native";
import { Card, SegmentedTabs } from "@/ui";
import {
  loadTeachingMode,
  saveTeachingMode,
} from "@/features/study-pack/preferences";
import type { TeachingMode } from "@/features/study-pack/teaching-pipeline";
export function TeachingModeSelector() {
  const [mode, setMode] = useState<TeachingMode>("cloud");
  const [error, setError] = useState("");
  useEffect(() => {
    void loadTeachingMode().then(setMode);
  }, []);
  return (
    <Card>
      <Text>Study Pack generation</Text>
      <Text>Independent of speech recognition and live translation.</Text>
      <SegmentedTabs
        accessibilityLabel="Study Pack generation"
        value={mode}
        items={[
          { key: "cloud", label: "Cloud AI Study Pack" },
          { key: "basic", label: "On-device Basic" },
        ]}
        onChange={(v) => {
          const next = v as TeachingMode;
          setMode(next);
          void saveTeachingMode(next).catch(() =>
            setError("Could not save this preference."),
          );
        }}
      />
      <Text>
        {mode === "cloud"
          ? "Cloud teaching requires a configured API key and your cloud summary consent. Failures are shown for retry."
          : "Basic mode quotes transcript passages locally. It does not provide AI teaching or translation."}
      </Text>
      {error && <Text>{error}</Text>}
    </Card>
  );
}
