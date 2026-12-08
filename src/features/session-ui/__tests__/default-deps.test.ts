import { describe, expect, it } from "@jest/globals";

import { selectWebAsrMode } from "../default-deps";

describe("selectWebAsrMode", () => {
  it("maps on-device to browser speech", () => {
    expect(selectWebAsrMode("on_device", undefined)).toBe("browser");
  });

  it("maps cloud to the web server transcription path", () => {
    expect(selectWebAsrMode("cloud", undefined)).toBe("server");
  });

  it("honours an explicit browser or server env override", () => {
    expect(selectWebAsrMode("cloud", "browser")).toBe("browser");
    expect(selectWebAsrMode("on_device", "server")).toBe("server");
    expect(selectWebAsrMode("on_device", "  Browser ")).toBe("browser");
    expect(selectWebAsrMode("cloud", "SERVER")).toBe("server");
  });

  it("ignores an unknown env override and falls back to the mode", () => {
    expect(selectWebAsrMode("on_device", "auto")).toBe("browser");
    expect(selectWebAsrMode("cloud", "")).toBe("server");
  });
});
