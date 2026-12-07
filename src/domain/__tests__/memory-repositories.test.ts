import { describe, expect, it } from "@jest/globals";

import { UniqueConstraintError } from "../errors";
import { createMemoryRepositories } from "../memory";
import type { ConsentRecord, Job, Segment, SegmentTranslation, Session } from "../types";

const SESSION: Session = {
  id: "sess_1",
  title: "Linear Algebra",
  startedAt: 1_000,
  status: "recording",
  platform: "ios",
  asrEngine: "apple-on-device",
  targetLanguage: "en",
  packStatus: "none",
};

const SEGMENT: Segment = {
  id: "seg_1",
  sessionId: "sess_1",
  index: 0,
  startMs: 0,
  endMs: 900,
  zh: "你好",
  confidence: 0.9,
  source: "on_device",
  isFinal: true,
};

const TRANSLATION: SegmentTranslation = {
  id: "tr_1",
  segmentId: "seg_1",
  lang: "en",
  text: "Hello",
  lane: "on_device",
  createdAt: 1_100,
};

function makeJob(id: string, key: string, createdAt: number): Job {
  return {
    id,
    sessionId: "sess_1",
    stage: "translate",
    status: "queued",
    attempt: 0,
    idempotencyKey: key,
    payloadHash: "hash",
    createdAt,
    updatedAt: createdAt,
  };
}

describe("in-memory repositories", () => {
  it("supports session CRUD", async () => {
    const repos = createMemoryRepositories({ now: () => 5_000 });

    const created = await repos.sessions.createSession(SESSION);
    expect(created).toEqual(SESSION);
    await expect(repos.sessions.createSession(SESSION)).rejects.toBeInstanceOf(
      UniqueConstraintError,
    );

    const updated = await repos.sessions.updateSession("sess_1", {
      title: "Algebra II",
      status: "stopped",
    });
    expect(updated.title).toBe("Algebra II");
    expect((await repos.sessions.getSession("sess_1"))?.status).toBe("stopped");
    expect((await repos.sessions.listSessions()).map((s) => s.id)).toEqual([
      "sess_1",
    ]);

    await repos.sessions.deleteSession("sess_1");
    expect(await repos.sessions.getSession("sess_1")).toBeNull();
  });

  it("keeps segments unique per session and index", async () => {
    const repos = createMemoryRepositories();

    await repos.segments.upsertSegment(SEGMENT);
    const replacement = { ...SEGMENT, id: "seg_2" };
    await repos.segments.upsertSegment(replacement);

    const segments = await repos.segments.listSegments("sess_1");
    expect(segments).toHaveLength(1);
    expect(segments[0].id).toBe("seg_2");

    await expect(
      repos.segments.upsertSegment({ ...SEGMENT, id: "seg_2", index: 1 }),
    ).rejects.toBeInstanceOf(UniqueConstraintError);
  });

  it("keeps translations unique per segment and language", async () => {
    const repos = createMemoryRepositories();

    await repos.translations.upsertTranslation(TRANSLATION);
    const replacement = { ...TRANSLATION, id: "tr_2", text: "Hi" };
    await repos.translations.upsertTranslation(replacement);

    const translations = await repos.translations.listTranslations("seg_1");
    expect(translations).toHaveLength(1);
    expect(translations[0].text).toBe("Hi");

    await expect(
      repos.translations.upsertTranslation({
        ...TRANSLATION,
        lang: "es",
        id: "tr_3",
      }),
    ).resolves.toBeDefined();
  });

  it("enforces job idempotency keys", async () => {
    const repos = createMemoryRepositories({ now: () => 9_000 });

    const job = makeJob("job_1", "key_1", 1_000);
    await repos.jobs.enqueueJob(job);
    await expect(
      repos.jobs.enqueueJob(makeJob("job_2", "key_1", 2_000)),
    ).rejects.toBeInstanceOf(UniqueConstraintError);

    expect(await repos.jobs.findJobByIdempotencyKey("key_1")).toEqual(job);

    const claimed = await repos.jobs.claimNextJob();
    expect(claimed?.status).toBe("running");
    expect(claimed?.attempt).toBe(1);

    const completed = await repos.jobs.completeJob("job_1");
    expect(completed?.status).toBe("complete");
  });

  it("returns the latest consent record for a session", async () => {
    const repos = createMemoryRepositories();

    const older: ConsentRecord = {
      id: "consent_1",
      sessionId: "sess_1",
      scopes: ["asr"],
      granted: true,
      at: 1_000,
      policyVersion: "v1",
    };
    const newer: ConsentRecord = {
      ...older,
      id: "consent_2",
      scopes: ["asr", "translation_cloud"],
      at: 2_000,
      policyVersion: "v2",
    };

    await repos.consents.createConsent(older);
    await repos.consents.createConsent(newer);

    expect(await repos.consents.getConsentBySession("sess_1")).toEqual(newer);
    expect(await repos.consents.getConsentBySession("missing")).toBeNull();
  });
});
