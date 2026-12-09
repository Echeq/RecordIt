import { describe, expect, it, jest } from "@jest/globals";

/**
 * The native module is unavailable in Jest, so every persistence call must
 * fall back to the in-memory store instead of throwing. The stored-file
 * migration itself is covered through the pure `parseSettings` helper.
 */
jest.mock("expo-file-system", () => ({
  get Paths(): never {
    throw new Error("expo-file-system is unavailable in tests");
  },
}));

type SettingsModule = typeof import("@/features/recordit/settings");

function freshSettings(): SettingsModule {
  jest.resetModules();
  // `jest.requireActual` reloads after `resetModules` without a native
  // dynamic-import callback (Jest runs CommonJS without VM modules).
  return jest.requireActual("@/features/recordit/settings") as SettingsModule;
}

describe("recordit settings", () => {
  it("defaults both pipelines to local and derives on-device", () => {
    const settings = freshSettings();

    expect(settings.DEFAULT_SETTINGS.processingMode).toBe("on_device");
    expect(settings.DEFAULT_SETTINGS.asrMode).toBe("local");
    expect(settings.DEFAULT_SETTINGS.translationMode).toBe("local");
    expect(settings.getSettings()).toEqual({
      processingMode: "on_device",
      asrMode: "local",
      translationMode: "local",
    });
  });

  it("starts the web on API translation and native on local", async () => {
    const web = freshSettings();
    await expect(web.loadSettings({ isWeb: true })).resolves.toEqual({
      processingMode: "on_device",
      asrMode: "local",
      translationMode: "api",
    });

    const native = freshSettings();
    await expect(native.loadSettings({ isWeb: false })).resolves.toEqual({
      processingMode: "on_device",
      asrMode: "local",
      translationMode: "local",
    });
  });

  it("respects an explicit stored translation choice on every platform", async () => {
    const settings = freshSettings();
    expect(
      settings.parseSettings(
        '{"asrMode":"local","translationMode":"local"}',
      ),
    ).toEqual({
      processingMode: "on_device",
      asrMode: "local",
      translationMode: "local",
    });

    // An explicit in-process choice is not replaced by platform defaults.
    settings.setSettings({ translationMode: "local" });
    await expect(settings.loadSettings({ isWeb: true })).resolves.toEqual({
      processingMode: "on_device",
      asrMode: "local",
      translationMode: "local",
    });
  });

  it("updates one pipeline at a time and derives the legacy mode", () => {
    const settings = freshSettings();

    let next = settings.setSettings({ asrMode: "api" });
    expect(next.asrMode).toBe("api");
    expect(next.translationMode).toBe("local");
    // Only one API lane: the legacy aggregate stays on-device.
    expect(next.processingMode).toBe("on_device");

    next = settings.setSettings({ translationMode: "api" });
    expect(next.asrMode).toBe("api");
    expect(next.translationMode).toBe("api");
    // Both lanes API-backed: the legacy aggregate reads cloud.
    expect(next.processingMode).toBe("cloud");
  });

  it("notifies subscribers until unsubscribed", () => {
    const settings = freshSettings();
    const seen: string[] = [];
    const unsubscribe = settings.subscribe((next) => {
      seen.push(`${next.asrMode}/${next.translationMode}`);
    });

    settings.setSettings({ asrMode: "api" });
    expect(seen).toEqual(["api/local"]);

    settings.setSettings({ translationMode: "api" });
    expect(seen).toEqual(["api/local", "api/api"]);

    unsubscribe();
    settings.setSettings({ asrMode: "local", translationMode: "local" });

    expect(seen).toEqual(["api/local", "api/api"]);
  });

  it("maps a legacy processingMode patch onto both pipelines", () => {
    const settings = freshSettings();

    const next = settings.setSettings({ processingMode: "cloud" });

    expect(next).toEqual({
      processingMode: "cloud",
      asrMode: "api",
      translationMode: "api",
    });

    const back = settings.setSettings({ processingMode: "on_device" });
    expect(back).toEqual({
      processingMode: "on_device",
      asrMode: "local",
      translationMode: "local",
    });
  });

  it("migrates a stored legacy processingMode when parsing", () => {
    const settings = freshSettings();

    expect(settings.parseSettings('{"processingMode":"cloud"}')).toEqual({
      processingMode: "cloud",
      asrMode: "api",
      translationMode: "api",
    });
    expect(settings.parseSettings('{"processingMode":"on_device"}')).toEqual({
      processingMode: "on_device",
      asrMode: "local",
      translationMode: "local",
    });
  });

  it("honours explicit pipeline modes and ignores a stale legacy field", () => {
    const settings = freshSettings();

    expect(
      settings.parseSettings(
        '{"processingMode":"cloud","asrMode":"api","translationMode":"local"}',
      ),
    ).toEqual({
      processingMode: "on_device",
      asrMode: "api",
      translationMode: "local",
    });

    // A partial object fills the missing lane from the legacy field.
    expect(
      settings.parseSettings('{"processingMode":"cloud","asrMode":"local"}'),
    ).toEqual({
      processingMode: "on_device",
      asrMode: "local",
      translationMode: "api",
    });
  });

  it("rejects corrupt or empty JSON", () => {
    const settings = freshSettings();

    expect(settings.parseSettings("not json")).toBeNull();
    expect(settings.parseSettings("{}")).toBeNull();
    expect(settings.parseSettings("null")).toBeNull();
  });

  it("keeps the in-memory fallback when the file system is unavailable", async () => {
    const settings = freshSettings();
    settings.setSettings({ asrMode: "api", translationMode: "local" });

    await expect(settings.saveSettings()).resolves.toBeUndefined();
    const loaded = await settings.loadSettings();

    expect(loaded).toEqual({
      processingMode: "on_device",
      asrMode: "api",
      translationMode: "local",
    });
  });
});
