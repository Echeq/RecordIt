/**
 * Human-facing copy for ASR runtime failures.
 *
 * Browsers report short codes (`not-allowed`, `network`, `service-not-allowed`,
 * `audio-capture`); the live screen turns them into one actionable sentence so
 * an empty transcript lane always comes with an explanation.
 */

const MICROPHONE_HINT =
  "Allow microphone access in the browser site settings.";
const SERVICE_HINT =
  "This browser's speech service is unavailable. Use Chrome/Edge, or the native dev build.";
const AUDIO_CAPTURE_HINT =
  "No microphone was found. Connect a microphone and try again.";

/** Copy shown when the browser has no SpeechRecognition implementation. */
export const BROWSER_ASR_UNAVAILABLE =
  "Browser speech recognition is not available in this browser.";

/**
 * Returns the extra sentence for a raw error message, or `undefined` when the
 * adapter already explained the failure (for example the secure-context error)
 * or the code is unrecognised.
 */
export function transcriptionHint(message: string): string | undefined {
  // A secure-context failure already carries the instruction the user needs.
  if (
    message.includes("HTTPS") ||
    message.toLowerCase().includes("secure context")
  ) {
    return undefined;
  }

  const lower = message.toLowerCase();

  // `service-not-allowed` contains `not-allowed`, so check it first.
  if (lower.includes("service-not-allowed")) {
    return message.includes("Use Chrome/Edge") ? undefined : SERVICE_HINT;
  }
  if (lower.includes("network")) {
    return message.includes("Use Chrome/Edge") ? undefined : SERVICE_HINT;
  }
  if (lower.includes("not-allowed")) {
    return message.includes("Allow microphone") ? undefined : MICROPHONE_HINT;
  }
  if (lower.includes("audio-capture")) {
    return message.includes("No microphone was found")
      ? undefined
      : AUDIO_CAPTURE_HINT;
  }
  return undefined;
}

/** Prefixes an ASR runtime error for the Details block and appends one hint. */
export function formatTranscriptionError(error: Error): string {
  const message = error.message.trim() === "" ? error.name : error.message;
  const hint = transcriptionHint(message);
  // Web-server errors already start with "Transcription: "; adding the prefix
  // again would render "Transcription: Transcription: ...".
  const prefix = message.startsWith("Transcription:") ? "" : "Transcription: ";
  return `${prefix}${message}${hint === undefined ? "" : ` ${hint}`}`;
}

/** Copies a `start()` rejection for the Details block. */
export function formatAsrStartError(error: Error): string {
  if (/web speechrecognition/i.test(error.message)) {
    return BROWSER_ASR_UNAVAILABLE;
  }
  return formatTranscriptionError(error);
}
