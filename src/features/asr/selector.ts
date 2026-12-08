/**
 * Runtime ASR adapter selector.
 *
 * `selectAsrAdapter` is pure: callers pass the platform and OS version so the
 * rules are unit-testable without a device. `selectAsrForDevice` is the thin
 * wrapper that reads React Native's `Platform`.
 */

import { Platform } from "react-native";

import { createAndroidSherpaAdapter } from "./androidSherpa";
import { createIos26Adapter } from "./ios26";
import { createIosLegacyAdapter } from "./iosLegacy";
import { createMockAsrAdapter } from "./mock";
import type { AsrSelection } from "./types";
import {
  createWebSpeechAdapter,
  webSpeechSupported,
} from "./web-speech";

export interface AsrSelectOptions {
  readonly platform: string;
  readonly osVersion?: string | number | null;
  readonly useMock?: boolean;
  /**
   * Allows tests and embeddings to force the browser SpeechRecognition probe
   * result. Defaults to reading `window` at call time.
   */
  readonly webSpeech?: boolean;
}

function unsupported(reason: string): AsrSelection {
  return {
    kind: "unsupported",
    supported: false,
    source: null,
    adapter: null,
    reason,
  };
}

function majorVersion(value: string | number | null | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }
  if (value === null || value === undefined) return null;
  const match = /^(\d+)/.exec(value.trim());
  return match ? Number(match[1]) : null;
}

/** Choose an adapter from explicit platform data. Never throws. */
export function selectAsrAdapter(options: AsrSelectOptions): AsrSelection {
  if (options.useMock) {
    return {
      kind: "mock",
      supported: true,
      source: "mock",
      adapter: createMockAsrAdapter([]),
      reason: "Mock ASR adapter requested (useMock=true).",
    };
  }

  const platform = options.platform.toLowerCase();

  if (platform === "web") {
    const supported = options.webSpeech ?? webSpeechSupported();
    if (supported) {
      return {
        kind: "web",
        supported: true,
        source: "on_device",
        adapter: createWebSpeechAdapter(),
        reason: "Web uses the browser SpeechRecognition API.",
      };
    }
    return unsupported(
      "Web SpeechRecognition is not available in this browser.",
    );
  }

  if (platform === "ios") {
    const major = majorVersion(options.osVersion);
    if (major === null) {
      return unsupported(
        "iOS ASR selection requires a numeric OS version (osVersion).",
      );
    }
    if (major >= 26) {
      return {
        kind: "ios26",
        supported: true,
        source: "on_device",
        adapter: createIos26Adapter(),
        reason: `iOS ${major} uses Apple on-device streaming transcription.`,
      };
    }
    if (major >= 18) {
      return {
        kind: "iosLegacy",
        supported: true,
        source: "on_device",
        adapter: createIosLegacyAdapter(),
        reason: `iOS ${major} uses expo-speech-recognition with 45-55 s restarts.`,
      };
    }
    return unsupported(
      `iOS ${major} is below the supported minimum (iOS 18).`,
    );
  }

  if (platform === "android") {
    return {
      kind: "androidSherpa",
      supported: true,
      source: "on_device",
      adapter: createAndroidSherpaAdapter(),
      reason: "Android uses the sherpa-onnx streaming Chinese model.",
    };
  }

  return unsupported(
    `Platform "${options.platform}" has no on-device ASR adapter.`,
  );
}

/** Device wrapper; reads `Platform` and delegates to the pure selector. */
export function selectAsrForDevice(useMock = false): AsrSelection {
  const isWeb = Platform.OS === "web";
  return selectAsrAdapter({
    platform: isWeb ? "web" : Platform.OS,
    osVersion: isWeb
      ? undefined
      : typeof Platform.Version === "number"
        ? Platform.Version
        : String(Platform.Version),
    useMock,
  });
}
