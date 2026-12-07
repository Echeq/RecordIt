import { useState, type JSX } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { ConsentSelection } from "../types";

export interface ConsentGateProps {
  /** Called with the full consent selection when the required boxes are on. */
  onAccept: (consent: ConsentSelection) => void;
  /** Disables the primary button while consent is being persisted. */
  busy?: boolean;
  initial?: Partial<ConsentSelection>;
}

interface CheckboxRowProps {
  readonly testID: string;
  readonly label: string;
  readonly description: string;
  readonly required: boolean;
  readonly checked: boolean;
  readonly onToggle: () => void;
}

function CheckboxRow(props: CheckboxRowProps): JSX.Element {
  const { testID, label, description, required, checked, onToggle } = props;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled: false }}
      accessibilityLabel={`${label}. ${required ? "Required." : "Optional."} ${description}`}
      testID={testID}
      onPress={onToggle}
      style={({ pressed }) => [styles.checkRow, pressed && styles.pressed]}
    >
      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
        <Text style={styles.checkmark}>{checked ? "✓" : ""}</Text>
      </View>
      <View style={styles.checkText}>
        <Text style={styles.checkLabel}>
          {label}
          <Text style={styles.requirement}>
            {required ? " (required)" : " (optional)"}
          </Text>
        </Text>
        <Text style={styles.checkDescription}>{description}</Text>
      </View>
    </Pressable>
  );
}

/**
 * Consent gate shown before the recorder can be armed.
 *
 * Recording and transcription are mandatory. Cloud translation and cloud
 * summary are explicit, separate opt-ins.
 */
export function ConsentGate({
  onAccept,
  busy = false,
  initial,
}: ConsentGateProps): JSX.Element {
  const [record, setRecord] = useState(initial?.record ?? false);
  const [transcribe, setTranscribe] = useState(initial?.transcribe ?? false);
  const [cloudTranslation, setCloudTranslation] = useState(
    initial?.cloudTranslation ?? false,
  );
  const [cloudSummary, setCloudSummary] = useState(
    initial?.cloudSummary ?? false,
  );
  const [showPrivacy, setShowPrivacy] = useState(false);

  const canAccept = record && transcribe && !busy;

  return (
    <View style={styles.card}>
      <Text style={styles.heading}>Before we start</Text>
      <Text style={styles.body}>
        Everyone in the room must agree to be recorded. Recording and
        transcription stay on this device. Cloud translation and cloud summary
        are optional and only send transcript text.
      </Text>

      <View style={styles.list}>
        <CheckboxRow
          testID="consent-record"
          label="Record the lecture audio"
          description="The microphone captures the lecture to a local audio file."
          required
          checked={record}
          onToggle={() => setRecord((value) => !value)}
        />
        <CheckboxRow
          testID="consent-transcribe"
          label="Transcribe the lecture"
          description="Chinese speech is turned into text by the on-device speech model."
          required
          checked={transcribe}
          onToggle={() => setTranscribe((value) => !value)}
        />
        <CheckboxRow
          testID="consent-cloud-translation"
          label="Use cloud translation"
          description="Transcript text may be sent to the translation proxy when the on-device model is unavailable."
          required={false}
          checked={cloudTranslation}
          onToggle={() => setCloudTranslation((value) => !value)}
        />
        <CheckboxRow
          testID="consent-cloud-summary"
          label="Use cloud study-pack summary"
          description="Transcript text may be sent to the summary service after the lecture ends."
          required={false}
          checked={cloudSummary}
          onToggle={() => setCloudSummary((value) => !value)}
        />
      </View>

      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Read the privacy note"
        testID="privacy-note-link"
        onPress={() => setShowPrivacy((value) => !value)}
        style={({ pressed }) => [styles.link, pressed && styles.pressed]}
      >
        <Text style={styles.linkLabel}>
          {showPrivacy ? "Hide privacy note" : "Read the privacy note"}
        </Text>
      </Pressable>

      {showPrivacy ? (
        <Text style={styles.privacy} testID="privacy-note">
          Audio stays on this device and is deleted with the session. On-device
          transcription never uploads audio. Cloud translation and cloud summary
          send only transcript text, only when you opt in, and never include the
          audio file or provider keys.
        </Text>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: !canAccept }}
        accessibilityLabel="Accept consent and start the session"
        disabled={!canAccept}
        testID="consent-accept"
        onPress={() =>
          onAccept({ record, transcribe, cloudTranslation, cloudSummary })
        }
        style={({ pressed }) => [
          styles.primary,
          !canAccept && styles.primaryDisabled,
          pressed && canAccept ? styles.pressed : undefined,
        ]}
      >
        <Text style={[styles.primaryLabel, !canAccept && styles.primaryLabelDisabled]}>
          {busy ? "Starting…" : "Accept and start"}
        </Text>
      </Pressable>
      <Text style={styles.footnote}>
        Required consent is checked before the microphone is armed.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#ffffff",
    borderColor: "#e2e8f0",
    borderRadius: 18,
    borderWidth: 1,
    gap: 14,
    padding: 20,
  },
  heading: {
    color: "#0f172a",
    fontSize: 22,
    fontWeight: "800",
  },
  body: {
    color: "#475569",
    fontSize: 15,
    lineHeight: 22,
  },
  list: {
    gap: 4,
  },
  checkRow: {
    alignItems: "flex-start",
    borderRadius: 12,
    flexDirection: "row",
    gap: 12,
    paddingVertical: 8,
  },
  checkbox: {
    alignItems: "center",
    borderColor: "#94a3b8",
    borderRadius: 6,
    borderWidth: 2,
    height: 24,
    justifyContent: "center",
    marginTop: 2,
    width: 24,
  },
  checkboxChecked: {
    backgroundColor: "#0ea5e9",
    borderColor: "#0ea5e9",
  },
  checkmark: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "800",
    lineHeight: 18,
  },
  checkText: {
    flex: 1,
    gap: 2,
  },
  checkLabel: {
    color: "#0f172a",
    fontSize: 15,
    fontWeight: "600",
  },
  requirement: {
    color: "#64748b",
    fontSize: 13,
    fontWeight: "500",
  },
  checkDescription: {
    color: "#64748b",
    fontSize: 13,
    lineHeight: 19,
  },
  link: {
    alignSelf: "flex-start",
    paddingVertical: 2,
  },
  linkLabel: {
    color: "#0369a1",
    fontSize: 14,
    fontWeight: "700",
  },
  privacy: {
    backgroundColor: "#f1f5f9",
    borderRadius: 10,
    color: "#334155",
    fontSize: 13,
    lineHeight: 20,
    padding: 12,
  },
  primary: {
    alignItems: "center",
    backgroundColor: "#0284c7",
    borderRadius: 14,
    paddingVertical: 15,
  },
  primaryDisabled: {
    backgroundColor: "#e2e8f0",
  },
  primaryLabel: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "700",
  },
  primaryLabelDisabled: {
    color: "#94a3b8",
  },
  footnote: {
    color: "#94a3b8",
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.7,
  },
});
