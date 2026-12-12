import { LargeTitle, PrimaryButton, SegmentedTabs, InterfaceLanguageCard } from "@/features/recordit/components";
import { tr, useUiLanguage } from "@/features/recordit/i18n";
import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";

import {
  ADMIN_TOKEN_INCORRECT_MESSAGE,
  DEFAULT_AI_SETTINGS,
  MASKED_KEY_DISPLAY,
  PPIO_BASE_URL,
  PPIO_CHAT_MODEL_PRESETS,
  QWEN_ASR_BASE_URL,
  SETTINGS_TOKEN_HINT,
  SETTINGS_TOKEN_REQUIRED_MESSAGE,
  clearAiSettings,
  clearTranscriptionApi,
  fetchSettingsStatus,
  getSettingsToken,
  isPpioBaseUrl,
  loadAiSettings,
  loadLocalModelChoice,
  maskKeyDisplay,
  ppioBaseUrlNeedsV1,
  providerPresets,
  saveAiSettings,
  saveLocalModelChoice,
  setSettingsToken,
  syncAiSettingsToProxy,
  testAiConnection,
  transcriptionApiPresets,
  type AiProviderSetting,
  type AiSettings,
  type AiSettingsStatus,
  type ChatModelPreset,
  type LocalModelChoice,
  type TranscriptionApi,
} from "@/features/recordit/ai-settings";
import {
  getSettings,
  loadSettings,
  saveSettings,
  setSettings,
  subscribe,
  type AsrPipelineMode,
  type RecordItSettings,
  type TranslationPipelineMode,
} from "@/features/recordit/settings";
import {
    Pill,
    Screen,
    colors,
  layout,
  radii,
  shadow,
  spacing,
  typography} from "@/ui";

interface PipelineOption {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  /** Optional caveat rendered under the body. */
  readonly sublabel?: string;
}

/**
 * Voice → Transcription choices.
 *
 * API transcription uses Qwen3-ASR through Alibaba Cloud DashScope, over HTTP
 * or the realtime WebSocket; no other provider is offered for the API path.
 */
const ASR_OPTIONS: readonly PipelineOption[] = [
  {
    id: "local",
    title: "Whisper (in-browser)",
    body: "Free and on-device: the browser runs Whisper locally, and native builds use this device's speech model. Audio never leaves the device.",
  },
  {
    id: "api",
    title: "API",
    body: "Server transcription with Qwen3-ASR through the companion proxy.",
    sublabel: "Qwen3-ASR · Alibaba Cloud DashScope",
  },
];

/**
 * Live translation & AI provider choices.
 *
 * On the web, ML Kit translation is native-only, so Local translation is
 * labelled unavailable and shows a note telling the user to switch to API.
 */
function translationOptions(isWeb: boolean): readonly PipelineOption[] {
  return [
    {
      id: "local",
      title: "Local",
      body: "On-device ML Kit live translation.",
      ...(isWeb ? { sublabel: "Unavailable in browsers" } : {}),
    },
    {
      id: "api",
      title: "API",
      body: "Live translation with your provider's chat model.",
    },
  ];
}

interface PipelineCardsProps {
  readonly testIDPrefix: string;
  readonly options: readonly PipelineOption[];
  readonly value: string;
  readonly onSelect: (id: string) => void;
}

/** Two selectable pipeline cards; mirrors a native radio group. */
function PipelineCards({
  testIDPrefix,
  options,
  value,
  onSelect,
}: PipelineCardsProps): JSX.Element {
  useUiLanguage();
  return (
    <View accessibilityRole="radiogroup" style={styles.options}>
      {options.map((option) => {
        const selected = option.id === value;
        const accessibilityLabel =
          option.sublabel !== undefined
            ? `${tr(option.title)}. ${tr(option.body)} ${tr(option.sublabel)}`
            : `${tr(option.title)}. ${tr(option.body)}`;
        return (
          <Pressable
            key={option.id}
            accessibilityLabel={tr(accessibilityLabel)}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            onPress={() => onSelect(option.id)}
            style={({ pressed }) => [
              styles.option,
              selected && styles.optionSelected,
              pressed && styles.pressed,
            ]}
            testID={`${testIDPrefix}-${option.id}`}
          >
            <View style={styles.optionText}>
              <Text style={styles.optionLabel}>{tr(option.title)}</Text>
              <Text style={styles.optionBody}>{tr(option.body)}</Text>
              {option.sublabel !== undefined ? (
                <Text
                  style={styles.optionSublabel}
                  testID={`${testIDPrefix}-${option.id}-sublabel`}
                >
                  {tr(option.sublabel)}
                </Text>
              ) : null}
            </View>
            <View style={[styles.radio, selected && styles.radioSelected]}>
              {selected ? (
                <Ionicons color={colors.onCoral} name="checkmark" size={15} />
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

interface AiDraft {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  readonly transcriptionApiKey: string;
  readonly transcriptionApi: TranscriptionApi;
  readonly transcriptionBaseUrl: string;
  readonly provider: AiProviderSetting;
  readonly remember: boolean;
}

/** Progress of one card's Save button. */
type SaveState =
  | { readonly kind: "idle" }
  | { readonly kind: "saving" }
  | { readonly kind: "saved" }
  | { readonly kind: "failed"; readonly message: string };

/** Progress and result of a card's Test connection button. */
type TestState =
  | { readonly kind: "idle" }
  | { readonly kind: "testing" }
  | { readonly kind: "ok"; readonly message: string }
  | { readonly kind: "error"; readonly message: string };

/** Save button copy for each state. */
function saveLabel(state: SaveState): string {
  if (state.kind === "saving") {
    return "Saving…";
  }
  if (state.kind === "saved") {
    return "Saved ✓";
  }
  if (state.kind === "failed") {
    return "Save failed";
  }
  return "Save";
}

/** Pill ids of the provider selector, mirroring `providerPresets()`. */
type ProviderChoice = "openai" | "deepseek" | "ppio" | "generic";

const DEEPSEEK_BASE_URL = "https://api.deepseek.com";

/** Derives the highlighted pill from the stored settings (mount-time only). */
function providerChoiceOf(settings: AiSettings): ProviderChoice {
  if (settings.provider === "openai") {
    return "openai";
  }
  if (isPpioBaseUrl(settings.baseUrl)) {
    return "ppio";
  }
  return settings.baseUrl === DEEPSEEK_BASE_URL ? "deepseek" : "generic";
}

/** Builds the form from stored settings; the key inputs always start blank. */
function draftFromSettings(settings: AiSettings): AiDraft {
  return {
    apiKey: "",
    baseUrl: settings.baseUrl,
    chatModel: settings.chatModel,
    transcribeModel: settings.transcribeModel,
    transcriptionApiKey: "",
    transcriptionApi: settings.transcriptionApi,
    transcriptionBaseUrl: settings.transcriptionBaseUrl,
    provider: settings.provider,
    remember: settings.remember,
  };
}

const PROVIDER_PRESETS = providerPresets();

const PROVIDER_TABS = PROVIDER_PRESETS.map((preset) => ({
  key: preset.id,
  label: preset.label,
}));

/** One pill per transcription preset; the app currently ships only DashScope. */
const TRANSCRIPTION_PROVIDER_TABS = transcriptionApiPresets().map((preset) => ({
  key: preset.id,
  label: preset.label,
}));

/**
 * Chat-model presets shown per provider.
 *
 * Generic endpoints accept arbitrary ids, so they only offer the Custom input.
 * The tabs render the exact model id; tier names and prices stay in the docs.
 */
const CHAT_MODEL_PRESETS: Record<ProviderChoice, readonly ChatModelPreset[]> = {
  openai: [
    { id: "gpt-4o-mini", label: "gpt-4o-mini", price: "" },
    { id: "gpt-4o", label: "gpt-4o", price: "" },
  ],
  deepseek: [
    { id: "deepseek-chat", label: "deepseek-chat", price: "" },
    { id: "deepseek-reasoner", label: "deepseek-reasoner", price: "" },
  ],
  ppio: PPIO_CHAT_MODEL_PRESETS,
  generic: [],
};

/** Segmented-tab items for one provider's chat-model selector. */
function chatModelTabs(
  choice: ProviderChoice,
): readonly { readonly key: string; readonly label: string }[] {
  return [
    ...CHAT_MODEL_PRESETS[choice].map((model) => ({
      key: model.id,
      label: model.id,
    })),
    { key: "custom", label: "Custom" },
  ];
}

/** True when the model matches one of the provider's preset ids. */
function isPresetChatModel(choice: ProviderChoice, model: string): boolean {
  return CHAT_MODEL_PRESETS[choice].some((preset) => preset.id === model);
}

/** Embedding and rerank models cannot serve chat completions. */
function looksLikeEmbeddingModel(model: string): boolean {
  return /bge|embed|rerank|reranker/i.test(model);
}

/** Warning shown when the typed model looks like an embedding/rerank model. */
const EMBEDDING_MODEL_WARNING =
  "This looks like an embedding/rerank model, not a chat model. Use a chat model such as zai-org/glm-5.3-flash.";

const PROVIDER_NOTE =
  "Chat models: translation and study pack. Transcription uses its own key in the ASR API card above.";

const AUTOFILL_CAPTION =
  "Base URL and model are filled automatically. You only need the API key and the admin token.";

/** Local model selector options for the web on-device transcriber. */
const LOCAL_MODEL_TABS: readonly {
  readonly key: LocalModelChoice;
  readonly label: string;
}[] = [
  { key: "base", label: "Balanced (base, ~50 MB)" },
  { key: "small", label: "Accurate (small, ~250 MB)" },
];

const LOCAL_MODEL_NOTE =
  "Applies to the next recording. Stored on this device.";

/** Server transcription models offered by the API card. */
const TRANSCRIBE_MODELS = ["qwen3-asr-flash", "qwen3-asr-flash-realtime"] as const;

type KnownTranscribeModel = (typeof TRANSCRIBE_MODELS)[number];

/** Segmented-tab items for the API transcription model selector. */
const TRANSCRIBE_MODEL_TABS: readonly {
  readonly key: string;
  readonly label: string;
}[] = [
  ...TRANSCRIBE_MODELS.map((model) => ({ key: model, label: model })),
];

/** One-line description of the selected transcription model. */
const TRANSCRIBE_MODEL_HELP: Record<string, string> = {
  "qwen3-asr-flash": "Alibaba Cloud (DashScope) · HTTP · paid per audio second.",
  "qwen3-asr-flash-realtime":
    "Alibaba Cloud (DashScope) · realtime WebSocket.",
};

/** True for a model that the selector can show without the Custom input. */
function isKnownTranscribeModel(value: string): value is KnownTranscribeModel {
  return (TRANSCRIBE_MODELS as readonly string[]).includes(value);
}

/** Two-line hint under the Admin token field. */
const ADMIN_TOKEN_HINT = `Required to change the key. Find it in the proxy logs:\n${SETTINGS_TOKEN_HINT}`;

/** Appends the "where to find it" hint to a locked-state message. */
function lockedFeedback(error: string): string {
  return `${error} ${SETTINGS_TOKEN_HINT}`;
}

interface AiFieldProps {
  readonly label: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly testID: string;
  readonly placeholder?: string;
  readonly secure?: boolean;
  readonly keyboardType?: "default" | "url";
  readonly hint?: string;
  readonly hintTestID?: string;
}

function AiField({
  label,
  value,
  onChangeText,
  testID,
  placeholder,
  secure = false,
  keyboardType = "default",
  hint,
  hintTestID,
}: AiFieldProps) {
  useUiLanguage();
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{tr(label)}</Text>
      <TextInput
        accessibilityLabel={tr(label)}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType={keyboardType}
        onChangeText={onChangeText}
        placeholder={tr(placeholder)}
        placeholderTextColor={colors.textTertiary}
        secureTextEntry={secure}
        style={styles.input}
        testID={testID}
        value={value}
      />
      {hint !== undefined ? (
        <Text style={styles.fieldHint} testID={hintTestID}>
          {tr(hint)}
        </Text>
      ) : null}
    </View>
  );
}

interface SecretKeyFieldProps {
  readonly label: string;
  /** Test-id prefix for the masked row, Replace and Cancel controls. */
  readonly testIDPrefix: string;
  readonly inputTestID: string;
  readonly placeholder?: string;
  /** True when a key is configured on the proxy or stored on this device. */
  readonly configured: boolean;
  /** True when the user pressed Replace and the secure input is visible. */
  readonly editing: boolean;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly onReplace: () => void;
  readonly onCancel: () => void;
}

/**
 * Key field for a saved credential.
 *
 * When a key is configured the field is a read-only fixed mask plus a Replace
 * button, so the key is visible as present but never rendered. Replace swaps in
 * the empty secure input; Cancel restores the mask. Before any key is saved the
 * secure input is shown directly.
 */
function SecretKeyField({
  label,
  testIDPrefix,
  inputTestID,
  placeholder,
  configured,
  editing,
  value,
  onChangeText,
  onReplace,
  onCancel,
}: SecretKeyFieldProps) {
  useUiLanguage();
  if (configured && !editing) {
    return (
      <View style={styles.field}>
        <Text style={styles.fieldLabel}>{tr(label)}</Text>
        <View style={styles.keyRow}>
          <Text style={styles.keyValue} testID={`${testIDPrefix}-masked`}>
            {tr(MASKED_KEY_DISPLAY)}
          </Text>
          <Pressable
            accessibilityLabel={tr(`Replace ${tr(label)}`)}
            accessibilityRole="button"
            hitSlop={layout.hitSlop}
            onPress={onReplace}
            style={({ pressed }) => [
              styles.keyActionButton,
              pressed && styles.pressed,
            ]}
            testID={`${testIDPrefix}-replace`}
          >
            <Text style={styles.keyActionLabel}>{tr("Replace")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <>
      <AiField
        label={tr(label)}
        onChangeText={onChangeText}
        placeholder={tr(placeholder)}
        secure
        testID={inputTestID}
        value={value}
      />
      {editing ? (
        <View style={styles.keyCancelRow}>
          <Pressable
            accessibilityLabel={tr(`Cancel replacing ${tr(label)}`)}
            accessibilityRole="button"
            hitSlop={layout.hitSlop}
            onPress={onCancel}
            style={({ pressed }) => [
              styles.keyActionButton,
              pressed && styles.pressed,
            ]}
            testID={`${testIDPrefix}-cancel`}
          >
            <Text style={styles.keyActionLabel}>{tr("Cancel")}</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

interface AdvancedSectionProps {
  readonly open: boolean;
  readonly onToggle: () => void;
  readonly testID: string;
  readonly children: ReactNode;
}

/** Collapsed-by-default Advanced block that hides provider plumbing. */
function AdvancedSection({
  open,
  onToggle,
  testID,
  children,
}: AdvancedSectionProps) {
  useUiLanguage();
  return (
    <View style={styles.advanced}>
      <Pressable
        accessibilityLabel={tr("Advanced")}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.advancedToggle,
          pressed && styles.pressed,
        ]}
        testID={testID}
      >
        <Text style={styles.advancedLabel}>{tr("Advanced")}</Text>
        <Ionicons
          color={colors.textSecondary}
          name={open ? "chevron-up" : "chevron-down"}
          size={18}
        />
      </Pressable>
      {open ? <View style={styles.advancedBody}>{children}</View> : null}
    </View>
  );
}

/** RecordIt settings: processing mode and the web AI proxy configuration. */
export default function RecordItSettingsScreen() {
  useUiLanguage();
  const [settings, setLocalSettings] = useState<RecordItSettings>(() =>
    getSettings(),
  );
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [storedAi, setStoredAi] = useState<AiSettings>(() => loadAiSettings());
  const [draft, setDraft] = useState<AiDraft>(() =>
    draftFromSettings(loadAiSettings()),
  );
  const [providerChoice, setProviderChoice] = useState<ProviderChoice>(() =>
    providerChoiceOf(loadAiSettings()),
  );
  // Base URL lives under Advanced and starts collapsed. A stored Generic
  // endpoint has no auto-filled base URL, so it starts expanded.
  const [chatAdvanced, setChatAdvanced] = useState<boolean>(
    () => providerChoiceOf(loadAiSettings()) === "generic",
  );
  const [asrAdvanced, setAsrAdvanced] = useState<boolean>(false);
  const [localModel, setLocalModel] = useState<LocalModelChoice>(() =>
    loadLocalModelChoice(),
  );
  // Custom transcription is not a model id of its own: it reveals the free-text
  // field and preserves whatever the user last typed there.
  const [customTranscribe, setCustomTranscribe] = useState<boolean>(false);
  const [customTranscribeModel, setCustomTranscribeModel] = useState<string>(
    () =>
      isKnownTranscribeModel(draft.transcribeModel)
        ? ""
        : draft.transcribeModel,
  );
  // The chat model likewise follows the provider's preset list until Custom.
  const [customChat, setCustomChat] = useState<boolean>(
    () => !isPresetChatModel(providerChoice, draft.chatModel),
  );
  const [customChatModel, setCustomChatModel] = useState<string>(() =>
    isPresetChatModel(providerChoice, draft.chatModel) ? "" : draft.chatModel,
  );
  const [adminToken, setAdminToken] = useState<string>(() =>
    getSettingsToken(),
  );
  const [proxyStatus, setProxyStatus] = useState<AiSettingsStatus | null>(null);
  const [aiChecking, setAiChecking] = useState(true);
  const [aiBusy, setAiBusy] = useState<"save" | "clear" | null>(null);
  const [aiFeedback, setAiFeedback] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [chatSave, setChatSave] = useState<SaveState>({ kind: "idle" });
  const [asrSave, setAsrSave] = useState<SaveState>({ kind: "idle" });
  // A configured key is masked until the user presses Replace; Cancel or a
  // successful save/re-clear returns to the masked view.
  const [editingChatKey, setEditingChatKey] = useState(false);
  const [editingAsrKey, setEditingAsrKey] = useState(false);
  const [chatTest, setChatTest] = useState<TestState>({ kind: "idle" });
  const [asrTest, setAsrTest] = useState<TestState>({ kind: "idle" });
  const chatSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asrSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const unsubscribe = subscribe(setLocalSettings);
    void loadSettings({ isWeb: Platform.OS === "web" });
    return () => {
      unsubscribe();
      if (savedTimer.current !== null) {
        clearTimeout(savedTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    void fetchSettingsStatus().then((result) => {
      if (!active) {
        return;
      }
      if (result.kind === "ok") {
        setProxyStatus(result.status);
        setStatusError(null);
      } else {
        setProxyStatus(null);
        setStatusError(result.error);
      }
      setAiChecking(false);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(
    () => () => {
      if (feedbackTimer.current !== null) {
        clearTimeout(feedbackTimer.current);
      }
      if (chatSaveTimer.current !== null) {
        clearTimeout(chatSaveTimer.current);
      }
      if (asrSaveTimer.current !== null) {
        clearTimeout(asrSaveTimer.current);
      }
    },
    [],
  );

  const showFeedback = useCallback((message: string): void => {
    setAiFeedback(message);
    if (feedbackTimer.current !== null) {
      clearTimeout(feedbackTimer.current);
    }
    feedbackTimer.current = setTimeout(() => setAiFeedback(null), 1800);
  }, []);

  const onBack = useCallback((): void => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/recordit");
    }
  }, []);

  const persistSelection = useCallback(
    (
      patch:
        | { readonly asrMode: AsrPipelineMode }
        | { readonly translationMode: TranslationPipelineMode },
    ): void => {
      setLocalSettings(setSettings(patch));
      void saveSettings();
      setSaved(true);
      if (savedTimer.current !== null) {
        clearTimeout(savedTimer.current);
      }
      savedTimer.current = setTimeout(() => setSaved(false), 1600);
    },
    [],
  );

  const onSelectAsr = useCallback(
    (choice: string): void => {
      if (choice !== "local" && choice !== "api") {
        return;
      }
      persistSelection({ asrMode: choice });
    },
    [persistSelection],
  );

  const onSelectTranslation = useCallback(
    (choice: string): void => {
      if (choice !== "local" && choice !== "api") {
        return;
      }
      persistSelection({ translationMode: choice });
    },
    [persistSelection],
  );

  const updateDraft = useCallback((patch: Partial<AiDraft>): void => {
    setDraft((previous) => ({ ...previous, ...patch }));
  }, []);

  const onReplaceChatKey = useCallback((): void => {
    // Start from a blank input so the old key can never be re-submitted.
    updateDraft({ apiKey: "" });
    setEditingChatKey(true);
  }, [updateDraft]);

  const onCancelChatKey = useCallback((): void => {
    updateDraft({ apiKey: "" });
    setEditingChatKey(false);
  }, [updateDraft]);

  const onReplaceAsrKey = useCallback((): void => {
    updateDraft({ transcriptionApiKey: "" });
    setEditingAsrKey(true);
  }, [updateDraft]);

  const onCancelAsrKey = useCallback((): void => {
    updateDraft({ transcriptionApiKey: "" });
    setEditingAsrKey(false);
  }, [updateDraft]);

  const onSelectProvider = useCallback(
    (choice: string): void => {
      const preset = PROVIDER_PRESETS.find(
        (candidate) => candidate.id === choice,
      );
      if (preset === undefined) {
        return;
      }
      setProviderChoice(preset.id);
      if (preset.id === "generic") {
        // Generic has no preset list: keep the current id editable as Custom
        // and reveal the base URL, which cannot be auto-filled.
        setChatAdvanced(true);
        setCustomChat(true);
        setCustomChatModel(draft.chatModel);
        updateDraft({
          provider: "generic",
          baseUrl: preset.baseUrl,
        });
        return;
      }
      const presetModel = preset.chatModel;
      setCustomChat(false);
      setCustomChatModel("");
      updateDraft({
        provider: preset.id === "openai" ? "openai" : "generic",
        // OpenAI, DeepSeek and PPIO auto-fill their endpoint and default chat
        // model; Generic clears the URL so the user types their own.
        baseUrl: preset.baseUrl,
        chatModel: presetModel,
      });
    },
    [draft.chatModel, updateDraft],
  );

  const onSelectTranscriptionProvider = useCallback(
    (choice: string): void => {
      const preset = transcriptionApiPresets().find(
        (candidate) => candidate.id === choice,
      );
      if (preset === undefined) {
        return;
      }
      // A preset owns its endpoint and default model, so reset the Custom
      // state the same way the chat provider row does.
      setCustomTranscribe(false);
      updateDraft({
        transcriptionApi: preset.id,
        transcriptionBaseUrl: preset.baseUrl,
        transcribeModel: preset.model,
      });
    },
    [updateDraft],
  );

  const onSelectChatModel = useCallback(
    (choice: string): void => {
      if (choice === "custom") {
        setCustomChat(true);
        // Restore the last custom id instead of clobbering it with a preset.
        if (customChatModel.trim().length > 0) {
          updateDraft({ chatModel: customChatModel });
        }
        return;
      }
      if (!isPresetChatModel(providerChoice, choice)) {
        return;
      }
      setCustomChat(false);
      updateDraft({ chatModel: choice });
    },
    [customChatModel, providerChoice, updateDraft],
  );

  const onChangeCustomChatModel = useCallback(
    (value: string): void => {
      setCustomChatModel(value);
      updateDraft({ chatModel: value });
    },
    [updateDraft],
  );

  const onSelectLocalModel = useCallback((choice: string): void => {
    if (choice !== "base" && choice !== "small") {
      return;
    }
    setLocalModel(saveLocalModelChoice(choice));
  }, []);

  const onSelectTranscribeModel = useCallback(
    (choice: string): void => {
      if (choice === "custom") {
        setCustomTranscribe(true);
        // Restore the last custom model id without clobbering it with a
        // built-in option the user picked in between.
        if (customTranscribeModel.trim().length > 0) {
          updateDraft({ transcribeModel: customTranscribeModel });
        }
        return;
      }
      if (!isKnownTranscribeModel(choice)) {
        return;
      }
      setCustomTranscribe(false);
      updateDraft({ transcribeModel: choice });
    },
    [customTranscribeModel, updateDraft],
  );

  const onChangeCustomTranscribeModel = useCallback(
    (value: string): void => {
      setCustomTranscribeModel(value);
      updateDraft({ transcribeModel: value });
    },
    [updateDraft],
  );

  const onSaveAi = useCallback(
    async (
      source: "translation" | "transcription" = "translation",
    ): Promise<void> => {
      const current = source === "transcription" ? asrSave : chatSave;
      if (current.kind === "saving" || aiBusy !== null) {
        return;
      }
      const setSave = source === "transcription" ? setAsrSave : setChatSave;
      if (
        source === "translation" &&
        looksLikeEmbeddingModel(draft.chatModel)
      ) {
        setSave({ kind: "failed", message: EMBEDDING_MODEL_WARNING });
        return;
      }
      const typedKey = draft.apiKey.trim();
      const apiKey = typedKey.length > 0 ? typedKey : storedAi.apiKey;
      const typedTranscriptionKey = draft.transcriptionApiKey.trim();
      const transcriptionApiKey =
        typedTranscriptionKey.length > 0
          ? typedTranscriptionKey
          : storedAi.transcriptionApiKey;
      // Each card validates its own credential: the chat card needs a chat
      // key, and the ASR card needs the separate transcription key. The other
      // card's stored fields are carried through untouched.
      if (source === "transcription") {
        if (
          transcriptionApiKey.length === 0 &&
          !proxyStatus?.transcription.configured
        ) {
          setSave({
            kind: "failed",
            message: "Enter a Qwen (DashScope) API key before saving transcription.",
          });
          return;
        }
      } else if (apiKey.length === 0 && !proxyStatus?.configured) {
        setSave({ kind: "failed", message: "Enter an API key before saving." });
        return;
      }
      const token = adminToken.trim() || getSettingsToken();
      if (token.length === 0) {
        // Do not fire a request the proxy will reject: ask for the token first.
        setSave({ kind: "failed", message: SETTINGS_TOKEN_REQUIRED_MESSAGE });
        return;
      }
      setSettingsToken(token);

      setSave({ kind: "saving" });
      setAiError(null);
      setAiFeedback(null);

      const next = saveAiSettings({
        apiKey,
        baseUrl: draft.baseUrl,
        chatModel: draft.chatModel,
        transcribeModel: draft.transcribeModel,
        transcriptionApiKey,
        transcriptionApi: "qwen-asr",
        transcriptionBaseUrl: draft.transcriptionBaseUrl,
        provider: draft.provider,
        remember: draft.remember,
      });
      setStoredAi({
        ...next,
        apiKey: "",
        transcriptionApiKey: "",
        remember: false,
      });

      const result = await syncAiSettingsToProxy({
        allowMetadata: true,
        source: source === "transcription" ? "transcription" : "chat",
      });

      if (result.kind === "synced") {
        // Read the proxy again so the summary shows what it actually keeps.
        const refreshed = await fetchSettingsStatus();
        if (refreshed.kind === "ok") {
          setProxyStatus(refreshed.status);
          setStatusError(null);
        } else {
          setStatusError(refreshed.error);
        }
        // Clear only the key the user just typed; the other card's draft and
        // stored credentials stay untouched.
        updateDraft(
          source === "translation"
            ? { apiKey: "" }
            : { transcriptionApiKey: "" },
        );
        if (source === "translation") {
          setEditingChatKey(false);
        } else {
          setEditingAsrKey(false);
        }
        setSave({ kind: "saved" });
        const timer = source === "transcription" ? asrSaveTimer : chatSaveTimer;
        const reset = source === "transcription" ? setAsrSave : setChatSave;
        if (timer.current !== null) {
          clearTimeout(timer.current);
        }
        timer.current = setTimeout(() => reset({ kind: "idle" }), 3000);
        return;
      }
      if (result.kind === "locked") {
        // A rejected admin token is a shared problem: both cards show it.
        setChatSave({
          kind: "failed",
          message: ADMIN_TOKEN_INCORRECT_MESSAGE,
        });
        setAsrSave({
          kind: "failed",
          message: ADMIN_TOKEN_INCORRECT_MESSAGE,
        });
        return;
      }
      if (result.kind === "skipped") {
        setSave({
          kind: "failed",
          message:
            result.reason === "no_token"
              ? SETTINGS_TOKEN_REQUIRED_MESSAGE
              : "Enter an API key before saving.",
        });
        return;
      }
      setSave({ kind: "failed", message: `Save failed: ${result.error}` });
    },
    [
      adminToken,
      aiBusy,
      asrSave,
      chatSave,
      draft,
      proxyStatus,
      storedAi.apiKey,
      storedAi.transcriptionApiKey,
      updateDraft,
    ],
  );

  const onClearTranscription = useCallback(async (): Promise<void> => {
    if (asrSave.kind === "saving" || aiBusy !== null) {
      return;
    }
    const token = adminToken.trim() || getSettingsToken();
    if (token.length === 0) {
      setAsrSave({
        kind: "failed",
        message: SETTINGS_TOKEN_REQUIRED_MESSAGE,
      });
      return;
    }
    setSettingsToken(token);

    setAsrSave({ kind: "saving" });
    setAiError(null);
    setAiFeedback(null);
    setAsrTest({ kind: "idle" });

    // POST /v1/settings requires the chat key and replaces every field, so
    // send the stored chat credentials untouched and only blank transcription.
    const current: AiSettings = {
      apiKey: draft.apiKey.trim() || storedAi.apiKey,
      baseUrl: storedAi.baseUrl,
      chatModel: storedAi.chatModel,
      transcribeModel: storedAi.transcribeModel,
      transcriptionApiKey: storedAi.transcriptionApiKey,
      transcriptionBaseUrl: storedAi.transcriptionBaseUrl,
      transcriptionApi: storedAi.transcriptionApi,
      provider: storedAi.provider,
      remember: storedAi.remember,
    };
    const result = await clearTranscriptionApi(current);

    if (result.kind === "cleared") {
      setStoredAi({
        ...current,
        transcriptionApiKey: "",
        transcriptionBaseUrl: QWEN_ASR_BASE_URL,
      });
      updateDraft({
        transcriptionApiKey: "",
        transcriptionBaseUrl: QWEN_ASR_BASE_URL,
      });
      setEditingAsrKey(false);
      const refreshed = await fetchSettingsStatus();
      if (refreshed.kind === "ok") {
        // A successful clear means transcription is unconfigured, even if a
        // cached status response still said otherwise.
        setProxyStatus({
          ...refreshed.status,
          transcription: {
            ...refreshed.status.transcription,
            configured: false,
            baseUrl: QWEN_ASR_BASE_URL,
          },
        });
        setStatusError(null);
      } else {
        setStatusError(refreshed.error);
      }
      setAsrSave({ kind: "idle" });
      showFeedback("Cleared");
      return;
    }
    if (result.kind === "locked") {
      setAsrSave({
        kind: "failed",
        message: lockedFeedback(result.error),
      });
    } else if (result.kind === "skipped") {
      setAsrSave({
        kind: "failed",
        message: SETTINGS_TOKEN_REQUIRED_MESSAGE,
      });
    } else {
      setAsrSave({ kind: "failed", message: `Clear failed: ${result.error}` });
    }
  }, [
    adminToken,
    aiBusy,
    asrSave.kind,
    draft.apiKey,
    showFeedback,
    storedAi.apiKey,
    storedAi.baseUrl,
    storedAi.chatModel,
    storedAi.provider,
    storedAi.remember,
    storedAi.transcribeModel,
    storedAi.transcriptionApi,
    storedAi.transcriptionApiKey,
    storedAi.transcriptionBaseUrl,
    updateDraft,
  ]);

  const onClearAi = useCallback(async (): Promise<void> => {
    if (aiBusy !== null) {
      return;
    }
    const token = adminToken.trim() || getSettingsToken();
    if (token.length === 0) {
      setAiError(SETTINGS_TOKEN_REQUIRED_MESSAGE);
      return;
    }
    setSettingsToken(token);

    setAiBusy("clear");
    setAiError(null);
    setAiFeedback(null);
    setChatTest({ kind: "idle" });
    setAsrTest({ kind: "idle" });
    setChatSave({ kind: "idle" });
    setAsrSave({ kind: "idle" });

    const result = await clearAiSettings();
    setStoredAi(DEFAULT_AI_SETTINGS);
    setDraft(draftFromSettings(DEFAULT_AI_SETTINGS));
    setEditingChatKey(false);
    setEditingAsrKey(false);
    setProviderChoice(providerChoiceOf(DEFAULT_AI_SETTINGS));
    setCustomTranscribe(false);
    setCustomTranscribeModel("");
    setCustomChat(false);
    setCustomChatModel("");
    setChatAdvanced(false);
    setAsrAdvanced(false);

    const refreshed = await fetchSettingsStatus();
    setProxyStatus(refreshed.kind === "ok" ? refreshed.status : null);
    setStatusError(refreshed.kind === "ok" ? null : refreshed.error);
    setAiBusy(null);

    if (result.kind === "cleared") {
      showFeedback("Cleared");
    } else if (result.kind === "locked") {
      setAiError(lockedFeedback(result.error));
    } else if (result.kind === "skipped") {
      setAiError(SETTINGS_TOKEN_REQUIRED_MESSAGE);
    } else {
      setAiError(
        `Cleared on this device, but the proxy did not confirm: ${result.error}`,
      );
    }
  }, [adminToken, aiBusy, showFeedback]);

  const onTestAi = useCallback(
    async (target: "chat" | "transcription"): Promise<void> => {
      const setTest = target === "chat" ? setChatTest : setAsrTest;
      setTest({ kind: "testing" });
      const result = await testAiConnection(target);
      if (result.kind === "ok") {
        setTest({ kind: "ok", message: `OK: ${result.detail}` });
      } else if (result.kind === "locked") {
        setTest({ kind: "error", message: ADMIN_TOKEN_INCORRECT_MESSAGE });
      } else {
        setTest({ kind: "error", message: result.message });
      }
    },
    [],
  );

  const configured = proxyStatus?.configured === true;
  const transcriptionConfigured =
    proxyStatus?.transcription.configured === true;
  const chatMaskedKey = configured
    ? "sk-*****************"
    : maskKeyDisplay(storedAi.apiKey);
  const asrMaskedKey = proxyStatus?.transcription.configured
    ? "sk-*****************"
    : maskKeyDisplay(storedAi.transcriptionApiKey);
  // A saved key can live on the proxy, in local settings, or both. Either is
  // enough to show the read-only mask instead of the empty secure input.
  const chatKeyPresent = configured || storedAi.apiKey.trim().length > 0;
  const asrKeyPresent =
    transcriptionConfigured || storedAi.transcriptionApiKey.trim().length > 0;
  const chatModelWarning = looksLikeEmbeddingModel(draft.chatModel);
  const isWeb = Platform.OS === "web";
  const chatProviderLabel =
    proxyStatus?.provider === "generic" ? "Generic" : "OpenAI";
  const chatError = chatSave.kind === "failed" ? chatSave.message : aiError;
  const asrError = asrSave.kind === "failed" ? asrSave.message : aiError;
  const statusLabel = aiChecking
    ? "Checking…"
    : configured
      ? "Configured"
      : "Not configured";
  const transcriptionStatusLabel = aiChecking
    ? "Transcription API: Checking…"
    : transcriptionConfigured
      ? "Transcription API: Configured"
      : "Transcription API: Not configured";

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
            accessibilityLabel={tr("Back to RecordIt")}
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
            subtitle={tr("Choose how RecordIt processes audio.")}
            title={tr("Settings")}
          />
        </View>

        <InterfaceLanguageCard />
        <View style={styles.section} testID="asr-pipeline">
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>{tr("Voice → Transcription")}</Text>
          </View>
          <Text style={styles.sectionSubtitle}>
            {tr("How speech becomes text. These choices are independent.")}</Text>

          <PipelineCards
            onSelect={onSelectAsr}
            options={ASR_OPTIONS}
            testIDPrefix="asr-option"
            value={settings.asrMode}
          />

          {settings.asrMode === "local" ? (
            <View style={styles.aiCard} testID="asr-local-config">
              {Platform.OS === "web" ? (
                <View style={styles.field}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.fieldLabel}>{tr("Local model")}</Text>
                    <Pill
                      label={tr("On-device")}
                      size="sm"
                      testID="local-model-pill"
                      variant="mint"
                    />
                  </View>
                  <Text style={styles.fieldHint}>
                    {tr("Whisper model the browser downloads for on-device transcription.")}</Text>
                  <SegmentedTabs
                    accessibilityLabel={tr("Local model")}
                    items={LOCAL_MODEL_TABS}
                    onChange={onSelectLocalModel}
                    style={styles.providerTabs}
                    testID="local-model"
                    value={localModel}
                  />
                  <Text style={styles.fieldHint} testID="local-model-note">
                    {tr(LOCAL_MODEL_NOTE)}
                  </Text>
                </View>
              ) : (
                <Text style={styles.note}>
                  {tr("On-device transcription uses this device's speech model.")}
                </Text>
              )}
            </View>
          ) : (
            <View style={styles.aiCard} testID="asr-api-config">
              <View style={styles.sectionHeader}>
                <Text style={styles.fieldLabel}>{tr("Transcription API")}</Text>
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.optionSublabel}
                  testID="asr-api-status"
                >
                  {tr(transcriptionStatusLabel)}
                </Text>
              </View>
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>{tr("Provider")}</Text>
                <SegmentedTabs
                  accessibilityLabel={tr("Transcription provider")}
                  items={TRANSCRIPTION_PROVIDER_TABS}
                  onChange={onSelectTranscriptionProvider}
                  style={styles.providerTabs}
                  testID="asr-provider-tabs"
                  value={draft.transcriptionApi}
                />
              </View>
              <SecretKeyField
                configured={asrKeyPresent}
                editing={editingAsrKey}
                inputTestID="asr-api-key"
                label={tr("Alibaba Cloud (DashScope) API key")}
                onCancel={onCancelAsrKey}
                onChangeText={(value) =>
                  updateDraft({ transcriptionApiKey: value })
                }
                onReplace={onReplaceAsrKey}
                placeholder={tr("sk-...")}
                testIDPrefix="asr-key"
                value={draft.transcriptionApiKey}
              />
              <View style={styles.field}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.fieldLabel}>{tr("Transcription model")}</Text>
                  <Text style={styles.optionSublabel} testID="asr-api-sublabel">
                    {tr("Qwen3-ASR · Alibaba Cloud DashScope")}</Text>
                </View>
                <SegmentedTabs
                  accessibilityLabel={tr("Transcription model")}
                  items={TRANSCRIBE_MODEL_TABS}
                  onChange={onSelectTranscribeModel}
                  style={styles.providerTabs}
                  testID="ai-transcribe-model-tabs"
                  value={customTranscribe ? "custom" : draft.transcribeModel}
                />
                <Text
                  style={styles.fieldHint}
                  testID="ai-transcribe-model-help"
                >
                  {TRANSCRIBE_MODEL_HELP[
                    customTranscribe ? "custom" : draft.transcribeModel
                  ] ?? ""}
                </Text>
                {customTranscribe ? (
                  <AiField
                    hint={tr("Model id the endpoint accepts for /audio/transcriptions.")}
                    label={tr("Custom model")}
                    onChangeText={onChangeCustomTranscribeModel}
                    placeholder={tr("e.g. whisper-large-v3")}
                    testID="ai-transcribe-model"
                    value={customTranscribeModel}
                  />
                ) : null}
              </View>
              <AiField
                hint={tr(ADMIN_TOKEN_HINT)}
                label={tr("Admin token")}
                onChangeText={(value) => setAdminToken(value)}
                placeholder={tr("From podman logs")}
                secure
                testID="asr-admin-token"
                value={adminToken}
              />
              <AdvancedSection
                onToggle={() => setAsrAdvanced((value) => !value)}
                open={asrAdvanced}
                testID="asr-advanced-toggle"
              >
                <AiField
                  hint={tr("DashScope native /api/v1 or /compatible-mode/v1.")}
                  keyboardType="url"
                  label={tr("Base URL")}
                  onChangeText={(value) =>
                    updateDraft({ transcriptionBaseUrl: value })
                  }
                  testID="asr-api-base-url"
                  value={draft.transcriptionBaseUrl}
                />
              </AdvancedSection>
              <View style={styles.actions}>
                <PrimaryButton
                  disabled={asrSave.kind === "saving"}
                  fullWidth
                  label={tr(saveLabel(asrSave))}
                  onPress={() => void onSaveAi("transcription")}
                  style={styles.action}
                  testID="asr-api-save"
                  textStyle={
                    asrSave.kind === "saved" ? styles.savedLabel : undefined
                  }
                  variant={asrSave.kind === "saved" ? "secondary" : "primary"}
                />
                <PrimaryButton
                  disabled={asrSave.kind === "saving"}
                  fullWidth
                  label={tr("Clear")}
                  onPress={() => void onClearTranscription()}
                  style={styles.action}
                  testID="asr-api-clear"
                  variant="secondary"
                />
              </View>
              <PrimaryButton
                disabled={
                  asrTest.kind === "testing" || asrSave.kind === "saving"
                }
                fullWidth
                label={
                  tr(asrTest.kind === "testing" ? "Testing…" : "Test connection")
                }
                onPress={() => void onTestAi("transcription")}
                testID="asr-test"
                variant="secondary"
              />
              {asrTest.kind === "ok" || asrTest.kind === "error" ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={asrTest.kind === "ok" ? styles.feedback : styles.error}
                  testID="asr-test-result"
                >
                  {tr(asrTest.message)}
                </Text>
              ) : null}
              {aiFeedback !== null ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.feedback}
                  testID="asr-api-feedback"
                >
                  {aiFeedback}
                </Text>
              ) : null}
              {asrError !== null ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.error}
                  testID="asr-api-error"
                >
                  {tr(asrError)}
                </Text>
              ) : null}
              {transcriptionConfigured ? (
                <View style={styles.summary} testID="asr-summary">
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{tr("Provider")}</Text>
                    <Text
                      style={styles.summaryValue}
                      testID="asr-summary-provider"
                    >
                      {tr("Alibaba Cloud Bailian (Qwen3-ASR)")}</Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{tr("Key")}</Text>
                    <Text style={styles.summaryValue} testID="asr-summary-key">
                      {asrMaskedKey || "••••"}
                    </Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{tr("Base URL")}</Text>
                    <Text
                      style={styles.summaryValue}
                      testID="asr-summary-base-url"
                    >
                      {proxyStatus?.transcription.baseUrl ||
                        draft.transcriptionBaseUrl}
                    </Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <Text style={styles.summaryLabel}>{tr("Transcription model")}</Text>
                    <Text
                      style={styles.summaryValue}
                      testID="asr-summary-model"
                    >
                      {proxyStatus?.transcribeModel || draft.transcribeModel}
                    </Text>
                  </View>
                  <Text style={styles.caption} testID="asr-summary-caption">
                    {tr("Saved to the proxy (memory)")}</Text>
                </View>
              ) : null}
            </View>
          )}
        </View>

        <View style={styles.section} testID="translation-pipeline">
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>
              {tr("Live translation & AI provider")}</Text>
            <Pill
              label={tr(statusLabel)}
              size="sm"
              testID="ai-status"
              variant={configured ? "mint" : "neutral"}
            />
          </View>
          <Text style={styles.sectionSubtitle}>
            {tr("Choose live translation below. The shared cloud provider can be configured independently for Study Packs.")}</Text>

          {isWeb && settings.translationMode === "local" ? (
            <View style={styles.webBanner} testID="translation-web-banner">
              <Text style={styles.note}>
                {tr("On-device translation is native-only. Switch this group to API to translate on the web.")}</Text>
            </View>
          ) : null}

          <PipelineCards
            onSelect={onSelectTranslation}
            options={translationOptions(isWeb)}
            testIDPrefix="translation-option"
            value={settings.translationMode}
          />

          {settings.translationMode === "local" ? (
            <View style={styles.localNote} testID="translation-local-note">
              <Text style={styles.note}>
                {tr(isWeb
                  ? "On the web, on-device translation is native-only: ML Kit is unavailable in a browser. Switch this group to API to translate on the web."
                  : "On-device ML Kit translation runs on this device. Study Pack generation uses its separate mode and consent.")}
              </Text>
            </View>
          ) : null}
          <View style={styles.aiCard} testID="translation-api-config">
            <Text style={styles.fieldLabel}>{tr("Shared Cloud AI provider")}</Text>
            <Text style={styles.fieldHint}>
              {tr("Used by Cloud AI Study Packs and API translation. Saving credentials does not change either mode.")}</Text>
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>{tr("Provider")}</Text>
              <SegmentedTabs
                accessibilityLabel={tr("AI provider")}
                items={PROVIDER_TABS}
                onChange={onSelectProvider}
                style={styles.providerTabs}
                testID="ai-provider"
                value={providerChoice}
              />
              {providerChoice === "openai" ? (
                <Text style={styles.fieldHint}>
                  {tr("Chat and API transcription through the proxy.")}</Text>
              ) : (
                <Text style={styles.fieldHint} testID="ai-provider-note">
                  {tr(PROVIDER_NOTE)}
                </Text>
              )}
            </View>
            <Text style={styles.caption} testID="ai-autofill-caption">
              {tr(AUTOFILL_CAPTION)}
            </Text>
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>{tr("Chat model")}</Text>
              <SegmentedTabs
                accessibilityLabel={tr("Chat model")}
                compact
                items={chatModelTabs(providerChoice)}
                onChange={onSelectChatModel}
                style={styles.providerTabs}
                testID="ai-chat-model-tabs"
                value={customChat ? "custom" : draft.chatModel}
              />
              <Text style={styles.fieldHint}>
                {tr("Presets match the selected provider; Custom accepts any chat model id.")}</Text>
              {customChat ? (
                <AiField
                  hint={tr("Model id the endpoint accepts for /chat/completions.")}
                  label={tr("Custom chat model")}
                  onChangeText={onChangeCustomChatModel}
                  placeholder={tr("e.g. zai-org/glm-5.3-flash")}
                  testID="ai-chat-model"
                  value={customChatModel}
                />
              ) : null}
              {chatModelWarning ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.warning}
                  testID="ai-chat-model-warning"
                >
                  {tr(EMBEDDING_MODEL_WARNING)}
                </Text>
              ) : null}
            </View>
            <SecretKeyField
              configured={chatKeyPresent}
              editing={editingChatKey}
              inputTestID="ai-api-key"
              label={tr("API key")}
              onCancel={onCancelChatKey}
              onChangeText={(value) => updateDraft({ apiKey: value })}
              onReplace={onReplaceChatKey}
              placeholder={tr("sk-...")}
              testIDPrefix="chat-key"
              value={draft.apiKey}
            />
            <AiField
              hint={tr(ADMIN_TOKEN_HINT)}
              label={tr("Admin token")}
              onChangeText={(value) => setAdminToken(value)}
              placeholder={tr("From podman logs")}
              secure
              testID="ai-admin-token"
              value={adminToken}
            />

            <AdvancedSection
              onToggle={() => setChatAdvanced((value) => !value)}
              open={chatAdvanced}
              testID="chat-advanced-toggle"
            >
              <AiField
                hint={
                  tr(providerChoice === "ppio"
                    ? `PPIO base URL: ${PPIO_BASE_URL} (the proxy appends /chat/completions).`
                    : undefined)
                }
                hintTestID="ppio-base-hint"
                keyboardType="url"
                label={tr("Base URL")}
                onChangeText={(value) => updateDraft({ baseUrl: value })}
                testID="ai-base-url"
                value={draft.baseUrl}
              />
              {ppioBaseUrlNeedsV1(draft.baseUrl) ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={styles.warning}
                  testID="ppio-base-warning"
                >
                  {tr("PPIO base URL must end with /v1.")}</Text>
              ) : null}
            </AdvancedSection>

            <View style={styles.rememberRow}>
              <View style={styles.rememberText}>
                <Text style={styles.rememberLabel}>
                  {tr("Credentials stay on the server")}</Text>
                <Text style={styles.fieldHint}>
                  {tr("Keys remain in server memory and are cleared when the server restarts.")}</Text>
              </View>
              <Switch
                accessibilityLabel={tr("Credentials stay on the server")}
                onValueChange={(value) => updateDraft({ remember: value })}
                testID="ai-remember"
                value={false}
                disabled
              />
            </View>

            <View style={styles.actions}>
              <PrimaryButton
                disabled={chatSave.kind === "saving" || chatModelWarning}
                fullWidth
                label={tr(saveLabel(chatSave))}
                onPress={() => void onSaveAi()}
                style={styles.action}
                testID="ai-save"
                textStyle={
                  chatSave.kind === "saved" ? styles.savedLabel : undefined
                }
                variant={chatSave.kind === "saved" ? "secondary" : "primary"}
              />
              <PrimaryButton
                fullWidth
                label={tr("Clear")}
                loading={aiBusy === "clear"}
                onPress={() => void onClearAi()}
                style={styles.action}
                testID="ai-clear"
                variant="secondary"
              />
            </View>

            <PrimaryButton
              disabled={
                chatTest.kind === "testing" || chatSave.kind === "saving"
              }
              fullWidth
              label={
                tr(chatTest.kind === "testing" ? "Testing…" : "Test connection")
              }
              onPress={() => void onTestAi("chat")}
              testID="chat-test"
              variant="secondary"
            />
            {chatTest.kind === "ok" || chatTest.kind === "error" ? (
              <Text
                accessibilityLiveRegion="polite"
                style={chatTest.kind === "ok" ? styles.feedback : styles.error}
                testID="chat-test-result"
              >
                {tr(chatTest.message)}
              </Text>
            ) : null}

            {aiFeedback !== null ? (
              <Text
                accessibilityLiveRegion="polite"
                style={styles.feedback}
                testID="ai-feedback"
              >
                {aiFeedback}
              </Text>
            ) : null}
            {chatError !== null ? (
              <Text
                accessibilityLiveRegion="polite"
                style={styles.error}
                testID="ai-error"
              >
                {tr(chatError)}
              </Text>
            ) : null}
            {statusError !== null && aiError === null && chatError === null ? (
              <Text style={styles.fieldHint} testID="ai-status-error">
                {tr("Could not reach the proxy settings endpoint. Start the proxy and reopen this screen.")}</Text>
            ) : null}

            {configured ? (
              <View style={styles.summary} testID="ai-summary">
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>{tr("Provider")}</Text>
                  <Text
                    style={styles.summaryValue}
                    testID="ai-summary-provider"
                  >
                    {tr(chatProviderLabel)}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>{tr("Key")}</Text>
                  <Text style={styles.summaryValue} testID="ai-summary-key">
                    {chatMaskedKey || "••••"}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>{tr("Base URL")}</Text>
                  <Text
                    style={styles.summaryValue}
                    testID="ai-summary-base-url"
                  >
                    {proxyStatus?.baseUrl || draft.baseUrl}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>{tr("Chat model")}</Text>
                  <Text style={styles.summaryValue} testID="ai-summary-model">
                    {proxyStatus?.chatModel || draft.chatModel}
                  </Text>
                </View>
                <Text style={styles.caption} testID="ai-summary-caption">
                  {tr("Saved to the proxy (memory)")}</Text>
              </View>
            ) : null}

            <Text style={styles.securityNote}>
              {tr("The proxy keeps the key in memory, so restarting it clears the key. Use localhost or HTTPS, and never expose the proxy publicly.")}</Text>
          </View>
        </View>

        <View style={styles.status}>
          {saved ? (
            <Text
              accessibilityLiveRegion="polite"
              style={styles.saved}
              testID="settings-saved"
            >
              {tr("Saved")}</Text>
          ) : null}
        </View>

        <View style={styles.notes}>
          <Text style={styles.note}>
            {tr("The two groups are independent: you can transcribe locally and translate through the API, or the other way round. API transcription and translation need EXPO_PUBLIC_API_BASE_URL and the companion proxy.")}</Text>
          <Text style={styles.caption}>
            {tr("If recording fails, rebuild the development client after native changes.")}</Text>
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
    width: "100%", maxWidth: 960, alignSelf: "center",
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
    fontSize:18,lineHeight:28,
    color: colors.textSecondary,
  },
  optionSublabel: {
    fontSize: 16, lineHeight: 24,
    color: "#6B7280",
    fontStyle: "italic",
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
  section: {
    gap: spacing.sm,
    marginTop: spacing.xl,
  },
  sectionHeader: {
    alignItems: "center",
    flexDirection: "row", flexWrap: "wrap",
    justifyContent: "space-between",
  },
  sectionTitle: {
    ...typography.section,
    color: "#C05616",
  },
  sectionSubtitle: {
    fontSize:18,lineHeight:28,
    color: colors.textSecondary,
  },
  aiCard: {
    ...shadow,
    backgroundColor: colors.surface,
    borderColor: colors.separator,
    borderRadius: radii.card,
    borderWidth: 1.5,
    gap: spacing.lg,
    marginTop: spacing.xs,
    padding: spacing.lg,
  },
  advanced: {
    borderTopColor: colors.separator,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.xs,
  },
  advancedToggle: {
    alignItems: "center",
    flexDirection: "row", flexWrap: "wrap",
    justifyContent: "space-between",
    paddingVertical: spacing.xs,
  },
  advancedLabel: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: "600",
  },
  advancedBody: {
    gap: spacing.lg,
    paddingTop: spacing.sm,
  },
  localNote: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  webBanner: {
    backgroundColor: colors.peachSurface,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  warning: {
    ...typography.caption,
    color: colors.danger,
    fontWeight: "600",
  },
  field: {
    gap: spacing.xs,
  },
  providerTabs: {
    borderBottomWidth: 0,
    marginTop: spacing.xs,
  },
  fieldLabel: {
    fontSize:16,lineHeight:24,
    color: "#C05616",
    fontWeight: "600",
  },
  input: {
    fontSize:18,lineHeight:28,
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.separator,
    borderRadius: radii.button,
    borderWidth: 1,
    color: colors.textPrimary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  keyRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.md,
    justifyContent: "space-between",
  },
  keyValue: {
    ...typography.body,
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.separator,
    borderRadius: radii.button,
    borderWidth: 1,
    color: colors.textPrimary,
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  keyActionButton: {
    minHeight:44,minWidth:44,
    alignItems: "center",
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.separator,
    borderRadius: radii.button,
    borderWidth: 1,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  keyActionLabel: {
    fontSize:16,lineHeight:24,
    color: colors.coral,
    fontWeight: "600",
  },
  keyCancelRow: {
    alignItems: "flex-end",
  },
  fieldHint: {
    fontSize: 16, lineHeight: 24,
    color: "#6B7280",
  },
  rememberRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.md,
  },
  rememberText: {
    flex: 1,
    gap: spacing.xs,
  },
  rememberLabel: {
    fontSize:18,lineHeight:28,
    color: colors.textPrimary,
  },
  actions: {
    flexDirection: "row", flexWrap: "wrap",
    gap: spacing.md,
  },
  action: {
    flex: 1,
  },
  feedback: {
    ...typography.caption,
    color: colors.success,
    fontWeight: "600",
    textAlign: "center",
  },
  savedLabel: {
    color: colors.success,
  },
  summary: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radii.md,
    gap: spacing.xs,
    padding: spacing.md,
  },
  summaryRow: {
    flexDirection: "row",
    gap: spacing.md,
    justifyContent: "space-between",
  },
  summaryLabel: {
    fontSize:16,lineHeight:24,
    color: colors.textSecondary,
    fontWeight: "600",
  },
  summaryValue: {
    fontSize:16,lineHeight:24,
    color: colors.textPrimary,
    flexShrink: 1,
    textAlign: "right",
  },
  error: {
    ...typography.caption,
    color: colors.danger,
    textAlign: "center",
  },
  securityNote: {
    fontSize: 16, lineHeight: 24,
    color: "#6B7280",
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
    fontSize:16,lineHeight:24,
    color: colors.textSecondary,
  },
  caption: {
    fontSize: 16, lineHeight: 24,
    color: "#6B7280",
  },
  pressed: {
    opacity: 0.7,
  },
});
