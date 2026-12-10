/** Public surface of the post-class study pack feature. */

export type {
  ChunkStore,
  PipelineProgress,
  PipelineResult,
  ProviderContext,
  ReduceContext,
  StudyPackErrorCode,
  StudyPackGenerator,
  StudyPackProvider,
  TranscriptChunk,
} from "./types";
export { StudyPackPipelineError } from "./types";

export { chunkTranscript, DuplicateSegmentError } from "./chunker";
export type { ChunkOptions } from "./chunker";

export { mergePacks } from "./merge";

export { LocalExtractiveProvider } from "./local-extractive";

export { CloudStudyPackProvider } from "./cloud-provider";
export type { CloudStudyPackOptions } from "./cloud-provider";

export { MemoryChunkStore } from "./memory-chunk-store";

export {
  computeIdempotencyKey,
  computePayloadHash,
  runStudyPackJob,
} from "./job-runner";
export type {
  RunStudyPackJobOptions,
  StudyPackConsent,
} from "./job-runner";
