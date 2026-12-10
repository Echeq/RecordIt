import { describe, expect, it } from "@jest/globals";

import { LECTURE_PACK_V2_FIXTURE } from "@/domain/__tests__/fixtures/lecture-pack-v2";
import { createMemoryRepositories } from "@/domain/memory";
import type { Repositories } from "@/domain/repositories";
import type {
  Segment,
  SegmentTranslation,
  Session,
  StudyPackRecord,
} from "@/domain/types";

import {
  buildTranscriptRows,
  listSavedSessions,
  loadSavedSession,
} from "../saved-sessions";

const OLDER = "session-older";
const NEWER = "session-newer";

/** A stopped session with every field the domain requires. */
function makeSession(overrides: Partial<Session>): Session {
  return {
    id: "session",
    startedAt: 0,
    status: "stopped",
    platform: "web",
    asrEngine: "fixture",
    targetLanguage: "en",
    packStatus: "none",
    ...overrides,
  };
}

/** A finalized transcript segment at `index` of `sessionId`. */
function makeSegment(sessionId: string, index: number, zh: string): Segment {
  return {
    id: `${sessionId}-segment-${index}`,
    sessionId,
    index,
    startMs: index * 5_000,
    endMs: index * 5_000 + 5_000,
    zh,
    confidence: 0.9,
    source: "cloud",
    isFinal: true,
  };
}

/** A cloud translation of `segmentId`. */
function makeTranslation(
  segmentId: string,
  lang: SegmentTranslation["lang"],
  text: string,
  createdAt: number,
): SegmentTranslation {
  return {
    id: `${segmentId}-${lang}`,
    segmentId,
    lang,
    text,
    lane: "cloud",
    createdAt,
  };
}

/** The shared pack fixture, stored as a cloud-generated pack for `sessionId`. */
function cloudPack(sessionId: string): StudyPackRecord {
  const fixture = LECTURE_PACK_V2_FIXTURE;
  return {
    sessionId,
    schemaVersion: fixture.schemaVersion,
    content: {
      ...fixture,
      session: { ...fixture.session, id: sessionId },
      provenance: { ...fixture.provenance, generator: "cloud" },
    },
    generator: "cloud",
    status: "complete",
    updatedAt: 5_000,
  };
}

/**
 * Fills `repos` with two saved sessions.
 *
 * The newer session has a title, a stored duration, a cloud study pack and
 * three segments: one with an English and a more recent Spanish translation,
 * one with only a Spanish translation and one without any. The older session
 * has none of that and derives its duration from its end.
 */
async function seed(repos: Repositories): Promise<void> {
  // The newer session is stored first, so a correct list cannot simply echo
  // the order in which the sessions were stored.
  await repos.sessions.createSession(
    makeSession({
      id: NEWER,
      title: "Operating Systems: Deadlocks",
      startedAt: 2_000,
      endedAt: 9_000,
      durationMs: 2_700,
      sourceLanguage: "en",
      targetLanguage: "en",
      packStatus: "complete",
    }),
  );
  // The segments are stored out of order to show that the rows follow `index`.
  await repos.segments.upsertSegment(makeSegment(NEWER, 2, "Third segment"));
  await repos.segments.upsertSegment(makeSegment(NEWER, 0, "First segment"));
  await repos.segments.upsertSegment(makeSegment(NEWER, 1, "Second segment"));
  await repos.translations.upsertTranslation(
    makeTranslation(`${NEWER}-segment-0`, "en", "English translation", 100),
  );
  await repos.translations.upsertTranslation(
    makeTranslation(`${NEWER}-segment-0`, "es", "Spanish translation", 200),
  );
  await repos.translations.upsertTranslation({
    id: `${NEWER}-segment-1-es`,
    segmentId: `${NEWER}-segment-1`,
    lang: "es",
    text: "Only a Spanish translation",
    lane: "on_device",
    createdAt: 300,
  });
  await repos.studyPacks.savePack(cloudPack(NEWER));

  await repos.sessions.createSession(
    makeSession({
      id: OLDER,
      startedAt: 1_000,
      endedAt: 4_000,
      targetLanguage: "es",
    }),
  );
  await repos.segments.upsertSegment(makeSegment(OLDER, 0, "Only segment"));
}

describe("listSavedSessions", () => {
  it("lists every saved session, most recent first, with its transcript and pack", async () => {
    const repos = createMemoryRepositories();
    await seed(repos);

    const summaries = await listSavedSessions(repos);

    expect(summaries.map((summary) => summary.sessionId)).toEqual([
      NEWER,
      OLDER,
    ]);
    expect(summaries).toEqual([
      {
        sessionId: NEWER,
        title: "Operating Systems: Deadlocks",
        startedAt: 2_000,
        durationMs: 2_700,
        segmentCount: 3,
        sourceLanguage: "en",
        targetLanguage: "en",
        pack: "cloud",
      },
      {
        sessionId: OLDER,
        // The session has no title.
        title: "",
        startedAt: 1_000,
        // No duration is stored, so the distance to the end of the session.
        durationMs: 3_000,
        segmentCount: 1,
        // No source language is stored, so the default applies.
        sourceLanguage: "zh",
        targetLanguage: "es",
        pack: null,
      },
    ]);
    // A session without a stored study pack reports no pack.
    expect(summaries[1].pack).toBeNull();
  });

  it("orders sessions that started together by id and leaves deleted ones out", async () => {
    const repos = createMemoryRepositories();
    await repos.sessions.createSession(
      makeSession({ id: "session-b", startedAt: 10 }),
    );
    await repos.sessions.createSession(
      makeSession({ id: "session-a", startedAt: 10 }),
    );
    await repos.sessions.createSession(
      makeSession({ id: "session-deleted", startedAt: 30, status: "deleted" }),
    );

    const summaries = await listSavedSessions(repos);

    expect(summaries.map((summary) => summary.sessionId)).toEqual([
      "session-b",
      "session-a",
    ]);
    // Neither session has segments, a duration or an end.
    expect(summaries.map((summary) => summary.segmentCount)).toEqual([0, 0]);
    expect(summaries.map((summary) => summary.durationMs)).toEqual([0, 0]);
  });
});

describe("loadSavedSession", () => {
  it("returns the session, its pack and one final row per segment in segment order", async () => {
    const repos = createMemoryRepositories();
    await seed(repos);

    const detail = await loadSavedSession(repos, NEWER);

    if (detail === null) {
      throw new Error("The newer session is saved, so it must load.");
    }
    expect(detail.session.id).toBe(NEWER);
    expect(detail.pack).toEqual(cloudPack(NEWER));
    expect(detail.rows).toEqual([
      {
        id: `${NEWER}-segment-0`,
        startMs: 0,
        zh: "First segment",
        // The Spanish translation is more recent, but the session targets
        // English.
        translation: "English translation",
        translationLane: "cloud",
        status: "final",
      },
      {
        id: `${NEWER}-segment-1`,
        startMs: 5_000,
        zh: "Second segment",
        // There is no English translation, so the most recent one is shown.
        translation: "Only a Spanish translation",
        translationLane: "on_device",
        status: "final",
      },
      {
        id: `${NEWER}-segment-2`,
        startMs: 10_000,
        zh: "Third segment",
        status: "final",
      },
    ]);
  });

  it("returns no pack and no translation for a session that has neither", async () => {
    const repos = createMemoryRepositories();
    await seed(repos);

    const detail = await loadSavedSession(repos, OLDER);

    expect(detail?.pack).toBeNull();
    expect(detail?.rows).toEqual([
      {
        id: `${OLDER}-segment-0`,
        startMs: 0,
        zh: "Only segment",
        status: "final",
      },
    ]);
  });

  it("returns null for a session that is not saved", async () => {
    await expect(
      loadSavedSession(createMemoryRepositories(), "session-missing"),
    ).resolves.toBeNull();
  });
});

describe("buildTranscriptRows", () => {
  it("shows the most recent translation when none is in the target language", () => {
    const segment = makeSegment("session", 0, "Only segment");
    const older = makeTranslation(segment.id, "es", "Older translation", 100);
    const newer = makeTranslation(segment.id, "zh", "Newer translation", 200);
    const firstRowOf = (translations: readonly SegmentTranslation[]) =>
      buildTranscriptRows([segment], () => translations, "en")[0];

    // The list order does not matter: the newest timestamp wins.
    expect(firstRowOf([older, newer]).translation).toBe("Newer translation");
    expect(firstRowOf([newer, older]).translation).toBe("Newer translation");
  });
});
