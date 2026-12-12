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
      zh: "导数是平均变化率的极限。",
      confidence: 1,
    },
  ],
  consent: { cloudSummary: true as const },
};
function provider(
  baseUrl = "https://api.ppio.com/openai/v1",
  model = "zai-org/glm-5.3-flash",
) {
  return new OpenAiProvider(
    createCredentialStore({
      apiKey: "mock-only",
      baseUrl,
      chatModel: model,
      transcribeModel: "mock-asr",
    }),
  );
}
describe("PPIO GLM thinking must not consume the answer-only teaching budget", () => {
  it("explicitly requests light reasoning and separate total headroom for the known thinking model", async () => {
    let sent: Record<string, unknown> = {};
    globalThis.fetch = (async (_url, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: JSON.stringify(pack) },
              finish_reason: "stop",
            },
          ],
        }),
      );
    }) as typeof fetch;
    await provider().teachingPack(input);
    expect(sent.reasoning_effort).toBe("low");
    expect(Number(sent.max_tokens)).toBeGreaterThanOrEqual(16384);
    expect((sent.messages as { content: string }[])[0].content).toContain(
      "explanation",
    );
  });
  it("does not send provider-specific reasoning parameters to other providers or models", async () => {
    const bodies: Record<string, unknown>[] = [];
    globalThis.fetch = (async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: JSON.stringify(pack) },
              finish_reason: "stop",
            },
          ],
        }),
      );
    }) as typeof fetch;
    await provider("https://mock.invalid/v1").teachingPack(input);
    await provider(
      "https://api.ppio.com/openai/v1",
      "other-model",
    ).teachingPack(input);
    expect(bodies.every((b) => b.reasoning_effort === undefined)).toBe(true);
  });
  it("diagnoses the real 6000/6000 reasoning-only failure without retrying or using reasoning as the pack", async () => {
    let calls = 0;
    const events: unknown[] = [];
    globalThis.fetch = (async () => {
      calls++;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: "", reasoning_content: "PRIVATE REASONING" },
              finish_reason: "length",
            },
          ],
          usage: {
            prompt_tokens: 2316,
            completion_tokens: 6000,
            completion_tokens_details: { reasoning_tokens: 6000 },
          },
        }),
      );
    }) as typeof fetch;
    await expect(
      provider().teachingPack(input, {
        requestId: "reported-failure",
        onEvent: (e) => events.push(e),
      }),
    ).rejects.toMatchObject({ code: "reasoning_budget_exhausted" });
    expect(calls).toBe(1);
    expect(JSON.stringify(events)).not.toContain("PRIVATE REASONING");
    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: "upstream_body",
          reasoningTokens: 6000,
          answerTokens: 0,
          responseCharacters: 0,
        }),
      ]),
    );
  });
  it("keeps full-course answer capacity in addition to reasoning headroom", async () => {
    let sent: Record<string, unknown> = {};
    globalThis.fetch = (async (_url, init) => {
      sent = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: JSON.stringify(pack) },
              finish_reason: "stop",
            },
          ],
        }),
      );
    }) as typeof fetch;
    await provider().teachingPack({
      ...input,
      segments: [{ ...input.segments[0], zh: "导数".repeat(5000) }],
    });
    expect(Number(sent.max_tokens)).toBeGreaterThanOrEqual(18000 + 8192);
  });
  it("does not silently drop rejected reasoning parameters and issue a second request", async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(
        JSON.stringify({
          error: { message: "Unsupported parameter: reasoning_effort" },
        }),
        { status: 400 },
      );
    }) as typeof fetch;
    await expect(provider().teachingPack(input)).rejects.toMatchObject({
      code: "reasoning_parameter_unsupported",
    });
    expect(calls).toBe(1);
  });
});
