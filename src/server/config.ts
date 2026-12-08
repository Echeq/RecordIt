/**
 * Server configuration.
 *
 * Every value comes from the process environment. Secret values are never
 * logged and never leave the server process: the mobile app only ever talks to
 * this proxy through EXPO_PUBLIC_API_BASE_URL.
 */

import { randomInt } from "node:crypto";

/** Shape of the environment the server reads. */
export type ServerEnv = Record<string, string | undefined>;

/** Where the settings token came from. */
export type SettingsTokenSource = "env" | "generated";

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
   * Admin token that must accompany POST/DELETE /v1/settings. Never returned
   * over HTTP; a generated token is logged once at startup so the operator can
   * copy it into Settings → AI API → Admin token.
   */
  readonly settingsToken: string;
  /** Whether `settingsToken` came from SETTINGS_TOKEN or was generated. */
  readonly settingsTokenSource: SettingsTokenSource;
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

/** Length of a generated settings token. */
export const SETTINGS_TOKEN_LENGTH = 8;

/**
 * Alphabet for generated tokens. Digits 2-9 and uppercase letters without
 * O and I keep the token unambiguous when read from logs.
 */
export const SETTINGS_TOKEN_ALPHABET =
  "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Generates a random, unambiguous settings token. */
export function generateSettingsToken(): string {
  let token = "";
  for (let index = 0; index < SETTINGS_TOKEN_LENGTH; index += 1) {
    token +=
      SETTINGS_TOKEN_ALPHABET[
        randomInt(SETTINGS_TOKEN_ALPHABET.length)
      ];
  }
  return token;
}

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
  const settingsTokenRaw = (env.SETTINGS_TOKEN ?? "").trim();
  const settingsToken =
    settingsTokenRaw.length > 0 ? settingsTokenRaw : generateSettingsToken();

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
    settingsToken,
    settingsTokenSource:
      settingsTokenRaw.length > 0 ? "env" : "generated",
    webRoot: parseOptionalPath(env.WEB_ROOT),
  };
}
