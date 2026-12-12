import { afterEach, describe, expect, it } from "@jest/globals";
import { OpenAiProvider } from "../provider";
import { createCredentialStore } from "../credentials";
import { pack } from "@/domain/__tests__/fixtures/teaching-pack";
import { validateLecturePackV3 } from "@/domain/lecturepack-v3";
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
      zh: "导数定义",
      confidence: 1,
    },
  ],
  consent: { cloudSummary: true as const },
};
function provider() {
  return new OpenAiProvider(
    createCredentialStore({
      apiKey: "mock-only",
      baseUrl: "https://mock.invalid/v1",
      chatModel: "mock-model",
      transcribeModel: "mock-asr",
    }),
  );
}
function example(id: string) {
  return {
    id,
    kind: "formula",
    title: "Derivative",
    problem: "Instantaneous change",
    given: [],
    goal: "Understand a derivative",
    method: "Limit of the difference quotient",
    steps: [
      {
        explanation: "Take a limit of average change.",
        basis: "lecture",
        segmentIds: ["calc-05"],
      },
    ],
    basis: "lecture",
    segmentIds: ["calc-05"],
  };
}
describe("normalize omitted non-factual empty lists at the provider boundary", () => {
  it("recovers the reported missing example commonMistakes with one provider call while keeping the domain schema strict", async () => {
    const raw = {
      ...pack,
      classroomExamples: [
        { ...example("example-1"), commonMistakes: [] },
        example("example-2"),
      ],
    };
    expect(validateLecturePackV3(raw, new Set(["calc-05"])).ok).toBe(false);
    let calls = 0;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: { content: JSON.stringify(raw) },
              finish_reason: "stop",
            },
          ],
        }),
      );
    }) as typeof fetch;
    const result = await provider().teachingPack(input);
    expect(result.classroomExamples[1].commonMistakes).toEqual([]);
    expect(result.classroomExamples[1].steps).toEqual(
      raw.classroomExamples[1].steps,
    );
    expect(validateLecturePackV3(result, new Set(["calc-05"])).ok).toBe(true);
    expect(calls).toBe(1);
  });
  it("recovers omitted section commonMistakes without another paid request", async () => {
    const raw = JSON.parse(JSON.stringify(pack));
    for (const section of raw.courseSummary.sections) delete section.commonMistakes;
    let calls = 0;
    globalThis.fetch = (async () => { calls++; return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(raw)},finish_reason:'stop'}]})); }) as typeof fetch;
    const result = await provider().teachingPack(input);
    expect(result.courseSummary.sections.every(s => Array.isArray(s.commonMistakes))).toBe(true);
    expect(result.courseSummary.overview).toEqual(raw.courseSummary.overview);
    expect(calls).toBe(1);
  });
  it.each([null, 'wrong type'])("rejects invalid section checklist %s", async (commonMistakes) => {
    const raw = JSON.parse(JSON.stringify(pack));
    raw.courseSummary.sections[0].commonMistakes = commonMistakes;
    globalThis.fetch = (async () => new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(raw)},finish_reason:'stop'}]}))) as typeof fetch;
    await expect(provider().teachingPack(input)).rejects.toThrow('schema validation');
  });
  it.each([null, "wrong type"])(
    "still rejects an explicitly invalid commonMistakes value: %s",
    async (commonMistakes) => {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    ...pack,
                    classroomExamples: [
                      { ...example("example-1"), commonMistakes },
                    ],
                  }),
                },
                finish_reason: "stop",
              },
            ],
          }),
        )) as typeof fetch;
      await expect(provider().teachingPack(input)).rejects.toThrow(
        "schema validation",
      );
    },
  );
  it("does not repair missing citations or invented sources", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  ...pack,
                  classroomExamples: [
                    { ...example("example-1"), segmentIds: ["invented"] },
                  ],
                }),
              },
              finish_reason: "stop",
            },
          ],
        }),
      )) as typeof fetch;
    await expect(provider().teachingPack(input)).rejects.toThrow(
      "schema validation",
    );
  });
});
