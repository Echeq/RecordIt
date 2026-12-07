import { describe, expect, it, jest } from "@jest/globals";

/**
 * The native module is unavailable in Jest, so every persistence call must
 * fall back to the in-memory store instead of throwing.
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
  it("defaults to on-device processing", () => {
    const settings = freshSettings();

    expect(settings.DEFAULT_SETTINGS.processingMode).toBe("on_device");
    expect(settings.getSettings()).toEqual({ processingMode: "on_device" });
  });

  it("updates settings and notifies subscribers until unsubscribed", () => {
    const settings = freshSettings();
    const seen: string[] = [];
    const unsubscribe = settings.subscribe((next) => {
      seen.push(next.processingMode);
    });

    const next = settings.setSettings({ processingMode: "cloud" });

    expect(next.processingMode).toBe("cloud");
    expect(settings.getSettings().processingMode).toBe("cloud");
    expect(seen).toEqual(["cloud"]);

    unsubscribe();
    settings.setSettings({ processingMode: "on_device" });

    expect(seen).toEqual(["cloud"]);
  });

  it("round-trips cloud mode through the in-memory fallback", async () => {
    const settings = freshSettings();
    settings.setSettings({ processingMode: "cloud" });

    await expect(settings.saveSettings()).resolves.toBeUndefined();

    const loaded = await settings.loadSettings();

    expect(loaded.processingMode).toBe("cloud");
    expect(settings.getSettings().processingMode).toBe("cloud");
  });
});
