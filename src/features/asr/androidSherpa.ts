/**
 * Android adapter backed by `react-native-sherpa-onnx`.
 *
 * The native package is imported lazily. A streaming (online) Chinese model is
 * configured from `options.modelPath`; when omitted a conventional asset path
 * is used. PCM chunks are converted from signed 16-bit little-endian bytes to
 * the float samples the sherpa streaming stream expects.
 */

import type { PcmChunk } from "../recorder/types";
import type {
  AsrAdapter,
  AsrCapabilities,
  AsrLanguage,
  AsrStartOptions,
} from "./types";

export interface SherpaModelPath {
  readonly type: "asset" | "file" | "auto";
  readonly path: string;
}

export type SherpaOnlineModelType =
  | "transducer"
  | "paraformer"
  | "zipformer2_ctc"
  | "nemo_ctc"
  | "tone_ctc"
  | "auto";

export interface AndroidSherpaOptions {
  /** Model location; defaults to a streaming Chinese zipformer asset. */
  readonly modelPath?: SherpaModelPath;
  /** Per-language model overrides, keyed by source language. */
  readonly models?: Partial<Record<AsrLanguage, SherpaModelPath>>;
  readonly modelType?: SherpaOnlineModelType;
  readonly decodingMethod?: "greedy_search" | "modified_beam_search";
  readonly numThreads?: number;
  readonly provider?: string;
}

interface SherpaStreamingResult {
  readonly text: string;
  readonly tokens: readonly string[];
  readonly timestamps: readonly number[];
}

interface SherpaChunkResult {
  readonly result: SherpaStreamingResult;
  readonly isEndpoint: boolean;
}

interface SherpaStream {
  processAudioChunk(
    samples: readonly number[] | Float32Array,
    sampleRate: number,
  ): Promise<SherpaChunkResult>;
  reset(): Promise<void>;
  release(): Promise<void>;
}

interface SherpaEngine {
  createStream(): Promise<SherpaStream>;
  destroy(): Promise<void>;
}

interface StreamInitOptions {
  readonly modelPath: SherpaModelPath;
  readonly modelType: SherpaOnlineModelType;
  readonly enableEndpoint?: boolean;
  readonly decodingMethod?: "greedy_search" | "modified_beam_search";
  readonly numThreads?: number;
  readonly provider?: string;
}

interface SherpaSttModule {
  createStreamingSTT(options: StreamInitOptions): Promise<SherpaEngine>;
}

const DEFAULT_MODEL: SherpaModelPath = {
  type: "asset",
  path: "models/sherpa-onnx-streaming-zipformer-zh",
};

const DEFAULT_ENGLISH_MODEL: SherpaModelPath = {
  type: "asset",
  path: "models/sherpa-onnx-streaming-zipformer-en",
};

function resolveModelPath(
  language: AsrLanguage,
  options: AndroidSherpaOptions,
): SherpaModelPath {
  return (
    options.modelPath ??
    options.models?.[language] ??
    (language === "en" ? DEFAULT_ENGLISH_MODEL : DEFAULT_MODEL)
  );
}

function pcm16ToFloat32(data: Uint8Array): Float32Array {
  const sampleCount = Math.floor(data.byteLength / 2);
  const samples = new Float32Array(sampleCount);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let index = 0; index < sampleCount; index += 1) {
    samples[index] = view.getInt16(index * 2, true) / 32768;
  }
  return samples;
}

function chunkDurationMs(chunk: PcmChunk): number {
  return (chunk.data.byteLength / 2 / chunk.sampleRate) * 1000;
}

async function loadSherpaModule(): Promise<SherpaSttModule> {
  const module = (await import("react-native-sherpa-onnx/stt")) as unknown as
    | SherpaSttModule
    | { readonly default?: SherpaSttModule };
  const stt =
    "createStreamingSTT" in module ? module : (module.default as SherpaSttModule);
  if (!stt || typeof stt.createStreamingSTT !== "function") {
    throw new Error(
      "react-native-sherpa-onnx/stt does not export createStreamingSTT",
    );
  }
  return stt;
}

/** Create the Android sherpa-onnx streaming adapter. */
export function createAndroidSherpaAdapter(
  options: AndroidSherpaOptions = {},
): AsrAdapter {
  let startOptions: AsrStartOptions | null = null;
  let engine: SherpaEngine | null = null;
  let stream: SherpaStream | null = null;
  let segmentStartMs = 0;
  let lastPartial = "";

  const initOptions: StreamInitOptions = {
    modelPath: options.modelPath ?? DEFAULT_MODEL,
    modelType: options.modelType ?? "auto",
    enableEndpoint: true,
    decodingMethod: options.decodingMethod ?? "greedy_search",
  };
  if (options.numThreads !== undefined) {
    (initOptions as { numThreads?: number }).numThreads = options.numThreads;
  }
  if (options.provider !== undefined) {
    (initOptions as { provider?: string }).provider = options.provider;
  }

  const resetSegment = (endMs: number): void => {
    segmentStartMs = endMs;
    lastPartial = "";
  };

  const adapter: AsrAdapter = {
    name: "android-sherpa-onnx-streaming",
    source: "on_device",
    capabilities(): AsrCapabilities {
      return {
        interim: true,
        continuous: true,
        onDevice: true,
        language: "zh",
      };
    },
    async start(startOptionsArg: AsrStartOptions): Promise<void> {
      startOptions = startOptionsArg;
      const language = startOptionsArg.language ?? "zh";
      const modelPath = resolveModelPath(language, options);
      const configuredModel =
        options.modelPath ?? options.models?.[language];
      try {
        const stt = await loadSherpaModule();
        engine = await stt.createStreamingSTT({ ...initOptions, modelPath });
        stream = await engine.createStream();
        segmentStartMs = 0;
        lastPartial = "";
      } catch (error) {
        const detail =
          error instanceof Error ? error.message : String(error);
        const reason =
          language === "en" && configuredModel === undefined
            ? new Error(
                `English ASR model is unavailable at "${modelPath.path}". ` +
                  "Add the asset or pass AndroidSherpaOptions.models.en or " +
                  `AndroidSherpaOptions.modelPath. ${detail}`,
              )
            : new Error(detail);
        startOptions?.onError(reason);
        throw reason;
      }
    },
    async push(chunk: PcmChunk): Promise<void> {
      if (!stream || !startOptions || chunk.data.byteLength === 0) return;
      const samples = pcm16ToFloat32(chunk.data);
      if (samples.length === 0) return;
      const { result, isEndpoint } = await stream.processAudioChunk(
        samples,
        chunk.sampleRate,
      );
      const endMs = chunk.startMs + chunkDurationMs(chunk);
      const text = result.text.trim();

      if (text && text !== lastPartial) {
        lastPartial = text;
        startOptions.onPartial({
          startMs: segmentStartMs,
          endMs: Math.max(segmentStartMs + 1, endMs),
          text,
          confidence: 0.5,
          isFinal: false,
        });
      }

      if (isEndpoint) {
        if (text) {
          startOptions.onFinal({
            startMs: segmentStartMs,
            endMs: Math.max(segmentStartMs + 1, endMs),
            text,
            confidence: 0.9,
            isFinal: true,
          });
        }
        await stream.reset();
        resetSegment(Math.max(segmentStartMs + 1, endMs));
      }
    },
    async stop(): Promise<void> {
      const activeStream = stream;
      const activeEngine = engine;
      stream = null;
      engine = null;
      if (activeStream) {
        try {
          await activeStream.release();
        } catch {
          // Releasing a stopped native stream is best-effort.
        }
      }
      if (activeEngine) {
        try {
          await activeEngine.destroy();
        } catch {
          // Destroying a stopped native engine is best-effort.
        }
      }
    },
    dispose(): void {
      const activeStream = stream;
      const activeEngine = engine;
      stream = null;
      engine = null;
      startOptions = null;
      if (activeStream) {
        void activeStream.release().catch(() => undefined);
      }
      if (activeEngine) {
        void activeEngine.destroy().catch(() => undefined);
      }
    },
  };

  return adapter;
}
