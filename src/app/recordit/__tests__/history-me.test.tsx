import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render } from "@testing-library/react-native";
import { Linking } from "react-native";

import MeScreen from "@/app/me";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  router: { push: (href: unknown) => mockPush(href) },
}));

const ECHEQ_URL = "https://github.com/echeq";
const ELVIS_URL = "https://github.com/echeq";
const ARMANDO_URL = "https://github.com/armandoqiu511";
const PROJECT_URL =
  "https://github.com/Echeq/RecordIt-Bingyan-Competition2026";

const mockOpenURL = jest.spyOn(Linking, "openURL");

describe("Me tab", () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockOpenURL.mockReset();
    mockOpenURL.mockResolvedValue(undefined);
  });

  it("renders the Notes-style shell, the GitHub link and the credits", async () => {
    const view = await render(<MeScreen />);

    expect(view.getByRole("header", { name: "Me" })).toBeTruthy();
    expect(view.getByText("You haven't followed github.com/ECHEQ/")).toBeTruthy();
    expect(view.getByTestId("me-github-link")).toBeTruthy();

    expect(view.getByText("ELVIS ENRIQUE CHEN QIU")).toBeTruthy();
    expect(view.getByText("陈昌发")).toBeTruthy();
    expect(view.getByText("SOFTWARE ENGINEER STUDENT")).toBeTruthy();

    expect(view.getByText("ARMANDO QIU WU")).toBeTruthy();
    expect(view.getByText("邱文安")).toBeTruthy();
    expect(view.getByText("COMPUTER SCIENCE STUDENT")).toBeTruthy();

    expect(view.getByText("RecordIt — Bingyan Competition 2026")).toBeTruthy();
    expect(view.getByTestId("credit-project")).toBeTruthy();
  });

  it("opens the ECHEQ profile, both students and the project", async () => {
    const view = await render(<MeScreen />);

    await fireEvent.press(view.getByTestId("me-github-link"));
    expect(Linking.openURL).toHaveBeenCalledWith(ECHEQ_URL);

    await fireEvent.press(view.getByTestId("credit-elvis"));
    expect(Linking.openURL).toHaveBeenCalledWith(ELVIS_URL);

    await fireEvent.press(view.getByTestId("credit-armando"));
    expect(Linking.openURL).toHaveBeenCalledWith(ARMANDO_URL);

    await fireEvent.press(view.getByTestId("credit-project"));
    expect(Linking.openURL).toHaveBeenCalledWith(PROJECT_URL);
  });

  it("still navigates through the bottom tab bar", async () => {
    const view = await render(<MeScreen />);

    await fireEvent.press(view.getByTestId("tab-tools"));
    expect(mockPush).toHaveBeenCalledWith("/tools");

    await fireEvent.press(view.getByTestId("tab-notes"));
    expect(mockPush).toHaveBeenCalledWith("/notes");

    await fireEvent.press(view.getByTestId("tab-schedule"));
    expect(mockPush).toHaveBeenCalledWith("/");
  });

  it("keeps RecordIt session controls off the profile tab", async () => {
    const view = await render(<MeScreen />);

    for (const copy of ["Sessions", "Study packs", "Export LecturePack", "Privacy", "Data retention"]) {
      expect(view.queryByText(copy)).toBeNull();
    }
  });
});
