import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { isExportCancellation } from "../export";
import { messageOf } from "../format";

type ExportStatus = "idle" | "busy" | "success" | "error";

export interface ExportButtonProps {
  readonly onExport: () => Promise<void>;
  readonly disabled?: boolean;
}

/**
 * Exports the pack through the injected handler. A dismissed share sheet is a
 * non-error; real failures surface a readable message.
 */
export function ExportButton({ onExport, disabled = false }: ExportButtonProps) {
  const [status, setStatus] = useState<ExportStatus>("idle");
  const [message, setMessage] = useState<string | undefined>();

  const busy = status === "busy";
  const blocked = disabled || busy;

  const run = async (): Promise<void> => {
    setStatus("busy");
    setMessage(undefined);
    try {
      await onExport();
      setStatus("success");
    } catch (error) {
      if (isExportCancellation(error)) {
        setStatus("idle");
        setMessage("Export cancelled.");
        return;
      }
      setStatus("error");
      setMessage(messageOf(error));
    }
  };

  return (
    <View style={styles.container}>
      <Pressable
        testID="export-button"
        accessibilityRole="button"
        accessibilityLabel="Export study pack"
        accessibilityState={{ disabled: blocked, busy }}
        disabled={blocked}
        onPress={() => {
          void run();
        }}
        style={({ pressed }) => [
          styles.button,
          status === "success" && styles.success,
          status === "error" && styles.error,
          blocked && styles.disabled,
          pressed && !blocked ? styles.pressed : undefined,
        ]}
      >
        <Text
          style={[
            styles.label,
            status === "success" && styles.successLabel,
            status === "error" && styles.errorLabel,
            blocked && styles.disabledLabel,
          ]}
        >
          {busy
            ? "Exporting…"
            : status === "success"
              ? "Exported"
              : status === "error"
                ? "Try export again"
                : "Export study pack"}
        </Text>
      </Pressable>
      {message !== undefined ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.message, status === "error" && styles.errorMessage]}
        >
          {message}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 5,
  },
  button: {
    alignItems: "center",
    backgroundColor: "#0f172a",
    borderRadius: 12,
    paddingVertical: 13,
  },
  success: {
    backgroundColor: "#047857",
  },
  error: {
    backgroundColor: "#b91c1c",
  },
  disabled: {
    backgroundColor: "#cbd5e1",
  },
  label: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "700",
  },
  successLabel: {
    color: "#ecfdf5",
  },
  errorLabel: {
    color: "#fef2f2",
  },
  disabledLabel: {
    color: "#64748b",
  },
  message: {
    color: "#475569",
    fontSize: 12,
    lineHeight: 17,
  },
  errorMessage: {
    color: "#b91c1c",
  },
  pressed: {
    opacity: 0.75,
  },
});
