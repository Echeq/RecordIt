import "fake-indexeddb/auto";
import { describe, it, expect } from "@jest/globals";
import { createPersistentRepositories } from "../browser/persistent-repositories";
import { createIndexedDbPersistentStore } from "../browser/persistent-store";
import { LECTURE_PACK_V2_FIXTURE } from "./fixtures/lecture-pack-v2";
import { validateLecturePack } from "../lecturepack-v3";
import { pack } from "./fixtures/teaching-pack";
import { listSavedSessions } from "@/features/study-pack-ui/saved-sessions";

describe("IndexedDB v2/v3 refresh and history consistency", () => {
  it("restores both versions and updates shared history after deletion without clearing the database", async () => {
    const store = createIndexedDbPersistentStore({
      dbName: "recordit-teaching-test",
    });
    expect(store).not.toBeNull();
    const repos = await createPersistentRepositories(store!);
    for (const [id, content] of [
      ["legacy", LECTURE_PACK_V2_FIXTURE],
      ["teaching", pack],
    ] as const) {
      await repos.sessions.createSession({
        id,
        title: id,
        startedAt: 0,
        endedAt: 10,
        durationMs: 10,
        platform: "web",
        asrEngine: "fixture",
        targetLanguage: "en",
        studyPackLanguage: "en",
        sourceLanguage: "zh",
        status: "stopped",
        packStatus: "complete",
      });
      await repos.studyPacks.savePack({
        sessionId: id,
        schemaVersion: content.schemaVersion,
        content: content,
        generator: "cloud",
        status: "complete",
        updatedAt: 1,
      });
    }
    await repos.flush();
    const refreshed = await createPersistentRepositories(store!);
    const rows = await listSavedSessions(refreshed);
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.pack !== null)).toHaveLength(2);
    for (const row of rows)
      expect(
        validateLecturePack(
          (await refreshed.studyPacks.getPack(row.sessionId))?.content,
        ).ok,
      ).toBe(true);
    await refreshed.sessions.deleteSession("teaching");
    expect(await refreshed.studyPacks.getPack("teaching")).toBeNull();
    await refreshed.flush();
    const next = await createPersistentRepositories(store!);
    expect(await listSavedSessions(next)).toHaveLength(1);
    expect(
      (await next.studyPacks.getPack("legacy"))?.content.schemaVersion,
    ).toBe("LecturePack JSON v2");
  });
});
