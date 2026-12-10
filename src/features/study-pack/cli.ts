/// <reference types="node" />
/**
 * Debug command that runs the study-pack Skill on a saved transcript.
 *
 * `npm run pack:extract -- <transcript.json> [--local]` reads a transcript
 * file shaped like the body of POST /v1/study-pack, a `session` and its
 * `segments`, and prints one LecturePack JSON v2 document. Running the
 * command is the operator's own request, so it carries the cloud summary
 * consent itself.
 *
 * `--local` builds the pack with the on-device extractive provider of the
 * app: deterministic and offline. The default, cloud mode, sends the
 * transcript to the configured chat model with the extraction instructions
 * of the Skill, the way the proxy does for one part of a lecture.
 *
 * The command never throws. It reports a failure as the text to print, with
 * exit code 1, and replaces the configured API key with `[redacted]` in
 * everything it returns.
 */

import { readFile } from "node:fs/promises";

import {
  serializeLecturePackV2,
  type LecturePackV2,
} from "../../domain/lecturepack-v2";
import type { Segment, Session } from "../../domain/types";
import { loadConfig } from "../../server/config";
import { createCredentialStore } from "../../server/credentials";
import {
  ApiError,
  validateStudyPackBody,
  type StudyPackSegmentInput,
  type StudyPackSessionInput,
} from "../../server/contracts";
import { OpenAiProvider } from "../../server/provider";
import { LocalExtractiveProvider } from "./local-extractive";
import type { ProviderContext, TranscriptChunk } from "./types";

/** Provider the command runs on the transcript. */
export type PackExtractMode = "local" | "cloud";

/** A parsed command line: the transcript file and the provider to run. */
export type PackExtractArgs =
  | { readonly filePath: string; readonly mode: PackExtractMode }
  | { readonly error: string };

/** Options of `runPackExtract`. */
export interface PackExtractOptions {
  /** Transcript file to read. */
  readonly filePath: string;
  /** Provider that builds the pack. */
  readonly mode: PackExtractMode;
  /** Environment cloud mode reads its settings from; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
  /** Fetch cloud mode sends its request with; defaults to the global `fetch`. */
  readonly fetchImpl?: typeof fetch;
  /** Reads a file to text; defaults to `node:fs/promises`. */
  readonly readFile?: (path: string) => Promise<string>;
}

/** Outcome of `runPackExtract`: the text to print and the code to exit with. */
export interface PackExtractResult {
  /** True when a pack was built. */
  readonly ok: boolean;
  /** The serialized pack, or the reason there is none. */
  readonly output: string;
  /** 0 for a pack, 1 for any failure. */
  readonly exitCode: number;
  /** The pack that was built, when there is one. */
  readonly pack?: LecturePackV2;
}

/** How the command is invoked; printed after a usage error. */
export const PACK_EXTRACT_USAGE =
  "Usage: npm run pack:extract -- <transcript.json> [--local]";

/** Printed when cloud mode has no API key to send. */
const MISSING_KEY_OUTPUT =
  "Set OPENAI_API_KEY to run the cloud Skill, or use --local.";

/**
 * Most characters of transcript text the app sends in one request. A longer
 * transcript is split into parts whose packs are then merged; this command
 * always sends the whole transcript in one request.
 */
const SINGLE_REQUEST_MAX_CHARS = 14_000;

/**
 * Parses the command line. The first argument that is not a flag is the
 * transcript file and `--local` selects the on-device provider. `--help`, an
 * unknown flag, a missing file and a second file give a usage error.
 */
export function parsePackExtractArgs(args: readonly string[]): PackExtractArgs {
  let filePath: string | undefined;
  let local = false;

  for (const arg of args) {
    if (arg === "--local") {
      local = true;
    } else if (arg === "--help" || arg === "-h") {
      return { error: "Run the study-pack Skill on a saved transcript." };
    } else if (arg.startsWith("-")) {
      return { error: `Unknown flag: ${arg}` };
    } else if (filePath === undefined) {
      filePath = arg;
    } else {
      return { error: `Unexpected argument: ${arg}` };
    }
  }

  return filePath === undefined
    ? { error: "Missing transcript file." }
    : { filePath, mode: local ? "local" : "cloud" };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The text that reports `error`: `code: message` for an API error. */
function failureOutput(error: unknown): string {
  if (error instanceof ApiError) {
    return [`${error.code}: ${error.message}`, ...(error.details ?? [])].join(
      "\n",
    );
  }
  return messageOf(error);
}

/** Replaces every occurrence of `secret` with a fixed marker. */
function redact(text: string, secret: string | undefined): string {
  return secret === undefined || secret.length === 0
    ? text
    : text.split(secret).join("[redacted]");
}

/**
 * Runs `run` with the global `fetch` replaced by `fetchImpl`.
 *
 * The live provider calls the global `fetch`, so a caller that injects a
 * fake lends it the global for the length of the request. The original is
 * always put back.
 */
async function withFetch<T>(
  fetchImpl: typeof fetch | undefined,
  run: () => Promise<T>,
): Promise<T> {
  if (fetchImpl === undefined) {
    return run();
  }
  const globals = globalThis as { fetch: typeof fetch };
  const original = globals.fetch;
  globals.fetch = fetchImpl;
  try {
    return await run();
  } finally {
    globals.fetch = original;
  }
}

/** The transcript's session header, as the study-pack pipeline stores it. */
function toDomainSession(session: StudyPackSessionInput): Session {
  return {
    id: session.id,
    ...(session.title !== undefined ? { title: session.title } : {}),
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    durationMs: session.durationMs,
    // A transcript is only extracted once its lecture has ended, and nothing
    // is stored for it afterwards: this command only prints the pack.
    status: "stopped",
    packStatus: "none",
    platform: session.platform,
    asrEngine: session.asrEngine,
    ...(session.sourceLanguage !== undefined
      ? { sourceLanguage: session.sourceLanguage }
      : {}),
    targetLanguage: session.targetLanguage,
  };
}

/** The whole transcript as the one chunk the on-device provider extracts. */
function wholeTranscriptChunk(
  sessionId: string,
  segments: readonly StudyPackSegmentInput[],
): TranscriptChunk {
  // A saved transcript does not say which engine produced a segment, so the
  // segments carry the same placeholder source the pipeline uses when it
  // rebuilds them from their ids.
  const domainSegments: Segment[] = segments.map((segment) => ({
    id: segment.id,
    sessionId,
    index: segment.index,
    startMs: segment.startMs,
    endMs: segment.endMs,
    zh: segment.zh,
    confidence: segment.confidence,
    source: "mock",
    isFinal: true,
  }));

  return {
    index: 0,
    segmentIds: domainSegments.map((segment) => segment.id),
    startMs: domainSegments[0].startMs,
    endMs: domainSegments[domainSegments.length - 1].endMs,
    text: domainSegments.map((segment) => segment.zh).join("\n"),
    segments: domainSegments,
  };
}

/** What the on-device provider needs to know about the lecture. */
function providerContext(session: StudyPackSessionInput): ProviderContext {
  const language = session.sourceLanguage ?? "zh";
  return {
    session: toDomainSession(session),
    language,
    sourceLanguage: language,
    targetLanguage: session.targetLanguage,
  };
}

/**
 * Runs the study-pack Skill on the transcript file of `options` and returns
 * what to print and which exit code to end with; it never throws.
 *
 * The transcript is validated like the body of POST /v1/study-pack. Local
 * mode extracts one pack from the whole transcript on device. Cloud mode
 * sends the whole transcript in one request to the configured chat model.
 */
export async function runPackExtract(
  options: PackExtractOptions,
): Promise<PackExtractResult> {
  // Read once: cloud mode sends the key, and every line printed goes through
  // `redact` so the key can never appear in the output.
  const config = loadConfig(options.env ?? process.env);
  const apiKey = config.openaiApiKey;

  const succeed = (output: string, pack: LecturePackV2): PackExtractResult => ({
    ok: true,
    output: redact(output, apiKey),
    exitCode: 0,
    pack,
  });
  const fail = (output: string): PackExtractResult => ({
    ok: false,
    output: redact(output, apiKey),
    exitCode: 1,
  });

  const readText =
    options.readFile ??
    ((path: string): Promise<string> => readFile(path, "utf8"));

  let raw: string;
  try {
    raw = await readText(options.filePath);
  } catch (error: unknown) {
    return fail(messageOf(error));
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(`invalid_json: ${options.filePath} is not valid JSON.`);
  }
  if (!isRecord(body)) {
    return fail(
      `validation_error: ${options.filePath} must be a JSON object with "session" and "segments".`,
    );
  }

  const validation = validateStudyPackBody({
    session: body.session,
    segments: body.segments,
    consent: { cloudSummary: true },
  });
  if (!validation.ok) {
    return fail(
      [
        `${validation.code}: ${options.filePath} is not a valid study-pack transcript.`,
        ...validation.errors,
      ].join("\n"),
    );
  }
  const { session, segments } = validation.value;

  if (options.mode === "local") {
    try {
      const pack = await new LocalExtractiveProvider().mapChunk(
        wholeTranscriptChunk(session.id, segments),
        providerContext(session),
      );
      return succeed(serializeLecturePackV2(pack), pack);
    } catch (error: unknown) {
      return fail(failureOutput(error));
    }
  }

  if (apiKey === undefined) {
    return fail(MISSING_KEY_OUTPUT);
  }

  const characters = segments.reduce(
    (total, segment) => total + segment.zh.length,
    0,
  );
  const note =
    characters > SINGLE_REQUEST_MAX_CHARS
      ? `Note: this transcript has ${characters} characters; the app splits longer transcripts into parts, this command sends one request.\n`
      : "";
  const provider = new OpenAiProvider(
    createCredentialStore({
      apiKey,
      baseUrl: config.openaiBaseUrl,
      chatModel: config.openaiModel,
      transcribeModel: config.transcribeModel,
      provider: "openai",
    }),
  );

  try {
    const pack = await withFetch(options.fetchImpl, () =>
      provider.studyPack({ session, segments, consent: { cloudSummary: true } }),
    );
    return succeed(`${note}${serializeLecturePackV2(pack)}`, pack);
  } catch (error: unknown) {
    return fail(`${note}${failureOutput(error)}`);
  }
}
