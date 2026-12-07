import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render } from "@testing-library/react-native";
import RecordNowScreen from "@/app/recordit/record";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();

jest.mock("expo-router", () => ({
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
    back: () => mockBack(),
    canGoBack: () => true,
  },
}));

describe("Record now pair cards", () => {
  beforeEach(() => {
    mockPush.mockClear();
  });

  it("starts on zh-es and moves the selected state", async () => {
    const view = await render(<RecordNowScreen />);

    expect(
      view.getByTestId("pair-zh-es").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("pair-zh-en").props.accessibilityState.selected,
    ).toBe(false);

    await fireEvent.press(view.getByTestId("pair-zh-en"));

    expect(
      view.getByTestId("pair-zh-en").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("pair-zh-es").props.accessibilityState.selected,
    ).toBe(false);
  });

  it("starts the live session with the selected pair", async () => {
    const view = await render(<RecordNowScreen />);

    await fireEvent.press(view.getByTestId("pair-en-zh"));
    await fireEvent.press(view.getByTestId("record-start"));

    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/live",
      params: { pair: "en-zh" },
    });
  });
});
