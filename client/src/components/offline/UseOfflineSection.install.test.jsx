import React from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { resetConnectivity } from "../../test-utils/connectivityControl";
import { installMatchMedia, resetMatchMedia, setViewport } from "../../test-utils/mockMatchMedia";
import { A, makeHarness, seedBundle } from "./offlineDataHarness";
import InstallProvider from "../InstallProvider";
import UseOfflineSection from "./UseOfflineSection";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations", "getOfflineBundle"]));

const line = { id: 1, name: "Roma", populations: [{ id: 7, name: "Spring F3", label: "F3", plantCount: 2 }] };
const section = (
  <InstallProvider>
    <UseOfflineSection projectId="p1" projectName="Heirloom" lines={[line]} traitCount={1} />
  </InstallProvider>
);
const setAgent = (value) => Object.defineProperty(window.navigator, "userAgent", { value, configurable: true });
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)";
const originalAgent = window.navigator.userAgent;
const toggle = () => screen.queryByRole("button", { name: "Using this offline" });

beforeEach(() => {
  installMatchMedia();
  setViewport(390);
});
afterEach(() => {
  resetMatchMedia();
  resetConnectivity();
  setAgent(originalAgent);
});

describe("Use offline: Using this offline", () => {
  it("is open until the first population is Ready, with the install text", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section });
    const button = await screen.findByRole("button", { name: "Using this offline" });
    await h.settle(50);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Open the browser menu, then tap Install app.")).toBeInTheDocument();
    userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
    await waitFor(() => expect(screen.queryByText("Open the browser menu, then tap Install app.")).not.toBeInTheDocument());
  });

  it("is collapsed once a population is Ready, and opens on a tap", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    h.show({ userId: A, token: "t" }, { extra: section });
    const button = await screen.findByRole("button", { name: "Using this offline" });
    await h.settle(50);
    expect(button).toHaveAttribute("aria-expanded", "false");
    userEvent.click(button);
    expect(screen.getByText("Open the browser menu, then tap Install app.")).toBeInTheDocument();
  });

  it("iPhone: the steps and the 'open the app to send' note, and the refusal line only when it happened", async () => {
    setAgent(IPHONE);
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section });
    await screen.findByRole("button", { name: "Using this offline" });
    await h.settle(50);
    expect(screen.getByText("Add Seeds-Bank to your Home Screen to use it offline.")).toBeInTheDocument();
    expect(screen.getByText("On iPhone, items waiting to send go out when you open Seeds-Bank with signal, not in the background.")).toBeInTheDocument();
    expect(screen.queryByText(/may clear offline data/)).not.toBeInTheDocument();
  });

  it("nothing to say on a desktop that is not an iPhone: no button", async () => {
    setViewport(1280);
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section });
    await screen.findByRole("heading", { level: 2, name: "Use offline" });
    expect(toggle()).not.toBeInTheDocument();
  });

  it("says once that photos looked at earlier are not saved for offline", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section });
    expect(await screen.findAllByText("Photos you looked at earlier are not saved for offline. Photos you take offline show from this phone until they are sent.")).toHaveLength(1);
  });
});
