/**
 * RecordIt settings: the user's ASR and translation pipeline choices,
 * persisted on device.
 *
 * `expo-file-system` is imported dynamically so Jest, Node and the marketing
 * pages never load a native module at import time. When the module is
 * unavailable the store keeps working in memory for the current process.
 */

import { Platform } from "react-native";

/** How speech is turned into text. */
export type AsrPipelineMode = "local" | "api";

/** How transcript text is translated and turned into study packs. */
export type TranslationPipelineMode = "local" | "api";

/**
 * Legacy aggregate mode kept for older readers and for the proxy UI.
 *
 * `"cloud"` only when BOTH pipelines are API-backed; a mixed choice reads as
 * `"on_device"` because at least one lane still runs locally.
 */
export type ProcessingMode = "on_device" | "cloud";

/** Persisted RecordIt preferences. */
export interface RecordItSettings {
  /** Legacy aggregate; always derived from the two pipeline modes. */
  readonly processingMode: ProcessingMode;
  readonly asrMode: AsrPipelineMode;
  readonly translationMode: TranslationPipelineMode;
}

/** Defaults used on a fresh install or when the file cannot be read. */
export const DEFAULT_SETTINGS: RecordItSettings = {
  processingMode: "on_device",
  asrMode: "local",
  translationMode: "local",
};

/**
 * Fresh-install defaults for one runtime.
 *
 * ML Kit translation is native-only, so a browser starts on the API
 * translation lane. ASR keeps its local default on every platform because the
 * browser has a local Whisper lane of its own.
 */
export function defaultSettingsForPlatform(isWeb: boolean): RecordItSettings {
  const translationMode: TranslationPipelineMode = isWeb ? "api" : "local";
  return {
    processingMode: aggregateMode("local", translationMode),
    asrMode: "local",
    translationMode,
  };
}

const SETTINGS_FILE = "recordit-settings.json";

type SettingsListener = (settings: RecordItSettings) => void;

let current: RecordItSettings = { ...DEFAULT_SETTINGS };
/** True once this process chose values, so a later load does not replace them. */
let hasExplicitSelection = false;
const listeners = new Set<SettingsListener>();

function aggregateMode(
  asrMode: AsrPipelineMode,
  translationMode: TranslationPipelineMode,
): ProcessingMode {
  return asrMode === "api" && translationMode === "api" ? "cloud" : "on_device";
}

function snapshot(): RecordItSettings {
  return {
    processingMode: current.processingMode,
    asrMode: current.asrMode,
    translationMode: current.translationMode,
  };
}

function isProcessingMode(value: unknown): value is ProcessingMode {
  return value === "on_device" || value === "cloud";
}

function isAsrMode(value: unknown): value is AsrPipelineMode {
  return value === "local" || value === "api";
}

function isTranslationMode(value: unknown): value is TranslationPipelineMode {
  return value === "local" || value === "api";
}

/** Maps the legacy aggregate to both pipeline modes. */
function fromLegacyMode(mode: ProcessingMode): {
  readonly asrMode: AsrPipelineMode;
  readonly translationMode: TranslationPipelineMode;
} {
  const mapped = mode === "cloud" ? "api" : "local";
  return { asrMode: mapped, translationMode: mapped };
}

/** Parses stored JSON, migrating the legacy `processingMode` when needed. */
export function parseSettings(raw: string): RecordItSettings | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const value = parsed as {
        processingMode?: unknown;
        asrMode?: unknown;
        translationMode?: unknown;
      };
      const legacy = isProcessingMode(value.processingMode)
        ? fromLegacyMode(value.processingMode)
        : null;
      const hasPipelineMode =
        isAsrMode(value.asrMode) || isTranslationMode(value.translationMode);

      if (hasPipelineMode) {
        const asrMode = isAsrMode(value.asrMode)
          ? value.asrMode
          : (legacy?.asrMode ?? DEFAULT_SETTINGS.asrMode);
        const translationMode = isTranslationMode(value.translationMode)
          ? value.translationMode
          : (legacy?.translationMode ?? DEFAULT_SETTINGS.translationMode);
        return {
          processingMode: aggregateMode(asrMode, translationMode),
          asrMode,
          translationMode,
        };
      }

      if (legacy !== null) {
        return {
          processingMode: value.processingMode as ProcessingMode,
          asrMode: legacy.asrMode,
          translationMode: legacy.translationMode,
        };
      }
    }
  } catch {
    // Corrupt JSON falls back to the current in-memory settings.
  }
  return null;
}

function notify(): void {
  const value = snapshot();
  for (const listener of listeners) {
    try {
      listener(value);
    } catch {
      // A broken subscriber must not break the store.
    }
  }
}

/** Current settings for this process (file system is not consulted). */
export function getSettings(): RecordItSettings {
  return snapshot();
}

/** Subscribes to setting changes. Returns an unsubscribe function. */
export function subscribe(listener: SettingsListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Merges a patch, notifies subscribers and returns the new settings.
 *
 * A patch with `asrMode`/`translationMode` updates only those pipelines. A
 * patch with just the legacy `processingMode` maps onto both, so older callers
 * keep working; `processingMode` in the snapshot is always derived.
 */
export function setSettings(
  patch: Partial<RecordItSettings>,
): RecordItSettings {
  hasExplicitSelection = true;
  let asrMode = current.asrMode;
  let translationMode = current.translationMode;

  if (isAsrMode(patch.asrMode) || isTranslationMode(patch.translationMode)) {
    if (isAsrMode(patch.asrMode)) {
      asrMode = patch.asrMode;
    }
    if (isTranslationMode(patch.translationMode)) {
      translationMode = patch.translationMode;
    }
  } else if (isProcessingMode(patch.processingMode)) {
    const mapped = fromLegacyMode(patch.processingMode);
    asrMode = mapped.asrMode;
    translationMode = mapped.translationMode;
  }

  current = {
    processingMode: aggregateMode(asrMode, translationMode),
    asrMode,
    translationMode,
  };
  notify();
  return snapshot();
}

async function resolveSettingsFile() {
  const fileSystem = await import("expo-file-system");
  return new fileSystem.File(fileSystem.Paths.document, SETTINGS_FILE);
}

/**
 * Loads settings from disk into the in-memory store.
 *
 * Missing files, corrupt JSON and an unavailable `expo-file-system` all fall
 * back to the platform defaults: Translation starts on API in a browser and on
 * Local on native. A stored object with only the legacy `processingMode` is
 * migrated onto both pipeline modes, and an explicit in-memory selection made
 * earlier in this process is never replaced.
 */
export async function loadSettings(options: {
  readonly isWeb?: boolean;
} = {}): Promise<RecordItSettings> {
  const isWeb = options.isWeb ?? Platform.OS === "web";
  let stored = false;
  try {
    const file = await resolveSettingsFile();
    if (file.exists) {
      const parsed = parseSettings(await file.text());
      if (parsed !== null) {
        current = parsed;
        stored = true;
        notify();
      }
    }
  } catch {
    // No native file system: fall back to the platform defaults below.
  }
  if (!stored && !hasExplicitSelection) {
    current = defaultSettingsForPlatform(isWeb);
    notify();
  }
  return snapshot();
}

/**
 * Persists the current in-memory settings as JSON.
 *
 * The legacy `processingMode` is written alongside the two pipeline modes so
 * older readers of the file keep working. Failures are swallowed: the
 * in-memory fallback still applies to this process, which is all the UI needs
 * in Jest or on a read-only device.
 */
export async function saveSettings(): Promise<void> {
  const data = JSON.stringify(snapshot());
  try {
    const file = await resolveSettingsFile();
    if (!file.exists) {
      file.create({ intermediates: true, overwrite: true });
    }
    await file.write(data);
  } catch {
    // In-memory fallback: the settings still apply for this process.
  }
}
