import { serveTeaching } from "./teaching-route";
import { serverGenerationPolicy } from "./generation-context";
/// <reference types="node" />
/**
 * node:http entry point for the companion proxy.
 *
 * Responsibilities: routing, a 2 MB JSON body limit, CORS for local dev and
 * mapping typed errors onto HTTP statuses. Transcript text is never logged.
 */

import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { loadConfig, type ServerConfig } from "./config";
import { ApiError, errorBody, MAX_TRANSCRIBE_AUDIO_BYTES } from "./contracts";
import { createCredentialStore } from "./credentials";
import {
  handleTranscribe,
  handleTranslate,
  type HandlerDeps,
  type ServerMode,
} from "./handlers";
import { OpenAiProvider, type CredentialTestTarget } from "./provider";
import { serveStatic } from "./static";

const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** A credential test only sends `{target}`, so keep its body tiny. */
const MAX_SETTINGS_TEST_BODY_BYTES = 4 * 1024;

/** Message returned when POST/DELETE /v1/settings lacks a valid token. */
export const SETTINGS_LOCKED_MESSAGE =
  "Settings are locked. Enter the admin token from the proxy logs (Settings → AI API → Admin token).";

type BodyRead =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: ApiError };

type BinaryBodyRead =
  | { readonly ok: true; readonly value: Buffer }
  | { readonly ok: false; readonly error: ApiError };

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function setCors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "content-type, x-language, x-consent, x-settings-token, x-recordit-request-id, x-recordit-chunk-index, x-recordit-chunk-count, x-recordit-timeout-ms",
  );
  res.setHeader("Access-Control-Max-Age", "86400");
  res.setHeader("Access-Control-Expose-Headers", "x-request-id");
}

function methodNotAllowed(res: ServerResponse, allow: string): void {
  res.setHeader("Allow", allow);
  sendJson(
    res,
    405,
    errorBody("method_not_allowed", `Use ${allow} for this path.`),
  );
}

function readJsonBody(
  req: IncomingMessage,
  maxBytes = MAX_BODY_BYTES,
  limitLabel = "2 MB",
): Promise<BodyRead> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    let settled = false;

    const settle = (result: BodyRead): void => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    req.on("data", (chunk: Buffer) => {
      if (tooLarge) {
        return;
      }
      size += chunk.length;
      if (size > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (tooLarge) {
        settle({
          ok: false,
          error: new ApiError(
            413,
            "payload_too_large",
            `Request body exceeds the ${limitLabel} limit.`,
          ),
        });
        return;
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      if (raw.trim().length === 0) {
        settle({
          ok: false,
          error: new ApiError(
            400,
            "invalid_json",
            "Request body must be a JSON object.",
          ),
        });
        return;
      }
      try {
        settle({ ok: true, value: JSON.parse(raw) });
      } catch {
        settle({
          ok: false,
          error: new ApiError(
            400,
            "invalid_json",
            "Request body is not valid JSON.",
          ),
        });
      }
    });

    req.on("error", () => {
      settle({
        ok: false,
        error: new ApiError(
          400,
          "invalid_body",
          "Could not read the request body.",
        ),
      });
    });
  });
}

function readBinaryBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<BinaryBodyRead> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    let settled = false;

    const settle = (result: BinaryBodyRead): void => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    req.on("data", (chunk: Buffer) => {
      if (tooLarge) {
        return;
      }
      size += chunk.length;
      if (size > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (tooLarge) {
        settle({
          ok: false,
          error: new ApiError(
            413,
            "payload_too_large",
            "Request body exceeds the 10 MB limit.",
          ),
        });
        return;
      }
      settle({ ok: true, value: Buffer.concat(chunks) });
    });

    req.on("error", () => {
      settle({
        ok: false,
        error: new ApiError(
          400,
          "invalid_body",
          "Could not read the request body.",
        ),
      });
    });
  });
}

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }
  return value ?? "";
}

function isSettingsAuthorized(
  req: IncomingMessage,
  settingsToken: string,
): boolean {
  const provided = headerValue(req.headers["x-settings-token"]).trim();
  return provided.length > 0 && provided === settingsToken;
}

function sendSettingsLocked(res: ServerResponse): void {
  sendJson(res, 401, errorBody("settings_locked", SETTINGS_LOCKED_MESSAGE));
}

type CredentialTestParse =
  | { readonly ok: true; readonly target: CredentialTestTarget }
  | { readonly ok: false; readonly details: readonly string[] };

/** Validates the tiny POST /v1/settings/test body. */
function parseCredentialTestBody(body: unknown): CredentialTestParse {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, details: ["body: expected object"] };
  }

  const record = body as Record<string, unknown>;
  const details: string[] = [];
  for (const key of Object.keys(record)) {
    if (key !== "target") {
      details.push(`${key}: unknown field`);
    }
  }

  const target = record.target;
  if (target === undefined) {
    details.push("target: missing required field");
  } else if (target !== "chat" && target !== "transcription") {
    details.push('target: expected "chat" or "transcription"');
  }

  if (details.length > 0) {
    return { ok: false, details };
  }
  return { ok: true, target: target as CredentialTestTarget };
}

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HandlerDeps,
  settingsToken: string,
): Promise<void> {
  setCors(res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", "http://localhost");
  const pathname = url.pathname;

  // The exported web build is served on the same port, but only for routes
  // that are not part of the proxy API. A missing web root keeps the old JSON
  // 404 behaviour for every unknown path.
  const isApiPath = pathname === "/health" || pathname.startsWith("/v1/");
  if (!isApiPath && (req.method === "GET" || req.method === "HEAD")) {
    const handled = await serveStatic(req, res, {
      root: deps.webRoot ?? "",
      pathname,
    });
    if (handled) {
      return;
    }
  }

  if (pathname === "/health") {
    if (req.method !== "GET") {
      methodNotAllowed(res, "GET");
      return;
    }
    sendJson(res, 200, {
      ok: true,
      mode: deps.getMode(),
      generationPolicy: serverGenerationPolicy(),
    });
    return;
  }

  if (pathname === "/v1/study-pack/config") {
    if (req.method !== "GET") {
      methodNotAllowed(res, "GET");
      return;
    }
    sendJson(res, 200, serverGenerationPolicy());
    return;
  }

  if (pathname === "/v1/settings") {
    if (req.method === "GET") {
      sendJson(res, 200, deps.credentials.publicView());
      return;
    }

    if (req.method === "DELETE" || req.method === "POST") {
      if (!isSettingsAuthorized(req, settingsToken)) {
        sendSettingsLocked(res);
        return;
      }
    }

    if (req.method === "DELETE") {
      deps.credentials.clear();
      sendJson(res, 200, deps.credentials.publicView());
      return;
    }

    if (req.method === "POST") {
      const read = await readJsonBody(req);
      if (!read.ok) {
        sendJson(res, read.error.status, read.error.toBody());
        return;
      }
      try {
        const current = deps.credentials.get();
        deps.credentials.set(
          typeof read.value === "object" &&
            read.value !== null &&
            !Array.isArray(read.value)
            ? {
                apiKey: current.apiKey,
                transcriptionApiKey: current.transcriptionApiKey,
                ...read.value,
              }
            : read.value,
        );
      } catch (error) {
        if (error instanceof ApiError) {
          sendJson(res, error.status, error.toBody());
        } else {
          sendJson(
            res,
            500,
            errorBody(
              "internal_error",
              "The server failed to process the request.",
            ),
          );
        }
        return;
      }
      sendJson(res, 200, deps.credentials.publicView());
      return;
    }

    methodNotAllowed(res, "GET,POST,DELETE");
    return;
  }

  if (pathname === "/v1/settings/test") {
    if (req.method !== "POST") {
      methodNotAllowed(res, "POST");
      return;
    }

    // Same admin gate as the mutating settings routes: the endpoint uses the
    // saved key, so an unauthenticated caller must never reach the provider.
    if (!isSettingsAuthorized(req, settingsToken)) {
      sendSettingsLocked(res);
      return;
    }

    const read = await readJsonBody(req, MAX_SETTINGS_TEST_BODY_BYTES, "4 KB");
    if (!read.ok) {
      sendJson(res, read.error.status, read.error.toBody());
      return;
    }

    const parsed = parseCredentialTestBody(read.value);
    if (!parsed.ok) {
      sendJson(
        res,
        400,
        errorBody(
          "validation_error",
          "Invalid credential test request.",
          parsed.details,
        ),
      );
      return;
    }

    try {
      const result = await deps.provider.testCredentials(parsed.target);
      sendJson(res, 200, result);
    } catch (error) {
      if (error instanceof ApiError) {
        sendJson(res, error.status, error.toBody());
      } else {
        sendJson(
          res,
          500,
          errorBody(
            "internal_error",
            "The server failed to process the request.",
          ),
        );
      }
    }
    return;
  }

  if (pathname === "/v1/transcribe") {
    if (req.method !== "POST") {
      methodNotAllowed(res, "POST");
      return;
    }
    const language = headerValue(req.headers["x-language"])
      .trim()
      .toLowerCase();
    const consentHeader = headerValue(req.headers["x-consent"])
      .trim()
      .toLowerCase();
    // Parameters stay in place: the handler validates the `rate` of raw PCM.
    const contentType = headerValue(req.headers["content-type"]);
    const read = await readBinaryBody(req, MAX_TRANSCRIBE_AUDIO_BYTES);
    if (!read.ok) {
      sendJson(res, read.error.status, read.error.toBody());
      return;
    }
    const result = await handleTranscribe(
      {
        audio: read.value,
        mimeType: contentType,
        language,
        consent: consentHeader === "true",
      },
      deps,
    );
    sendJson(res, result.status, result.body);
    return;
  }

  if (
    pathname === "/v1/study-pack/v3" ||
    pathname === "/v1/study-pack/v3/merge"
  ) {
    if (req.method !== "POST") {
      methodNotAllowed(res, "POST");
      return;
    }
    const read = await readJsonBody(req);
    if (!read.ok) {
      sendJson(res, read.error.status, read.error.toBody());
      return;
    }
    await serveTeaching(
      req,
      res,
      read.value,
      deps,
      pathname.endsWith("/merge"),
    );
    return;
  }
  if (pathname === "/v1/study-pack" || pathname === "/v1/study-pack/merge") {
    sendJson(res, 410, errorBody("study_pack_version_retired",
      "Use /v1/study-pack/v3 and /v1/study-pack/v3/merge. Cloud study packs now use LecturePack JSON v3."));
    return;
  }

  if (pathname === "/v1/translate") {
    if (req.method !== "POST") {
      methodNotAllowed(res, "POST");
      return;
    }
    const read = await readJsonBody(req);
    if (!read.ok) {
      sendJson(res, read.error.status, read.error.toBody());
      return;
    }
    const result = await handleTranslate(read.value, deps);
    sendJson(res, result.status, result.body);
    return;
  }

  sendJson(res, 404, errorBody("not_found", "No route matches this path."));
}

/** Creates the configured HTTP server without starting it. */
export function createBingyanServer(config: ServerConfig): Server {
  const credentials = createCredentialStore({
    apiKey: config.openaiApiKey,
    baseUrl: config.openaiBaseUrl,
    chatModel: config.openaiModel,
    transcribeModel: config.transcribeModel,
    // The OPENAI_* environment always means the full OpenAI provider; a
    // runtime POST /v1/settings can override it with provider: "generic".
    provider: "openai",
  });

  // A key entered in Settings always enables live mode. With no runtime key,
  // STUB_MODE (and the absence of an env key) decides as before.
  const getMode = (): ServerMode =>
    credentials.get().source === "runtime"
      ? "live"
      : config.stubMode
        ? "stub"
        : "live";

  const deps: HandlerDeps = {
    credentials,
    getMode,
    provider: new OpenAiProvider(credentials),
    ...(config.webRoot !== undefined ? { webRoot: config.webRoot } : {}),
  };

  return createServer((req, res) => {
    void route(req, res, deps, config.settingsToken).catch(() => {
      if (!res.headersSent) {
        sendJson(
          res,
          500,
          errorBody(
            "internal_error",
            "The server failed to process the request.",
          ),
        );
      } else {
        res.end();
      }
    });
  });
}

if (require.main === module) {
  const config = loadConfig();
  const mode: ServerMode = config.stubMode ? "stub" : "live";
  const server = createBingyanServer(config);

  // Log the admin token exactly once. A generated token is the only way to
  // unlock Settings → AI API after a restart; an env-provided token is never
  // echoed (the operator already has it).
  if (config.settingsTokenSource === "generated") {
    console.log(`[server] settings token: ${config.settingsToken}`);
  } else {
    console.log("[server] SETTINGS_TOKEN is set");
  }

  server.on("error", (error: Error) => {
    // Message only: never log request payloads or secrets.
    console.error(`[server] failed to start: ${error.message}`);
    process.exitCode = 1;
  });

  server.listen(config.port, () => {
    console.log(
      `[server] listening on http://localhost:${config.port} (mode: ${mode})`,
    );
  });
}
