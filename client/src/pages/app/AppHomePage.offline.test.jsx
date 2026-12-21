import React from "react";
import { act, screen, waitFor } from "@testing-library/react";
import { connectivity } from "../../libs/connectivity";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { A, makeHarness, seedBundle } from "../../components/offline/offlineDataHarness";
import { installMatchMedia, resetMatchMedia } from "../../test-utils/mockMatchMedia";
import * as api from "../../services/serverCalls";
import AppHomePage from "./AppHomePage";

jest.mock("../../services/serverCalls", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getHomeSummary", "getNews", "createNewProject", "syncObservations", "getOfflineBundle"])
);

jest.mock("../../hooks/useOfflineAvailable", () => ({
  __esModule: true,
  default: () => ({ available: true, blocked: false, dismissWarning: () => {}, warningDismissed: false }),
}));

const summary = {
  projectCount: 1,
  plantCount: 2,
  projects: [{ projectId: "p1", projectName: "Heirloom", plantType: "Tomato", plantCount: 2, lineCount: 1, populationCount: 1, updatedAt: "2026-11-27T10:00:00Z" }],
  recentActivity: [],
};

beforeEach(() => {
  connectivity.start(); // so goOffline() works before the first render
  jest.resetAllMocks();
  installMatchMedia();
  api.getNews.mockResolvedValue([]);
  api.getHomeSummary.mockResolvedValue(summary);
});
afterEach(() => {
  resetMatchMedia();
  resetConnectivity();
});

describe("AppHomePage without signal or with an expired login", () => {
  it("online it is the normal Home", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: <AppHomePage /> });
    expect(await screen.findByText(/1 project, 2 plants/)).toBeInTheDocument();
    expect(api.getHomeSummary).toHaveBeenCalledWith(A);
  });

  it("an expired login makes NO call and shows the prepared populations", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    h.show({ userId: A, expired: true, isAdmin: false }, { extra: <AppHomePage /> });
    expect(await screen.findByRole("link", { name: "Score Spring F3" })).toBeInTheDocument();
    expect(api.getHomeSummary).not.toHaveBeenCalled();
    expect(api.getNews).not.toHaveBeenCalled();
    expect(api.syncObservations).not.toHaveBeenCalled();
    expect(api.getOfflineBundle).not.toHaveBeenCalled();
  });

  it("opened with no signal, Home shows the prepared populations instead of a skeleton or an error", async () => {
    api.getHomeSummary.mockRejectedValue(new Error("Network Error"));
    goOffline();
    const h = makeHarness();
    await seedBundle(h.backend, A);
    h.show({ userId: A, token: "t" }, { extra: <AppHomePage /> });
    expect(await screen.findByRole("link", { name: "Score Spring F3" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/Could not load your projects/)).not.toBeInTheDocument();
  });

  it("loads the real Home by itself when signal comes back", async () => {
    api.getHomeSummary.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue(summary);
    goOffline();
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: <AppHomePage /> });
    expect(await screen.findByRole("heading", { level: 2, name: "Nothing is ready offline yet" })).toBeInTheDocument();
    await waitFor(() => expect(api.getHomeSummary).toHaveBeenCalledTimes(1));
    goOnline();
    expect(await screen.findByText(/1 project, 2 plants/)).toBeInTheDocument();
    await act(async () => {});
  });
});
