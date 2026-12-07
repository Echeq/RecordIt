import { describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render } from "@testing-library/react-native";
import { useState, type JSX } from "react";

import {
  BottomTabBar,
  Pill,
  PrimaryButton,
  SegmentedTabs,
} from "@/ui";

describe("PrimaryButton", () => {
  it("blocks presses while disabled and fires onPress when enabled", async () => {
    const onPress = jest.fn();
    const view = await render(
      <PrimaryButton
        label="Continue"
        onPress={onPress}
        disabled
        testID="continue"
      />,
    );

    expect(view.getByText("Continue")).toBeTruthy();
    expect(
      view.getByTestId("continue").props.accessibilityState.disabled,
    ).toBe(true);
    await fireEvent.press(view.getByTestId("continue"));
    expect(onPress).not.toHaveBeenCalled();

    await view.rerender(
      <PrimaryButton label="Continue" onPress={onPress} testID="continue" />,
    );
    expect(
      view.getByTestId("continue").props.accessibilityState.disabled,
    ).toBe(false);
    await fireEvent.press(view.getByTestId("continue"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

function TabsHarness(): JSX.Element {
  const [value, setValue] = useState("schedule");
  return (
    <SegmentedTabs
      items={[
        { key: "schedule", label: "Schedule" },
        { key: "notes", label: "Notes" },
      ]}
      value={value}
      onChange={setValue}
    />
  );
}

describe("SegmentedTabs", () => {
  it("moves the selected state when another tab is pressed", async () => {
    const view = await render(<TabsHarness />);

    expect(
      view.getByTestId("tab-schedule").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("tab-notes").props.accessibilityState.selected,
    ).toBe(false);

    await fireEvent.press(view.getByTestId("tab-notes"));

    expect(
      view.getByTestId("tab-notes").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("tab-schedule").props.accessibilityState.selected,
    ).toBe(false);
  });
});

describe("BottomTabBar", () => {
  it("marks the active item and reports the selected key", async () => {
    const onSelect = jest.fn();
    const view = await render(
      <BottomTabBar active="notes" onSelect={onSelect} />,
    );

    expect(
      view.getByTestId("tab-notes").props.accessibilityState.selected,
    ).toBe(true);
    expect(
      view.getByTestId("tab-schedule").props.accessibilityState.selected,
    ).toBe(false);
    expect(view.getByText("Schedule")).toBeTruthy();
    expect(view.getByText("Notes")).toBeTruthy();
    expect(view.getByText("Tools")).toBeTruthy();
    expect(view.getByText("Me")).toBeTruthy();

    await fireEvent.press(view.getByTestId("tab-tools"));

    expect(onSelect).toHaveBeenCalledWith("tools");
  });
});

describe("Pill", () => {
  it("renders its label", async () => {
    const view = await render(
      <Pill label="Free" variant="mint" testID="pill" />,
    );

    expect(view.getByTestId("pill")).toBeTruthy();
    expect(view.getByText("Free")).toBeTruthy();
  });
});
