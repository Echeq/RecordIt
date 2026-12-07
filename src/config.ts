/**
 * Runtime configuration for the Bingyan API client.
 *
 * The API key is read exclusively from the environment. It is never logged,
 * never defaulted and never embedded in the bundle.
 */

export const API_KEY_ENV_VAR = "BINGYAN_API_KEY";
export const API_BASE_URL_ENV_VAR = "BINGYAN_API_BASE_URL";
export const DEFAULT_API_BASE_URL = "https://open.bingyan.net/v1";

/** Resolved configuration used by the client. */
export interface BingyanConfig {
  /** Bearer token for the API. Never log or serialize this value. */
  apiKey: string;
  /** API base URL without a trailing slash. */
  baseUrl: string;
}

/** Thrown when the API key environment variable is missing or blank. */
export class MissingApiKeyError extends Error {
  /** Name of the environment variable that must be provided. */
  readonly envVar: string;

  constructor(envVar: string = API_KEY_ENV_VAR) {
    super(`Missing required environment variable ${envVar}.`);
    this.name = "MissingApiKeyError";
    this.envVar = envVar;
    Object.setPrototypeOf(this, MissingApiKeyError.prototype);
  }
}

function normalizeBaseUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim();
  const baseUrl = value.length > 0 ? value : DEFAULT_API_BASE_URL;
  return baseUrl.replace(/\/+$/, "");
}

/**
 * Builds a typed config object from the given environment (defaults to
 * `process.env`). Throws {@link MissingApiKeyError} when the key is absent or
 * only whitespace.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): BingyanConfig {
  const apiKey = (env[API_KEY_ENV_VAR] ?? "").trim();
  if (apiKey.length === 0) {
    throw new MissingApiKeyError(API_KEY_ENV_VAR);
  }

  return {
    apiKey,
    baseUrl: normalizeBaseUrl(env[API_BASE_URL_ENV_VAR]),
  };
}
