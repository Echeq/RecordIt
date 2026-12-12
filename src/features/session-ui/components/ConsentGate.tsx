import { PrimaryButton } from "@/features/recordit/components";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { useState, type JSX } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import {
  Card,
  IconTile,
    colors,
  layout,
  radii,
  spacing,
  typography} from "@/ui";

import type { ConsentSelection } from "../types";

export interface ConsentGateProps {
  /** Called with the full consent selection when the required boxes are on. */
  onAccept: (consent: ConsentSelection) => void;
  /** Disables the primary button while consent is being persisted. */
  busy?: boolean;
  initial?: Partial<ConsentSelection>;
  /**
   * Forces the web server-transcription note. Defaults to web + the companion
   * proxy ASR mode (`EXPO_PUBLIC_WEB_ASR=server`).
   */
  webServerAsr?: boolean;
  /**
   * Whether the API ASR pipeline is selected. When true the "Use cloud
   * transcription" checkbox is shown and required: audio segments leave the
   * device for the proxy/provider.
   */
  cloudTranscription?: boolean;
  /**
   * Whether cloud translation is actually available (API translation + a
   * configured proxy provider). When true the cloud-translation checkbox
   * starts checked; users still opt out by unticking it.
   */
  cloudConfigured?: boolean;
  /**
   * Whether the API translation pipeline is selected. Known before the proxy
   * status resolves, so it takes precedence over `cloudConfigured`: the
   * checkbox starts checked even while the proxy has not reported a provider.
   * It also sets the initial state of the cloud study-pack checkbox and
   * decides whether its description says the box is on.
   */
  cloudTranslationDefault?: boolean;
  cloudSummaryDefault?: boolean;
}

interface CheckboxRowProps {
  readonly testID: string;
  readonly label: string;
  readonly description: string;
  readonly required: boolean;
  readonly checked: boolean;
  readonly last?: boolean;
  readonly onToggle: () => void;
}

function CheckboxRow(props: CheckboxRowProps): JSX.Element {
  useUiLanguage();
  const { testID, label, description, required, checked, last, onToggle } =
    props;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled: false }}
      accessibilityLabel={tr(`${label}. ${required ? "Required." : "Optional."} ${description}`)}
      testID={testID}
      onPress={onToggle}
      style={({ pressed }) => [
        styles.checkRow,
        last ? styles.checkRowLast : undefined,
        pressed ? styles.pressed : undefined,
      ]}
    >
      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
        <Text style={styles.checkmark}>{tr(checked ? "✓" : "")}</Text>
      </View>
      <View style={styles.checkText}>
        <Text style={styles.checkLabel}>
          {tr(label)}
          <Text style={styles.requirement}>
            {tr(required ? " (required)" : " (optional)")}
          </Text>
        </Text>
        <Text style={styles.checkDescription}>{tr(description)}</Text>
      </View>
    </Pressable>
  );
}

/**
 * Consent gate shown before the recorder can be armed.
 *
 * Recording and transcription are mandatory. Cloud translation and cloud
 * summary are not separate opt-ins: both follow the API pipeline selection,
 * start checked only when it is selected and can be unticked before the
 * session starts.
 */
export function ConsentGate({
  onAccept,
  busy = false,
  initial,
  webServerAsr,
  cloudTranscription,
  cloudConfigured,
  cloudTranslationDefault,
  cloudSummaryDefault,
}: ConsentGateProps): JSX.Element {
  useUiLanguage();
  const [record, setRecord] = useState(initial?.record ?? false);
  const [transcribe, setTranscribe] = useState(initial?.transcribe ?? false);
  const [transcriptionCloud, setTranscriptionCloud] = useState(
    initial?.cloudTranscription ?? false,
  );
  const [cloudTranslation, setCloudTranslation] = useState(
    initial?.cloudTranslation ??
      cloudTranslationDefault ??
      cloudConfigured ??
      false,
  );
  const [cloudSummary, setCloudSummary] = useState(
    initial?.cloudSummary ??
      cloudSummaryDefault ??
      cloudTranslationDefault ??
      false,
  );
  const [showPrivacy, setShowPrivacy] = useState(false);

  const requiresCloudTranscription = cloudTranscription ?? false;
  const webAsrOverride = process.env.EXPO_PUBLIC_WEB_ASR?.trim().toLowerCase();
  const usesWebServerAsr =
    webServerAsr ?? (Platform.OS === "web" && webAsrOverride === "server");
  const usesWebWhisper =
    Platform.OS === "web" &&
    !usesWebServerAsr &&
    !requiresCloudTranscription &&
    webAsrOverride !== "browser";

  // The study-pack box starts checked only when the API pipeline is selected,
  // so its description may say it is on only in that case.
  const cloudSummaryDescription =
    cloudSummaryDefault !== undefined
      ? "Cloud AI uses transcript text with your permission. Leave this off for On-device Basic. You can choose again on the saved course page."
      : cloudTranslationDefault
        ? "Transcript text is sent to the AI provider after the lecture to write the study pack. It is on because the API pipeline is selected; untick it to build the pack on this device."
        : "Transcript text may be sent to the AI provider after the lecture to write the study pack.";

  const canAccept =
    record &&
    transcribe &&
    (!requiresCloudTranscription || transcriptionCloud) &&
    !busy;

  return (
    <Card style={styles.card} padding={spacing.xl}>
      <View style={styles.headingRow}>
        <IconTile icon="shield-checkmark-outline" tone="coral" size={44} />
        <View style={styles.headingText}>
          <Text style={styles.heading}>{tr("Before we start")}</Text>
          <Text style={styles.caption}>{tr("Consent and privacy")}</Text>
        </View>
      </View>

      <Text style={styles.body}>
        {tr("Record a Chinese or English lecture. Everyone in the room must agree to be recorded.")}{tr(" ")}
        {tr(requiresCloudTranscription
          ? "Audio segments are sent to the transcription proxy when you tick the required box below."
          : "Audio and on-device transcription stay on this device.")}{tr(" ")}
        {tr("Cloud translation and cloud summary are optional and only send transcript text.")}</Text>

      {Platform.OS === "web" ? (
        <Text style={styles.webNote} testID="consent-web-mic-note">
          {tr("Your browser will ask for microphone access when recording starts. Microphone access requires HTTPS or localhost.")}</Text>
      ) : null}

      {usesWebWhisper ? (
        <Text style={styles.webNote} testID="consent-web-whisper-note">
          {tr("Whisper runs in your browser; the engine and model ship with this app - no CDN, no key. First use is instant.")}</Text>
      ) : null}

      {usesWebServerAsr ? (
        <Text style={styles.webNote} testID="consent-web-server-asr-note">
          {tr("Audio segments are sent to the local companion proxy for transcription. The proxy may forward them to its configured AI provider.")}</Text>
      ) : null}

      {requiresCloudTranscription ? (
        <Text style={styles.webNote} testID="consent-cloud-transcription-note">
          {tr("Cloud transcription is experimental — only OpenAI has been tested; PPIO, DeepSeek and generic providers are unverified.")}</Text>
      ) : null}

      <View style={styles.lanes}>
        <View style={styles.laneRow}>
          <IconTile icon="phone-portrait-outline" tone="mint" size={32} />
          <View style={styles.laneText}>
            <Text style={styles.laneTitle}>{tr("On-device")}</Text>
            <Text style={styles.laneBody}>
              {tr("Audio, transcription and on-device translation never leave this phone.")}</Text>
          </View>
        </View>
        <View style={styles.laneRow}>
          <IconTile icon="cloud-outline" tone="blue" size={32} />
          <View style={styles.laneText}>
            <Text style={styles.laneTitle}>{tr("Cloud")}</Text>
            <Text style={styles.laneBody}>
              {tr("Only transcript text, only for the boxes you tick below.")}</Text>
          </View>
        </View>
      </View>

      <View style={styles.list}>
        <CheckboxRow
          testID="consent-record"
          label={tr("Record the lecture audio")}
          description={tr("The microphone captures the lecture to a local audio file.")}
          required
          checked={record}
          onToggle={() => setRecord((value) => !value)}
        />
        <CheckboxRow
          testID="consent-transcribe"
          label={tr("Transcribe the lecture")}
          description={tr("Chinese or English speech is turned into text by the on-device speech model.")}
          required
          checked={transcribe}
          onToggle={() => setTranscribe((value) => !value)}
        />
        {requiresCloudTranscription ? (
          <CheckboxRow
            testID="consent-cloud-transcription"
            label={tr("Use cloud transcription")}
            description={tr("Audio segments leave this device for the companion proxy, which may forward them to its configured AI provider.")}
            required
            checked={transcriptionCloud}
            onToggle={() => setTranscriptionCloud((value) => !value)}
          />
        ) : null}
        <CheckboxRow
          testID="consent-cloud-translation"
          label={tr("Use cloud translation")}
          description={tr("Transcript text may be sent to the translation proxy when the on-device model is unavailable.")}
          required={false}
          checked={cloudTranslation}
          onToggle={() => setCloudTranslation((value) => !value)}
        />
        <CheckboxRow
          testID="consent-cloud-summary"
          label={tr("Use cloud study-pack summary")}
          description={tr(cloudSummaryDescription)}
          required={false}
          checked={cloudSummary}
          last
          onToggle={() => setCloudSummary((value) => !value)}
        />
      </View>

      <Pressable
        accessibilityRole="link"
        accessibilityLabel={tr("Read the privacy note")}
        testID="privacy-note-link"
        onPress={() => setShowPrivacy((value) => !value)}
        style={({ pressed }) => [
          styles.link,
          pressed ? styles.pressed : undefined,
        ]}
      >
        <Text style={styles.linkLabel}>
          {tr(showPrivacy ? "Hide privacy note" : "Read the privacy note")}
        </Text>
      </Pressable>

      {showPrivacy ? (
        <Text style={styles.privacy} testID="privacy-note">
          {tr("Audio stays on this device and is deleted with the session. On-device transcription never uploads audio. Cloud translation and cloud summary send only transcript text, only for the options you leave checked on this screen, and never include the audio file or provider keys.")}</Text>
      ) : null}

      <PrimaryButton
        label={tr(busy ? "Starting…" : "Start recording")}
        accessibilityLabel={tr("Accept consent and start the session")}
        disabled={!canAccept}
        testID="consent-accept"
        onPress={() =>
          onAccept({
            record,
            transcribe,
            cloudTranscription: requiresCloudTranscription
              ? transcriptionCloud
              : false,
            cloudTranslation,
            cloudSummary,
          })
        }
        fullWidth
      />
      <Text style={styles.footnote}>
        {tr("Required consent is checked before the microphone is armed.")}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.lg,
  },
  headingRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.md,
  },
  headingText: {
    flex: 1,
    gap: 2,
  },
  heading: {
    ...typography.title,
    color: colors.textPrimary,
  },
  caption: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  body: {
    ...typography.body,
    color: colors.textSecondary,
  },
  webNote: {
    ...typography.caption,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    color: colors.textSecondary,
    padding: spacing.md,
  },
  lanes: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    gap: spacing.sm,
    padding: spacing.md,
  },
  laneRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.md,
  },
  laneText: {
    flex: 1,
    gap: 1,
  },
  laneTitle: {
    ...typography.caption,
    color: colors.textPrimary,
    fontWeight: "600",
    fontSize: 14,
    lineHeight: 19,
  },
  laneBody: {
    ...typography.caption,
    color: colors.textSecondary,
    fontSize: 12,
    lineHeight: 17,
  },
  list: {
    borderTopColor: colors.separator,
    borderTopWidth: layout.hairline,
  },
  checkRow: {
    alignItems: "flex-start",
    borderBottomColor: colors.separator,
    borderBottomWidth: layout.hairline,
    flexDirection: "row",
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  checkRowLast: {
    borderBottomWidth: 0,
  },
  checkbox: {
    alignItems: "center",
    borderColor: colors.textTertiary,
    borderRadius: radii.sm,
    borderWidth: 1.5,
    height: 24,
    justifyContent: "center",
    marginTop: 2,
    width: 24,
  },
  checkboxChecked: {
    backgroundColor: colors.coral,
    borderColor: colors.coral,
  },
  checkmark: {
    color: colors.onCoral,
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 18,
  },
  checkText: {
    flex: 1,
    gap: 2,
  },
  checkLabel: {
    ...typography.headline,
    color: colors.textPrimary,
    fontSize: 15,
    lineHeight: 20,
  },
  requirement: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "400",
  },
  checkDescription: {
    ...typography.caption,
    color: colors.textSecondary,
  },
  link: {
    alignSelf: "flex-start",
  },
  linkLabel: {
    ...typography.headline,
    color: colors.coral,
    fontSize: 15,
    lineHeight: 20,
  },
  privacy: {
    ...typography.caption,
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    color: colors.textSecondary,
    padding: spacing.md,
  },
  footnote: {
    ...typography.caption,
    color: colors.textTertiary,
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.65,
  },
});
