/**
 * Client-side environment parsing.
 *
 * Expo only inlines `process.env.EXPO_PUBLIC_*` values when they are read as
 * static property accesses, so the runtime defaults below name each variable
 * explicitly. The parser itself is pure and accepts an explicit source object,
 * which keeps it testable without touching `process.env`.
 */

export interface AppEnv {
  /** True when the app should replay fixtures instead of calling the API. */
  readonly mockMode: boolean;
  /** API base URL without a trailing slash. */
  readonly apiBaseUrl: string;
}

/** Any object that maps environment variable names to optional strings. */
export type EnvSource = Record<string, string | undefined>;

export const MOCK_MODE_ENV_VAR = "EXPO_PUBLIC_MOCK_MODE";
export const API_BASE_URL_ENV_VAR = "EXPO_PUBLIC_API_BASE_URL";
export const DEFAULT_API_BASE_URL = "http://localhost:8787";

function readRuntimeEnv(): EnvSource {
  return {
    EXPO_PUBLIC_MOCK_MODE: process.env.EXPO_PUBLIC_MOCK_MODE,
    EXPO_PUBLIC_API_BASE_URL: process.env.EXPO_PUBLIC_API_BASE_URL,
  };
}

const RUNTIME_ENV: EnvSource = readRuntimeEnv();

function parseBoolean(raw: string | undefined, fallback = false): boolean {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  return fallback;
}

function normalizeBaseUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  const baseUrl = value.length > 0 ? value : DEFAULT_API_BASE_URL;
  return baseUrl.replace(/\/+$/, "");
}

/**
 * Builds a typed environment object from the given source (defaults to the
 * public variables exposed by Expo).
 */
export function parseEnv(env: EnvSource = RUNTIME_ENV): AppEnv {
  return {
    mockMode: parseBoolean(env[MOCK_MODE_ENV_VAR]),
    apiBaseUrl: normalizeBaseUrl(env[API_BASE_URL_ENV_VAR]),
  };
}

/** Resolved environment for the current build. */
export const env: AppEnv = parseEnv();
