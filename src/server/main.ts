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
import {
  ApiError,
  errorBody,
  MAX_TRANSCRIBE_AUDIO_BYTES,
} from "./contracts";
import {
  handleStudyPack,
  handleTranscribe,
  handleTranslate,
  type HandlerDeps,
  type ServerMode,
} from "./handlers";
import { OpenAiProvider } from "./provider";
import { serveStatic } from "./static";

const MAX_BODY_BYTES = 2 * 1024 * 1024;

type BodyRead =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: ApiError };

type BinaryBodyRead =
  | { readonly ok: true; readonly value: Buffer }
  | { readonly ok: false; readonly error: ApiError };

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function setCors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "content-type, x-language, x-consent",
  );
  res.setHeader("Access-Control-Max-Age", "86400");
}

function methodNotAllowed(res: ServerResponse, allow: string): void {
  res.setHeader("Allow", allow);
  sendJson(
    res,
    405,
    errorBody("method_not_allowed", `Use ${allow} for this path.`),
  );
}

function readJsonBody(req: IncomingMessage): Promise<BodyRead> {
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
      if (size > MAX_BODY_BYTES) {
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
            "Request body exceeds the 2 MB limit.",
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

async function route(
  req: IncomingMessage,
  res: ServerResponse,
  deps: HandlerDeps,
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
    sendJson(res, 200, { ok: true, mode: deps.mode });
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
    const mimeType = headerValue(req.headers["content-type"])
      .split(";")[0]
      .trim()
      .toLowerCase();
    const read = await readBinaryBody(req, MAX_TRANSCRIBE_AUDIO_BYTES);
    if (!read.ok) {
      sendJson(res, read.error.status, read.error.toBody());
      return;
    }
    const result = await handleTranscribe(
      {
        audio: read.value,
        mimeType,
        language,
        consent: consentHeader === "true",
      },
      deps,
    );
    sendJson(res, result.status, result.body);
    return;
  }

  if (pathname === "/v1/translate" || pathname === "/v1/study-pack") {
    if (req.method !== "POST") {
      methodNotAllowed(res, "POST");
      return;
    }
    const read = await readJsonBody(req);
    if (!read.ok) {
      sendJson(res, read.error.status, read.error.toBody());
      return;
    }
    const result =
      pathname === "/v1/translate"
        ? await handleTranslate(read.value, deps)
        : await handleStudyPack(read.value, deps);
    sendJson(res, result.status, result.body);
    return;
  }

  sendJson(
    res,
    404,
    errorBody("not_found", "No route matches this path."),
  );
}

/** Creates the configured HTTP server without starting it. */
export function createBingyanServer(config: ServerConfig): Server {
  const mode: ServerMode = config.stubMode ? "stub" : "live";
  const deps: HandlerDeps = {
    mode,
    provider: new OpenAiProvider(config),
    ...(config.webRoot !== undefined ? { webRoot: config.webRoot } : {}),
  };

  return createServer((req, res) => {
    void route(req, res, deps).catch(() => {
      if (!res.headersSent) {
        sendJson(
          res,
          500,
          errorBody("internal_error", "The server failed to process the request."),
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
