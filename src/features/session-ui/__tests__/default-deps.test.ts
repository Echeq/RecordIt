import { describe, expect, it } from "@jest/globals";

import { selectWebAsrMode } from "../default-deps";

describe("selectWebAsrMode", () => {
  it("maps on-device to the in-browser Whisper adapter", () => {
    expect(selectWebAsrMode("on_device", undefined)).toBe("whisper");
  });

  it("maps cloud to the web server transcription path", () => {
    expect(selectWebAsrMode("cloud", undefined)).toBe("server");
  });

  it("honours an explicit browser, server or whisper env override", () => {
    expect(selectWebAsrMode("cloud", "browser")).toBe("browser");
    expect(selectWebAsrMode("on_device", "server")).toBe("server");
    expect(selectWebAsrMode("cloud", "whisper")).toBe("whisper");
    expect(selectWebAsrMode("on_device", "  Browser ")).toBe("browser");
    expect(selectWebAsrMode("cloud", "SERVER")).toBe("server");
    expect(selectWebAsrMode("cloud", "WHISPER")).toBe("whisper");
  });

  it("ignores an unknown env override and falls back to the mode", () => {
    expect(selectWebAsrMode("on_device", "auto")).toBe("whisper");
    expect(selectWebAsrMode("cloud", "")).toBe("server");
  });
});
