/**
 * Web AI provider settings: the key, endpoint and models used by the
 * companion proxy.
 *
 * The API key only ever leaves the browser towards the proxy's runtime
 * `/v1/settings` endpoint. Nothing here logs it. The proxy keeps it in memory,
 * so a restart clears it. Only redacted provider metadata is persisted locally;
 * secrets are cleared from client memory after submission.
 *
 * All `window` / `localStorage` access is guarded so native and Jest fall back
 * to an in-memory store without pretending to persist.
 */

/** AI provider kind the proxy uses: OpenAI (chat + audio) or generic chat-only. */
export type AiProviderSetting = "openai" | "generic";

const ALLOWED_PROVIDERS: readonly AiProviderSetting[] = ["openai", "generic"];

/**
 * Transcription API the proxy uses for server-side audio transcription.
 *
 * `"openai"` is a legacy value the proxy still accepts; stored settings and the
 * Settings UI always use Alibaba Cloud Qwen3-ASR (`"qwen-asr"`).
 */
export type TranscriptionApi = "openai" | "qwen-asr";

const ALLOWED_TRANSCRIPTION_APIS: readonly TranscriptionApi[] = [
  "openai",
  "qwen-asr",
];

/**
 * PPIO's OpenAI-compatible base URL.
 *
 * The provider appends `/chat/completions`, so the full chat endpoint is
 * `https://api.ppio.com/openai/v1/chat/completions`.
 */
export const PPIO_BASE_URL = "https://api.ppio.com/openai/v1";

/** Old PPInfra base URL, migrated to {@link PPIO_BASE_URL} on load. */
export const PPIO_LEGACY_BASE_URL = "https://api.ppinfra.com/v3/openai";

/** One selectable chat-model preset with documentation-only metadata. */
export interface ChatModelPreset {
  /** Model id sent to the provider; this is also the tab label. */
  readonly id: string;
  /** Tier name kept for documentation; the Settings UI shows the id only. */
  readonly label: string;
  /** Price note (CNY per million tokens) kept for docs; the UI hides it. */
  readonly price: string;
}

/**
 * PPIO chat models from the live catalog.
 *
 * Prices are CNY per million tokens (Mt), input first then output. The
 * standard-fast model is the recommended default because it is the best
 * balance of translation quality and latency. The Settings UI renders the
 * exact model ids; the tier names and prices live in docs only.
 */
export const PPIO_CHAT_MODEL_PRESETS: readonly ChatModelPreset[] = [
  {
    id: "zai-org/autoglm-phone-9b-multilingual",
    label: "Ultra cheap",
    price: "¥0.25/Mt in · ¥1/Mt out",
  },
  {
    id: "tencent/hy4-flash",
    label: "Cheap + fast",
    price: "¥0.5/Mt in · ¥2/Mt out",
  },
  {
    id: "zai-org/glm-5.3-flash",
    label: "Standard fast · recommended",
    price: "¥0.8/Mt in · ¥2.8/Mt out",
  },
];

/** One selectable provider preset in the Settings screen. */
export interface ProviderPreset {
  /** Pill id in the Settings screen. */
  readonly id: "openai" | "deepseek" | "ppio" | "generic";
  /** Pill label shown to the user. */
  readonly label: string;
  /** Base URL auto-filled when the preset is picked ("" = user types it). */
  readonly baseUrl: string;
  /** Chat model auto-filled when the preset is picked ("" = user types it). */
  readonly chatModel: string;
}

/**
 * Provider presets for the Settings pills.
 *
 * `deepseek` and `ppio` are chat-only OpenAI-compatible endpoints, so both
 * map to the `"generic"` provider kind; `"openai"` is the only kind with
 * server-side audio transcription.
 */
export function providerPresets(): readonly ProviderPreset[] {
  return [
    {
      id: "openai",
      label: "OpenAI",
      baseUrl: "https://api.openai.com/v1",
      chatModel: "gpt-4o-mini",
    },
    {
      id: "deepseek",
      label: "DeepSeek",
      baseUrl: "https://api.deepseek.com",
      chatModel: "deepseek-chat",
    },
    {
      id: "ppio",
      label: "PPIO",
      baseUrl: PPIO_BASE_URL,
      chatModel: "zai-org/glm-5.3-flash",
    },
    {
      id: "generic",
      label: "Generic (custom URL)",
      baseUrl: "",
      chatModel: "",
    },
  ];
}

/** AI provider settings typed into the Settings screen. */
export interface AiSettings {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  /**
   * Optional key dedicated to server-side audio transcription. Empty means the
   * proxy falls back to the chat key. Kept separate so a generic chat provider
   * (e.g. DeepSeek) can still transcribe through OpenAI.
   */
  readonly transcriptionApiKey: string;
  /** Base URL used for server-side audio transcription. */
  readonly transcriptionBaseUrl: string;
  /**
   * Transcription API used with the transcription credentials. Independent of
   * the chat `provider`: `"qwen-asr"` targets Alibaba Cloud Qwen3-ASR.
   */
  readonly transcriptionApi: TranscriptionApi;
  /** Chat provider kind; transcription credentials are independent. */
  readonly provider: AiProviderSetting;
  readonly remember: boolean;
}

/**
 * OpenAI-compatible transcription endpoint.
 *
 * No longer the default: it is the fallback for settings stored before the
 * switch to Qwen3-ASR and the endpoint of the OpenAI-compatible preset.
 */
export const DEFAULT_TRANSCRIPTION_BASE_URL = "https://api.openai.com/v1";

/**
 * Alibaba Cloud Bailian (DashScope) base URL for Qwen3-ASR.
 *
 * The native endpoint the Alibaba Cloud console shows by default; a workspace
 * address from the console can replace it in Settings.
 */
export const QWEN_ASR_BASE_URL = "https://dashscope.aliyuncs.com/api/v1";

/** Qwen3-ASR model used with {@link QWEN_ASR_BASE_URL}. */
export const QWEN_ASR_MODEL = "qwen3-asr-flash";

/** Qwen3-ASR model served through the realtime service. */
export const QWEN_ASR_REALTIME_MODEL = "qwen3-asr-flash-realtime";

/** Defaults shown on a fresh install or when storage cannot be read. */
export const DEFAULT_AI_SETTINGS: AiSettings = {
  apiKey: "",
  baseUrl: "https://api.openai.com/v1",
  chatModel: "gpt-4o-mini",
  transcribeModel: QWEN_ASR_MODEL,
  transcriptionApiKey: "",
  transcriptionBaseUrl: QWEN_ASR_BASE_URL,
  transcriptionApi: "qwen-asr",
  provider: "openai",
  remember: true,
};

/** One selectable transcription API preset in the Settings screen. */
export interface TranscriptionApiPreset {
  /** Transcription API id sent to the proxy. */
  readonly id: TranscriptionApi;
  /** Pill label shown to the user. */
  readonly label: string;
  /** Transcription base URL auto-filled when the preset is picked. */
  readonly baseUrl: string;
  /** Transcription model auto-filled when the preset is picked. */
  readonly model: string;
}

/**
 * Transcription API presets for the Settings pills.
 *
 * Picking a preset auto-fills the transcription base URL and model; the API
 * key is always typed by the user.
 */
export function transcriptionApiPresets(): readonly TranscriptionApiPreset[] {
  return [
    {
      id: "qwen-asr",
      label: "Alibaba Cloud Bailian (Qwen3-ASR)",
      baseUrl: QWEN_ASR_BASE_URL,
      model: QWEN_ASR_MODEL,
    },
  ];
}

/**
 * Base URL a transcription API resets to when its endpoint is cleared.
 *
 * The legacy `"openai"` value resets to the DashScope URL so a setting kept
 * from an older install never points at an OpenAI endpoint.
 */
export function defaultTranscriptionBaseUrl(api: TranscriptionApi): string {
  if (api === "openai") {
    return QWEN_ASR_BASE_URL;
  }
  return (
    transcriptionApiPresets().find((preset) => preset.id === api)?.baseUrl ??
    QWEN_ASR_BASE_URL
  );
}

/** Model ids the OpenAI-era Settings screen stored; they migrate to Qwen. */
const RETIRED_TRANSCRIBE_MODELS: readonly string[] = [
  "whisper-1",
  "gpt-4o-transcribe",
];

/** `localStorage` key used only when `remember` is on. */
export const AI_SETTINGS_STORAGE_KEY = "recordit-ai-settings";

/**
 * `sessionStorage` key for the admin token. Session storage keeps the token in
 * this tab only and drops it when the tab closes, which is all the settings
 * mutation needs.
 */
export const SETTINGS_TOKEN_STORAGE_KEY = "recordit-settings-token";

/** Message the proxy returns for a missing or wrong admin token. */
export const SETTINGS_LOCKED_MESSAGE =
  "Settings are locked. Enter the admin token from the proxy logs (Settings → AI API → Admin token).";

/** Where to find the admin token; shown next to a locked-state error. */
export const SETTINGS_TOKEN_HINT =
  'Run `podman logs bingyan-host | grep "settings token"` (or set `SETTINGS_TOKEN` when running the container).';

/** Prompt shown when Save/Clear is pressed without an admin token. */
export const SETTINGS_TOKEN_REQUIRED_MESSAGE =
  "Enter the admin token before saving or clearing.";

/** Shown when the proxy rejects the admin token with a 401. */
export const ADMIN_TOKEN_INCORRECT_MESSAGE =
  "Admin token incorrect — use the token from `podman logs bingyan-host`.";

/**
 * Fixed masked form shown wherever a saved key is displayed.
 *
 * The mask is intentionally constant: it reveals neither the key's length nor
 * any of its characters, so the UI can show that a key exists without ever
 * rendering the key itself.
 */
export const MASKED_KEY_DISPLAY = "sk-*****************";

/**
 * Masks a key for display with a fixed {@link MASKED_KEY_DISPLAY} placeholder.
 *
 * Empty or missing keys return an empty string; a present key returns the same
 * fixed placeholder regardless of its content or length. Nothing here logs or
 * returns any part of the key.
 */
export function maskKeyDisplay(key?: string): string {
  const value = (key ?? "").trim();
  return value.length === 0 ? "" : MASKED_KEY_DISPLAY;
}

/**
 * Backward-compatible alias for {@link maskKeyDisplay}.
 *
 * Older call sites and tests still import `maskSecret`; it now follows the
 * fixed mask so no length or tail is ever exposed.
 */
export function maskSecret(key?: string): string {
  return maskKeyDisplay(key);
}

/** Transcription credential summary from the proxy; never includes the key. */
export interface AiTranscriptionStatus {
  readonly configured: boolean;
  readonly baseUrl: string;
}

/** Runtime status reported by `GET /v1/settings` (no key is ever returned). */
export interface AiSettingsStatus {
  readonly configured: boolean;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  /** Chat provider kind: `"openai"` or `"generic"`. */
  readonly provider: string;
  /** Separate transcription credential summary. */
  readonly transcription: AiTranscriptionStatus;
  /** Transcription API: `"openai"` or `"qwen-asr"`. */
  readonly transcriptionApi: TranscriptionApi;
  readonly source: string;
}

/** Result of pushing a stored key to the proxy. */
export type AiSettingsSyncResult =
  | { readonly kind: "synced"; readonly status: AiSettingsStatus }
  | {
      readonly kind: "skipped";
      readonly reason: "no_key" | "no_token";
    }
  | { readonly kind: "locked"; readonly error: string }
  | { readonly kind: "failed"; readonly error: string };

/** Result of reading the proxy's runtime status. */
export type AiSettingsFetchResult =
  | { readonly kind: "ok"; readonly status: AiSettingsStatus }
  | { readonly kind: "failed"; readonly error: string };

/** Which saved credential set `POST /v1/settings/test` checks. */
export type AiConnectionTarget = "chat" | "transcription";

/** Result of a live credential test; only the kind differs per outcome. */
export type AiConnectionTestResult =
  | {
      readonly kind: "ok";
      readonly detail: string;
      readonly model: string;
      readonly baseUrl: string;
    }
  | { readonly kind: "locked" }
  | { readonly kind: "error"; readonly message: string };

/** Result of clearing both the proxy and the local copy. */
export type AiSettingsClearResult =
  | { readonly kind: "cleared" }
  | { readonly kind: "skipped"; readonly reason: "no_token" }
  | { readonly kind: "locked"; readonly error: string }
  | { readonly kind: "failed"; readonly error: string };

/** Result of clearing only the transcription credentials. */
export type AiTranscriptionClearResult =
  | { readonly kind: "cleared"; readonly status: AiSettingsStatus }
  | { readonly kind: "skipped"; readonly reason: "no_token" }
  | { readonly kind: "locked"; readonly error: string }
  | { readonly kind: "failed"; readonly error: string };

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

interface HttpResult {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

type FetchLike = (
  input: string,
  init?: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  },
) => Promise<HttpResult>;

/** The in-memory fallback: always the source of truth for this process. */
let memory: AiSettings = { ...DEFAULT_AI_SETTINGS };

function resolveStorage(): StorageLike | null {
  try {
    const direct = (globalThis as { localStorage?: StorageLike }).localStorage;
    if (direct !== undefined && direct !== null) {
      return direct;
    }
  } catch {
    // Accessing `localStorage` can throw in private or sandboxed contexts.
  }
  try {
    const globalWindow = (
      globalThis as { window?: { localStorage?: StorageLike } }
    ).window;
    if (globalWindow?.localStorage !== undefined) {
      return globalWindow.localStorage;
    }
  } catch {
    // Same guard for the `window` indirection.
  }
  return null;
}

function resolveSessionStorage(): StorageLike | null {
  try {
    const direct = (globalThis as { sessionStorage?: StorageLike })
      .sessionStorage;
    if (direct !== undefined && direct !== null) {
      return direct;
    }
  } catch {
    // Accessing `sessionStorage` can throw in private or sandboxed contexts.
  }
  try {
    const globalWindow = (
      globalThis as { window?: { sessionStorage?: StorageLike } }
    ).window;
    if (globalWindow?.sessionStorage !== undefined) {
      return globalWindow.sessionStorage;
    }
  } catch {
    // Same guard for the `window` indirection.
  }
  return null;
}

/**
 * The admin token, mirrored in memory so native and Jest can use it without
 * session storage. It is never written to `localStorage`.
 */
let memoryToken = "";

/** Reads the admin token from session storage, falling back to memory. */
export function getSettingsToken(): string {
  const store = resolveSessionStorage();
  if (store !== null) {
    try {
      const raw = store.getItem(SETTINGS_TOKEN_STORAGE_KEY);
      if (raw !== null) {
        memoryToken = raw.trim();
        return memoryToken;
      }
    } catch {
      // Unreadable storage falls back to the in-memory token.
    }
  }
  return memoryToken;
}

/** Stores the admin token in session storage (and memory). */
export function setSettingsToken(token: string): string {
  const value = token.trim();
  memoryToken = value;
  const store = resolveSessionStorage();
  if (store !== null) {
    try {
      if (value.length > 0) {
        store.setItem(SETTINGS_TOKEN_STORAGE_KEY, value);
      } else {
        store.removeItem(SETTINGS_TOKEN_STORAGE_KEY);
      }
    } catch {
      // In-memory persistence is enough for this tab.
    }
  }
  return value;
}

/** Forgets the admin token in both session storage and memory. */
export function clearSettingsToken(): void {
  memoryToken = "";
  const store = resolveSessionStorage();
  if (store !== null) {
    try {
      store.removeItem(SETTINGS_TOKEN_STORAGE_KEY);
    } catch {
      // Nothing else can be done without storage.
    }
  }
}

function resolveFetch(): FetchLike | null {
  try {
    const candidate = (globalThis as { fetch?: unknown }).fetch;
    return typeof candidate === "function" ? (candidate as FetchLike) : null;
  } catch {
    return null;
  }
}

function asText(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function asNonEmptyText(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0
    ? value
    : fallback;
}

function asProvider(
  value: unknown,
  fallback: AiProviderSetting,
): AiProviderSetting {
  return (ALLOWED_PROVIDERS as readonly string[]).includes(value as string)
    ? (value as AiProviderSetting)
    : fallback;
}

/**
 * Transcription API assumed when a value is missing or unknown.
 *
 * Settings stored before Qwen3-ASR existed described OpenAI-compatible
 * transcription, so they load as Qwen3-ASR with the DashScope URL.
 */
const LEGACY_TRANSCRIPTION_API: TranscriptionApi = "qwen-asr";

/**
 * Reads a transcription API, migrating the legacy `"openai"` value and
 * falling back to {@link LEGACY_TRANSCRIPTION_API} for anything unknown.
 */
function asTranscriptionApi(value: unknown): TranscriptionApi {
  const allowed = ALLOWED_TRANSCRIPTION_APIS as readonly string[];
  if (allowed.includes(value as string) && value !== "openai") {
    return value as TranscriptionApi;
  }
  return LEGACY_TRANSCRIPTION_API;
}

/** Classifies a base URL by PPIO host so legacy PPInfra URLs can migrate. */
function ppioHostKind(baseUrl: string): "ppio" | "ppinfra" | null {
  const match = /^https?:\/\/([^/?#]+)/i.exec(baseUrl.trim());
  const host = (match?.[1] ?? "").toLowerCase();
  if (host === "api.ppinfra.com") {
    return "ppinfra";
  }
  if (host === "api.ppio.com") {
    return "ppio";
  }
  return null;
}

/** True for the PPIO and legacy PPInfra hosts. */
export function isPpioBaseUrl(baseUrl: string): boolean {
  return ppioHostKind(baseUrl) !== null;
}

/**
 * Normalizes a PPIO base URL to the OpenAI-compatible `/v1` path.
 *
 * The proxy appends `/chat/completions`, which PPIO only serves under
 * `https://api.ppio.com/openai/v1`. Legacy PPInfra URLs are migrated to the
 * current PPIO host. Every other provider's URL is returned trimmed only.
 */
export function normalizePpioBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.length === 0) {
    return trimmed;
  }
  const host = ppioHostKind(trimmed);
  if (host === null) {
    return trimmed;
  }
  if (host === "ppinfra") {
    return PPIO_BASE_URL;
  }
  if (/\/v1$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\/api\.ppio\.com(?:\/openai)?$/i.test(trimmed)) {
    return PPIO_BASE_URL;
  }
  return `${trimmed}/v1`;
}

/**
 * True when a PPIO/PPInfra base URL would still miss `/v1` after trimming.
 *
 * Stored settings are normalized on load, so this normally only fires while
 * the user is editing the URL. It drives the Settings warning.
 */
export function ppioBaseUrlNeedsV1(baseUrl: string): boolean {
  return isPpioBaseUrl(baseUrl) && !/\/v1\/?$/i.test(baseUrl.trim());
}

function parseStoredSettings(raw: string): AiSettings | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const value = parsed as Record<string, unknown>;
    const transcriptionApi = asTranscriptionApi(value.transcriptionApi);
    // A stored OpenAI-era setting migrates to Qwen3-ASR and must not keep an
    // OpenAI endpoint, even when one was saved.
    const transcriptionBaseUrl =
      value.transcriptionApi === "openai"
        ? QWEN_ASR_BASE_URL
        : asNonEmptyText(
            value.transcriptionBaseUrl,
            defaultTranscriptionBaseUrl(transcriptionApi),
          );
    return {
      apiKey: asText(value.apiKey, ""),
      baseUrl: normalizePpioBaseUrl(
        asNonEmptyText(value.baseUrl, DEFAULT_AI_SETTINGS.baseUrl),
      ),
      chatModel: asNonEmptyText(value.chatModel, DEFAULT_AI_SETTINGS.chatModel),
      transcribeModel: RETIRED_TRANSCRIBE_MODELS.includes(
        String(value.transcribeModel),
      )
        ? DEFAULT_AI_SETTINGS.transcribeModel
        : asNonEmptyText(
            value.transcribeModel,
            DEFAULT_AI_SETTINGS.transcribeModel,
          ),
      transcriptionApiKey: asText(value.transcriptionApiKey, ""),
      transcriptionBaseUrl,
      transcriptionApi,
      provider: asProvider(value.provider, DEFAULT_AI_SETTINGS.provider),
      remember:
        typeof value.remember === "boolean"
          ? value.remember
          : DEFAULT_AI_SETTINGS.remember,
    };
  } catch {
    return null;
  }
}

function normalize(settings: AiSettings): AiSettings {
  const transcriptionApi = asTranscriptionApi(settings.transcriptionApi);
  const transcriptionBaseUrl =
    settings.transcriptionApi === "openai"
      ? QWEN_ASR_BASE_URL
      : settings.transcriptionBaseUrl.trim() ||
        defaultTranscriptionBaseUrl(transcriptionApi);
  return {
    apiKey: settings.apiKey.trim(),
    baseUrl: normalizePpioBaseUrl(
      settings.baseUrl.trim() || DEFAULT_AI_SETTINGS.baseUrl,
    ),
    chatModel: settings.chatModel.trim() || DEFAULT_AI_SETTINGS.chatModel,
    transcribeModel: RETIRED_TRANSCRIBE_MODELS.includes(
      settings.transcribeModel.trim(),
    )
      ? DEFAULT_AI_SETTINGS.transcribeModel
      : settings.transcribeModel.trim() || DEFAULT_AI_SETTINGS.transcribeModel,
    transcriptionApiKey: settings.transcriptionApiKey.trim(),
    transcriptionBaseUrl,
    transcriptionApi,
    provider: asProvider(settings.provider, DEFAULT_AI_SETTINGS.provider),
    remember: settings.remember !== false,
  };
}

/**
 * Reads settings, preferring a remembered copy in `localStorage`.
 *
 * Without storage (native or Jest) the in-memory value is returned, so a key
 * saved with `remember: false` still works for the current process.
 */
export function loadAiSettings(): AiSettings {
  if (memory.apiKey || memory.transcriptionApiKey) return { ...memory };
  const store = resolveStorage();
  if (store !== null) {
    try {
      const raw = store.getItem(AI_SETTINGS_STORAGE_KEY);
      if (raw !== null) {
        const parsed = parseStoredSettings(raw);
        if (parsed !== null) {
          memory = normalize(parsed);
          if (memory.apiKey || memory.transcriptionApiKey)
            store.setItem(
              AI_SETTINGS_STORAGE_KEY,
              JSON.stringify({
                ...memory,
                apiKey: "",
                transcriptionApiKey: "",
                remember: false,
              }),
            );
          return { ...memory };
        }
      }
    } catch {
      // Unreadable storage falls back to the in-memory value.
    }
  }
  return { ...memory };
}

/**
 * Saves settings to memory and, when remembered, to `localStorage`.
 *
 * With `remember: false` any previously persisted copy is removed so the key
 * lives only in this process.
 */
export function saveAiSettings(settings: AiSettings): AiSettings {
  const normalized = normalize(settings);
  memory = normalized;
  const store = resolveStorage();
  if (store !== null) {
    try {
      if (normalized.remember) {
        store.setItem(
          AI_SETTINGS_STORAGE_KEY,
          JSON.stringify({
            ...normalized,
            apiKey: "",
            transcriptionApiKey: "",
            remember: false,
          }),
        );
      } else {
        store.removeItem(AI_SETTINGS_STORAGE_KEY);
      }
    } catch {
      // In-memory persistence is enough for this process.
    }
  }
  return { ...normalized };
}

/**
 * Local Whisper model size for the on-device web transcriber.
 *
 * This is a device-only preference: it lives in its own `localStorage` key
 * and is never part of the payload pushed to the proxy.
 */
export type LocalModelChoice = "base" | "small";

/** Choice on a fresh install or when storage cannot be read. */
export const DEFAULT_LOCAL_MODEL: LocalModelChoice = "base";

/** `localStorage` key for the device-only local model choice. */
export const LOCAL_MODEL_STORAGE_KEY = "recordit-local-model";

/** Transformers.js model ids vendored into this origin, keyed by choice. */
const VENDORED_MODEL_IDS: Record<LocalModelChoice, string> = {
  base: "Xenova/whisper-base",
  small: "Xenova/whisper-small",
};

/** Same-origin model id the web Whisper pipeline should load for a choice. */
export function vendoredModelId(choice: LocalModelChoice): string {
  return VENDORED_MODEL_IDS[choice] ?? VENDORED_MODEL_IDS.base;
}

function asLocalModelChoice(value: unknown): LocalModelChoice {
  return value === "small" ? "small" : DEFAULT_LOCAL_MODEL;
}

/**
 * Reads the local model choice, falling back to the default without storage
 * (native or Jest), for missing keys and for corrupt or unknown values.
 */
export function loadLocalModelChoice(): LocalModelChoice {
  const store = resolveStorage();
  if (store !== null) {
    try {
      const raw = store.getItem(LOCAL_MODEL_STORAGE_KEY);
      if (raw !== null) {
        return asLocalModelChoice(JSON.parse(raw));
      }
    } catch {
      // Unreadable or corrupt storage falls back to the default.
    }
  }
  return DEFAULT_LOCAL_MODEL;
}

/**
 * Persists the local model choice and returns the normalized value.
 *
 * Failures are swallowed: the in-memory value still applies for this
 * process, which is all the current session needs.
 */
export function saveLocalModelChoice(
  choice: LocalModelChoice,
): LocalModelChoice {
  const value = asLocalModelChoice(choice);
  const store = resolveStorage();
  if (store !== null) {
    try {
      store.setItem(LOCAL_MODEL_STORAGE_KEY, JSON.stringify(value));
    } catch {
      // In-memory persistence is enough for this process.
    }
  }
  return value;
}

/**
 * Origin of the development companion proxy, the one started by
 * `npm run server` and by `npm run dev:up`.
 */
export const DEFAULT_DEV_PROXY_BASE_URL = "http://localhost:8787";

/**
 * Proxy origin for browser requests. A trailing slash is removed before paths
 * are added. Three cases:
 *
 * 1. `EXPO_PUBLIC_API_BASE_URL` is defined: its value is used, and an empty
 *    string means same origin. This is how the container serves the web build
 *    and the proxy together.
 * 2. Undefined in development: `DEFAULT_DEV_PROXY_BASE_URL`, because the
 *    development server serves the app on `http://localhost:8081` while the
 *    proxy listens on `http://localhost:8787`.
 * 3. Undefined in any other environment: empty, which means same origin.
 */
export function apiBaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_API_BASE_URL;
  const isDevelopment = process.env.NODE_ENV === "development";
  const raw = configured ?? (isDevelopment ? DEFAULT_DEV_PROXY_BASE_URL : "");
  return raw.trim().replace(/\/+$/, "");
}

function settingsEndpoint(): string {
  return `${apiBaseUrl()}/v1/settings`;
}

function parseStatus(body: unknown): AiSettingsStatus {
  const value =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {};
  const nested =
    typeof value.transcription === "object" && value.transcription !== null
      ? (value.transcription as Record<string, unknown>)
      : null;
  return {
    configured: value.configured === true,
    baseUrl: normalizePpioBaseUrl(asText(value.baseUrl, "")),
    chatModel: asText(value.chatModel, ""),
    transcribeModel: asText(value.transcribeModel, ""),
    // An older proxy without the field means the full OpenAI provider.
    provider: asProvider(value.provider, "openai"),
    // Prefer the nested summary; an older proxy's flat fields describe the
    // single shared OpenAI credential, so they stand in for transcription.
    transcription: {
      configured:
        nested !== null
          ? nested.configured === true
          : value.configured === true,
      baseUrl:
        nested !== null
          ? asText(nested.baseUrl, "")
          : asText(value.baseUrl, ""),
    },
    // An older proxy without the field means OpenAI-compatible transcription.
    transcriptionApi: asTranscriptionApi(value.transcriptionApi),
    source: asText(value.source, ""),
  };
}

async function httpError(response: HttpResult): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null) {
      const error = (body as { error?: { message?: unknown } }).error;
      if (typeof error?.message === "string" && error.message.length > 0) {
        return error.message;
      }
    }
  } catch {
    // A non-JSON error body falls through to the status message.
  }
  return `The proxy responded with ${response.status}.`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "The proxy request failed. Check that it is running.";
}

/**
 * Pushes the stored key and provider settings to the proxy.
 *
 * No stored key means no request. The proxy merges the update into the runtime
 * credentials; `source: "transcription"` sends only the transcription fields
 * so the chat credentials are preserved, while the default (or
 * `source: "chat"`) sends the whole credential set. A failure never blocks the
 * app because the app can still use on-device processing or retry on the next
 * load.
 */
export async function syncAiSettingsToProxy(
  options: {
    allowMetadata?: boolean;
    clearTranscription?: boolean;
    source?: "chat" | "transcription";
  } = {},
): Promise<AiSettingsSyncResult> {
  const settings = loadAiSettings();
  if (
    !options.allowMetadata &&
    settings.apiKey.length === 0 &&
    settings.transcriptionApiKey.length === 0
  ) {
    return { kind: "skipped", reason: "no_key" };
  }
  const token = getSettingsToken();
  if (token.length === 0) {
    // No admin token means no request: the proxy would answer 401 anyway and
    // app startup must not spam the logs.
    return { kind: "skipped", reason: "no_token" };
  }

  const doFetch = resolveFetch();
  if (doFetch === null) {
    return { kind: "failed", error: "Network requests are not available." };
  }

  const body: Record<string, string> = {};
  if (options.source === "transcription") {
    // Only touch the transcription credentials; the proxy keeps the current
    // chat key, base URL, model and provider.
    if (settings.transcriptionApiKey || options.clearTranscription) {
      body.transcriptionApiKey = settings.transcriptionApiKey;
    }
    body.transcriptionBaseUrl = settings.transcriptionBaseUrl;
    body.transcriptionApi = settings.transcriptionApi;
    if (settings.transcribeModel.length > 0) {
      body.transcribeModel = settings.transcribeModel;
    }
  } else {
    if (settings.apiKey) body.apiKey = settings.apiKey;
    if (settings.baseUrl.length > 0) {
      body.baseUrl = settings.baseUrl;
    }
    if (settings.chatModel.length > 0) {
      body.chatModel = settings.chatModel;
    }
    if (settings.transcribeModel.length > 0) {
      body.transcribeModel = settings.transcribeModel;
    }
    if (settings.transcriptionApiKey || options.clearTranscription)
      body.transcriptionApiKey = settings.transcriptionApiKey;
    body.transcriptionBaseUrl = settings.transcriptionBaseUrl;
    body.transcriptionApi = settings.transcriptionApi;
    body.provider = settings.provider;
  }

  try {
    const response = await doFetch(settingsEndpoint(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-settings-token": token,
      },
      body: JSON.stringify(body),
    });
    if (response.status === 401) {
      return { kind: "locked", error: await httpError(response) };
    }
    if (!response.ok) {
      return { kind: "failed", error: await httpError(response) };
    }
    const status = parseStatus(await response.json());
    memory = {
      ...memory,
      apiKey: "",
      transcriptionApiKey: "",
      remember: false,
    };
    try {
      const storage = resolveStorage();
      storage?.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(memory));
    } catch {
      /* optional storage */
    }
    return { kind: "synced", status };
  } catch (error) {
    return { kind: "failed", error: errorMessage(error) };
  }
}

/** Reads the proxy's runtime status. The key itself is never returned. */
export async function fetchSettingsStatus(): Promise<AiSettingsFetchResult> {
  const doFetch = resolveFetch();
  if (doFetch === null) {
    return { kind: "failed", error: "Network requests are not available." };
  }
  try {
    const response = await doFetch(settingsEndpoint(), { method: "GET" });
    if (!response.ok) {
      return { kind: "failed", error: await httpError(response) };
    }
    return { kind: "ok", status: parseStatus(await response.json()) };
  } catch (error) {
    return { kind: "failed", error: errorMessage(error) };
  }
}

/**
 * Asks the proxy to probe the saved credentials against the provider.
 *
 * Chat sends a tiny completion and transcription uploads a silent clip, so a
 * bad key or model surfaces the provider's own message. The request uses the
 * session admin token and neither the request nor the result contains a key.
 */
export async function testAiConnection(
  target: AiConnectionTarget,
): Promise<AiConnectionTestResult> {
  const token = getSettingsToken();
  if (token.length === 0) {
    return { kind: "locked" };
  }
  const doFetch = resolveFetch();
  if (doFetch === null) {
    return { kind: "error", message: "Network requests are not available." };
  }
  try {
    const response = await doFetch(`${apiBaseUrl()}/v1/settings/test`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-settings-token": token,
      },
      body: JSON.stringify({ target }),
    });
    if (response.status === 401) {
      return { kind: "locked" };
    }
    if (!response.ok) {
      return { kind: "error", message: await httpError(response) };
    }
    const body: unknown = await response.json();
    const value =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)
        : {};
    return {
      kind: "ok",
      detail: asText(value.detail, "The provider responded."),
      model: asText(value.model, ""),
      baseUrl: asText(value.baseUrl, ""),
    };
  } catch (error) {
    return { kind: "error", message: errorMessage(error) };
  }
}

/**
 * Clears only the transcription credentials on the proxy.
 *
 * `POST /v1/settings` merges the update, so this sends only the transcription
 * fields: an empty `transcriptionApiKey` with the transcription base URL reset
 * to the default of the kept `transcriptionApi`. The proxy preserves the chat
 * key, provider and models. On success the stored copy also drops the
 * transcription key.
 */
export async function clearTranscriptionApi(
  existing: AiSettings,
): Promise<AiTranscriptionClearResult> {
  const token = getSettingsToken();
  if (token.length === 0) {
    // Do not fire a POST the proxy will reject; the UI asks for the token.
    return { kind: "skipped", reason: "no_token" };
  }
  const doFetch = resolveFetch();
  if (doFetch === null) {
    return { kind: "failed", error: "Network requests are not available." };
  }

  const body = {
    transcriptionApiKey: "",
    transcriptionBaseUrl: defaultTranscriptionBaseUrl(existing.transcriptionApi),
    transcriptionApi: existing.transcriptionApi,
    transcribeModel: existing.transcribeModel,
  };

  try {
    const response = await doFetch(settingsEndpoint(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-settings-token": token,
      },
      body: JSON.stringify(body),
    });
    if (response.status === 401) {
      return { kind: "locked", error: await httpError(response) };
    }
    if (!response.ok) {
      return { kind: "failed", error: await httpError(response) };
    }
    const status = parseStatus(await response.json());
    const stored = loadAiSettings();
    saveAiSettings({
      ...stored,
      transcriptionApiKey: "",
      transcriptionBaseUrl: defaultTranscriptionBaseUrl(
        stored.transcriptionApi,
      ),
    });
    return { kind: "cleared", status };
  } catch (error) {
    return { kind: "failed", error: errorMessage(error) };
  }
}

/**
 * Clears the key on the proxy and drops every local copy.
 *
 * Local cleanup happens even when the DELETE fails, so a stale remembered key
 * cannot be pushed again by a later reload.
 */
export async function clearAiSettings(): Promise<AiSettingsClearResult> {
  const token = getSettingsToken();
  let result: AiSettingsClearResult;
  if (token.length === 0) {
    // Do not fire a DELETE the proxy will reject; the UI asks for the token.
    result = { kind: "skipped", reason: "no_token" };
  } else {
    const doFetch = resolveFetch();
    if (doFetch === null) {
      result = { kind: "failed", error: "Network requests are not available." };
    } else {
      try {
        const response = await doFetch(settingsEndpoint(), {
          method: "DELETE",
          headers: { "x-settings-token": token },
        });
        if (response.status === 401) {
          result = { kind: "locked", error: await httpError(response) };
        } else if (response.ok) {
          result = { kind: "cleared" };
        } else {
          result = { kind: "failed", error: await httpError(response) };
        }
      } catch (error) {
        result = { kind: "failed", error: errorMessage(error) };
      }
    }
  }

  memory = { ...DEFAULT_AI_SETTINGS };
  const store = resolveStorage();
  if (store !== null) {
    try {
      store.removeItem(AI_SETTINGS_STORAGE_KEY);
    } catch {
      // Nothing else can be done without storage.
    }
  }
  return result;
}
