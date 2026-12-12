/**
 * Runtime provider credentials.
 *
 * Environment variables provide the defaults, but the web Settings screen can
 * replace them at runtime through the settings endpoints. Runtime credentials
 * live only in memory: they are never written to disk and never logged.
 */

import {
  ALLOWED_TRANSCRIPTION_APIS,
  ApiError,
  isTranscriptionApi,
  type TranscriptionApi,
} from "./contracts";

/** Where the credentials currently in use came from. */
export type CredentialSource = "env" | "runtime" | "none";

/**
 * Which AI provider the runtime credentials target.
 *
 * `"openai"` supports chat completions and audio transcription; `"generic"`
 * is any OpenAI-compatible chat-only endpoint (e.g. DeepSeek, PPIO). Chat uses
 * this provider, while transcription has its own optional key and base URL, so
 * a generic chat provider can still be paired with OpenAI transcription.
 */
export type AiProviderKind = "openai" | "generic";

const ALLOWED_PROVIDERS: readonly AiProviderKind[] = ["openai", "generic"];

/** Display default for the transcription endpoint when none is set. */
export const DEFAULT_TRANSCRIPTION_BASE_URL = "https://api.openai.com/v1";

/** Fully resolved credentials used by the live provider. */
export interface RuntimeCredentials {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  /**
   * Optional API key dedicated to audio transcription. Empty means unset, in
   * which case transcription falls back to `apiKey`.
   */
  readonly transcriptionApiKey: string;
  /**
   * Base URL used for audio transcription. Always an absolute http(s) URL:
   * it defaults to `DEFAULT_TRANSCRIPTION_BASE_URL` when unset. With
   * `"qwen-asr"` it must be an Alibaba Cloud compatible-mode base URL.
   */
  readonly transcriptionBaseUrl: string;
  /**
   * Which API transcribes audio. Both kinds use the transcription key, base
   * URL and model above; the environment only configures `"openai"`.
   */
  readonly transcriptionApi: TranscriptionApi;
  readonly provider: AiProviderKind;
  readonly source: CredentialSource;
}

/** Values used when no runtime credentials are configured. */
export interface CredentialDefaults {
  readonly apiKey?: string | undefined;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  /** Optional transcription key default; empty means fall back to `apiKey`. */
  readonly transcriptionApiKey?: string | undefined;
  /** Optional transcription base URL default. */
  readonly transcriptionBaseUrl?: string | undefined;
  /** Environment default; the environment always means `"openai"`. */
  readonly provider?: AiProviderKind;
}

/** Body accepted by POST /v1/settings. */
export interface CredentialUpdate {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly chatModel?: string;
  readonly transcribeModel?: string;
  readonly transcriptionApiKey?: string;
  readonly transcriptionBaseUrl?: string;
  /** Optional; `"openai"` when omitted. */
  readonly transcriptionApi?: TranscriptionApi;
  readonly provider?: AiProviderKind;
}

/**
 * Safe projection of the credentials for GET/POST/DELETE /v1/settings.
 * It deliberately has no key field.
 */
export interface PublicCredentials {
  readonly configured: boolean;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  /** Transcription credential summary; never includes the key. */
  readonly transcription: {
    readonly configured: boolean;
    readonly baseUrl: string;
  };
  readonly transcriptionApi: TranscriptionApi;
  readonly provider: AiProviderKind;
  readonly source: CredentialSource;
}

/** In-memory credential store shared by the transport and provider. */
export interface CredentialStore {
  /** Current credentials, including the key. Server-only. */
  get(): RuntimeCredentials;
  /**
   * Merges an update into the runtime credentials and returns the new values.
   *
   * A transcription-only update (no `apiKey`) keeps the current chat
   * credentials, and omitted transcription fields keep their current values.
   */
  set(input: unknown): RuntimeCredentials;
  /** Drops runtime credentials, falling back to the environment defaults. */
  clear(): void;
  /** True when a key is available from either source. */
  isConfigured(): boolean;
  /** Credentials without the key, safe to return over HTTP. */
  publicView(): PublicCredentials;
}

const ALLOWED_UPDATE_FIELDS = [
  "apiKey",
  "baseUrl",
  "chatModel",
  "transcribeModel",
  "transcriptionApiKey",
  "transcriptionBaseUrl",
  "transcriptionApi",
  "provider",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalid(details: readonly string[]): ApiError {
  return new ApiError(
    400,
    "invalid_credentials",
    "Invalid credential settings.",
    details,
  );
}

function readApiKey(value: unknown, errors: string[]): string | undefined {
  if (value === undefined) {
    errors.push("apiKey: missing required field");
    return undefined;
  }
  if (typeof value !== "string") {
    errors.push("apiKey: expected string");
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    errors.push("apiKey: must not be empty");
    return undefined;
  }
  return trimmed;
}

function readBaseUrl(
  value: unknown,
  fallback: string,
  errors: string[],
): string {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "string") {
    errors.push("baseUrl: expected string");
    return fallback;
  }
  const trimmed = value.trim().replace(/\/+$/, "");
  if (trimmed.length === 0) {
    errors.push("baseUrl: must not be empty");
    return fallback;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    errors.push("baseUrl: expected an absolute http(s) URL");
    return fallback;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    errors.push("baseUrl: expected an absolute http(s) URL");
    return fallback;
  }
  return trimmed;
}

function readModel(
  value: unknown,
  name: string,
  fallback: string,
  errors: string[],
): string {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "string") {
    errors.push(`${name}: expected string`);
    return fallback;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    errors.push(`${name}: must not be empty`);
    return fallback;
  }
  return trimmed;
}

/** Reads an optional secret; an empty string clears it. */
function readOptionalSecret(
  value: unknown,
  name: string,
  fallback: string,
  errors: string[],
): string {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "string") {
    errors.push(`${name}: expected string`);
    return fallback;
  }
  return value.trim();
}

/** Reads an optional http(s) base URL; an empty string clears it. */
function readOptionalBaseUrl(
  value: unknown,
  name: string,
  fallback: string,
  errors: string[],
): string {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "string") {
    errors.push(`${name}: expected string`);
    return fallback;
  }
  const trimmed = value.trim().replace(/\/+$/, "");
  if (trimmed.length === 0) {
    return fallback;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    errors.push(`${name}: expected an absolute http(s) URL`);
    return fallback;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    errors.push(`${name}: expected an absolute http(s) URL`);
    return fallback;
  }
  return trimmed;
}

function readProvider(
  value: unknown,
  fallback: AiProviderKind,
  errors: string[],
): AiProviderKind {
  if (value === undefined) {
    return fallback;
  }
  if (
    typeof value !== "string" ||
    !(ALLOWED_PROVIDERS as readonly string[]).includes(value)
  ) {
    errors.push(
      `provider: expected one of ${ALLOWED_PROVIDERS.join(", ")}`,
    );
    return fallback;
  }
  return value as AiProviderKind;
}

function readTranscriptionApi(
  value: unknown,
  fallback: TranscriptionApi,
  errors: string[],
): TranscriptionApi {
  if (value === undefined) {
    return fallback;
  }
  if (!isTranscriptionApi(value)) {
    errors.push(
      `transcriptionApi: expected one of ${ALLOWED_TRANSCRIPTION_APIS.join(", ")}`,
    );
    return fallback;
  }
  return value;
}

function initialCredentials(initial: CredentialDefaults): RuntimeCredentials {
  const apiKey = (initial.apiKey ?? "").trim();
  const transcriptionApiKey = (initial.transcriptionApiKey ?? "").trim();
  const transcriptionBaseUrl =
    (initial.transcriptionBaseUrl ?? "").trim().replace(/\/+$/, "") ||
    DEFAULT_TRANSCRIPTION_BASE_URL;
  return {
    apiKey,
    baseUrl: initial.baseUrl,
    chatModel: initial.chatModel,
    transcribeModel: initial.transcribeModel,
    transcriptionApiKey,
    transcriptionBaseUrl,
    // The environment can only describe the OpenAI-compatible endpoint;
    // Qwen3-ASR is selected through POST /v1/settings.
    transcriptionApi: "openai",
    provider: initial.provider ?? "openai",
    source: apiKey.length > 0 ? "env" : "none",
  };
}

function toPublic(value: RuntimeCredentials): PublicCredentials {
  return {
    configured: value.apiKey.length > 0,
    baseUrl: value.baseUrl,
    chatModel: value.chatModel,
    transcribeModel: value.transcribeModel,
    transcription: {
      configured: value.transcriptionApiKey.length > 0,
      baseUrl: value.transcriptionBaseUrl,
    },
    transcriptionApi: value.transcriptionApi,
    provider: value.provider,
    source: value.source,
  };
}

/**
 * Creates the credential store with environment-derived defaults.
 *
 * `set()` merges a partial update: an update without `apiKey` is treated as a
 * transcription-only change and keeps the current chat credentials, and any
 * omitted transcription field keeps its current value instead of resetting.
 * `clear()` restores exactly these defaults, so an environment key becomes
 * active again after a runtime override is removed.
 */
export function createCredentialStore(
  initial: CredentialDefaults,
): CredentialStore {
  const defaults = initialCredentials(initial);
  let current: RuntimeCredentials = { ...defaults };

  return {
    get(): RuntimeCredentials {
      return { ...current };
    },

    set(input: unknown): RuntimeCredentials {
      if (!isRecord(input)) {
        throw invalid(["body: expected object"]);
      }

      const errors: string[] = [];
      for (const key of Object.keys(input)) {
        if (!(ALLOWED_UPDATE_FIELDS as readonly string[]).includes(key)) {
          errors.push(`${key}: unknown field`);
        }
      }

      const hasTranscriptionUpdate =
        input.transcriptionApiKey !== undefined ||
        input.transcriptionBaseUrl !== undefined ||
        input.transcriptionApi !== undefined ||
        input.transcribeModel !== undefined;

      // Without an `apiKey` the update only touches the transcription card, so
      // the current chat values stand in for the defaults. Transcription fields
      // always keep their current value when omitted. A transcription-only
      // update must not trip the `apiKey` requirement.
      const apiKey =
        input.apiKey === undefined && hasTranscriptionUpdate
          ? undefined
          : readApiKey(input.apiKey, errors);
      const baseUrl = readBaseUrl(
        input.baseUrl,
        apiKey === undefined ? current.baseUrl : defaults.baseUrl,
        errors,
      );
      const chatModel = readModel(
        input.chatModel,
        "chatModel",
        apiKey === undefined ? current.chatModel : defaults.chatModel,
        errors,
      );
      const transcribeModel = readModel(
        input.transcribeModel,
        "transcribeModel",
        current.transcribeModel,
        errors,
      );
      const transcriptionApiKey = readOptionalSecret(
        input.transcriptionApiKey,
        "transcriptionApiKey",
        current.transcriptionApiKey,
        errors,
      );
      const transcriptionBaseUrl = readOptionalBaseUrl(
        input.transcriptionBaseUrl,
        "transcriptionBaseUrl",
        current.transcriptionBaseUrl,
        errors,
      );
      const transcriptionApi = readTranscriptionApi(
        input.transcriptionApi,
        current.transcriptionApi,
        errors,
      );
      const provider = readProvider(
        input.provider,
        apiKey === undefined ? current.provider : (defaults.provider ?? "openai"),
        errors,
      );

      if (
        errors.length > 0 ||
        (apiKey === undefined && !hasTranscriptionUpdate)
      ) {
        throw invalid(
          errors.length > 0 ? errors : ["apiKey: missing required field"],
        );
      }

      current = {
        apiKey: apiKey ?? current.apiKey,
        baseUrl,
        chatModel,
        transcribeModel,
        transcriptionApiKey,
        transcriptionBaseUrl,
        transcriptionApi,
        provider,
        source: "runtime",
      };
      return { ...current };
    },

    clear(): void {
      current = { ...defaults };
    },

    isConfigured(): boolean {
      return current.apiKey.length > 0;
    },

    publicView(): PublicCredentials {
      return toPublic(current);
    },
  };
}
