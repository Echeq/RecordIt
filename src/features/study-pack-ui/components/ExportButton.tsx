import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, typography } from "@/ui";

import { isExportCancellation } from "../export";
import { messageOf } from "../format";

type ExportStatus = "idle" | "busy" | "success" | "error";

export interface ExportButtonProps {
  readonly onExport: () => Promise<void>;
  readonly disabled?: boolean;
  readonly label?: string;
}

/**
 * Exports the pack through the injected handler. A dismissed share sheet is a
 * non-error; real failures surface a readable message.
 */
export function ExportButton({ onExport, disabled = false, label = "Export study pack" }: ExportButtonProps) {
  useUiLanguage();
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
        accessibilityLabel={tr(label)}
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
          {tr(busy
            ? "Exporting…"
            : status === "success"
              ? "Exported"
              : status === "error"
                ? "Try export again"
                : label)}
        </Text>
      </Pressable>
      {message !== undefined ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.message, status === "error" && styles.errorMessage]}
        >
          {tr(message)}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: spacing.xs,
  },
  button: {
    alignItems: "center",
    backgroundColor: colors.coral,
    borderRadius: radii.button,
    paddingVertical: spacing.md,
  },
  success: {
    backgroundColor: colors.success,
  },
  error: {
    backgroundColor: colors.danger,
  },
  disabled: {
    backgroundColor: colors.surfaceMuted,
  },
  label: {
    ...typography.headline,
    color: colors.onCoral,
    fontSize: 15,
    lineHeight: 20,
  },
  successLabel: {
    color: colors.onCoral,
  },
  errorLabel: {
    color: colors.onCoral,
  },
  disabledLabel: {
    color: colors.textTertiary,
  },
  message: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  errorMessage: {
    color: colors.danger,
  },
  pressed: {
    opacity: 0.75,
  },
});
