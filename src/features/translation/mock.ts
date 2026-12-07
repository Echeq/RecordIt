/**
 * Deterministic mock engine for tests and the demo replay.
 *
 * Output is always `"[EN] " + text`, `"[ES] " + text` or `"[ZH] " + text`
 * with confidence `1` and lane `"mock"`. Latency and failures are injectable so
 * callers can exercise slow or failing paths without a network or a device.
 */

import type {
  TargetLang,
  TranslationCapabilities,
  TranslationEngine,
  TranslationOutput,
} from "./types";

/** Options for the deterministic engine. */
export interface MockEngineOptions {
  /** Artificial delay per call, in milliseconds. Defaults to `0`. */
  readonly latencyMs?: number;
  /** Number of leading calls that reject before succeeding. Defaults to `0`. */
  readonly failures?: number;
  /** Injected sleep used when `latencyMs` is positive. */
  readonly wait?: (latencyMs: number) => Promise<void>;
  /** Optional custom `name`. */
  readonly name?: string;
}

const MOCK_CAPABILITIES: TranslationCapabilities = {
  hasModel: true,
  supportsPair: true,
  onDevice: true,
};

/** Creates a deterministic translation engine. */
export function createMockEngine(
  options: MockEngineOptions = {},
): TranslationEngine & { readonly calls: number } {
  const latencyMs = options.latencyMs ?? 0;
  const wait =
    options.wait ??
    ((ms: number): Promise<void> =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }));

  let remainingFailures = options.failures ?? 0;
  let calls = 0;

  return {
    name: options.name ?? "mock-translation",
    lane: "mock",
    get calls(): number {
      return calls;
    },
    capabilities(): TranslationCapabilities {
      return MOCK_CAPABILITIES;
    },
    async translate(
      text: string,
      target: TargetLang,
    ): Promise<TranslationOutput> {
      calls += 1;

      if (remainingFailures > 0) {
        remainingFailures -= 1;
        throw new Error("mock translation failure");
      }

      if (latencyMs > 0) {
        await wait(latencyMs);
      }

      const prefix =
        target === "es" ? "[ES] " : target === "zh" ? "[ZH] " : "[EN] ";
      return { text: `${prefix}${text}`, confidence: 1 };
    },
  };
}
