import { PrimaryButton, SegmentedTabs } from "@/features/recordit/components";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import { teachingBody, teachingHeading, teachingTheme } from "@/features/study-pack-ui/teaching-theme";
import { GenerationStatus } from "@/features/study-pack-ui/components/GenerationStatus";
import type { GenerationProgress } from "@/domain/generation-policy";
import { apiBaseUrl } from "@/features/recordit/ai-settings";
import { getSavedRepositories } from "@/features/study-pack-ui/saved-repositories";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import {
  Screen,
  Card,
  colors,
  layout,
  radii,
  spacing,
} from "@/ui";
import {
  getBrowserRepositories,
  hasPersistentBrowserStorage,
} from "@/features/session-ui/browser-repositories";
import { createStudyPackPort } from "@/features/session-ui/study-pack-port";
import {
  parseTranscript,
  prepareImport,
  runImport,
  saveImportRun,
  type Transcript,
  type PreparedImport,
  type ImportRun,
} from "@/features/transcript-import/transcript-import";

/** Runs imported transcripts through the existing stage3 pipeline. */
export default function ImportTranscriptScreen() {
  useUiLanguage();
  const [input, setInput] = useState<Transcript | null>(null);
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [language, setLanguage] = useState<"zh" | "en">("en");
  const [mode, setMode] = useState<"cloud" | "basic">("cloud");
  const [error, setError] = useState("");
  const [run, setRun] = useState<ImportRun | null>(null);
  const prepared = useRef<PreparedImport | null>(null);
  const active = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const [savedImportId, setSavedImportId] = useState("");
  const [progress, setProgress] = useState<GenerationProgress | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const port = useRef<ReturnType<typeof createStudyPackPort> | null>(null);

  const choose = async () => {
    if (Platform.OS !== "web") {
      try {
        const picker = await import("expo-document-picker");
        const selected = await picker.getDocumentAsync({
          type: ["application/json", "text/plain"],
          copyToCacheDirectory: true,
          multiple: false,
        });
        if (selected.canceled) return;
        const file = selected.assets[0];
        if ((file.size ?? 0) > 2 * 1024 * 1024)
          throw new Error("JSON must be smaller than 2 MB.");
        const fs = await import("expo-file-system");
        const parsed = parseTranscript(await new fs.File(file.uri).text());
        setInput(parsed);
        setFileName(file.name);
        setError("");
        setRun(null);
        setSavedImportId("");
        prepared.current = null;
        port.current = null;
      } catch (e) {
        setInput(null);
        setError(e instanceof Error ? e.message : String(e));
      }
      return;
    }
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept = ".json,application/json";
    picker.onchange = () => {
      const file = picker.files?.[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        setInput(null);
        setError("JSON must be smaller than 2 MB.");
        return;
      }
      void file
        .text()
        .then((text) => {
          const parsed = parseTranscript(text);
          setInput(parsed);
          setFileName(file.name);
          setError("");
          setRun(null);
        setSavedImportId("");
          prepared.current = null;
          port.current = null;
        })
        .catch((e) => {
          setInput(null);
          setError(e instanceof Error ? e.message : String(e));
        });
    };
    picker.click();
  };
  const loadExample = async () => {
    setError("");
    try {
      const response = await fetch(
        "/fixtures/lecture-calculus-derivative-45min.json",
      );
      if (!response.ok)
        throw new Error(
          "Example transcript is unavailable. Choose a JSON file instead.",
        );
      setInput(parseTranscript(await response.text()));
      setFileName("lecture-calculus-derivative-45min.json");
      setRun(null);
      setSavedImportId("");
      prepared.current = null;
      port.current = null;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const generate = async () => {
    if (!input || active.current) return;
    active.current = true;
    controller.current = new AbortController();
    setProgress(null);
    setBusy(true);
    setError("");
    try {
      const repos =
        Platform.OS === "web"
          ? await getBrowserRepositories()
          : await getSavedRepositories();
      if (!repos) throw new Error("Saved storage is unavailable.");
      if (Platform.OS === "web" && !hasPersistentBrowserStorage())
        throw new Error(
          "This tab cannot save sessions. Close other RecordIt tabs and reload this page. Enable browser storage if needed.",
        );
      if (prepared.current === null)
        prepared.current = prepareImport(
          {
            ...input,
            session: { ...input.session, studyPackLanguage: language },
          },
          `import-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`}`,
        );
      const current = prepared.current;
      setSavedImportId(current.session.id);
      if (port.current === null)
        port.current = createStudyPackPort({
          repos,
          baseUrl: apiBaseUrl(),
          teachingMode: () => mode,
        });
      const pipeline = port.current;
      setRun(
        await runImport({
          prepared: current,
          repos,
          fileName,
          mode,
          generate: () =>
            pipeline.generate({
              sessionId: current.session.id,
              signal: controller.current?.signal,
              onState: setProgress,
            }),
          saveMetadata: saveImportRun,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      controller.current = null;
      active.current = false;
      setBusy(false);
    }
  };
  return (
    <Screen scroll contentContainerStyle={styles.page}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel={tr("Back to RecordIt")}
          accessibilityRole="button"
          hitSlop={layout.hitSlop}
          onPress={() => router.back()}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
          testID="import-back"
        >
          <Ionicons name="chevron-back" size={24} color={colors.coral} />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text accessibilityRole="header" style={styles.title}>{tr("Import transcript")}</Text>
          <Text style={styles.introduction}>{tr("Turn your classroom transcript into a study pack.")}</Text>
        </View>
      </View>
      <View style={styles.section} testID="import-generation-section">
        <Text accessibilityRole="header" style={styles.heading}>{tr("Study Pack generation")}</Text>
        <SegmentedTabs
          accessibilityLabel={tr("Study Pack generation")} value={mode}
          onChange={(v) => {
            if (active.current) return;
            setMode(v as "cloud" | "basic");
            prepared.current = null; port.current = null; setRun(null); setError("");
          }}
          items={[{key:"cloud",label:"Cloud AI Study Pack"},{key:"basic",label:"On-device Basic"}]}
        />
      </View>
      <View style={styles.section} testID="import-file-section">
        <Text accessibilityRole="header" style={styles.heading}>{tr("Transcript file")}</Text>
        <Text style={styles.body}>{tr("Choose a RecordIt Transcript JSON. Each import is saved as a new session.")}</Text>
        <PrimaryButton label={tr(input ? "Choose another transcript JSON" : "Choose transcript JSON")}
          onPress={() => {void choose();}} disabled={busy} testID="import-choose" />
        {Platform.OS === "web" && <PrimaryButton label={tr("Load calculus example (45 min)")} variant="secondary"
          disabled={busy} onPress={() => {void loadExample();}} />}
        {input && <Text style={styles.fileSelected} accessibilityLiveRegion="polite">{tr("Selected: ")}{fileName}</Text>}
      </View>
      {input && <View style={styles.section} testID="import-language-section">
        <Text accessibilityRole="header" style={styles.heading}>{tr("Study Pack output language")}</Text>
        <Text style={styles.body}>{tr(mode === "cloud"
          ? "Choose the language for your summary, reminders and classroom examples."
          : "Basic uses the original transcript text; it does not translate your content.")}</Text>
        <SegmentedTabs accessibilityLabel={tr("Study Pack Language")} value={language}
          onChange={(v) => {
            if (active.current) return;
            setLanguage(v as "zh" | "en"); prepared.current = null; port.current = null; setRun(null); setError("");
          }} items={[{key:"zh",label:"中文"},{key:"en",label:"English"}]} />
        <Text style={styles.selectedLanguage}>{tr("Output: ")}{tr(language === "zh" ? "中文" : "English")}</Text>
      </View>}
      <View style={styles.actions} testID="import-actions">
        {input && <PrimaryButton label={tr(busy ? "Generating study pack…" : error ? "Retry study pack" : "Generate study pack")}
          onPress={() => {void generate();}} disabled={busy || run !== null} testID="import-generate" />}
        {busy && <GenerationStatus progress={progress} onCancel={() => controller.current?.abort()} />}
        {error !== "" && <Text accessibilityRole="alert" style={styles.error}>{tr(error)}</Text>}
        {/configur|credential|api key|unauthoriz|forbidden/i.test(error) && <PrimaryButton label={tr("Settings")} variant="secondary" onPress={() => router.push("/recordit/settings")} />}
        {error && savedImportId && <PrimaryButton label={tr("Open saved transcript")} variant="secondary"
          onPress={() => router.push({pathname:"/recordit/session",params:{sessionId:savedImportId,tab:"transcript"}})} />}
        {run && <Card style={styles.result}>
          <Text style={styles.heading}>{tr(run.status === "basic" ? "On-device Basic study pack saved" : "Cloud study pack saved")}</Text>
          <Text style={styles.body}>{run.model ?? "Local extractive"} · {((run.elapsedMs ?? 0)/1000).toFixed(1)} {tr("s")}</Text>
          <PrimaryButton label={tr("Open saved session")} onPress={() => router.push({pathname:"/recordit/session",params:{sessionId:run.sessionId,tab:"pack"}})} />
        </Card>}
        <PrimaryButton label={tr("Saved sessions")} variant="secondary" onPress={() => router.push("/recordit/saved")} />
      </View>
      {input && <View style={styles.diagnostic} testID="import-diagnostic">
        <Text style={styles.diagnosticTitle}>{input.session.title ?? input.session.id}</Text>
        <Text style={styles.diagnosticText}>{fileName}</Text>
        <Text style={styles.diagnosticText}>{Math.round(input.session.durationMs/60000)} {tr("min · ")}{input.segments.length} {tr("segments · ")}{input.segments.reduce((n,s)=>n+s.zh.length,0)} {tr("characters")}</Text>
        <Text style={styles.diagnosticText}>{input.session.sourceLanguage ?? "zh"} → {language}</Text>
      </View>}
    </Screen>
  );
}
const styles = StyleSheet.create({
  page: { flexGrow: 1, width: "100%", maxWidth: 960, alignSelf: "center", paddingBottom: 32, gap: 24 },
  header: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: spacing.sm,
    paddingBottom: 4,
    paddingTop: 16,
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
  pressed: {
    opacity: 0.7,
  },
  titleBlock: { flex: 1, gap: spacing.md },
  title: { color: teachingTheme.accent, fontSize: 36, lineHeight: 44, fontWeight: "700" },
  introduction: { ...teachingBody, fontSize: 20, lineHeight: 30, color: "#4B5563" },
  section: { backgroundColor: "#FFFFFF", borderRadius: 20, padding: 22, gap: 14 },
  heading: teachingHeading,
  body: teachingBody,
  fileSelected: { ...teachingBody, color: teachingTheme.metadata },
  selectedLanguage: { fontSize: 16, lineHeight: 24, color: teachingTheme.metadata },
  actions: { gap: 14 },
  result: { padding: 22, gap: 14 },
  error: { ...teachingBody, color: "#B91C1C" },
  diagnostic: { marginTop: "auto", alignSelf: "stretch", gap: 4, paddingTop: 16, borderTopWidth: 1, borderTopColor: "#D1D5DB" },
  diagnosticTitle: { fontSize: 15, lineHeight: 23, fontWeight: "500", color: "#6B7280" },
  diagnosticText: { fontSize: 14, lineHeight: 22, color: "#6B7280" },
});
