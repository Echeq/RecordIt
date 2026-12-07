/**
 * Minimal transport-level types shared by the Bingyan client.
 *
 * These describe HTTP requests and API errors only; no product or domain
 * models belong here.
 */

/** HTTP methods supported by the client. */
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** A single query string value. `null` and `undefined` are skipped. */
export type QueryValue = string | number | boolean | null | undefined;

/** Query string parameters; array values are appended as repeated keys. */
export type QueryParams = Record<string, QueryValue | QueryValue[]>;

/** Options accepted by a single client request. */
export interface RequestOptions {
  /** Defaults to `GET`. */
  method?: HttpMethod;
  /** Appended to the request URL, skipping null and undefined values. */
  query?: QueryParams;
  /** Serialized as JSON when present. */
  body?: unknown;
  /** Extra headers merged over the client defaults. */
  headers?: Record<string, string>;
  /** Optional cancellation signal forwarded to `fetch`. */
  signal?: AbortSignal;
}

/** Normalized shape of an unsuccessful API response. */
export interface ApiErrorShape {
  /** HTTP status code of the failed response. */
  status: number;
  /** Parsed response body, or raw text / null when parsing was not possible. */
  body: unknown;
  /** Human-readable message derived from the response. */
  message: string;
}

/** Generic success envelope for callers that want status alongside data. */
export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T;
}
