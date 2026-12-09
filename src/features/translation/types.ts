/**
 * Translation feature types.
 *
 * A translation engine is selected at runtime by the pure policy in
 * `policy.ts`. Adapters only import native or network packages lazily so the
 * unit tests can run in Node without a device or a server.
 */

/** Language the source transcript is written in. */
export type SourceLang = "zh" | "en";

/** Language a translated lane targets. English is the default lane. */
export type TargetLang = "en" | "es" | "zh";

/** Where a translation result came from. Mirrors the domain lane union. */
export type TranslationLane = "on_device" | "cloud" | "mock";

/** Static capabilities an engine advertises for one target language. */
export interface TranslationCapabilities {
  /** Whether the source model is available on this device. */
  readonly hasModel: boolean;
  /** Whether source -> target is fully servable offline. */
  readonly supportsPair: boolean;
  /** Whether translation runs entirely on the device. */
  readonly onDevice: boolean;
}

/** One engine output before it is persisted. */
export interface TranslationOutput {
  readonly text: string;
  /** Confidence in the range 0..1. */
  readonly confidence: number;
  /**
   * Lane this particular result came from. Engines that mix real and stub
   * output (the proxy can answer in stub mode) set this per response; when it
   * is omitted the coordinator falls back to the engine's static lane.
   */
  readonly lane?: TranslationLane;
}

/** Common contract for every translation engine. */
export interface TranslationEngine {
  readonly name: string;
  readonly lane: TranslationLane;
  /**
   * Probes availability. `target` is optional so a caller can ask about a
   * specific pair; adapters that do not care may ignore it.
   */
  capabilities(
    target?: TargetLang,
    source?: SourceLang,
  ): TranslationCapabilities | Promise<TranslationCapabilities>;
  translate(
    text: string,
    target: TargetLang,
    source?: SourceLang,
  ): Promise<TranslationOutput>;
  dispose?(): void | Promise<void>;
}

/** Pairs the product supports: zh->en, zh->es and en->zh. */
const SUPPORTED_PAIRS: ReadonlySet<string> = new Set([
  "zh:en",
  "zh:es",
  "en:zh",
]);

/** Whether `source` can be translated into `target`. */
export function isSupportedPair(
  source: SourceLang,
  target: TargetLang,
): boolean {
  return SUPPORTED_PAIRS.has(`${source}:${target}`);
}

/** A persisted translation result returned by the coordinator. */
export interface TranslationResult {
  readonly segmentId: string;
  readonly lang: TargetLang;
  readonly text: string;
  readonly lane: TranslationLane;
  readonly confidence: number;
  readonly createdAt: number;
}

/** How the caller wants engines chosen. */
export type TranslationMode = "auto" | "on_device_only" | "cloud" | "high_quality";

/** Coarse status the UI can render. */
export type TranslationStatus =
  | "idle"
  | "translating"
  | "on_device"
  | "cloud"
  | "degraded"
  | "blocked_consent"
  | "error";
