import { afterEach, describe, expect, it } from "@jest/globals";
import { OpenAiProvider } from "../provider";
import { createCredentialStore } from "../credentials";
import { pack } from "@/domain/__tests__/fixtures/teaching-pack";
const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const input = {
  session: pack.session,
  segments: [
    {
      id: "calc-05",
      index: 0,
      startMs: 0,
      endMs: 1,
      zh: "PRIVATE TRANSCRIPT",
      confidence: 1,
    },
  ],
  consent: { cloudSummary: true as const },
};
function provider() {
  return new OpenAiProvider(
    createCredentialStore({
      apiKey: "SECRET-DO-NOT-LOG",
      baseUrl: "https://mock.invalid/v1",
      chatModel: "mock-model",
      transcribeModel: "mock-asr",
    }),
  );
}
const answer = () =>
  new Response(
    JSON.stringify({
      choices: [
        { message: { content: JSON.stringify(pack) }, finish_reason: "stop" },
      ],
      usage: { prompt_tokens: 40, completion_tokens: 80, total_tokens: 120 },
    }),
  );
describe("teaching diagnostics and bounded generation (mock only)", () => {
  it("reports safe transport timings, usage, parse and validation with an abortable upstream", async () => {
    const events: unknown[] = [];
    let signal: AbortSignal | undefined;
    globalThis.fetch = (async (_url, init) => {
      signal = init?.signal as AbortSignal;
      return answer();
    }) as typeof fetch;
    await provider().teachingPack(input, {
      requestId: "diagnostic-test",
      onEvent: (e) => events.push(e),
    });
    expect(signal).toBeDefined();
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stage: "upstream_headers", httpStatus: 200 }),
        expect.objectContaining({
          stage: "upstream_body",
          inputTokens: 40,
          outputTokens: 80,
          finishReason: "stop",
        }),
        expect.objectContaining({ stage: "json_parsed", ok: true }),
        expect.objectContaining({ stage: "schema_validated", ok: true }),
      ]),
    );
    expect(JSON.stringify(events)).not.toMatch(
      /PRIVATE TRANSCRIPT|SECRET-DO-NOT-LOG|authorization/i,
    );
  });
  it("cancels an upstream stalled before response headers without retrying", async () => {
    let calls = 0;
    let observed: AbortSignal | undefined;
    globalThis.fetch = ((_url, init) => {
      calls++;
      observed = init?.signal as AbortSignal;
      return new Promise((_resolve, reject) =>
        observed?.addEventListener("abort", () => reject(observed?.reason), {
          once: true,
        }),
      );
    }) as typeof fetch;
    await expect(
      provider().teachingPack(input, {
        requestId: "timeout-test",
        timeoutMs: 20,
      }),
    ).rejects.toMatchObject({ code: "provider_timeout", status: 504 });
    expect(calls).toBe(1);
    expect(observed?.aborted).toBe(true);
  });
  it("distinguishes caller cancellation from server timeout and makes no automatic retry", async () => {
    const controller = new AbortController();
    let calls = 0;
    globalThis.fetch = ((_url, init) => {
      calls++;
      const s = init?.signal;
      return new Promise((_resolve, reject) => {
        s?.addEventListener("abort", () => reject(s.reason), { once: true });
        setTimeout(() => controller.abort(), 5);
      });
    }) as typeof fetch;
    await expect(
      provider().teachingPack(input, {
        requestId: "cancel-test",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "client_cancelled" });
    expect(calls).toBe(1);
  });
  it("also bounds receiving a response body after headers arrived", async () => {
    const events: unknown[] = [];
    let calls = 0;
    globalThis.fetch = (async (_url, init) => {
      calls++;
      return new Response(
        new ReadableStream({
          start(c) {
            init?.signal?.addEventListener("abort", () =>
              c.error(init.signal?.reason),
            );
          },
        }),
      );
    }) as typeof fetch;
    await expect(
      provider().teachingPack(input, {
        requestId: "body-timeout",
        timeoutMs: 20,
        onEvent: (e) => events.push(e),
      }),
    ).rejects.toMatchObject({ code: "provider_timeout" });
    expect(calls).toBe(1);
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stage: "upstream_headers", httpStatus: 200 }),
        expect.objectContaining({ stage: "server_timeout" }),
      ]),
    );
  });
  it("reports token truncation without treating partial JSON as a successful pack or retrying", async () => {
    let calls = 0;
    const events: unknown[] = [];
    globalThis.fetch = (async () => {
      calls++;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "{" }, finish_reason: "length" }],
          usage: {
            completion_tokens: 6000,
            completion_tokens_details: { reasoning_tokens: 5900 },
          },
        }),
      );
    }) as typeof fetch;
    await expect(
      provider().teachingPack(input, {
        requestId: "truncated-test",
        onEvent: (e) => events.push(e),
      }),
    ).rejects.toThrow("cut off");
    expect(calls).toBe(1);
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          finishReason: "length",
          reasoningTokens: 5900,
        }),
      ]),
    );
  });
  it("records schema failure without including the lecture or raw output", async () => {
    const events: unknown[] = [];
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: '{"notAPack":"PRIVATE TRANSCRIPT"}' },
              finish_reason: "stop",
            },
          ],
        }),
      )) as typeof fetch;
    await expect(
      provider().teachingPack(input, {
        requestId: "bad-schema",
        onEvent: (e) => events.push(e),
      }),
    ).rejects.toThrow("schema validation");
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stage: "json_parsed", ok: true }),
        expect.objectContaining({ stage: "schema_validated", ok: false }),
      ]),
    );
    expect(JSON.stringify(events)).not.toContain("PRIVATE TRANSCRIPT");
  });
});
