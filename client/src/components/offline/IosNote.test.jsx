import React from "react";
import { act, render, screen } from "@testing-library/react";
import authContext from "../../contexts/AuthContext";
import InstallProvider from "../InstallProvider";
import { requestPersistence, resetPersistenceMemory } from "../../libs/offlineStorage";
import IosNote from "./IosNote";

const USER = "AAAAAAAAAAAAAAAAAAAAAA";
const setAgent = (value) => Object.defineProperty(window.navigator, "userAgent", { value, configurable: true });
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)";
const originalAgent = window.navigator.userAgent;
const show = () =>
  render(
    <authContext.Provider value={{ activeUser: { userId: USER, token: "t" } }}>
      <InstallProvider><IosNote /></InstallProvider>
    </authContext.Provider>
  );
const setPersist = (persist) => Object.defineProperty(navigator, "storage", { value: { persist }, configurable: true });

afterEach(() => {
  setAgent(originalAgent);
  Object.defineProperty(navigator, "storage", { value: undefined, configurable: true });
  resetPersistenceMemory();
});

describe("IosNote", () => {
  it("says nothing on other phones", () => {
    show();
    expect(screen.queryByTestId("ios-note")).not.toBeInTheDocument();
  });

  it("iPhone: items go out when the app is opened with signal; no scare line while persistence is fine or unknown", async () => {
    setAgent(IPHONE);
    show();
    expect(screen.getByText("On iPhone, items waiting to send go out when you open Seeds-Bank with signal, not in the background.")).toBeInTheDocument();
    expect(screen.queryByText(/may clear offline data/)).not.toBeInTheDocument();
    setPersist(jest.fn().mockResolvedValue(true));
    await act(async () => {
      await requestPersistence(USER);
    });
    expect(screen.queryByText(/may clear offline data/)).not.toBeInTheDocument();
  });

  it("iPhone: when the browser refused to keep the data, one calm extra line appears under the note", async () => {
    setAgent(IPHONE);
    show();
    setPersist(jest.fn().mockResolvedValue(false));
    await act(async () => {
      await requestPersistence(USER);
    });
    expect(screen.getByText("Your phone may clear offline data if it runs low on space. Send waiting items often.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("another account on the same phone does not get this account's refusal", async () => {
    setAgent(IPHONE);
    setPersist(jest.fn().mockResolvedValue(false));
    await requestPersistence("BBBBBBBBBBBBBBBBBBBBBB");
    show();
    expect(screen.queryByText(/may clear offline data/)).not.toBeInTheDocument();
  });
});
