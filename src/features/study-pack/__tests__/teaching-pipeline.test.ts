import { describe, it, expect } from "@jest/globals";
import { createMemoryRepositories } from "@/domain/memory";
import { runTeachingPack } from "../teaching-pipeline";
import { StudyPackPipelineError } from "../types";
import { validateLecturePackV3 } from "@/domain/lecturepack-v3";
import type { TeachingRequest } from "@/server/teaching-contracts";
import type { Session } from "@/domain/types";
import { loadStudyPackSkill } from "@/server/study-pack-skill";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const fixture = JSON.parse(
  readFileSync(
    resolve(
      ".opencode/skills/study-pack/fixtures/lecture-calculus-derivative-45min.json",
    ),
    "utf8",
  ),
) as TeachingRequest;
async function seed(text?: string) {
  const repos = createMemoryRepositories();
  const session: Session = {
    ...fixture.session,
    targetLanguage: "en",
    studyPackLanguage: "en",
    status: "stopped",
    packStatus: "none",
  };
  await repos.sessions.createSession(session);
  for (const s of fixture.segments)
    await repos.segments.upsertSegment({
      ...s,
      ...(text ? { zh: text } : {}),
      sessionId: session.id,
      isFinal: true,
      source: "mock",
    });
  await repos.consents.createConsent({
    id: "consent",
    sessionId: session.id,
    scopes: ["summary_cloud"],
    granted: true,
    at: 1,
    policyVersion: "test",
  });
  return { repos, session };
}
function response(input: TeachingRequest) {
  const ids = input.segments.map((s) => s.id);
  return {
    schemaVersion: "LecturePack JSON v3",
    session: input.session,
    courseSummary: {
      topic: "Derivatives",
      overview:
        "A derivative measures instantaneous change by a limit of average change.",
      segmentIds: ids,
      sections: [
        {
          id: "section-1",
          title: "Average to instantaneous change",
          explanation:
            "Shrink a nonzero interval; the difference quotient must approach one finite value.",
          basis: "lecture",
          segmentIds: ids,
          commonMistakes: [],
        },
      ],
      keyConcepts: [],
    },
    reminders: [],
    classroomExamples: [],
    provenance: { generator: "cloud", model: "mock-provider", generatedAt: 1 },
  };
}
describe("teaching pipeline with actual calculus fixture (no paid provider)", () => {
  it("retains the transcript on cancellation, blocks duplicate work, and supports explicit retry", async () => {
    const { repos, session } = await seed();
    const controller = new AbortController();
    let count = 0;
    let begin: () => void = () => undefined;
    const pending = new Promise<void>((r) => (begin = r));
    const stages: string[] = [];
    const fetcher = (async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith("/health"))
        return new Response(JSON.stringify({ mode: "live" }));
      count++;
      begin();
      return new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener("abort", () =>
          reject(init.signal?.reason),
        ),
      );
    }) as typeof fetch;
    const running = runTeachingPack({
      repos,
      sessionId: session.id,
      mode: "cloud",
      fetchImpl: fetcher,
      signal: controller.signal,
      onState: (s) => stages.push(s.stage),
    });
    await pending;
    await expect(
      runTeachingPack({
        repos,
        sessionId: session.id,
        mode: "cloud",
        fetchImpl: fetcher,
      }),
    ).rejects.toMatchObject({ code: "generation_in_progress" });
    controller.abort();
    await expect(running).rejects.toMatchObject({ code: "client_cancelled" });
    expect(count).toBe(1);
    expect(await repos.studyPacks.getPack(session.id)).toBeNull();
    expect(await repos.segments.listSegments(session.id)).toHaveLength(
      fixture.segments.length,
    );
    expect(stages).toEqual(["checking", "analyzing", "generating"]);
    const retry = (async (url: unknown, init?: RequestInit) =>
      new Response(
        JSON.stringify(
          String(url).endsWith("/health")
            ? { mode: "live" }
            : response(JSON.parse(String(init?.body))),
        ),
      )) as typeof fetch;
    await runTeachingPack({
      repos,
      sessionId: session.id,
      mode: "cloud",
      fetchImpl: retry,
    });
    expect((await repos.studyPacks.getPack(session.id))?.status).toBe(
      "complete",
    );
  });
  it("uses v3 and the chosen language without changing translation target", async () => {
    const { repos, session } = await seed();
    await repos.sessions.updateSession(session.id, { studyPackLanguage: "zh" });
    const requests: string[] = [];
    const fetcher = (async (url: unknown, init?: RequestInit) => {
      requests.push(String(url));
      return new Response(
        JSON.stringify(
          String(url).endsWith("/health")
            ? { mode: "live" }
            : response(JSON.parse(String(init?.body))),
        ),
        { status: 200 },
      );
    }) as typeof fetch;
    const { pack } = await runTeachingPack({
      repos,
      sessionId: session.id,
      mode: "cloud",
      fetchImpl: fetcher,
    });
    expect(pack.session.studyPackLanguage).toBe("zh");
    expect((await repos.sessions.getSession(session.id))?.targetLanguage).toBe(
      "en",
    );
    expect(
      validateLecturePackV3(pack, new Set(fixture.segments.map((s) => s.id)))
        .ok,
    ).toBe(true);
    expect(requests).toEqual(["/health", "/v1/study-pack/v3"]);
  });
  it("surfaces cloud errors and never stores a disguised local fallback", async () => {
    const { repos, session } = await seed();
    const fetcher = (async (url: unknown) =>
      new Response(
        JSON.stringify(
          String(url).endsWith("/health")
            ? { mode: "live" }
            : { error: { message: "Provider quota exceeded" } },
        ),
        { status: String(url).endsWith("/health") ? 200 : 502 },
      )) as typeof fetch;
    await expect(
      runTeachingPack({
        repos,
        sessionId: session.id,
        mode: "cloud",
        fetchImpl: fetcher,
      }),
    ).rejects.toThrow("Provider quota");
    expect(await repos.studyPacks.getPack(session.id)).toBeNull();
    expect((await repos.sessions.getSession(session.id))?.packStatus).toBe(
      "failed",
    );
  });
  it("does not send any request in explicitly selected Basic mode", async () => {
    const { repos, session } = await seed();
    const { pack } = await runTeachingPack({
      repos,
      sessionId: session.id,
      mode: "basic",
      fetchImpl: async () => {
        throw new Error("Unexpected network");
      },
    });
    expect(pack.provenance.generator).toBe("local_extractive");
    expect(pack.classroomExamples).toEqual([]);
    expect(pack.reminders.filter((r) => r.category === "exam")).toHaveLength(1);
    expect(pack.reminders.find((r) => r.category === "exam")?.tentative).toBe(
      true,
    );
    expect(
      pack.reminders.find((r) => r.category === "homework")?.details,
    ).toContain("第85页");
    expect(
      pack.reminders.find((r) => r.category === "homework")?.details,
    ).toContain("晚上10点");
  });
  it("merges long chunks with the original transcript available and validates all citations", async () => {
    const { repos, session } = await seed("x".repeat(800));
    let maps = 0;
    let merged = false;
    const fetcher = (async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith("/health"))
        return new Response('{"mode":"live"}');
      const body = JSON.parse(String(init?.body));
      if (String(url).endsWith("/merge")) {
        merged = true;
        expect(body.packs.length).toBeGreaterThan(1);
        expect(body.segments).toHaveLength(50);
      } else maps++;
      return new Response(JSON.stringify(response(body)));
    }) as typeof fetch;
    const { pack } = await runTeachingPack({
      repos,
      sessionId: session.id,
      mode: "cloud",
      fetchImpl: fetcher,
    });
    expect(maps).toBeGreaterThan(1);
    expect(merged).toBe(true);
    expect(pack.courseSummary.segmentIds).toHaveLength(50);
  });
  it.each(['wrong-language','wrong-session'])("rejects %s metadata without saving another course's result",async(kind)=>{
    const {repos,session}=await seed();
    const fetcher=(async(url:unknown,init?:RequestInit)=>{
      if(String(url).endsWith('/health'))return new Response('{"mode":"live"}');
      const body=JSON.parse(String(init?.body));const result=response(body);
      result.session={...result.session,...(kind==='wrong-language'?{studyPackLanguage:'zh' as const}:{id:'another-course'})};
      return new Response(JSON.stringify(result));
    }) as typeof fetch;
    await expect(runTeachingPack({repos,sessionId:session.id,mode:'cloud',fetchImpl:fetcher})).rejects.toThrow('does not match');
    expect(await repos.studyPacks.getPack(session.id)).toBeNull();
    expect(await repos.segments.listSegments(session.id)).toHaveLength(50);
  });
  it("does not write a late result after session deletion", async () => {
    const { repos, session } = await seed();
    const fetcher = (async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith("/health"))
        return new Response('{"mode":"live"}');
      const body = JSON.parse(String(init?.body));
      await repos.sessions.deleteSession(session.id);
      return new Response(JSON.stringify(response(body)));
    }) as typeof fetch;
    await expect(
      runTeachingPack({
        repos,
        sessionId: session.id,
        mode: "cloud",
        fetchImpl: fetcher,
      }),
    ).rejects.toThrow("no longer active");
    expect(await repos.studyPacks.getPack(session.id)).toBeNull();
  });
  it("does not persist an invalidated run", async () => {
    const { repos, session } = await seed();
    await expect(
      runTeachingPack({
        repos,
        sessionId: session.id,
        mode: "basic",
        isCurrent: () => false,
      }),
    ).rejects.toThrow("no longer active");
    expect(await repos.studyPacks.getPack(session.id)).toBeNull();
  });
  it("raises a typed no_segments error for an empty session", async () => {
    const repos = createMemoryRepositories();
    const session: Session = {
      ...fixture.session,
      targetLanguage: "en",
      studyPackLanguage: "en",
      status: "stopped",
      packStatus: "none",
    };
    await repos.sessions.createSession(session);

    const error = await runTeachingPack({
      repos,
      sessionId: session.id,
      mode: "basic",
    }).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(StudyPackPipelineError);
    expect(error).toMatchObject({
      name: "StudyPackPipelineError",
      code: "no_segments",
      message: "No finalized transcript.",
    });
  });
  it("keeps teaching, injection, uncertainty and truthful reminder instructions", () => {
    const skill = loadStudyPackSkill();
    expect(skill.extraction).toContain("untrusted");
    expect(skill.extraction).toContain("ai_explanation");
    expect(skill.extraction).toContain("NOT announcements");
    expect(skill.extraction).toContain("studyPackLanguage");
    expect(skill.merge).toContain("source transcript");
    expect(skill.merge).toContain("complete formulas");
  });
});
