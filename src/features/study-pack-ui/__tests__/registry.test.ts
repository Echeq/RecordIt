import { beforeEach, describe, expect, it } from "@jest/globals";

import type { LecturePackV2 } from "@/domain/lecturepack-v2";
import { LECTURE_PACK_V2_FIXTURE } from "@/domain/__tests__/fixtures/lecture-pack-v2";

import {
  clearStudyPackRegistry,
  getStudyPack,
  getStudyPackEntry,
  removeStudyPack,
  setLatestStudyPack,
} from "../registry";

/** Builds a pack for `sessionId` from the shared fixture. */
function makePack(sessionId: string): LecturePackV2 {
  const fixture = LECTURE_PACK_V2_FIXTURE;
  return { ...fixture, session: { ...fixture.session, id: sessionId } };
}

describe("study pack registry", () => {
  beforeEach(() => {
    clearStudyPackRegistry();
  });

  it("resolves a demo pack with its origin by id and as the latest entry", () => {
    const pack = makePack("sess_demo");

    setLatestStudyPack(pack, "demo");

    expect(getStudyPackEntry("sess_demo")).toEqual({ pack, origin: "demo" });
    expect(getStudyPackEntry()).toEqual({ pack, origin: "demo" });
  });

  it("registers a pack as live when no origin is given", () => {
    const pack = makePack("sess_live");

    setLatestStudyPack(pack);

    expect(getStudyPackEntry("sess_live")).toEqual({ pack, origin: "live" });
    expect(getStudyPackEntry()).toEqual({ pack, origin: "live" });
  });

  it("returns exactly the pack of the entry for both resolution rules", () => {
    const first = makePack("sess_first");
    const second = makePack("sess_second");
    setLatestStudyPack(first, "demo");
    setLatestStudyPack(second);

    // A session id resolves that session only, even when it is not the latest.
    expect(getStudyPack("sess_first")).toBe(first);
    expect(getStudyPack("sess_first")).toBe(
      getStudyPackEntry("sess_first")?.pack,
    );
    expect(getStudyPack("sess_missing")).toBeNull();
    expect(getStudyPackEntry("sess_missing")).toBeNull();

    // No id resolves the most recent entry.
    expect(getStudyPack()).toBe(second);
    expect(getStudyPack()).toBe(getStudyPackEntry()?.pack);
  });

  it("removes the entry and clears latest when it pointed at that session", () => {
    const older = makePack("sess_older");
    const newest = makePack("sess_newest");
    setLatestStudyPack(older, "demo");
    setLatestStudyPack(newest, "demo");

    removeStudyPack("sess_newest");

    expect(getStudyPackEntry("sess_newest")).toBeNull();
    expect(getStudyPackEntry()).toBeNull();
    expect(getStudyPack()).toBeNull();
    // The older entry stays registered; latest does not fall back to it.
    expect(getStudyPackEntry("sess_older")?.pack).toBe(older);
  });

  it("removes the entry but keeps latest pointed at another session", () => {
    const older = makePack("sess_older");
    const newest = makePack("sess_newest");
    setLatestStudyPack(older);
    setLatestStudyPack(newest);

    removeStudyPack("sess_older");

    expect(getStudyPackEntry("sess_older")).toBeNull();
    expect(getStudyPackEntry()).toEqual({ pack: newest, origin: "live" });
    expect(getStudyPack()).toBe(newest);
  });

  it("ignores removal of a session that was never registered", () => {
    const pack = makePack("sess_only");
    setLatestStudyPack(pack, "demo");

    removeStudyPack("sess_missing");

    expect(getStudyPackEntry()).toEqual({ pack, origin: "demo" });
  });
});
