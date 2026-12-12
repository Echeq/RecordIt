import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, render } from "@testing-library/react-native";
import { Linking } from "react-native";

import CreditsScreen from "../credits";
import RecordItHubScreen from "../index";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockOpenURL = jest.spyOn(Linking, "openURL");

jest.mock("expo-router", () => ({
  router: {
    back: () => mockBack(),
    canGoBack: () => true,
    push: (href: unknown) => mockPush(href),
    replace: (href: unknown) => mockReplace(href),
  },
}));

const ELVIS_URL = "https://github.com/echeq";
const ARMANDO_URL = "https://github.com/armandoqiu511";
const PROJECT_URL =
  "https://github.com/Echeq/RecordIt-Bingyan-Competition2026";

describe("RecordIt credits screen", () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockBack.mockClear();
    mockReplace.mockClear();
    mockOpenURL.mockReset();
    mockOpenURL.mockResolvedValue(undefined);
  });

  it("lists both students with their names, Chinese names and roles", async () => {
    const view = await render(<CreditsScreen />);

    expect(view.getByText("ELVIS ENRIQUE CHEN QIU")).toBeTruthy();
    expect(view.getByText("陈昌发")).toBeTruthy();
    expect(view.getByText("SOFTWARE ENGINEER STUDENT")).toBeTruthy();

    expect(view.getByText("ARMANDO QIU WU")).toBeTruthy();
    expect(view.getByText("邱文安")).toBeTruthy();
    expect(view.getByText("COMPUTER SCIENCE STUDENT")).toBeTruthy();

    expect(view.getByText("RecordIt — Bingyan Competition 2026")).toBeTruthy();
  });

  it("opens each GitHub profile and the project repository", async () => {
    const view = await render(<CreditsScreen />);

    await fireEvent.press(view.getByTestId("credit-elvis"));
    expect(Linking.openURL).toHaveBeenCalledWith(ELVIS_URL);

    await fireEvent.press(view.getByTestId("credit-armando"));
    expect(Linking.openURL).toHaveBeenCalledWith(ARMANDO_URL);

    await fireEvent.press(view.getByTestId("credit-project"));
    expect(Linking.openURL).toHaveBeenCalledWith(PROJECT_URL);
  });

  it("goes back to RecordIt", async () => {
    const view = await render(<CreditsScreen />);

    await fireEvent.press(view.getByTestId("credits-back"));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});

describe("RecordIt hub credits entry", () => {
  beforeEach(() => {
    mockPush.mockClear();
  });

  it("shows the Credits card and opens the credits route", async () => {
    const view = await render(<RecordItHubScreen />);

    const card = view.getByTestId("recordit-credits");
    expect(card).toBeTruthy();

    await fireEvent.press(card);
    expect(mockPush).toHaveBeenCalledWith("/recordit/credits");
  });
});
