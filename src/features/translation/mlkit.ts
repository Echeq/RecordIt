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

import type {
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
  const capabilityCache = new Map<TargetLang, TranslationCapabilities>();

  const getModule = (): Promise<MlKitModule | null> => {
    modulePromise ??= loadMlKit();
    return modulePromise;
  };

  const targetCode = (
    module: MlKitModule,
    target: TargetLang,
  ): MlKitLanguage => {
    return target === "es"
      ? module.TranslateLanguage.SPANISH
      : module.TranslateLanguage.ENGLISH;
  };

  const capabilities = async (
    target: TargetLang = "en",
  ): Promise<TranslationCapabilities> => {
    const cached = capabilityCache.get(target);
    if (cached) {
      return cached;
    }

    const module = await getModule();
    if (!module) {
      return unavailable();
    }

    try {
      const sourceReady = await module.isModelDownloaded(
        module.TranslateLanguage.CHINESE,
      );
      // English is built in, so its model never needs a download.
      const targetReady =
        target === "en"
          ? true
          : await module.isModelDownloaded(targetCode(module, target));
      const result: TranslationCapabilities = {
        hasModel: sourceReady,
        supportsPair: sourceReady && targetReady,
        onDevice: sourceReady && targetReady,
      };
      capabilityCache.set(target, result);
      return result;
    } catch {
      return unavailable();
    }
  };

  return {
    name: "mlkit-on-device",
    lane: "on_device",
    capabilities,
    async translate(text: string, target: TargetLang): Promise<TranslationOutput> {
      const module = await getModule();
      if (!module) {
        throw new MlKitTranslationError(
          "ML Kit translation module is unavailable",
          "NATIVE_UNAVAILABLE",
        );
      }

      try {
        const translated = await module.translate({
          text,
          from: module.TranslateLanguage.CHINESE,
          to: targetCode(module, target),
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
