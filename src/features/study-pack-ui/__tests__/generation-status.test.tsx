import { afterEach, describe, expect, it, jest } from "@jest/globals";
import { act, fireEvent, render } from "@testing-library/react-native";
import { GenerationStatus } from "../components/GenerationStatus";
afterEach(() => {
  jest.useRealTimers();
});
describe("generation status", () => {
  it("shows elapsed time and completed chunks, and cancels the caller signal", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(10000);
    const controller = new AbortController();
    const view = await render(
      <GenerationStatus
        progress={{
          stage: "generating",
          startedAt: 9000,
          elapsedMs: 1000,
          completedChunks: 1,
          totalChunks: 3,
          requestId: "ui-request",
        }}
        onCancel={() => controller.abort()}
      />,
    );
    expect(view.getByText("Completed chunks: 1/3 · working on 2")).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(2500);
    });
    expect(view.getByText("Elapsed: 3 s")).toBeTruthy();
    await fireEvent.press(view.getByTestId("generation-cancel"));
    expect(controller.signal.aborted).toBe(true);
    view.unmount();
  });
});
