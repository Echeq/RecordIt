/**
 * Runtime provider credentials.
 *
 * Environment variables provide the defaults, but the web Settings screen can
 * replace them at runtime through the settings endpoints. Runtime credentials
 * live only in memory: they are never written to disk and never logged.
 */

import { ApiError } from "./contracts";

/** Where the credentials currently in use came from. */
export type CredentialSource = "env" | "runtime" | "none";

/**
 * Which AI provider the runtime credentials target.
 *
 * `"openai"` supports chat completions and audio transcription; `"generic"`
 * is any OpenAI-compatible chat-only endpoint (e.g. DeepSeek), so server-side
 * audio transcription is refused.
 */
export type AiProviderKind = "openai" | "generic";

const ALLOWED_PROVIDERS: readonly AiProviderKind[] = ["openai", "generic"];

/** Fully resolved credentials used by the live provider. */
export interface RuntimeCredentials {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  readonly provider: AiProviderKind;
  readonly source: CredentialSource;
}

/** Values used when no runtime credentials are configured. */
export interface CredentialDefaults {
  readonly apiKey?: string | undefined;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  /** Environment default; the environment always means `"openai"`. */
  readonly provider?: AiProviderKind;
}

/** Body accepted by POST /v1/settings. */
export interface CredentialUpdate {
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly chatModel?: string;
  readonly transcribeModel?: string;
  readonly provider?: AiProviderKind;
}

/**
 * Safe projection of the credentials for GET/POST/DELETE /v1/settings.
 * It deliberately has no `apiKey` field.
 */
export interface PublicCredentials {
  readonly configured: boolean;
  readonly baseUrl: string;
  readonly chatModel: string;
  readonly transcribeModel: string;
  readonly provider: AiProviderKind;
  readonly source: CredentialSource;
}

/** In-memory credential store shared by the transport and provider. */
export interface CredentialStore {
  /** Current credentials, including the key. Server-only. */
  get(): RuntimeCredentials;
  /** Replaces the runtime credentials and returns the new values. */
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

function initialCredentials(initial: CredentialDefaults): RuntimeCredentials {
  const apiKey = (initial.apiKey ?? "").trim();
  return {
    apiKey,
    baseUrl: initial.baseUrl,
    chatModel: initial.chatModel,
    transcribeModel: initial.transcribeModel,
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
    provider: value.provider,
    source: value.source,
  };
}

/**
 * Creates the credential store with environment-derived defaults.
 *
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

      const apiKey = readApiKey(input.apiKey, errors);
      const baseUrl = readBaseUrl(input.baseUrl, defaults.baseUrl, errors);
      const chatModel = readModel(
        input.chatModel,
        "chatModel",
        defaults.chatModel,
        errors,
      );
      const transcribeModel = readModel(
        input.transcribeModel,
        "transcribeModel",
        defaults.transcribeModel,
        errors,
      );
      const provider = readProvider(input.provider, defaults.provider ?? "openai", errors);

      if (errors.length > 0 || apiKey === undefined) {
        throw invalid(
          errors.length > 0 ? errors : ["apiKey: missing required field"],
        );
      }

      current = {
        apiKey,
        baseUrl,
        chatModel,
        transcribeModel,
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
