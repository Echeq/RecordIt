/**
 * Public entry point: wires environment config to the HTTP client.
 *
 * Importing this module has no side effects; `createClient()` is the only place
 * where the API key is read from the environment.
 *
 * Usage:
 *
 *   import { createClient } from "./index";
 *
 *   const client = createClient();
 *   const example = await client.get<{ ok: boolean }>("/example");
 */

import { loadConfig } from "./config";
import type { BingyanConfig } from "./config";
import { BingyanClient } from "./bingyan/client";

export { BingyanApiError, BingyanClient } from "./bingyan/client";
export type { BingyanClientOptions } from "./bingyan/client";
export {
  API_BASE_URL_ENV_VAR,
  API_KEY_ENV_VAR,
  DEFAULT_API_BASE_URL,
  MissingApiKeyError,
  loadConfig,
} from "./config";
export type { BingyanConfig } from "./config";
export type {
  ApiErrorShape,
  ApiResult,
  HttpMethod,
  QueryParams,
  QueryValue,
  RequestOptions,
} from "./bingyan/types";

/** Options for {@link createClient}. */
export interface CreateClientOptions {
  /** Pre-resolved config; when omitted it is loaded from the environment. */
  config?: BingyanConfig;
  /** Injection point for tests; defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
}

/**
 * Creates a configured {@link BingyanClient}.
 *
 * @throws {MissingApiKeyError} when no config is passed and the API key
 * environment variable is missing or blank.
 */
export function createClient(options: CreateClientOptions = {}): BingyanClient {
  const config = options.config ?? loadConfig();
  return new BingyanClient({ config, fetchImpl: options.fetchImpl });
}
