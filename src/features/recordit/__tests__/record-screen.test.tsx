import { beforeEach, describe, it, expect, jest } from "@jest/globals";
import { render, fireEvent } from "@testing-library/react-native";
import RecordNowScreen from "@/app/recordit/record";
const mockReplace = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  router: { replace: (...args: unknown[]) => mockReplace(...args) },
  useLocalSearchParams: () => mockParams,
}));
describe("independent classroom and study languages", () => {
  beforeEach(() => {
    mockReplace.mockClear();
    mockParams = {};
  });
  it("shows independent selectors without nationality grouping", async () => {
    const v = await render(<RecordNowScreen />);
    expect(v.getByText("Class Language")).toBeTruthy();
    expect(v.getByText("Study Pack Language")).toBeTruthy();
    expect(v.queryByText("For Chinese Students")).toBeNull();
    expect(v.queryByText("For Foreign Students")).toBeNull();
  });
  for (const [source, language, pair] of [
    ["Chinese-taught class", "中文", "zh-zh"],
    ["Chinese-taught class", "English", "zh-en"],
    ["English-taught class", "中文", "en-zh"],
    ["English-taught class", "English", "en-en"],
  ])
    it(`routes ${pair}`, async () => {
      const v = await render(<RecordNowScreen />);
      await fireEvent.press(v.getByText(source));
      await fireEvent.press(v.getByText(language));
      await fireEvent.press(v.getByTestId("record-start"));
      expect(mockReplace).toHaveBeenCalledWith({
        pathname: "/recordit/loading",
        params: { pair },
      });
    });
  it("retains the original loading failure", async () => {
    mockParams = { error: "Error-Engine%20exploded" };
    const v = await render(<RecordNowScreen />);
    expect(v.getByText("Error-Engine exploded")).toBeTruthy();
  });
});
