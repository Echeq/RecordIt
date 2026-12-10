/**
 * Contract tests for the companion proxy handlers.
 *
 * Everything runs in-process: no sockets, no network, no real provider keys.
 */

import { describe, expect, it } from "@jest/globals";

import {
  validateLecturePack,
  type LecturePackV1,
} from "../../domain/lecturepack";
import {
  DEFAULT_OPENAI_BASE_URL,
  DEFAULT_OPENAI_MODEL,
  DEFAULT_OPENAI_TRANSCRIBE_MODEL,
} from "../config";
import {
  createCredentialStore,
  type CredentialStore,
} from "../credentials";
import {
  handleStudyPack,
  handleTranslate,
  type HandlerDeps,
} from "../handlers";
import type { Provider } from "../provider";

const SEGMENTS = [
  {
    id: "seg-1",
    index: 0,
    startMs: 0,
    endMs: 2000,
    zh: "今天讲线性代数",
    confidence: 0.9,
  },
  {
    id: "seg-2",
    index: 1,
    startMs: 2000,
    endMs: 4500,
    zh: "期中考试在2026年5月10日",
    confidence: 0.85,
  },
  {
    id: "seg-3",
    index: 2,
    startMs: 4500,
    endMs: 6000,
    zh: "记住矩阵乘法",
    confidence: 0.8,
  },
];

const SESSION = {
  id: "session-1",
  title: "Lecture one",
  startedAt: 1700000000000,
  endedAt: 1700003600000,
  durationMs: 3600000,
  platform: "ios",
  asrEngine: "apple-on-device",
  targetLanguage: "en",
};

function translateBody(): Record<string, unknown> {
  return {
    targetLang: "en",
    segments: [
      { id: "seg-1", zh: "今天讲线性代数" },
      { id: "seg-2", zh: "期中考试在2026年5月10日" },
    ],
    consent: { cloudTranslation: true },
  };
}

function studyBody(): Record<string, unknown> {
  return {
    session: { ...SESSION },
    segments: SEGMENTS.map((segment) => ({ ...segment })),
    consent: { cloudSummary: true },
  };
}

function credentialStore(): CredentialStore {
  return createCredentialStore({
    apiKey: undefined,
    baseUrl: DEFAULT_OPENAI_BASE_URL,
    chatModel: DEFAULT_OPENAI_MODEL,
    transcribeModel: DEFAULT_OPENAI_TRANSCRIBE_MODEL,
  });
}

function stubDeps(): HandlerDeps {
  const provider: Provider = {
    translate: async () => {
      throw new Error("stub mode must not call the provider");
    },
    studyPack: async () => {
      throw new Error("stub mode must not call the provider");
    },
    transcribe: async () => {
      throw new Error("stub mode must not call the provider");
    },
    testCredentials: async () => {
      throw new Error("stub mode must not call the provider");
    },
  };
  return {
    credentials: credentialStore(),
    getMode: () => "stub",
    provider,
  };
}

function liveDeps(provider: Provider): HandlerDeps {
  return {
    credentials: credentialStore(),
    getMode: () => "live",
    provider,
  };
}

describe("POST /v1/translate", () => {
  it("rejects a missing consent with 403", async () => {
    const body = translateBody();
    delete body.consent;
    const result = await handleTranslate(body, stubDeps());
    expect(result.status).toBe(403);
    expect(result.body).toMatchObject({
      error: { code: "consent_required" },
    });
  });

  it("rejects malformed bodies with 400", async () => {
    const cases: unknown[] = [
      null,
      { targetLang: "en" },
      { targetLang: "fr", segments: [{ id: "a", zh: "x" }], consent: { cloudTranslation: true } },
      { targetLang: "en", segments: [], consent: { cloudTranslation: true } },
      {
        targetLang: "en",
        segments: [{ id: "a", zh: "x" }],
        consent: { cloudTranslation: true },
        unexpected: true,
      },
      {
        targetLang: "en",
        segments: [{ id: "a", zh: "x" }],
        consent: { cloudTranslation: "yes" },
      },
      {
        targetLang: "en",
        segments: [{ id: "a", zh: "x" }],
        consent: { cloudTranslation: true },
        apiKey: "sk-client-should-not-send-this",
      },
    ];
    for (const body of cases) {
      const result = await handleTranslate(body, stubDeps());
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({ error: { code: "validation_error" } });
    }
  });

  it("accepts a valid body and returns one translation per segment", async () => {
    const result = await handleTranslate(translateBody(), stubDeps());
    expect(result.status).toBe(200);
    const body = result.body as {
      translations: {
        id: string;
        text: string;
        lane: string;
        confidence: number;
      }[];
    };
    expect(body.translations).toHaveLength(2);
    expect(body.translations[0]).toEqual({
      id: "seg-1",
      text: "[EN] 今天讲线性代数",
      lane: "mock",
      confidence: 1,
    });
    expect(body.translations[1].id).toBe("seg-2");
  });

  it("uses the Spanish prefix when targetLang is es", async () => {
    const body = translateBody();
    body.targetLang = "es";
    const result = await handleTranslate(body, stubDeps());
    expect(result.status).toBe(200);
    const translations = (result.body as { translations: { text: string }[] })
      .translations;
    expect(translations[0].text).toBe("[ES] 今天讲线性代数");
  });

  it("accepts en->zh and returns the Chinese prefix", async () => {
    const body = translateBody();
    body.sourceLang = "en";
    body.targetLang = "zh";
    body.segments = [{ id: "seg-1", zh: "hello world" }];
    const result = await handleTranslate(body, stubDeps());
    expect(result.status).toBe(200);
    const translations = (result.body as { translations: { text: string }[] })
      .translations;
    expect(translations[0].text).toBe("[ZH] hello world");
  });

  it("rejects the unsupported en->es pair with 400", async () => {
    const body = translateBody();
    body.sourceLang = "en";
    body.targetLang = "es";
    const result = await handleTranslate(body, stubDeps());
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ error: { code: "validation_error" } });
  });
});

describe("POST /v1/study-pack", () => {
  it("rejects cloudSummary false with 403", async () => {
    const body = studyBody();
    body.consent = { cloudSummary: false };
    const result = await handleStudyPack(body, stubDeps());
    expect(result.status).toBe(403);
    expect(result.body).toMatchObject({ error: { code: "consent_required" } });
  });

  it("rejects a missing consent object with 403", async () => {
    const body = studyBody();
    delete body.consent;
    const result = await handleStudyPack(body, stubDeps());
    expect(result.status).toBe(403);
  });

  it("rejects malformed bodies with 400", async () => {
    const emptySegments = studyBody();
    emptySegments.segments = [];
    const unknownField = studyBody();
    unknownField.extra = 1;
    const badSession = studyBody();
    badSession.session = { ...SESSION, platform: "windows" };
    const badConfidence = studyBody();
    badConfidence.segments = [
      { ...SEGMENTS[0], confidence: 3 },
    ];
    const cases: unknown[] = [
      {},
      emptySegments,
      unknownField,
      badSession,
      badConfidence,
    ];
    for (const body of cases) {
      const result = await handleStudyPack(body, stubDeps());
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({ error: { code: "validation_error" } });
    }
  });

  it("accepts a valid body and returns a valid pack with real citations", async () => {
    const result = await handleStudyPack(studyBody(), stubDeps());
    expect(result.status).toBe(200);

    const validation = validateLecturePack(result.body);
    expect(validation.ok).toBe(true);
    if (!validation.ok) {
      return;
    }
    const pack: LecturePackV1 = validation.value;
    expect(pack.session.sourceLanguage).toBe("zh");
    expect(pack.summary.keyPoints.length).toBeGreaterThanOrEqual(3);
    expect(pack.summary.keyPoints.length).toBeLessThanOrEqual(5);
    expect(pack.glossary).toHaveLength(5);
    expect(pack.dates.length).toBeGreaterThanOrEqual(1);
    expect(pack.flashcards).toHaveLength(12);
    expect(pack.quiz).toHaveLength(5);
    expect(pack.provenance).toEqual({
      generator: "cloud",
      model: "stub",
      generatedAt: SESSION.endedAt,
    });

    const realIds = new Set(SEGMENTS.map((segment) => segment.id));
    const citedLists = [
      ...pack.glossary.map((entry) => entry.segmentIds),
      ...pack.dates.map((entry) => entry.segmentIds),
      ...pack.flashcards.map((entry) => entry.segmentIds),
      ...pack.quiz.map((entry) => entry.segmentIds),
      ...pack.offTopic.map((entry) => entry.segmentIds),
    ];
    expect(citedLists.length).toBeGreaterThan(0);
    for (const ids of citedLists) {
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(realIds.has(id)).toBe(true);
      }
    }

    for (const question of pack.quiz) {
      expect(question.options).toHaveLength(4);
      expect(question.answerIndex).toBeGreaterThanOrEqual(0);
      expect(question.answerIndex).toBeLessThanOrEqual(3);
    }
  });

  it("accepts a session recorded on the web and echoes its platform", async () => {
    const body = studyBody();
    body.session = { ...SESSION, platform: "web" };
    const result = await handleStudyPack(body, stubDeps());

    expect(result.status).toBe(200);
    const validation = validateLecturePack(result.body);
    expect(validation.ok).toBe(true);
    if (validation.ok) {
      expect(validation.value.session.platform).toBe("web");
    }
  });
});

describe("audio payloads", () => {
  it("rejects a translate body containing audio", async () => {
    const body = translateBody();
    body.audio = "AAAA";
    const result = await handleTranslate(body, stubDeps());
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ error: { code: "audio_not_allowed" } });
  });

  it("rejects a study-pack body containing pcm", async () => {
    const body = studyBody();
    body.pcm = [1, 2, 3];
    const result = await handleStudyPack(body, stubDeps());
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ error: { code: "audio_not_allowed" } });
  });
});

describe("stub determinism", () => {
  it("returns identical output across two calls", async () => {
    const first = await handleTranslate(translateBody(), stubDeps());
    const second = await handleTranslate(translateBody(), stubDeps());
    expect(second).toEqual(first);

    const firstPack = await handleStudyPack(studyBody(), stubDeps());
    const secondPack = await handleStudyPack(studyBody(), stubDeps());
    expect(secondPack).toEqual(firstPack);
  });
});

describe("live mode failure handling", () => {
  it("maps a provider returning invalid JSON to a typed 502", async () => {
    const provider: Provider = {
      translate: async () => [],
      studyPack: async () => "not-a-json-pack" as unknown as LecturePackV1,
      transcribe: async () => ({ text: "" }),
      testCredentials: async () => {
        throw new Error("testCredentials is not used by these tests");
      },
    };
    const result = await handleStudyPack(studyBody(), liveDeps(provider));
    expect(result.status).toBe(502);
    expect(result.body).toMatchObject({
      error: { code: "invalid_provider_response" },
    });
  });

  it("maps a provider returning a schema-invalid pack to a typed 502", async () => {
    const provider: Provider = {
      translate: async () => [],
      studyPack: async () =>
        ({
          schemaVersion: "LecturePack JSON v1",
          session: {},
          summary: { text: "x", keyPoints: [] },
          glossary: [],
          dates: [],
          flashcards: [],
          quiz: [],
          offTopic: [],
          provenance: { generator: "cloud", generatedAt: 1 },
        }) as unknown as LecturePackV1,
      transcribe: async () => ({ text: "" }),
      testCredentials: async () => {
        throw new Error("testCredentials is not used by these tests");
      },
    };
    const result = await handleStudyPack(studyBody(), liveDeps(provider));
    expect(result.status).toBe(502);
    expect(result.body).toMatchObject({
      error: { code: "invalid_provider_response" },
    });
  });

  it("maps a provider that throws to a typed 500", async () => {
    const provider: Provider = {
      translate: async () => {
        throw new Error("network down");
      },
      studyPack: async () => {
        throw new Error("network down");
      },
      transcribe: async () => {
        throw new Error("network down");
      },
      testCredentials: async () => {
        throw new Error("network down");
      },
    };
    const result = await handleTranslate(translateBody(), liveDeps(provider));
    expect(result.status).toBe(500);
    expect(result.body).toMatchObject({
      error: { code: "internal_error" },
    });
  });
});
