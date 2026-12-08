import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render } from "@testing-library/react-native";
import RecordNowScreen from "@/app/recordit/record";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string | undefined> = {};

jest.mock("expo-router", () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
    back: () => mockBack(),
    canGoBack: () => true,
  },
  useLocalSearchParams: () => mockParams,
}));

describe("Record now pair cards", () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockParams = {};
  });

  it("renders the Chinese and foreign student sections", async () => {
    const view = await render(<RecordNowScreen />);

    expect(view.getByText("For Chinese Students")).toBeTruthy();
    expect(view.getByText("For Foreign Students")).toBeTruthy();
    expect(view.queryByTestId("pair-en-zh")).toBeTruthy();
    expect(view.queryByTestId("pair-zh-en")).toBeTruthy();
    expect(view.queryByTestId("pair-zh-es")).toBeTruthy();
  });

  it("starts on en-zh and moves the selected state", async () => {
    const view = await render(<RecordNowScreen />);

    expect(
      view.getByTestId("pair-en-zh").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("pair-zh-en").props.accessibilityState.selected,
    ).toBe(false);

    await fireEvent.press(view.getByTestId("pair-zh-en"));

    expect(
      view.getByTestId("pair-zh-en").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("pair-en-zh").props.accessibilityState.selected,
    ).toBe(false);
  });

  it("routes through the pre-flight loading screen with the selected pair", async () => {
    const view = await render(<RecordNowScreen />);

    await fireEvent.press(view.getByTestId("pair-zh-es"));
    await fireEvent.press(view.getByTestId("record-start"));

    expect(mockReplace).toHaveBeenCalledWith({
      pathname: "/recordit/loading",
      params: { pair: "zh-es" },
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("routes with the default English → Chinese pair without a tap", async () => {
    const view = await render(<RecordNowScreen />);

    await fireEvent.press(view.getByTestId("record-start"));

    expect(mockReplace).toHaveBeenCalledWith({
      pathname: "/recordit/loading",
      params: { pair: "en-zh" },
    });
  });

  it("decodes a loading failure param into a red banner above the pairs", async () => {
    mockParams = { error: "Error-Engine%20exploded" };
    const view = await render(<RecordNowScreen />);

    const banner = view.getByTestId("record-error");
    expect(banner).toBeTruthy();
    expect(view.getByText("Error-Engine exploded")).toBeTruthy();
  });

  it("shows no banner without an error param", async () => {
    const view = await render(<RecordNowScreen />);

    expect(view.queryByTestId("record-error")).toBeNull();
  });
});
