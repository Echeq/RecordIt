/**
 * Thin typed client over the native Fetch API.
 *
 * No retries, no caching and no key logging: exactly one request per call.
 */

import type { BingyanConfig } from "../config";
import type {
  ApiErrorShape,
  HttpMethod,
  QueryParams,
  QueryValue,
  RequestOptions,
} from "./types";

/** Error thrown for any non-2xx response. */
export class BingyanApiError extends Error implements ApiErrorShape {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown, message: string) {
    super(message);
    this.name = "BingyanApiError";
    this.status = status;
    this.body = body;
    Object.setPrototypeOf(this, BingyanApiError.prototype);
  }
}

/** Construction options for {@link BingyanClient}. */
export interface BingyanClientOptions {
  config: BingyanConfig;
  /** Injection point for tests; defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
}

type BodylessRequestOptions = Omit<RequestOptions, "method" | "body">;

export class BingyanClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: BingyanClientOptions) {
    this.apiKey = options.config.apiKey;
    this.baseUrl = options.config.baseUrl.replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Sends a request and returns the parsed response body. */
  async request<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
    const method: HttpMethod = options.method ?? "GET";
    const url = this.buildUrl(path, options.query);

    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${this.apiKey}`,
      ...options.headers,
    };

    let body: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = headers["Content-Type"] ?? "application/json";
      body = JSON.stringify(options.body);
    }

    const response = await this.fetchImpl(url, {
      method,
      headers,
      body,
      signal: options.signal,
    });

    const parsed = await this.parseBody(response);

    if (!response.ok) {
      throw new BingyanApiError(
        response.status,
        parsed,
        this.describeError(response.status, response.statusText, parsed),
      );
    }

    return parsed as T;
  }

  /** Convenience wrapper for `GET` requests. */
  get<T = unknown>(path: string, options: BodylessRequestOptions = {}): Promise<T> {
    return this.request<T>(path, { ...options, method: "GET" });
  }

  /** Convenience wrapper for `POST` requests. */
  post<T = unknown>(
    path: string,
    body?: unknown,
    options: BodylessRequestOptions = {},
  ): Promise<T> {
    return this.request<T>(path, { ...options, method: "POST", body });
  }

  /** Convenience wrapper for `PUT` requests. */
  put<T = unknown>(
    path: string,
    body?: unknown,
    options: BodylessRequestOptions = {},
  ): Promise<T> {
    return this.request<T>(path, { ...options, method: "PUT", body });
  }

  /** Convenience wrapper for `PATCH` requests. */
  patch<T = unknown>(
    path: string,
    body?: unknown,
    options: BodylessRequestOptions = {},
  ): Promise<T> {
    return this.request<T>(path, { ...options, method: "PATCH", body });
  }

  /** Convenience wrapper for `DELETE` requests. */
  delete<T = unknown>(path: string, options: BodylessRequestOptions = {}): Promise<T> {
    return this.request<T>(path, { ...options, method: "DELETE" });
  }

  private buildUrl(path: string, query?: QueryParams): string {
    const normalizedPath = path.startsWith("/") ? path : `/${path}`;
    const url = new URL(`${this.baseUrl}${normalizedPath}`);

    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null) {
          continue;
        }
        const values: QueryValue[] = Array.isArray(value) ? value : [value];
        for (const item of values) {
          if (item === undefined || item === null) {
            continue;
          }
          url.searchParams.append(key, String(item));
        }
      }
    }

    return url.toString();
  }

  private async parseBody(response: Response): Promise<unknown> {
    if (response.status === 204) {
      return null;
    }

    const text = await response.text();
    if (text.trim().length === 0) {
      return null;
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return text;
    }

    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }

  private describeError(status: number, statusText: string, body: unknown): string {
    const suffix = statusText.trim().length > 0 ? ` ${statusText.trim()}` : "";
    const prefix = `Bingyan API request failed with status ${status}${suffix}`;

    if (typeof body === "object" && body !== null) {
      const record = body as Record<string, unknown>;
      for (const key of ["message", "error", "detail"]) {
        const value = record[key];
        if (typeof value === "string" && value.trim().length > 0) {
          return `${prefix}: ${value.trim()}`;
        }
      }
    }

    if (typeof body === "string" && body.trim().length > 0) {
      return `${prefix}: ${body.trim()}`;
    }

    return `${prefix}.`;
  }
}
