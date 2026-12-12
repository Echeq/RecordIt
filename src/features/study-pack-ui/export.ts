import { Platform } from "react-native";
/**
 * LecturePack JSON v2 export through the system share sheet.
 *
 * Native modules are loaded lazily inside `createExpoExportPort`, so importing
 * this module (or testing `exportStudyPack` with a fake port) never touches
 * expo-file-system or expo-sharing.
 */

import {
  serializeLecturePack as serializeLecturePackV2,
  type LecturePack as LecturePackV2,
} from "@/domain/lecturepack-v3";

import type { ExportPort, ExportPortOptions } from "./types";

/** Stable error codes for export failures. */
export type ExportErrorCode = "unavailable" | "write_failed" | "share_failed";

/** Typed export failure, safe to show to the user. */
export class ExportError extends Error {
  readonly code: ExportErrorCode;

  constructor(code: ExportErrorCode, message: string) {
    super(message);
    this.name = "ExportError";
    this.code = code;
  }
}

/** The user dismissed the share sheet; this is not a failure. */
export class ExportCancelledError extends ExportError {
  constructor(message = "Export cancelled.") {
    super("share_failed", message);
    this.name = "ExportCancelledError";
  }
}

/** True when a thrown value represents a dismissed share sheet. */
export function isExportCancellation(error: unknown): boolean {
  return error instanceof ExportCancelledError;
}

function isCancellation(cause: unknown): boolean {
  if (isExportCancellation(cause)) {
    return true;
  }
  const message = cause instanceof Error ? cause.message : String(cause);
  return /cancel/i.test(message);
}

/** Slugifies the session id into a safe file name stem. */
function fileStem(sessionId: string): string {
  const cleaned = sessionId
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned.length > 0 ? cleaned : "session";
}

/**
 * Builds the real export port. `expo-file-system` (SDK 58 `File` + `Paths`)
 * writes to the cache directory; `expo-sharing` opens the system share sheet.
 */
export function createExpoExportPort(): ExportPort {
  if (Platform.OS === "web")
    return {
      async writeTempJson(name, content) {
        const blob = new Blob([content], { type: "application/json" });
        return `${URL.createObjectURL(blob)}#${encodeURIComponent(name)}`;
      },
      async share(uri) {
        const [url, name] = uri.split("#");
        const link = document.createElement("a");
        link.href = url;
        link.download = decodeURIComponent(name ?? "recordit.json");
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
    };
  return {
    async writeTempJson(name: string, content: string): Promise<string> {
      const fileSystem = await import("expo-file-system");
      try {
        const file = new fileSystem.File(fileSystem.Paths.cache, name);
        if (file.exists) {
          file.delete();
        }
        file.create({ overwrite: true });
        await file.write(content);
        return file.uri;
      } catch (cause) {
        throw new ExportError(
          "write_failed",
          `Could not write the study pack file: ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
        );
      }
    },

    async share(uri: string, opts?: ExportPortOptions): Promise<void> {
      const sharing = await import("expo-sharing");
      try {
        if (!(await sharing.isAvailableAsync())) {
          throw new ExportError(
            "unavailable",
            "Sharing is not available on this device.",
          );
        }
        await sharing.shareAsync(uri, opts);
      } catch (cause) {
        if (cause instanceof ExportError) {
          throw cause;
        }
        if (isCancellation(cause)) {
          throw new ExportCancelledError();
        }
        throw new ExportError(
          "share_failed",
          `The share sheet could not open: ${
            cause instanceof Error ? cause.message : String(cause)
          }`,
        );
      }
    },
  };
}

/**
 * Serializes a pack to deterministic LecturePack JSON v2, writes it to a temp
 * file, and hands it to the port's share sheet. Returns the temp file URI.
 */
export async function exportStudyPack(
  pack: LecturePackV2,
  port: ExportPort,
  fileName?: string,
): Promise<string> {
  const content = serializeLecturePackV2(pack);
  const name = fileName ?? `${fileStem(pack.session.id)}-study-pack.json`;
  const uri = await port.writeTempJson(name, content);
  await port.share(uri, {
    mimeType: "application/json",
    dialogTitle: "Export study pack",
  });
  return uri;
}
