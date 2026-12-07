/**
 * Deterministic mock ASR adapters.
 *
 * `createMockAsrAdapter` replays a script as the caller pushes audio chunks.
 * No timers run when `delayMs` is 0 (the default), which keeps the unit tests
 * and the domain integration fully deterministic.
 */

import type { PcmChunk } from "../recorder/types";
import type {
  AsrAdapter,
  AsrCapabilities,
  AsrSource,
  AsrStartOptions,
  RawSegment,
} from "./types";

export interface MockScriptEntry {
  readonly startMs: number;
  readonly endMs: number;
  readonly text: string;
  readonly confidence: number;
}

export interface MockAsrOptions {
  /** Optional real-time pacing. Defaults to 0 so tests never wait. */
  readonly delayMs?: number;
}

export interface ScriptedFixture {
  readonly segments: readonly MockScriptEntry[];
  readonly delayMs?: number;
}

function chunkDurationMs(chunk: PcmChunk): number {
  if (chunk.data.byteLength === 0) return 0;
  // 16-bit mono PCM: two bytes per sample.
  return (chunk.data.byteLength / 2 / chunk.sampleRate) * 1000;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function toRaw(entry: MockScriptEntry, isFinal: boolean): RawSegment {
  return {
    startMs: entry.startMs,
    endMs: entry.endMs,
    text: entry.text,
    confidence: entry.confidence,
    isFinal,
  };
}

/** Create an adapter that replays `script` as pushed audio crosses each endMs. */
export function createMockAsrAdapter(
  script: readonly MockScriptEntry[],
  options: MockAsrOptions = {},
): AsrAdapter {
  const delayMs = options.delayMs ?? 0;
  const ordered = [...script].sort((left, right) => {
    if (left.endMs !== right.endMs) return left.endMs - right.endMs;
    return left.startMs - right.startMs;
  });

  let startOptions: AsrStartOptions | null = null;
  let nextIndex = 0;
  const source: AsrSource = "mock";

  const emitCrossed = (nowMs: number): void => {
    if (!startOptions) return;
    while (nextIndex < ordered.length) {
      const entry = ordered[nextIndex]!;
      if (entry.endMs > nowMs) break;
      startOptions.onPartial(toRaw(entry, false));
      startOptions.onFinal(toRaw(entry, true));
      nextIndex += 1;
    }
  };

  const adapter: AsrAdapter = {
    name: "mock",
    source,
    capabilities(): AsrCapabilities {
      return {
        interim: true,
        continuous: true,
        onDevice: true,
        language: "zh",
      };
    },
    async start(optionsArg: AsrStartOptions): Promise<void> {
      startOptions = optionsArg;
      nextIndex = 0;
    },
    async push(chunk: PcmChunk): Promise<void> {
      if (delayMs > 0) await sleep(delayMs);
      emitCrossed(chunk.startMs + chunkDurationMs(chunk));
    },
    async stop(): Promise<void> {
      // Remaining entries stay un-emitted: the script is driven by audio time.
    },
    dispose(): void {
      startOptions = null;
      nextIndex = 0;
    },
  };

  return adapter;
}

/** Demo helper: accepts either a bare script or a `{ segments, delayMs }` fixture. */
export function createScriptedAdapter(
  fixture: readonly MockScriptEntry[] | ScriptedFixture,
): AsrAdapter {
  if ("segments" in fixture) {
    return createMockAsrAdapter(fixture.segments, {
      delayMs: fixture.delayMs ?? 0,
    });
  }
  return createMockAsrAdapter(fixture);
}
