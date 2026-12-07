/// <reference types="node" />
/**
 * Static file serving for the exported Expo web build.
 *
 * The mobile app cannot run in a container, so the container serves this
 * static web export plus the companion proxy on one port. Everything here is
 * defensive: paths may never escape the configured root, malformed encodings
 * are rejected, and a failure while serving is turned into a plain 404 instead
 * of an unhandled rejection.
 */

import { statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** Resolved location of a static request inside an export root. */
export interface StaticPathResolution {
  /** Absolute path of the file to serve. */
  readonly filePath: string;
  /** True when the request fell back to the SPA entry point. */
  readonly isSpaFallback: boolean;
}

/** Options for {@link serveStatic}. */
export interface StaticOptions {
  /** Absolute export root (for example `/app/web`). */
  readonly root: string;
  /** Request pathname, already stripped of the query string. */
  readonly pathname: string;
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const DEFAULT_CONTENT_TYPE = "application/octet-stream";

/** Returns the content type for a file path by extension. */
export function contentType(filePath: string): string {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? DEFAULT_CONTENT_TYPE;
}

function isFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isInsideRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return (
    rel.length === 0 ||
    (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel))
  );
}

/**
 * Maps a request pathname onto a file inside `root`.
 *
 * Rules:
 * - `decodeURIComponent` failure, a NUL byte, or any `..` segment is rejected.
 * - `/` and directory-style paths map to `index.html`.
 * - A path with no extension whose file does not exist falls back to
 *   `index.html` (client-side routing).
 *
 * Returns `null` when the request must not be served. The caller maps `null`
 * to a 404 and never receives a path outside `root`.
 */
export function resolveStaticPath(
  root: string,
  pathname: string,
): StaticPathResolution | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  if (decoded.includes("\0")) {
    return null;
  }

  const segments = decoded
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment.length > 0);

  if (segments.some((segment) => segment === ".." || segment === ".")) {
    return null;
  }

  const rootResolved = resolve(root);
  const indexPath = join(rootResolved, "index.html");

  if (segments.length === 0) {
    return { filePath: indexPath, isSpaFallback: false };
  }

  const candidate = resolve(rootResolved, ...segments);
  if (!isInsideRoot(rootResolved, candidate)) {
    return null;
  }

  // A trailing slash means "directory", which is always the SPA entry point.
  if (/\/(?:\?.*)?$/.test(decoded)) {
    return { filePath: indexPath, isSpaFallback: true };
  }

  if (extname(candidate).length === 0 && !isFile(candidate)) {
    return { filePath: indexPath, isSpaFallback: true };
  }

  return { filePath: candidate, isSpaFallback: false };
}

function cacheControlFor(
  root: string,
  filePath: string,
  isSpaFallback: boolean,
): string {
  if (isSpaFallback || filePath.endsWith(`${sep}index.html`)) {
    return "no-cache";
  }
  const rel = relative(resolve(root), filePath).split(sep).join("/");
  if (rel.startsWith("_expo/static/") || rel.startsWith("assets/")) {
    return "public, max-age=31536000, immutable";
  }
  return "public, max-age=3600";
}

function sendText(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: string,
): void {
  const payload = `${body}\n`;
  res.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(payload);
}

/**
 * Serves a static file when possible.
 *
 * Returns `true` when a response (including a 404) was written, and `false`
 * when the caller should keep routing (non-GET/HEAD methods or a missing
 * root). Never throws.
 */
export async function serveStatic(
  req: IncomingMessage,
  res: ServerResponse,
  options: StaticOptions,
): Promise<boolean> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return false;
  }
  if (options.root.trim().length === 0) {
    return false;
  }

  try {
    const resolution = resolveStaticPath(options.root, options.pathname);
    if (resolution === null) {
      sendText(req, res, 404, "Not found");
      return true;
    }

    let fileStat: Awaited<ReturnType<typeof stat>>;
    try {
      fileStat = await stat(resolution.filePath);
    } catch {
      sendText(req, res, 404, "Not found");
      return true;
    }

    if (!fileStat.isFile()) {
      sendText(req, res, 404, "Not found");
      return true;
    }

    const body = await readFile(resolution.filePath);
    res.writeHead(200, {
      "content-type": contentType(resolution.filePath),
      "content-length": body.byteLength,
      "cache-control": cacheControlFor(
        options.root,
        resolution.filePath,
        resolution.isSpaFallback,
      ),
    });
    if (req.method === "HEAD") {
      res.end();
      return true;
    }
    res.end(body);
    return true;
  } catch {
    try {
      if (!res.headersSent) {
        sendText(req, res, 404, "Not found");
      } else {
        res.end();
      }
    } catch {
      // The socket is already gone; nothing left to do.
    }
    return true;
  }
}
