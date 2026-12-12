import { describe, it, expect } from "@jest/globals";
import { transcriptDocument } from "../transcript-exchange";
import { parseTranscript, prepareImport } from "../transcript-import";
import { createMemoryRepositories } from "@/domain/memory";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Session, Segment } from "@/domain/types";
const fixture = JSON.parse(
  readFileSync(
    resolve(
      ".opencode/skills/study-pack/fixtures/lecture-calculus-derivative-45min.json",
    ),
    "utf8",
  ),
);
describe("transcript exchange privacy and round trip", () => {
  it.each([
    ["zh", "zh"],
    ["zh", "en"],
    ["en", "zh"],
    ["en", "en"],
  ] as const)(
    "round-trips a %s class / %s study pack independently of the translation target",
    (sourceLanguage, studyPackLanguage) => {
      const session: Session = {
        ...fixture.session,
        sourceLanguage,
        targetLanguage: sourceLanguage,
        studyPackLanguage,
        status: "stopped",
        packStatus: "none",
      };
      const segments: Segment[] = fixture.segments.map((s: Segment) => ({
        ...s,
        sessionId: session.id,
        isFinal: true,
        source: "mock",
      }));
      const parsed = parseTranscript(
        JSON.stringify(transcriptDocument(session, segments)),
      );
      expect(parsed.session.sourceLanguage).toBe(sourceLanguage);
      expect(parsed.session.targetLanguage).toBe(sourceLanguage);
      expect(parsed.session.studyPackLanguage).toBe(studyPackLanguage);
    },
  );
  it("round-trips calculus without audio or keys and allows independent output language", () => {
    const session: Session = {
      ...fixture.session,
      studyPackLanguage: "en",
      status: "stopped",
      packStatus: "none",
      audioPath: "secret-audio.wav",
    };
    const segments: Segment[] = fixture.segments.map((s: Segment) => ({
      ...s,
      sessionId: session.id,
      isFinal: true,
      source: "mock",
    }));
    const doc = transcriptDocument(session, segments);
    const raw = JSON.stringify(doc);
    expect(raw).not.toContain("secret-audio");
    expect(raw).not.toContain("apiKey");
    expect(raw).not.toContain("token");
    const parsed = parseTranscript(raw);
    expect(parsed.segments).toEqual(fixture.segments);
    const imported = prepareImport(
      { ...parsed, session: { ...parsed.session, studyPackLanguage: "zh" } },
      "copy",
    );
    expect(imported.session.studyPackLanguage).toBe("zh");
    expect(imported.session.targetLanguage).toBe("en");
  });
  it("does not overwrite repeated imports", async () => {
    const input = parseTranscript(JSON.stringify(fixture)),
      repos = createMemoryRepositories();
    for (const id of ["copy-1", "copy-2"]) {
      const run = prepareImport(input, id);
      await repos.sessions.createSession(run.session);
      for (const s of run.segments) await repos.segments.upsertSegment(s);
    }
    expect(await repos.sessions.listSessions()).toHaveLength(2);
    expect(await repos.segments.listSegments("copy-1")).toHaveLength(50);
    expect(await repos.segments.listSegments("copy-2")).toHaveLength(50);
  });
});
