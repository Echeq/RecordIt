import { describe, expect, it } from "@jest/globals";

import { DEFAULT_API_BASE_URL, parseEnv } from "../env";

describe("parseEnv", () => {
  it("falls back to defaults for an empty environment", () => {
    expect(parseEnv({})).toEqual({
      mockMode: false,
      apiBaseUrl: DEFAULT_API_BASE_URL,
    });
  });

  it("enables mock mode only for an explicit true value", () => {
    expect(parseEnv({ EXPO_PUBLIC_MOCK_MODE: "true" }).mockMode).toBe(true);
    expect(parseEnv({ EXPO_PUBLIC_MOCK_MODE: " TRUE " }).mockMode).toBe(true);
    expect(parseEnv({ EXPO_PUBLIC_MOCK_MODE: "false" }).mockMode).toBe(false);
    expect(parseEnv({ EXPO_PUBLIC_MOCK_MODE: "yes" }).mockMode).toBe(false);
  });

  it("uses an explicit API base URL and strips trailing slashes", () => {
    expect(
      parseEnv({ EXPO_PUBLIC_API_BASE_URL: "https://api.example.test/" })
        .apiBaseUrl,
    ).toBe("https://api.example.test");
    expect(
      parseEnv({ EXPO_PUBLIC_API_BASE_URL: "  " }).apiBaseUrl,
    ).toBe(DEFAULT_API_BASE_URL);
  });
});
