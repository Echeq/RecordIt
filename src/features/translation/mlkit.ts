/**
 * Google ML Kit on-device translation adapter.
 *
 * The native package is imported lazily inside `loadMlKit()` so unit tests and
 * the server never touch native code. The real 1.x API differs slightly from
 * the assumed surface used elsewhere in this feature:
 *
 * - `translate()` takes an object `{ text, from, to }` rather than positional
 *   language arguments.
 * - Model availability is probed per language with `isModelDownloaded()`;
 *   English ships inside the SDK, other languages need a download.
 *
 * The wrapper adapts that surface to the small `TranslationEngine` contract.
 */

import { Platform } from "react-native";

import { isSupportedPair } from "./types";
import type {
  SourceLang,
  TargetLang,
  TranslationCapabilities,
  TranslationEngine,
  TranslationOutput,
} from "./types";

type MlKitModule = typeof import("react-native-mlkit-translation");
type MlKitLanguage =
  MlKitModule["TranslateLanguage"][keyof MlKitModule["TranslateLanguage"]];

/** Failure raised by the adapter; the coordinator treats it as a soft error. */
export class MlKitTranslationError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "MlKitTranslationError";
    this.code = code;
  }
}

async function loadMlKit(): Promise<MlKitModule | null> {
  // ML Kit is a native module. On web the import can resolve to a stub or
  // throw depending on the bundler, so treat the whole platform as
  // unavailable and let the translation policy fall back to the proxy.
  if (Platform.OS === "web") {
    return null;
  }
  try {
    const module = await import("react-native-mlkit-translation");
    return module as MlKitModule;
  } catch {
    // Not linked, not bundled, or running in a test/Node environment.
    return null;
  }
}

function unavailable(): TranslationCapabilities {
  return { hasModel: false, supportsPair: false, onDevice: false };
}

function codeOf(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    return (error as { code: string }).code;
  }
  return undefined;
}

/** Creates an adapter that probes and uses ML Kit models without ever throwing
 * from `capabilities()` when a model is absent. */
export function createMlKitEngine(): TranslationEngine {
  let modulePromise: Promise<MlKitModule | null> | null = null;
  const capabilityCache = new Map<string, TranslationCapabilities>();

  const getModule = (): Promise<MlKitModule | null> => {
    modulePromise ??= loadMlKit();
    return modulePromise;
  };

  const languageCode = (
    module: MlKitModule,
    language: SourceLang | TargetLang,
  ): MlKitLanguage => {
    if (language === "es") return module.TranslateLanguage.SPANISH;
    if (language === "zh") return module.TranslateLanguage.CHINESE;
    return module.TranslateLanguage.ENGLISH;
  };

  const capabilities = async (
    target: TargetLang = "en",
    source: SourceLang = "zh",
  ): Promise<TranslationCapabilities> => {
    if (!isSupportedPair(source, target)) {
      return unavailable();
    }

    const cacheKey = `${source}:${target}`;
    const cached = capabilityCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    try {
      const module = await getModule();
      if (!module) {
        return unavailable();
      }

      // English ships inside the SDK; other languages need a download.
      const sourceReady =
        source === "en"
          ? true
          : await module.isModelDownloaded(languageCode(module, source));
      const targetReady =
        target === "en"
          ? true
          : await module.isModelDownloaded(languageCode(module, target));
      const result: TranslationCapabilities = {
        hasModel: sourceReady,
        supportsPair: sourceReady && targetReady,
        onDevice: sourceReady && targetReady,
      };
      capabilityCache.set(cacheKey, result);
      return result;
    } catch {
      return unavailable();
    }
  };

  return {
    name: "mlkit-on-device",
    lane: "on_device",
    capabilities,
    async translate(
      text: string,
      target: TargetLang,
      source: SourceLang = "zh",
    ): Promise<TranslationOutput> {
      let module: MlKitModule | null = null;
      try {
        module = await getModule();
      } catch {
        module = null;
      }
      if (!module) {
        throw new MlKitTranslationError(
          "ML Kit translation module is unavailable",
          "NATIVE_UNAVAILABLE",
        );
      }

      try {
        const translated = await module.translate({
          text,
          from: languageCode(module, source),
          to: languageCode(module, target),
        });
        // ML Kit does not expose a confidence score; on-device output is
        // treated as high confidence unless the model is missing.
        return { text: translated, confidence: 0.9 };
      } catch (error) {
        throw new MlKitTranslationError(
          error instanceof Error ? error.message : "ML Kit translation failed",
          codeOf(error),
        );
      }
    },
    async dispose(): Promise<void> {
      const module = await getModule();
      if (module?.releaseTranslator) {
        try {
          await module.releaseTranslator();
        } catch {
          // Releasing is best effort.
        }
      }
    },
  };
}
