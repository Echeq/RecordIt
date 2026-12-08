/**
 * Server configuration.
 *
 * Every value comes from the process environment. Secret values are never
 * logged and never leave the server process: the mobile app only ever talks to
 * this proxy through EXPO_PUBLIC_API_BASE_URL.
 */

/** Shape of the environment the server reads. */
export type ServerEnv = Record<string, string | undefined>;

/** Resolved server configuration. */
export interface ServerConfig {
  readonly port: number;
  readonly openaiApiKey: string | undefined;
  readonly openaiBaseUrl: string;
  readonly openaiModel: string;
  /** Speech-to-text model used by POST /v1/transcribe. */
  readonly transcribeModel: string;
  /** True when the deterministic stub provider must be used. */
  readonly stubMode: boolean;
  /**
   * Optional directory of an exported Expo web build. When set, the server
   * also serves that export on the same port as the proxy.
   */
  readonly webRoot: string | undefined;
}

export const DEFAULT_PORT = 8787;
export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
export const DEFAULT_OPENAI_TRANSCRIBE_MODEL = "whisper-1";

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim().length === 0) {
    return DEFAULT_PORT;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return DEFAULT_PORT;
  }
  return parsed;
}

function parseBoolean(raw: string | undefined): boolean {
  return (raw ?? "").trim().toLowerCase() === "true";
}

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function parseOptionalPath(raw: string | undefined): string | undefined {
  const value = (raw ?? "").trim();
  return value.length > 0 ? value : undefined;
}

/**
 * Builds the server configuration from an environment map.
 *
 * Stub mode is forced by STUB_MODE=true, otherwise it turns on automatically
 * when no OPENAI_API_KEY is present. That keeps demo replay and tests fully
 * offline.
 */
export function loadConfig(env: ServerEnv = process.env): ServerConfig {
  const apiKeyRaw = (env.OPENAI_API_KEY ?? "").trim();
  const forcedStub = parseBoolean(env.STUB_MODE);
  const baseUrlRaw = (env.OPENAI_BASE_URL ?? "").trim();
  const modelRaw = (env.OPENAI_MODEL ?? "").trim();
  const transcribeModelRaw = (env.OPENAI_TRANSCRIBE_MODEL ?? "").trim();

  return {
    port: parsePort(env.PORT),
    openaiApiKey: apiKeyRaw.length > 0 ? apiKeyRaw : undefined,
    openaiBaseUrl:
      baseUrlRaw.length > 0
        ? stripTrailingSlash(baseUrlRaw)
        : DEFAULT_OPENAI_BASE_URL,
    openaiModel: modelRaw.length > 0 ? modelRaw : DEFAULT_OPENAI_MODEL,
    transcribeModel:
      transcribeModelRaw.length > 0
        ? transcribeModelRaw
        : DEFAULT_OPENAI_TRANSCRIBE_MODEL,
    stubMode: forcedStub || apiKeyRaw.length === 0,
    webRoot: parseOptionalPath(env.WEB_ROOT),
  };
}
