/**
 * Companion proxy translation adapter.
 *
 * Calls `POST {baseUrl}/v1/translate` with the exact request shape documented
 * in `src/server/README.md`. It never sends audio, provider keys or any field
 * the server does not understand: only `sourceLang`, `targetLang`, `segments`
 * and the cloud translation consent flag.
 */

import type {
  SourceLang,
  TargetLang,
  TranslationCapabilities,
  TranslationEngine,
  TranslationOutput,
} from "./types";

/** Options for the proxy adapter. */
export interface CloudEndpointOptions {
  /** Origin of the companion server, for example `http://localhost:8787`. */
  readonly baseUrl: string;
  /** Injected for tests; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  /** Injected clock used to measure round-trip latency. */
  readonly now?: () => number;
  /** Notified with the duration of every successful request. */
  readonly onLatency?: (latencyMs: number) => void;
}

/** Typed failure raised for non-2xx, network and malformed responses. */
export class CloudTranslationError extends Error {
  /** HTTP status, or `0` when the request never reached the server. */
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "CloudTranslationError";
    this.status = status;
    this.code = code;
  }
}

interface TranslateResponseBody {
  readonly translations?: readonly {
    readonly id?: string;
    readonly text?: string;
    readonly lane?: string;
    readonly confidence?: number;
  }[];
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
  };
}

const CLOUD_CAPABILITIES: TranslationCapabilities = {
  hasModel: true,
  supportsPair: true,
  onDevice: false,
};

function trimBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

/** Creates the proxy-backed engine. */
export function createCloudEngine(
  options: CloudEndpointOptions,
): TranslationEngine & { readonly lastLatencyMs: number } {
  const endpoint = `${trimBase(options.baseUrl)}/v1/translate`;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  let lastLatencyMs = 0;

  return {
    name: "proxy-cloud",
    lane: "cloud",
    get lastLatencyMs(): number {
      return lastLatencyMs;
    },
    capabilities(): TranslationCapabilities {
      return CLOUD_CAPABILITIES;
    },
    async translate(
      text: string,
      target: TargetLang,
      source: SourceLang = "zh",
    ): Promise<TranslationOutput> {
      const started = now();
      let response: Response;
      try {
        response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            sourceLang: source,
            targetLang: target,
            segments: [{ id: "segment", zh: text }],
            consent: { cloudTranslation: true },
          }),
        });
      } catch (error) {
        throw new CloudTranslationError(
          0,
          "network_error",
          error instanceof Error ? error.message : "Translation request failed",
        );
      }

      lastLatencyMs = Math.max(0, now() - started);
      options.onLatency?.(lastLatencyMs);

      let body: TranslateResponseBody;
      try {
        body = (await response.json()) as TranslateResponseBody;
      } catch {
        throw new CloudTranslationError(
          response.status,
          "invalid_response",
          "Translation response was not valid JSON",
        );
      }

      if (!response.ok) {
        throw new CloudTranslationError(
          response.status,
          body.error?.code ?? "cloud_error",
          body.error?.message ?? `Translation failed with ${response.status}`,
        );
      }

      const translation = body.translations?.[0];
      if (!translation || typeof translation.text !== "string") {
        throw new CloudTranslationError(
          response.status,
          "invalid_response",
          "Translation response did not contain a translation",
        );
      }

      const confidence =
        typeof translation.confidence === "number" &&
        Number.isFinite(translation.confidence)
          ? Math.min(1, Math.max(0, translation.confidence))
          : 1;

      // The proxy answers `lane: "mock"` while it runs in stub mode and
      // `lane: "cloud"` for a real provider translation.
      const lane = translation.lane === "mock" ? "mock" : "cloud";

      return { text: translation.text, confidence, lane };
    },
  };
}
