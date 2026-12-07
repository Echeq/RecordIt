/**
 * RecordIt settings: the user's processing mode, persisted on device.
 *
 * `expo-file-system` is imported dynamically so Jest, Node and the marketing
 * pages never load a native module at import time. When the module is
 * unavailable the store keeps working in memory for the current process.
 */

/** Where translation and study packs are processed. */
export type ProcessingMode = "on_device" | "cloud";

/** Persisted RecordIt preferences. */
export interface RecordItSettings {
  readonly processingMode: ProcessingMode;
}

/** Defaults used on a fresh install or when the file cannot be read. */
export const DEFAULT_SETTINGS: RecordItSettings = {
  processingMode: "on_device",
};

const SETTINGS_FILE = "recordit-settings.json";

type SettingsListener = (settings: RecordItSettings) => void;

let current: RecordItSettings = { ...DEFAULT_SETTINGS };
const listeners = new Set<SettingsListener>();

function snapshot(): RecordItSettings {
  return { processingMode: current.processingMode };
}

function isProcessingMode(value: unknown): value is ProcessingMode {
  return value === "on_device" || value === "cloud";
}

function parseSettings(raw: string): RecordItSettings | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const mode = (parsed as { processingMode?: unknown }).processingMode;
      if (isProcessingMode(mode)) {
        return { processingMode: mode };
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

/** Merges a patch, notifies subscribers and returns the new settings. */
export function setSettings(
  patch: Partial<RecordItSettings>,
): RecordItSettings {
  current = {
    processingMode: isProcessingMode(patch.processingMode)
      ? patch.processingMode
      : current.processingMode,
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
 * Missing files, corrupt JSON and an unavailable `expo-file-system` all leave
 * the current in-memory settings untouched.
 */
export async function loadSettings(): Promise<RecordItSettings> {
  try {
    const file = await resolveSettingsFile();
    if (file.exists) {
      const parsed = parseSettings(await file.text());
      if (parsed !== null) {
        current = parsed;
        notify();
      }
    }
  } catch {
    // No native file system: keep the in-memory value.
  }
  return snapshot();
}

/**
 * Persists the current in-memory settings as JSON.
 *
 * Failures are swallowed: the in-memory fallback still applies to this
 * process, which is all the UI needs in Jest or on a read-only device.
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
