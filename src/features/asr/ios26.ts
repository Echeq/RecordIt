/**
 * iOS 26 adapter backed by `@react-native-ai/apple`.
 *
 * The package is imported lazily so this module can be imported in Node tests
 * without loading a native module. The installed `@react-native-ai/apple`
 * (0.13.0) exposes `AppleTranscription.prepare` and `AppleTranscription
 * .transcribeStream`; the API described as `experimental_streamTranscribe` is
 * not present in this version. We prefer that name when a future build adds it
 * and fall back to `transcribeStream`, which takes the same PCM callbacks.
 */

import type { PcmChunk } from "../recorder/types";
import type {
  AsrAdapter,
  AsrCapabilities,
  AsrStartOptions,
  RawSegment,
} from "./types";

interface AppleResult {
  readonly text: string;
  readonly isFinal: boolean;
  readonly startSecond: number;
  readonly endSecond: number;
}

interface AppleStream {
  append(audio: ArrayBufferLike | ArrayBufferView): void;
  stop(): Promise<void>;
}

interface AppleStreamOptions {
  readonly language: string;
  readonly sampleRate: number;
  readonly encoding?: "int16" | "float32";
  readonly onResult: (result: AppleResult) => void;
  readonly onError?: (error: Error) => void;
}

/** Minimal private mirror of the installed native surface. */
interface AppleTranscriptionApi {
  prepare?(language: string): Promise<void>;
  experimental_streamTranscribe?(
    options: AppleStreamOptions,
  ): Promise<AppleStream>;
  transcribeStream?(options: AppleStreamOptions): Promise<AppleStream>;
}

interface AppleModule {
  readonly AppleTranscription?: AppleTranscriptionApi;
  readonly default?: AppleTranscriptionApi;
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function toRaw(result: AppleResult): RawSegment {
  const startMs = Math.max(0, Math.round(result.startSecond * 1000));
  const endMs = Math.max(startMs + 1, Math.round(result.endSecond * 1000));
  return {
    startMs,
    endMs,
    text: result.text,
    // The native event carries no confidence; final text is trusted more than
    // an interim hypothesis.
    confidence: result.isFinal ? 0.9 : 0.5,
    isFinal: result.isFinal,
  };
}

async function loadApi(): Promise<AppleTranscriptionApi> {
  const module = (await import("@react-native-ai/apple")) as unknown as AppleModule;
  const api = module.AppleTranscription ?? module.default;
  if (!api) {
    throw new Error("@react-native-ai/apple does not export AppleTranscription");
  }
  return api;
}

/** Create the iOS 26 streaming adapter. */
export function createIos26Adapter(): AsrAdapter {
  let options: AsrStartOptions | null = null;
  let stream: AppleStream | null = null;

  const adapter: AsrAdapter = {
    name: "ios26-apple-transcription",
    source: "on_device",
    capabilities(): AsrCapabilities {
      return {
        interim: true,
        continuous: true,
        onDevice: true,
        language: "zh",
      };
    },
    async start(startOptions: AsrStartOptions): Promise<void> {
      options = startOptions;
      const lang = startOptions.language ?? "zh";
      try {
        const api = await loadApi();
        if (api.prepare) {
          await api.prepare(lang);
        }

        const streamOptions: AppleStreamOptions = {
          language: lang,
          sampleRate: 16000,
          encoding: "int16",
          onResult: (result) => {
            const current = options;
            if (!current) return;
            const raw = {
              ...toRaw(result),
              confidence: clampConfidence(
                result.isFinal ? 0.9 : 0.5,
              ),
            };
            if (result.isFinal) current.onFinal(raw);
            else current.onPartial(raw);
          },
          onError: (error) => {
            options?.onError(error);
          },
        };

        if (api.experimental_streamTranscribe) {
          stream = await api.experimental_streamTranscribe(streamOptions);
        } else if (api.transcribeStream) {
          stream = await api.transcribeStream(streamOptions);
        } else {
          throw new Error(
            "@react-native-ai/apple exposes no streaming transcription method",
          );
        }
      } catch (error) {
        const reason =
          error instanceof Error ? error : new Error(String(error));
        options?.onError(reason);
        throw reason;
      }
    },
    push(chunk: PcmChunk): void {
      if (!stream || chunk.data.byteLength === 0) return;
      stream.append(chunk.data);
    },
    async stop(): Promise<void> {
      const active = stream;
      stream = null;
      if (active) await active.stop();
    },
    dispose(): void {
      options = null;
      const active = stream;
      stream = null;
      if (active) {
        void active.stop().catch(() => undefined);
      }
    },
  };

  return adapter;
}
