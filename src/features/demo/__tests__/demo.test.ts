import { afterEach, describe, expect, it, jest } from "@jest/globals";

import { validateLecturePack } from "@/domain/lecturepack";
import type { LecturePackV1 } from "@/domain/lecturepack";
import {
  applyFailure,
  expectedPackShape,
  HEALTHY_CAPABILITIES,
  listDemoFailures,
  runDemoReplay,
  runPreflight,
  type DemoCapabilities,
  type DemoFailure,
} from "..";
import {
  clearStudyPackRegistry,
  getStudyPack,
} from "../../study-pack-ui/registry";

function normalizeGeneratedAt(pack: LecturePackV1): LecturePackV1 {
  return {
    ...pack,
    provenance: { ...pack.provenance, generatedAt: 0 },
  };
}

function statuses(capabilities: DemoCapabilities): Record<string, string> {
  return Object.fromEntries(
    runPreflight(capabilities).map((item) => [item.id, item.status]),
  );
}

describe("demo replay", () => {
  afterEach(() => {
    clearStudyPackRegistry();
  });

  it("replays deterministically into a valid pack with real citations", async () => {
    const first = await runDemoReplay();
    const second = await runDemoReplay();

    expect(normalizeGeneratedAt(first.pack)).toEqual(
      normalizeGeneratedAt(second.pack),
    );

    const validation = validateLecturePack(first.pack);
    expect(validation.ok).toBe(true);
    expect(first.segments.length).toBeGreaterThanOrEqual(
      expectedPackShape.minSegments,
    );
    expect(first.pack.flashcards.length).toBeGreaterThanOrEqual(
      expectedPackShape.minFlashcards,
    );
    expect(first.pack.quiz).toHaveLength(expectedPackShape.quizCount);

    const known = new Set<string>(expectedPackShape.fixtureSegmentIds);
    const cited = [
      ...first.pack.glossary,
      ...first.pack.flashcards,
      ...first.pack.quiz,
      ...first.pack.dates,
      ...first.pack.offTopic,
    ].flatMap((entry) => entry.segmentIds);

    expect(cited.length).toBeGreaterThan(0);
    for (const segmentId of cited) {
      expect(segmentId.startsWith(expectedPackShape.segmentIdPrefix)).toBe(
        true,
      );
      expect(known.has(segmentId)).toBe(true);
    }
  });

  it("makes zero network calls on the default local path", async () => {
    const originalFetch = globalThis.fetch;
    const throwingFetch = jest.fn(() => {
      throw new Error("network call during replay");
    });
    (globalThis as { fetch: typeof fetch }).fetch =
      throwingFetch as unknown as typeof fetch;

    try {
      const result = await runDemoReplay();
      expect(result.pack.provenance.generator).toBe("local_extractive");
    } finally {
      (globalThis as { fetch: typeof fetch }).fetch = originalFetch;
    }

    expect(throwingFetch).not.toHaveBeenCalled();
  });

  it("maps every failure state to a degraded reason and job status", () => {
    const expected: Readonly<
      Record<
        DemoFailure,
        { readonly degraded: string | undefined; readonly jobStatus: string }
      >
    > = {
      none: { degraded: undefined, jobStatus: "complete" },
      asr_unavailable: { degraded: "asr_unavailable", jobStatus: "failed" },
      translation_model_missing: {
        degraded: "translation_model_missing",
        jobStatus: "complete",
      },
      cloud_consent_denied: {
        degraded: "cloud_consent_denied",
        jobStatus: "complete",
      },
      offline: { degraded: "offline", jobStatus: "complete" },
      schema_violation: { degraded: undefined, jobStatus: "failed" },
      job_interrupted: { degraded: undefined, jobStatus: "failed" },
      crash_recovery: { degraded: "recovered", jobStatus: "queued" },
    };

    const failures = listDemoFailures();
    expect(failures).toHaveLength(8);
    for (const failure of failures) {
      const outcome = applyFailure(failure);
      expect(outcome.failure).toBe(failure);
      expect(outcome.degraded).toBe(expected[failure].degraded);
      expect(outcome.jobStatus).toBe(expected[failure].jobStatus);
      expect(outcome.preflight).toHaveLength(6);
    }

    expect(
      applyFailure("asr_unavailable").preflight.find(
        (item) => item.id === "asr",
      )?.status,
    ).toBe("fail");
    expect(
      applyFailure("offline").preflight.find((item) => item.id === "proxy")
        ?.status,
    ).toBe("warn");
  });

  it("applies the preflight disk and model boundaries", () => {
    const deniedMic = statuses({
      ...HEALTHY_CAPABILITIES,
      micPermission: "denied",
    });
    expect(deniedMic.mic).toBe("fail");

    const disk = (freeDiskMb: number): string => {
      const result = runPreflight({
        ...HEALTHY_CAPABILITIES,
        freeDiskMb,
      }).find((item) => item.id === "disk");
      return result?.status ?? "missing";
    };
    expect(disk(499)).toBe("fail");
    expect(disk(500)).toBe("warn");
    expect(disk(2_048)).toBe("pass");

    const missingModel = statuses({
      ...HEALTHY_CAPABILITIES,
      translationModel: "missing",
    });
    expect(missingModel.translation_model).toBe("warn");

    const all = runPreflight(HEALTHY_CAPABILITIES);
    expect(all.every((item) => item.status === "pass")).toBe(true);
  });

  it("registers the finished pack for the study screen", async () => {
    const result = await runDemoReplay();

    expect(getStudyPack(result.session.id)).toBe(result.pack);
    expect(getStudyPack()).toBe(result.pack);
  });
});
