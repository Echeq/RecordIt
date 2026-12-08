/**
 * Web AI provider settings: the key, endpoint and models used by the
 * companion proxy.
 *
 * The API key only ever leaves the browser towards the proxy's runtime
 * `/v1/settings` endpoint. Nothing here logs it. The proxy keeps it in memory,
 * so a restart clears it; an optional copy in `localStorage` lets the app
 * restore the key after a reload when the user opts in.
 *
 * All `window` / `localStorage` access is guarded so native and Jest fall back
 * to an in-memory store without pretending to persist.
 */

/** AI provider kind the proxy uses: OpenAI (chat + audio) or generic chat-only. */
export type AiProviderSetting = "openai" | "generic";

const ALLOWED_PROVIDERS: readonly AiProviderSetting[] = ["openai", "generic"];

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
      baseUrl: "https://api.ppinfra.com/v3/openai",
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
  /** `"generic"` (e.g. DeepSeek) has no server-side audio transcription. */
  readonly provider: AiProviderSetting;
  readonly remember: boolean;
}

/** Defaults shown on a fresh install or when storage cannot be read. */
export const DEFAULT_AI_SETTINGS: AiSettings = {
  apiKey: "",
  baseUrl: "https://api.openai.com/v1",
  chatModel: "gpt-4o-mini",
  transcribeModel: "whisper-1",
  provider: "openai",
  remember: true,
};

/** `localStorage` key used only when `remember` is on. */
export const AI_SETTINGS_STORAGE_KEY = "recordit-ai-settings";

/** Runtime status reported by `GET /v1/settings` (no key is ever returned). */
export interface AiSettingsStatus {
  readonly configured: boolean;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  /** `"openai"` (chat + audio) or `"generic"` (chat only). */
  readonly provider: string;
  readonly source: string;
}

/** Result of pushing a stored key to the proxy. */
export type AiSettingsSyncResult =
  | { readonly kind: "synced"; readonly status: AiSettingsStatus }
  | { readonly kind: "skipped"; readonly reason: "no_key" }
  | { readonly kind: "failed"; readonly error: string };

/** Result of reading the proxy's runtime status. */
export type AiSettingsFetchResult =
  | { readonly kind: "ok"; readonly status: AiSettingsStatus }
  | { readonly kind: "failed"; readonly error: string };

/** Result of clearing both the proxy and the local copy. */
export type AiSettingsClearResult =
  | { readonly kind: "cleared" }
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
  return typeof value === "string" && value.trim().length > 0 ? value : fallback;
}

function asProvider(
  value: unknown,
  fallback: AiProviderSetting,
): AiProviderSetting {
  return (ALLOWED_PROVIDERS as readonly string[]).includes(value as string)
    ? (value as AiProviderSetting)
    : fallback;
}

function parseStoredSettings(raw: string): AiSettings | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const value = parsed as Record<string, unknown>;
    return {
      apiKey: asText(value.apiKey, ""),
      baseUrl: asNonEmptyText(value.baseUrl, DEFAULT_AI_SETTINGS.baseUrl),
      chatModel: asNonEmptyText(value.chatModel, DEFAULT_AI_SETTINGS.chatModel),
      transcribeModel: asNonEmptyText(
        value.transcribeModel,
        DEFAULT_AI_SETTINGS.transcribeModel,
      ),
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
  return {
    apiKey: settings.apiKey.trim(),
    baseUrl: settings.baseUrl.trim() || DEFAULT_AI_SETTINGS.baseUrl,
    chatModel: settings.chatModel.trim() || DEFAULT_AI_SETTINGS.chatModel,
    transcribeModel:
      settings.transcribeModel.trim() || DEFAULT_AI_SETTINGS.transcribeModel,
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
  const store = resolveStorage();
  if (store !== null) {
    try {
      const raw = store.getItem(AI_SETTINGS_STORAGE_KEY);
      if (raw !== null) {
        const parsed = parseStoredSettings(raw);
        if (parsed !== null) {
          memory = parsed;
          return { ...parsed };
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
        store.setItem(AI_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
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
export function saveLocalModelChoice(choice: LocalModelChoice): LocalModelChoice {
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
 * Proxy origin for browser requests.
 *
 * Empty means same-origin, which is how the container serves the web build
 * and the proxy together. A trailing slash is removed before paths are added.
 */
export function apiBaseUrl(): string {
  const raw = process.env.EXPO_PUBLIC_API_BASE_URL ?? "";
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
  return {
    configured: value.configured === true,
    baseUrl: asText(value.baseUrl, ""),
    chatModel: asText(value.chatModel, ""),
    transcribeModel: asText(value.transcribeModel, ""),
    // An older proxy without the field means the full OpenAI provider.
    provider: asProvider(value.provider, "openai"),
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
 * No stored key means no request. The proxy validates and keeps the key in
 * memory only; a failure never blocks the app because the app can still use
 * on-device processing or retry on the next load.
 */
export async function syncAiSettingsToProxy(): Promise<AiSettingsSyncResult> {
  const settings = loadAiSettings();
  if (settings.apiKey.length === 0) {
    return { kind: "skipped", reason: "no_key" };
  }

  const doFetch = resolveFetch();
  if (doFetch === null) {
    return { kind: "failed", error: "Network requests are not available." };
  }

  const body: Record<string, string> = { apiKey: settings.apiKey };
  if (settings.baseUrl.length > 0) {
    body.baseUrl = settings.baseUrl;
  }
  if (settings.chatModel.length > 0) {
    body.chatModel = settings.chatModel;
  }
  if (settings.transcribeModel.length > 0) {
    body.transcribeModel = settings.transcribeModel;
  }
  body.provider = settings.provider;

  try {
    const response = await doFetch(settingsEndpoint(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      return { kind: "failed", error: await httpError(response) };
    }
    return { kind: "synced", status: parseStatus(await response.json()) };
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
 * Clears the key on the proxy and drops every local copy.
 *
 * Local cleanup happens even when the DELETE fails, so a stale remembered key
 * cannot be pushed again by a later reload.
 */
export async function clearAiSettings(): Promise<AiSettingsClearResult> {
  let result: AiSettingsClearResult;
  const doFetch = resolveFetch();
  if (doFetch === null) {
    result = { kind: "failed", error: "Network requests are not available." };
  } else {
    try {
      const response = await doFetch(settingsEndpoint(), { method: "DELETE" });
      result = response.ok
        ? { kind: "cleared" }
        : { kind: "failed", error: await httpError(response) };
    } catch (error) {
      result = { kind: "failed", error: errorMessage(error) };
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
