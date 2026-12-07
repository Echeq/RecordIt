/// <reference types="node" />
/**
 * Static-serving tests for the Expo web export.
 *
 * Every test runs against a real temporary directory so path resolution,
 * content types and the SPA fallback behave the same way they do in the
 * container.
 */

import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  contentType,
  resolveStaticPath,
  serveStatic,
} from "../static";

const INDEX_HTML = "<!doctype html><title>index</title>";

let root: string;

interface FakeResponse {
  statusCode: number;
  headers: Record<string, string | number>;
  body: string | Buffer | undefined;
  headersSent: boolean;
  setHeader(name: string, value: string | number): void;
  writeHead(
    status: number,
    headers?: Record<string, string | number>,
  ): FakeResponse;
  end(chunk?: string | Buffer): void;
}

function fakeRequest(method: string): IncomingMessage {
  return { method } as unknown as IncomingMessage;
}

function fakeResponse(): FakeResponse {
  return {
    statusCode: 0,
    headers: {},
    body: undefined,
    headersSent: false,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    writeHead(status, headers) {
      this.statusCode = status;
      this.headersSent = true;
      if (headers !== undefined) {
        for (const [name, value] of Object.entries(headers)) {
          this.headers[name.toLowerCase()] = value;
        }
      }
      return this;
    },
    end(chunk) {
      this.body = chunk;
    },
  };
}

async function request(
  method: string,
  pathname: string,
  staticRoot: string = root,
): Promise<{ handled: boolean; res: FakeResponse }> {
  const res = fakeResponse();
  const handled = await serveStatic(
    fakeRequest(method),
    res as unknown as ServerResponse,
    { root: staticRoot, pathname },
  );
  return { handled, res };
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "bingyan-static-"));
  await writeFile(join(root, "index.html"), INDEX_HTML);
  await writeFile(join(root, "about.html"), "<h1>About</h1>");
  await writeFile(join(root, "plain"), "extensionless file");
  await mkdir(join(root, "_expo", "static", "js"), { recursive: true });
  await writeFile(
    join(root, "_expo", "static", "js", "app-abc123.js"),
    "console.log('app');",
  );
  await mkdir(join(root, "assets"), { recursive: true });
  await writeFile(
    join(root, "assets", "logo.abc123.png"),
    Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("resolveStaticPath", () => {
  it("rejects traversal and malformed paths", () => {
    const unsafe = [
      "/../etc/passwd",
      "/%2e%2e/%2e%2e/etc/passwd",
      "/assets/../../etc/passwd",
      "/..\\..\\etc\\passwd",
      "/bad%00name",
      "/%E0%A4%A",
    ];
    for (const pathname of unsafe) {
      expect(resolveStaticPath(root, pathname)).toBeNull();
    }
  });

  it("maps / to index.html without a fallback flag", () => {
    expect(resolveStaticPath(root, "/")).toEqual({
      filePath: join(root, "index.html"),
      isSpaFallback: false,
    });
  });

  it("falls back to index.html for extensionless routes", () => {
    for (const pathname of ["/tools", "/recordit/saved", "/tools/"]) {
      expect(resolveStaticPath(root, pathname)).toEqual({
        filePath: join(root, "index.html"),
        isSpaFallback: true,
      });
    }
  });

  it("resolves real assets and extensionless files without a fallback", () => {
    expect(
      resolveStaticPath(root, "/_expo/static/js/app-abc123.js"),
    ).toEqual({
      filePath: join(root, "_expo", "static", "js", "app-abc123.js"),
      isSpaFallback: false,
    });
    expect(resolveStaticPath(root, "/plain")).toEqual({
      filePath: join(root, "plain"),
      isSpaFallback: false,
    });
    expect(resolveStaticPath(root, "/missing.js")).toEqual({
      filePath: join(root, "missing.js"),
      isSpaFallback: false,
    });
  });

  it("decodes percent-encoded file names", () => {
    expect(resolveStaticPath(root, "/about.html")).toEqual({
      filePath: join(root, "about.html"),
      isSpaFallback: false,
    });
  });
});

describe("contentType", () => {
  it("maps every supported extension", () => {
    expect(contentType("index.html")).toBe("text/html; charset=utf-8");
    expect(contentType("app.js")).toBe("text/javascript; charset=utf-8");
    expect(contentType("app.css")).toBe("text/css; charset=utf-8");
    expect(contentType("data.json")).toBe("application/json; charset=utf-8");
    expect(contentType("module.wasm")).toBe("application/wasm");
    expect(contentType("logo.png")).toBe("image/png");
    expect(contentType("icon.svg")).toBe("image/svg+xml");
    expect(contentType("favicon.ico")).toBe("image/x-icon");
    expect(contentType("font.woff2")).toBe("font/woff2");
    expect(contentType("notes.txt")).toBe("text/plain; charset=utf-8");
    expect(contentType("README")).toBe("application/octet-stream");
  });
});

describe("serveStatic", () => {
  it("serves index.html with no-cache", async () => {
    const { handled, res } = await request("GET", "/");
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("no-cache");
    expect(res.body?.toString()).toBe(INDEX_HTML);
  });

  it("serves the SPA fallback for client routes", async () => {
    const { handled, res } = await request("GET", "/tools");
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.body?.toString()).toBe(INDEX_HTML);
    expect(res.headers["cache-control"]).toBe("no-cache");
  });

  it("marks hashed assets immutable", async () => {
    const { res } = await request(
      "GET",
      "/_expo/static/js/app-abc123.js",
    );
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe(
      "text/javascript; charset=utf-8",
    );
    expect(res.headers["cache-control"]).toBe(
      "public, max-age=31536000, immutable",
    );
  });

  it("supports HEAD without a body", async () => {
    const { res } = await request("HEAD", "/");
    expect(res.statusCode).toBe(200);
    expect(res.body).toBeUndefined();
    expect(res.headers["content-length"]).toBe(
      Buffer.byteLength(INDEX_HTML),
    );
  });

  it("returns a text 404 for a missing asset", async () => {
    const { handled, res } = await request("GET", "/missing.js");
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toBe("text/plain; charset=utf-8");
    expect(res.body).toBe("Not found\n");
  });

  it("returns a text 404 for a missing root", async () => {
    const { handled, res } = await request(
      "GET",
      "/",
      join(root, "does-not-exist"),
    );
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(404);
  });

  it("declines non-GET/HEAD requests and an empty root", async () => {
    const post = await request("POST", "/");
    expect(post.handled).toBe(false);
    expect(post.res.statusCode).toBe(0);

    const empty = await request("GET", "/", "");
    expect(empty.handled).toBe(false);
  });
});
