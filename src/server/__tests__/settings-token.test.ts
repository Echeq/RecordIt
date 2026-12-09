/**
 * Admin-token tests for the settings endpoints.
 *
 * The server is started on an ephemeral loopback port so the tests exercise
 * the real transport: CORS headers, the token check and the 401 envelope.
 */

import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type Server,
} from "node:http";
import type { AddressInfo } from "node:net";

import { loadConfig, type ServerConfig } from "../config";
import {
  createBingyanServer,
  SETTINGS_LOCKED_MESSAGE,
} from "../main";

const TOKEN = "TEST2345";

function testConfig(token = TOKEN): ServerConfig {
  return loadConfig({ SETTINGS_TOKEN: token, STUB_MODE: "true" });
}

interface HttpResult {
  readonly status: number;
  readonly body: string;
  readonly headers: IncomingHttpHeaders;
}

let server: Server;
let base: string;

beforeAll(async () => {
  server = createBingyanServer(testConfig());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

function call(
  path: string,
  method = "GET",
  headers: Record<string, string> = {},
  body?: string,
): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(`${base}${path}`, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
          headers: res.headers,
        }),
      );
    });
    request.on("error", reject);
    if (body !== undefined) {
      request.write(body);
    }
    request.end();
  });
}

describe("SETTINGS_TOKEN configuration", () => {
  it("generates an 8-character unambiguous token when unset", () => {
    const config = loadConfig({});
    expect(config.settingsTokenSource).toBe("generated");
    expect(config.settingsToken).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  });

  it("uses SETTINGS_TOKEN when provided", () => {
    const config = loadConfig({ SETTINGS_TOKEN: "MYTOKEN1" });
    expect(config.settingsTokenSource).toBe("env");
    expect(config.settingsToken).toBe("MYTOKEN1");
  });
});

describe("/v1/settings admin token", () => {
  it("keeps GET public and never returns the token", async () => {
    const response = await call("/v1/settings");
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({ configured: false });
    expect(response.body).not.toContain(TOKEN);
  });

  it("allows x-settings-token in CORS", async () => {
    const response = await call("/v1/settings", "OPTIONS");
    expect(response.status).toBe(204);
    expect(
      String(response.headers["access-control-allow-headers"] ?? ""),
    ).toContain("x-settings-token");
  });

  it("rejects POST without a token with 401 settings_locked", async () => {
    const response = await call(
      "/v1/settings",
      "POST",
      { "content-type": "application/json" },
      JSON.stringify({ apiKey: "sk-test" }),
    );
    expect(response.status).toBe(401);
    expect(JSON.parse(response.body)).toEqual({
      error: { code: "settings_locked", message: SETTINGS_LOCKED_MESSAGE },
    });
    expect(response.body).not.toContain(TOKEN);
  });

  it("rejects POST with a wrong token with 401 settings_locked", async () => {
    const response = await call(
      "/v1/settings",
      "POST",
      {
        "content-type": "application/json",
        "x-settings-token": "WRONG234",
      },
      JSON.stringify({ apiKey: "sk-test" }),
    );
    expect(response.status).toBe(401);
    const body = JSON.parse(response.body) as { error: { code: string } };
    expect(body.error.code).toBe("settings_locked");
  });

  it("accepts POST with the token and hides the key", async () => {
    const response = await call(
      "/v1/settings",
      "POST",
      {
        "content-type": "application/json",
        "x-settings-token": TOKEN,
      },
      JSON.stringify({ apiKey: "sk-secret-value" }),
    );
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({
      configured: true,
      source: "runtime",
    });
    expect(response.body).not.toContain(TOKEN);
    expect(response.body).not.toContain("sk-secret-value");
  });

  it("stores a separate transcription key and never returns it", async () => {
    const response = await call(
      "/v1/settings",
      "POST",
      {
        "content-type": "application/json",
        "x-settings-token": TOKEN,
      },
      JSON.stringify({
        apiKey: "sk-chat-value",
        baseUrl: "https://api.ppio.com/v1",
        provider: "generic",
        transcriptionApiKey: "sk-openai-value",
      }),
    );
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as {
      transcription?: { configured: boolean; baseUrl: string };
    };
    expect(body.transcription).toEqual({
      configured: true,
      baseUrl: "https://api.openai.com/v1",
    });
    expect(response.body).not.toContain("sk-openai-value");
    expect(response.body).not.toContain("sk-chat-value");
  });

  it("clears transcription credentials on DELETE", async () => {
    const response = await call("/v1/settings", "DELETE", {
      "x-settings-token": TOKEN,
    });
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as {
      transcription?: { configured: boolean; baseUrl: string };
    };
    expect(body.transcription).toEqual({
      configured: false,
      baseUrl: "https://api.openai.com/v1",
    });
  });

  it("rejects DELETE without the token", async () => {
    const response = await call("/v1/settings", "DELETE");
    expect(response.status).toBe(401);
    const body = JSON.parse(response.body) as { error: { code: string } };
    expect(body.error.code).toBe("settings_locked");
  });

  it("accepts DELETE with the token and returns the public view", async () => {
    const response = await call("/v1/settings", "DELETE", {
      "x-settings-token": TOKEN,
    });
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({ configured: false });
    expect(response.body).not.toContain(TOKEN);
  });
});
