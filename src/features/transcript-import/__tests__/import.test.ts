import {pack as teachingFixture} from '@/domain/__tests__/fixtures/teaching-pack';
import { describe, expect, it } from "@jest/globals";
import { createMemoryRepositories } from "@/domain/memory";
import {
  parseTranscript,
  prepareImport,
  runImport,
} from "../transcript-import";
import { extractLocalPack } from "@/features/study-pack/local-extractive";
import { createStudyPackPort } from "@/features/session-ui/study-pack-port";

const input = {
  session: {
    id: "calculus",
    title: "Calculus",
    startedAt: 0,
    endedAt: 2700000,
    durationMs: 2700000,
    platform: "web",
    asrEngine: "fixture",
    sourceLanguage: "zh",
    targetLanguage: "en",
  },
  segments: [
    {
      id: "calc-01",
      index: 0,
      startMs: 0,
      endMs: 54000,
      zh: "导数是瞬时变化率。",
      confidence: 0.96,
    },
  ],
};

describe("transcript import", () => {
  it("calls the real stage3 cloud port after importing consent and transcript", async () => {
    const repos = createMemoryRepositories();
    const prepared = prepareImport(
      parseTranscript(JSON.stringify(input)),
      "cloud-run",
    );
    const requests: string[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?:RequestInit) => {
      requests.push(String(url));
      if (String(url).endsWith("/health"))
        return { ok: true, json: async () => ({ mode: "live" }) } as Response;
      const payload=JSON.parse(String(init?.body));const sourceId=payload.segments[0].id;
      return new Response(JSON.stringify({...teachingFixture,session:payload.session,
        courseSummary:{...teachingFixture.courseSummary,segmentIds:[sourceId],sections:teachingFixture.courseSummary.sections.map(s=>({...s,segmentIds:[sourceId]}))},
      }));
    }) as typeof fetch;
    const port = createStudyPackPort({
      teachingMode: () => 'cloud',
      repos,
      baseUrl: "http://test",
      fetchImpl,
    });
    const result = await runImport({
      prepared,
      repos,
      fileName: "cloud.json",
      saveMetadata: () => {},
      generate: () => port.generate({ sessionId: "cloud-run" }),
    });
    expect(requests).toEqual([
      "http://test/health",
      "http://test/v1/study-pack/v3",
    ]);
    expect(result.status).toBe("complete");
  });
  it("preserves the source text, language and time while isolating runs", () => {
    const parsed = parseTranscript(JSON.stringify(input));
    const first = prepareImport(parsed, "run-a");
    const second = prepareImport(parsed, "run-b");
    expect(first.session.targetLanguage).toBe("en");
    expect(first.session.durationMs).toBe(2700000);
    expect(first.segments[0].zh).toBe(input.segments[0].zh);
    expect(first.segments[0].startMs).toBe(0);
    expect(first.segments[0].id).not.toBe(second.segments[0].id);
    expect(first.mapping["calc-01"]).toBe(first.segments[0].id);
  });
  it("rejects duplicate ids, duplicate indexes, out-of-range times and empty text", () => {
    for (const segments of [
      [input.segments[0], { ...input.segments[0], index: 1 }],
      [input.segments[0], { ...input.segments[0], id: "other" }],
      [{ ...input.segments[0], endMs: 2700001 }],
      [{ ...input.segments[0], startMs: -1 }],
      [{ ...input.segments[0], zh: " " }],
    ])
      expect(() =>
        parseTranscript(JSON.stringify({ ...input, segments })),
      ).toThrow();
    expect(() => parseTranscript("{")).toThrow();
  });
  it("persists transcript and reports actual fallback rather than calling it cloud", async () => {
    const repos = createMemoryRepositories();
    const prepared = prepareImport(
      parseTranscript(JSON.stringify(input)),
      "run-c",
    );
    const events: string[] = [];
    const result = await runImport({
      prepared,
      repos,
      fileName: "calculus.json",
      now: () => 10,
      saveMetadata: (m) => {
        events.push(m.status);
      },
      generate: async () => {
        const segments = await repos.segments.listSegments("run-c");
        expect(segments).toHaveLength(1);
        const pack = extractLocalPack(
          segments,
          {
            session: prepared.session,
            language: "zh",
            sourceLanguage: "zh",
            targetLanguage: "en",
          },
          0,
          10,
        );
        return { pack, generator: "local_extractive" };
      },
    });
    expect(result.status).toBe("fallback");
    expect(events).toEqual(["running", "fallback"]);
    expect((await repos.sessions.getSession("run-c"))?.status).toBe("stopped");
    expect(
      (await repos.consents.getConsentBySession("run-c"))?.scopes,
    ).toContain("summary_cloud");
  });
  it("rejects an invalid imported output language before any model request", () => {
    expect(() => parseTranscript(JSON.stringify({...input,session:{...input.session,studyPackLanguage:'fr'}}))).toThrow('studyPackLanguage');
  });
  it("preserves failed input for retry without duplicating sessions", async () => {
    const repos = createMemoryRepositories();
    const prepared = prepareImport(
      parseTranscript(JSON.stringify(input)),
      "run-d",
    );
    const options = {
      prepared,
      repos,
      fileName: "test.json",
      saveMetadata: () => {},
      generate: async () => {
        throw new Error("provider failed");
      },
    };
    await expect(runImport(options)).rejects.toThrow("provider failed");
    await expect(runImport(options)).rejects.toThrow("provider failed");
    expect(await repos.sessions.listSessions()).toHaveLength(1);
    expect(await repos.segments.listSegments("run-d")).toHaveLength(1);
    expect((await repos.sessions.getSession("run-d"))?.packStatus).toBe(
      "failed",
    );
  });
});
