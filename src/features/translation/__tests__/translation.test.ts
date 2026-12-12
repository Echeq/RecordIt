import { describe, expect, it } from "@jest/globals";

import { MemoryTranslationRepository } from "../../../domain/memory";
import type { Segment } from "../../../domain/types";
import { CloudTranslationError, createCloudEngine } from "../cloud";
import { createMockEngine } from "../mock";
import {
  ConfidenceTracker,
  LatencyTracker,
  decideEngine,
  shouldEscalateToCloud,
} from "../policy";
import type { EngineDecisionInput } from "../policy";
import {
  createLanguageState,
  createTranslationCoordinator,
  laneLabel,
  TranslationUnavailableError,
} from "../state";
import { isSupportedPair } from "../types";
import type {
  TargetLang,
  TranslationEngine,
  TranslationOutput,
} from "../types";

function segment(id: string, isFinal = true): Segment {
  return {
    id,
    sessionId: "sess",
    index: Number(id.replace(/\D/gu, "")) || 0,
    startMs: 0,
    endMs: 1000,
    zh: `源文本-${id}`,
    confidence: 0.9,
    source: "on_device",
    isFinal,
  };
}

interface FakeEngineOptions {
  readonly lane: TranslationEngine["lane"];
  readonly hasModel?: boolean;
  readonly supportsPair?: boolean;
  readonly confidence?: number;
  readonly render?: (text: string, target: TargetLang) => string;
}

function fakeEngine(
  options: FakeEngineOptions,
): TranslationEngine & { readonly calls: number } {
  let calls = 0;
  return {
    name: `fake-${options.lane}`,
    lane: options.lane,
    get calls(): number {
      return calls;
    },
    capabilities() {
      const hasModel = options.hasModel ?? true;
      return {
        hasModel,
        supportsPair: options.supportsPair ?? hasModel,
        onDevice: options.lane === "on_device",
      };
    },
    async translate(
      text: string,
      target: TargetLang,
    ): Promise<TranslationOutput> {
      calls += 1;
      return {
        text: options.render
          ? options.render(text, target)
          : `[${options.lane}] ${text}`,
        confidence: options.confidence ?? 0.9,
      };
    },
  };
}

const baseInput: EngineDecisionInput = {
  mode: "auto",
  hasOnDeviceModel: true,
  supportsPair: true,
  p95LatencyMs: 500,
  consecutiveLowConfidence: 0,
  userWantsHighQuality: false,
  cloudConsentGranted: true,
  online: true,
};

describe("decideEngine", () => {
  it("keeps a healthy pair on-device", () => {
    const decision = decideEngine(baseInput);
    expect(decision.engine).toBe("on_device");
    expect(decision.status).toBe("on_device");
  });

  it("fires on a missing model and does not fire with the model present", () => {
    const missing = decideEngine({ ...baseInput, hasOnDeviceModel: false });
    expect(missing.engine).toBe("cloud");
    expect(
      decideEngine({
        ...baseInput,
        hasOnDeviceModel: false,
        cloudConsentGranted: false,
      }).status,
    ).toBe("blocked_consent");
    expect(decideEngine(baseInput).engine).toBe("on_device");
  });

  it("fires on an unsupported pair", () => {
    const decision = decideEngine({ ...baseInput, supportsPair: false });
    expect(decision.engine).toBe("cloud");
    expect(decision.status).toBe("cloud");
  });

  it("fires only above the 2500 ms p95 budget", () => {
    expect(decideEngine({ ...baseInput, p95LatencyMs: 2500 }).engine).toBe(
      "on_device",
    );
    expect(decideEngine({ ...baseInput, p95LatencyMs: 2501 }).engine).toBe(
      "cloud",
    );
  });

  it("escalates only after two consecutive low-confidence results", () => {
    expect(
      decideEngine({ ...baseInput, consecutiveLowConfidence: 1 }).engine,
    ).toBe("on_device");
    expect(
      decideEngine({ ...baseInput, consecutiveLowConfidence: 2 }).engine,
    ).toBe("cloud");
  });

  it("honours high-quality mode and high-quality user choice", () => {
    expect(decideEngine({ ...baseInput, mode: "high_quality" }).engine).toBe(
      "cloud",
    );
    expect(
      decideEngine({ ...baseInput, userWantsHighQuality: true }).engine,
    ).toBe("cloud");
    expect(
      decideEngine({
        ...baseInput,
        mode: "high_quality",
        cloudConsentGranted: false,
      }).status,
    ).toBe("blocked_consent");
  });

  it("keeps on_device_only on the device or returns none", () => {
    expect(
      decideEngine({
        ...baseInput,
        mode: "on_device_only",
        p95LatencyMs: 9000,
        consecutiveLowConfidence: 5,
      }).engine,
    ).toBe("on_device");
    expect(
      decideEngine({
        ...baseInput,
        mode: "on_device_only",
        hasOnDeviceModel: false,
      }).engine,
    ).toBe("none");
  });

  it("gates cloud mode on consent and connectivity", () => {
    expect(decideEngine({ ...baseInput, mode: "cloud" }).engine).toBe("cloud");
    expect(
      decideEngine({
        ...baseInput,
        mode: "cloud",
        cloudConsentGranted: false,
      }),
    ).toMatchObject({ engine: "none", status: "blocked_consent" });
    expect(
      decideEngine({ ...baseInput, mode: "cloud", online: false }),
    ).toMatchObject({ engine: "none", status: "degraded" });
  });

  it("keeps on-device best effort when offline or unconsented", () => {
    expect(
      decideEngine({
        ...baseInput,
        online: false,
        p95LatencyMs: 9000,
      }),
    ).toMatchObject({ engine: "on_device", status: "degraded" });
    expect(
      decideEngine({
        ...baseInput,
        cloudConsentGranted: false,
        consecutiveLowConfidence: 3,
      }),
    ).toMatchObject({ engine: "on_device", status: "degraded" });
    expect(
      decideEngine({
        ...baseInput,
        hasOnDeviceModel: false,
        online: false,
      }),
    ).toMatchObject({ engine: "none", status: "degraded" });
  });
});

describe("trackers", () => {
  it("computes a nearest-rank p95 and keeps the window", () => {
    const tracker = new LatencyTracker(3);
    tracker.record(100);
    tracker.record(200);
    tracker.record(300);
    expect(tracker.p95()).toBe(300);
    tracker.record(400);
    expect(tracker.p95()).toBe(400);
    expect(tracker.size).toBe(3);
    expect(new LatencyTracker().p95()).toBe(0);
  });

  it("counts trailing confidences below a threshold", () => {
    const tracker = new ConfidenceTracker();
    tracker.record(0.2);
    tracker.record(0.3);
    expect(tracker.consecutiveBelow()).toBe(2);
    tracker.record(0.9);
    expect(tracker.consecutiveBelow()).toBe(0);
    tracker.record(0.7);
    expect(tracker.consecutiveBelow(0.8)).toBe(1);
  });

  it("escalates only weak on-device results", () => {
    expect(shouldEscalateToCloud({ lane: "on_device", confidence: 0.4 })).toBe(
      true,
    );
    expect(shouldEscalateToCloud({ lane: "on_device", confidence: 0.6 })).toBe(
      false,
    );
    expect(shouldEscalateToCloud({ lane: "cloud", confidence: 0.1 })).toBe(
      false,
    );
    expect(shouldEscalateToCloud(null)).toBe(false);
  });
});

describe("language state", () => {
  it("defaults to English and toggles between lanes", () => {
    const store = createLanguageState();
    const seen: TargetLang[] = [];
    const unsubscribe = store.subscribe((lang) => seen.push(lang));

    expect(store.get()).toBe("en");
    expect(store.toggle()).toBe("es");
    expect(store.toggle()).toBe("en");
    expect(store.set("es")).toBe("es");
    expect(store.set("es")).toBe("es");
    expect(seen).toEqual(["es", "en", "es"]);

    unsubscribe();
    store.set("en");
    expect(seen).toEqual(["es", "en", "es"]);
  });
});

describe("translation coordinator", () => {
  it("blocks cloud without translation_cloud consent", async () => {
    const repo = new MemoryTranslationRepository();
    const cloud = fakeEngine({ lane: "cloud" });
    const coordinator = createTranslationCoordinator({
      mlkit: fakeEngine({ lane: "on_device" }),
      cloud,
      mock: createMockEngine(),
      repo,
      consentProvider: { hasConsent: () => false },
      mode: "cloud",
    });

    await expect(
      coordinator.translateSegment(segment("seg1"), "en"),
    ).rejects.toMatchObject({ status: "blocked_consent" });
    expect(cloud.calls).toBe(0);
    expect(coordinator.getStatus()).toBe("blocked_consent");
  });

  it("persists on-device and cloud rows with the right lane", async () => {
    const repo = new MemoryTranslationRepository();
    const mlkit = fakeEngine({ lane: "on_device" });
    const cloud = fakeEngine({ lane: "cloud" });

    const onDevice = createTranslationCoordinator({
      mlkit,
      cloud,
      mock: createMockEngine(),
      repo,
      consentProvider: { hasConsent: () => true },
    });
    const first = await onDevice.translateSegment(segment("segA"), "en");
    expect(first.lane).toBe("on_device");
    expect(first.createdAt).toBeGreaterThan(0);
    expect(onDevice.getStatus()).toBe("on_device");
    expect(
      (await repo.listTranslations("segA")).map((row) => row.lane),
    ).toEqual(["on_device"]);

    const cloudOnly = createTranslationCoordinator({
      mlkit,
      cloud,
      mock: createMockEngine(),
      repo,
      consentProvider: { hasConsent: () => true },
      mode: "cloud",
    });
    const second = await cloudOnly.translateSegment(segment("segB"), "es");
    expect(second.lane).toBe("cloud");
    expect(cloudOnly.getStatus()).toBe("cloud");
    expect(
      (await repo.listTranslations("segB")).map((row) => row.lane),
    ).toEqual(["cloud"]);
  });

  it("escalates from on-device to cloud after two low-confidence results", async () => {
    const repo = new MemoryTranslationRepository();
    const mlkit = fakeEngine({ lane: "on_device", confidence: 0.2 });
    const cloud = fakeEngine({ lane: "cloud", confidence: 0.95 });

    const coordinator = createTranslationCoordinator({
      mlkit,
      cloud,
      mock: createMockEngine(),
      repo,
      consentProvider: { hasConsent: () => true },
    });

    const first = await coordinator.translateSegment(segment("seg1"), "en");
    const second = await coordinator.translateSegment(segment("seg2"), "en");
    const third = await coordinator.translateSegment(segment("seg3"), "en");

    expect(first.lane).toBe("on_device");
    expect(second.lane).toBe("on_device");
    expect(third.lane).toBe("cloud");
    expect(cloud.calls).toBe(1);
    expect(
      (await repo.listTranslations("seg3")).map((row) => row.lane),
    ).toEqual(["cloud"]);
  });

  it("records the provider error on a 401 and clears it after a success", async () => {
    const repo = new MemoryTranslationRepository();
    const providerMessage =
      "The translation provider returned HTTP 401: failed to authenticate API key";
    let calls = 0;
    const cloud: TranslationEngine = {
      name: "proxy-cloud",
      lane: "cloud",
      capabilities: () => ({
        hasModel: true,
        supportsPair: true,
        onDevice: false,
      }),
      async translate(): Promise<TranslationOutput> {
        calls += 1;
        if (calls === 1) {
          throw new CloudTranslationError(
            502,
            "provider_error",
            providerMessage,
          );
        }
        return { text: "ok", confidence: 1 };
      },
    };
    const coordinator = createTranslationCoordinator({
      mlkit: null,
      cloud,
      mock: createMockEngine(),
      repo,
      consentProvider: { hasConsent: () => true },
      mode: "cloud",
    });
    const seen: (string | null)[] = [];
    coordinator.subscribeError((message) => seen.push(message));

    await expect(
      coordinator.translateSegment(segment("segFail"), "en"),
    ).rejects.toThrow(/401/);
    expect(coordinator.getLastError()).toBe(providerMessage);
    expect(coordinator.getStatus()).toBe("error");

    const result = await coordinator.translateSegment(segment("segOk"), "en");
    expect(result.text).toBe("ok");
    expect(coordinator.getLastError()).toBeNull();
    expect(seen).toEqual([providerMessage, null]);
  });
});

describe("language pairs", () => {
  it.each(["zh", "en"] as const)(
    "returns the original %s transcript without invoking either translation engine",
    async (sourceLanguage) => {
      const cloud = fakeEngine({ lane: "cloud" }),
        local = fakeEngine({ lane: "on_device" });
      const mock = createMockEngine();
      const coordinator = createTranslationCoordinator({
        mock,
        mlkit: local,
        cloud,
        repo: new MemoryTranslationRepository(),
        sourceLanguage,
        mode: "cloud",
        consentProvider: { hasConsent: () => true },
      });
      const source = segment("identity-1");
      expect(
        (await coordinator.translateSegment(source, sourceLanguage)).text,
      ).toBe(source.zh);
      expect(
        (await coordinator.retranslateHighQuality(source, sourceLanguage)).text,
      ).toBe(source.zh);
      expect(cloud.calls).toBe(0);
      expect(local.calls).toBe(0);
      expect(mock.calls).toBe(0);
    },
  );
  it("supports zh->en, zh->es and en->zh but rejects en->es", () => {
    expect(isSupportedPair("zh", "en")).toBe(true);
    expect(isSupportedPair("zh", "es")).toBe(true);
    expect(isSupportedPair("en", "zh")).toBe(true);
    expect(isSupportedPair("en", "es")).toBe(false);
  });

  it("translates en->zh with the mock engine and rejects en->es", async () => {
    const repo = new MemoryTranslationRepository();
    const mock = createMockEngine();
    const coordinator = createTranslationCoordinator({
      mlkit: null,
      cloud: null,
      mock,
      repo,
      sourceLanguage: "en",
      forceMock: true,
    });

    const result = await coordinator.translateSegment(segment("seg1"), "zh");
    expect(result).toMatchObject({
      lang: "zh",
      text: "[ZH] 源文本-seg1",
      lane: "mock",
    });

    await expect(
      coordinator.translateSegment(segment("seg2"), "es"),
    ).rejects.toBeInstanceOf(TranslationUnavailableError);
    expect(mock.calls).toBe(1);
    expect(coordinator.getStatus()).toBe("error");
  });
});

describe("mock engine", () => {
  it("is deterministic per target language", async () => {
    const mock = createMockEngine();
    expect(mock.lane).toBe("mock");
    await expect(mock.translate("你好", "en", "zh")).resolves.toEqual({
      text: "[EN] 你好",
      confidence: 1,
    });
    await expect(mock.translate("你好", "es", "zh")).resolves.toEqual({
      text: "[ES] 你好",
      confidence: 1,
    });
    await expect(mock.translate("hello", "zh", "en")).resolves.toEqual({
      text: "[ZH] hello",
      confidence: 1,
    });
    expect(mock.calls).toBe(3);
  });

  it("injects failures for the first N calls", async () => {
    const mock = createMockEngine({ failures: 1 });
    await expect(mock.translate("a", "en")).rejects.toThrow(
      "mock translation failure",
    );
    await expect(mock.translate("a", "en")).resolves.toEqual({
      text: "[EN] a",
      confidence: 1,
    });
  });
});

describe("cloud engine lane", () => {
  function fetchReturning(body: unknown): typeof fetch {
    return (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => body,
      }) as unknown as Response) as unknown as typeof fetch;
  }

  it("passes the mock lane from a stub-mode proxy response through", async () => {
    const engine = createCloudEngine({
      baseUrl: "http://localhost:8787",
      fetchImpl: fetchReturning({
        translations: [
          { id: "segment", text: "[EN] 你好", lane: "mock", confidence: 1 },
        ],
      }),
    });

    await expect(engine.translate("你好", "en")).resolves.toEqual({
      text: "[EN] 你好",
      confidence: 1,
      lane: "mock",
    });
  });

  it("defaults a missing lane to cloud", async () => {
    const engine = createCloudEngine({
      baseUrl: "http://localhost:8787",
      fetchImpl: fetchReturning({
        translations: [{ id: "segment", text: "Hello", confidence: 0.8 }],
      }),
    });

    await expect(engine.translate("你好", "en")).resolves.toEqual({
      text: "Hello",
      confidence: 0.8,
      lane: "cloud",
    });
  });
});

describe("laneLabel", () => {
  it("renders the three lanes", () => {
    expect(laneLabel("on_device")).toBe("On-device");
    expect(laneLabel("cloud")).toBe("Cloud");
    expect(laneLabel("mock")).toBe("Mock");
  });
});
